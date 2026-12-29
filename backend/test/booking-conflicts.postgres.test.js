const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { DataSource } = require('typeorm');
const { BookingsService } = require('../src/bookings/bookings.service');
const { Booking, BookingStatus, BookingType } = require('../src/bookings/entities/booking.entity');
const { User, UserRole } = require('../src/users/entities/user.entity');
const { Payment } = require('../src/payments/entities/payment.entity');
const { Notification } = require('../src/notifications/entities/notification.entity');
const { NotificationsService } = require('../src/notifications/notifications.service');

test('PostgreSQL serializes conflicting acceptances and rolls back notification failures', {
  skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set',
}, async () => {
  const schema = `booking_test_${randomUUID().replace(/-/g, '')}`;
  const dataSource = new DataSource({
    type: 'postgres',
    url: process.env.TEST_DATABASE_URL,
    schema,
    entities: [User, Booking, Payment, Notification],
    installExtensions: false,
    uuidExtension: 'pgcrypto',
  });
  let schemaCreated = false;
  await dataSource.initialize();
  try {
    await dataSource.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    await dataSource.synchronize();
    const users = dataSource.getRepository(User);
    const bookings = dataSource.getRepository(Booking);
    const notifications = dataSource.getRepository(Notification);
    const freelancer = await users.save({
      fullName: 'Freelancer',
      email: 'freelancer@example.test',
      passwordHash: 'test',
      role: UserRole.FREELANCER,
    });
    const customer = await users.save({
      fullName: 'Customer',
      email: 'customer@example.test',
      passwordHash: 'test',
      role: UserRole.CUSTOMER,
    });
    const service = new BookingsService(
      bookings,
      users,
      new NotificationsService(notifications),
      {},
    );

    for (let day = 1; day <= 5; day++) {
      const date = `2030-05-${String(day).padStart(2, '0')}`;
      const [first, second] = await bookings.save([
        { freelancerId: freelancer.id, customerId: customer.id, type: BookingType.APPOINTMENT, date, time: '09:00', hours: 2 },
        { freelancerId: freelancer.id, customerId: customer.id, type: BookingType.APPOINTMENT, date, time: '10:00', hours: 1 },
      ]);
      const results = await Promise.allSettled([
        service.updateStatus(freelancer.id, first.id, { status: 'accepted' }),
        service.updateStatus(freelancer.id, second.id, { status: 'accepted' }),
      ]);
      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.status === 409).length, 1);
      const saved = await bookings.findBy({ date });
      assert.equal(saved.filter((booking) => booking.status === BookingStatus.ACCEPTED).length, 1);
      assert.equal(saved.filter((booking) => booking.status === BookingStatus.PENDING).length, 1);
    }
    assert.equal(await notifications.count(), 5);

    const pending = await bookings.save({
      freelancerId: freelancer.id,
      customerId: customer.id,
      type: BookingType.APPOINTMENT,
      date: '2030-06-01',
      time: '09:00',
      hours: 1,
    });
    const failingService = new BookingsService(bookings, users, {
      async create() { throw new Error('notification failed'); },
    }, {});
    await assert.rejects(
      failingService.updateStatus(freelancer.id, pending.id, { status: 'accepted' }),
      /notification failed/,
    );
    assert.equal((await bookings.findOneByOrFail({ id: pending.id })).status, BookingStatus.PENDING);
    assert.equal(await notifications.count(), 5);

    const lockedBooking = await bookings.save({
      freelancerId: freelancer.id,
      customerId: customer.id,
      type: BookingType.APPOINTMENT,
      date: '2030-07-01',
      time: '09:00',
      hours: 1,
    });
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let response;
    try {
      await runner.manager.getRepository(User).findOneOrFail({
        where: { id: freelancer.id },
        lock: { mode: 'pessimistic_write' },
      });
      const [{ pid }] = await runner.query('SELECT pg_backend_pid() AS pid');
      response = service.updateStatus(freelancer.id, lockedBooking.id, { status: 'accepted' })
        .then((value) => ({ value }), (error) => ({ error }));
      let blocked = false;
      const deadline = Date.now() + 3000;
      while (!blocked && Date.now() < deadline) {
        const [row] = await dataSource.query(
          'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked',
          [pid],
        );
        blocked = row.blocked;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(blocked, true, 'acceptance must wait for the freelancer row lock');
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
    const result = await response;
    if (result.error) throw result.error;
    assert.equal(result.value.status, BookingStatus.ACCEPTED);
  } finally {
    if (schemaCreated) await dataSource.query(`DROP SCHEMA "${schema}" CASCADE`);
    await dataSource.destroy();
  }
});
