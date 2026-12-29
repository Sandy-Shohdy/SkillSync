const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { DataSource } = require('typeorm');
const { BookingsService } = require('../src/bookings/bookings.service');
const { Booking, BookingStatus, BookingType } = require('../src/bookings/entities/booking.entity');
const { User, UserRole } = require('../src/users/entities/user.entity');
const { Payment, PaymentStatus } = require('../src/payments/entities/payment.entity');
const { Notification } = require('../src/notifications/entities/notification.entity');
const { NotificationsService } = require('../src/notifications/notifications.service');
const { PaymentsService } = require('../src/payments/payments.service');
const { MockPaymentProvider } = require('../src/payments/payment-provider');
const { ConfigService } = require('@nestjs/config');
const demoAccounts = { canUseAccount: () => true };

test('PostgreSQL booking and test payment transactions', {
  skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set',
}, async (t) => {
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
      demoAccounts,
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
    }, {}, demoAccounts);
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

    const notificationService = new NotificationsService(notifications);
    const paymentsService = new PaymentsService(
      dataSource.getRepository(Payment),
      bookings,
      new MockPaymentProvider(),
      notificationService,
      new ConfigService(),
    );
    const cancellingService = new BookingsService(bookings, users, notificationService, paymentsService, demoAccounts);

    const originalRefund = paymentsService.refundIfHeld.bind(paymentsService);
    async function waitForBlocked(pid) {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const [row] = await dataSource.query(
          'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked',
          [pid],
        );
        if (row.blocked) return true;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return false;
    }
    for (const status of ['accepted', 'declined']) {
      const raceBooking = await bookings.save({
        freelancerId: freelancer.id,
        customerId: customer.id,
        type: BookingType.INQUIRY,
      });
      let releaseRefund;
      let refundStarted;
      const entered = new Promise((resolve) => { refundStarted = resolve; });
      const proceed = new Promise((resolve) => { releaseRefund = resolve; });
      paymentsService.refundIfHeld = async (...args) => {
        const [{ pid }] = await args[1].query('SELECT pg_backend_pid() AS pid');
        refundStarted(pid);
        await proceed;
        return originalRefund(...args);
      };
      const cancelResult = cancellingService.cancel(customer.id, raceBooking.id)
        .then((value) => ({ value }), (error) => ({ error }));
      const cancellingPid = await entered;
      const responseResult = cancellingService.updateStatus(freelancer.id, raceBooking.id, { status })
        .then((value) => ({ value }), (error) => ({ error }));
      let blocked;
      try {
        blocked = await waitForBlocked(cancellingPid);
      } finally {
        releaseRefund();
      }
      const [cancelled, response] = await Promise.all([cancelResult, responseResult]);
      assert.equal(blocked, true, 'the freelancer response must wait for cancellation');
      if (cancelled.error) throw cancelled.error;
      assert.equal(cancelled.value.status, BookingStatus.CANCELLED);
      assert.equal(response.error?.status, 400);
      assert.equal((await bookings.findOneByOrFail({ id: raceBooking.id })).status, BookingStatus.CANCELLED);
      const raceNotifications = await notifications.findBy({ bookingId: raceBooking.id });
      assert.deepEqual(raceNotifications.map((notification) => notification.type), ['booking_cancelled']);
    }
    paymentsService.refundIfHeld = originalRefund;

    const acceptedBooking = await bookings.save({
      freelancerId: freelancer.id, customerId: customer.id, type: BookingType.INQUIRY,
    });
    await cancellingService.updateStatus(freelancer.id, acceptedBooking.id, { status: 'accepted' });
    await cancellingService.cancel(customer.id, acceptedBooking.id);
    await assert.rejects(cancellingService.cancel(customer.id, acceptedBooking.id), { status: 400 });
    const acceptedNotifications = await notifications.findBy({ bookingId: acceptedBooking.id });
    assert.deepEqual(
      acceptedNotifications.map((notification) => notification.type).sort(),
      ['booking_accepted', 'booking_cancelled'],
    );

    const declineFirst = await bookings.save({
      freelancerId: freelancer.id, customerId: customer.id, type: BookingType.INQUIRY,
    });
    await cancellingService.updateStatus(freelancer.id, declineFirst.id, { status: 'declined' });
    await assert.rejects(cancellingService.cancel(customer.id, declineFirst.id), { status: 400 });
    assert.equal((await bookings.findOneByOrFail({ id: declineFirst.id })).status, BookingStatus.DECLINED);

    const completedWork = await bookings.save({
      freelancerId: freelancer.id, customerId: customer.id,
      type: BookingType.APPOINTMENT, status: BookingStatus.ACCEPTED,
      date: '2030-08-01', time: '09:00', hours: 1, workCompletedAt: new Date(),
    });
    await assert.rejects(cancellingService.cancel(freelancer.id, completedWork.id), { status: 403 });
    await assert.rejects(cancellingService.cancel(customer.id, completedWork.id), { status: 400 });

    const paidBooking = await bookings.save({
      freelancerId: freelancer.id, customerId: customer.id, type: BookingType.APPOINTMENT,
      status: BookingStatus.ACCEPTED, date: '2030-09-01', time: '09:00', hours: 1,
    });
    const payment = await dataSource.getRepository(Payment).save({
      bookingId: paidBooking.id, freelancerId: freelancer.id, customerId: customer.id,
      amount: 10000, platformFee: 1000, freelancerAmount: 9000,
      status: PaymentStatus.HELD, provider: 'mock', providerReference: 'test', cardLast4: '4242',
    });
    const failedCancellation = new BookingsService(bookings, users, {
      async create() { throw new Error('notification failed'); },
    }, paymentsService, demoAccounts);
    await assert.rejects(failedCancellation.cancel(customer.id, paidBooking.id), /notification failed/);
    assert.equal((await bookings.findOneByOrFail({ id: paidBooking.id })).status, BookingStatus.ACCEPTED);
    assert.equal((await dataSource.getRepository(Payment).findOneByOrFail({ id: payment.id })).status, PaymentStatus.HELD);
    const paidCancellation = await cancellingService.cancel(customer.id, paidBooking.id);
    assert.equal(paidCancellation.status, BookingStatus.CANCELLED);
    assert.equal(paidCancellation.payment.status, PaymentStatus.REFUNDED);
    const paidNotifications = await notifications.findBy({ bookingId: paidBooking.id });
    assert.equal(paidNotifications.length, 1);
    assert.match(paidNotifications[0].message, /refunded/);

    async function createPaidBooking(date) {
      const booking = await bookings.save({
        freelancerId: freelancer.id, customerId: customer.id, type: BookingType.APPOINTMENT,
        status: BookingStatus.ACCEPTED, date, time: '09:00', hours: 1,
      });
      await dataSource.getRepository(Payment).save({
        bookingId: booking.id, freelancerId: freelancer.id, customerId: customer.id,
        amount: 10000, platformFee: 1000, freelancerAmount: 9000,
        status: PaymentStatus.HELD, provider: 'mock', providerReference: 'test', cardLast4: '4242',
      });
      return booking;
    }

    const completionRace = await createPaidBooking('2030-10-01');
    let releaseCancellation;
    let cancellationStarted;
    const cancellationEntered = new Promise((resolve) => { cancellationStarted = resolve; });
    const cancellationProceed = new Promise((resolve) => { releaseCancellation = resolve; });
    paymentsService.refundIfHeld = async (...args) => {
      const [{ pid }] = await args[1].query('SELECT pg_backend_pid() AS pid');
      cancellationStarted(pid);
      await cancellationProceed;
      return originalRefund(...args);
    };
    const cancellation = cancellingService.cancel(customer.id, completionRace.id)
      .then((value) => ({ value }), (error) => ({ error }));
    const cancellingPid = await cancellationEntered;
    const completion = cancellingService.markCompleted(freelancer.id, completionRace.id)
      .then((value) => ({ value }), (error) => ({ error }));
    let completionBlocked;
    try {
      completionBlocked = await waitForBlocked(cancellingPid);
    } finally {
      releaseCancellation();
    }
    const [cancelledRace, completedRace] = await Promise.all([cancellation, completion]);
    assert.equal(completionBlocked, true, 'completion must wait for cancellation');
    if (cancelledRace.error) throw cancelledRace.error;
    assert.equal(completedRace.error?.status, 400);
    assert.equal(cancelledRace.value.status, BookingStatus.CANCELLED);
    assert.equal(cancelledRace.value.payment.status, PaymentStatus.REFUNDED);
    assert.deepEqual(
      (await notifications.findBy({ bookingId: completionRace.id })).map((notification) => notification.type),
      ['booking_cancelled'],
    );
    paymentsService.refundIfHeld = originalRefund;

    const completionFirst = await createPaidBooking('2030-10-02');
    const marked = await cancellingService.markCompleted(freelancer.id, completionFirst.id);
    assert.ok(marked.workCompletedAt);
    assert.ok(marked.payment.autoReleaseAt);
    await assert.rejects(cancellingService.cancel(customer.id, completionFirst.id), { status: 400 });
    assert.equal((await dataSource.getRepository(Payment).findOneByOrFail({ bookingId: completionFirst.id })).status, PaymentStatus.HELD);

    const failedCompletion = await createPaidBooking('2030-10-03');
    await assert.rejects(
      failedCancellation.markCompleted(freelancer.id, failedCompletion.id),
      /notification failed/,
    );
    assert.equal((await bookings.findOneByOrFail({ id: failedCompletion.id })).workCompletedAt, null);
    assert.equal((await dataSource.getRepository(Payment).findOneByOrFail({ bookingId: failedCompletion.id })).autoReleaseAt, null);

    const externalPayment = await createPaidBooking('2030-10-04');
    await dataSource.getRepository(Payment).update(
      { bookingId: externalPayment.id },
      { provider: 'external' },
    );
    await assert.rejects(cancellingService.cancel(customer.id, externalPayment.id), { status: 409 });
    assert.equal((await bookings.findOneByOrFail({ id: externalPayment.id })).status, BookingStatus.ACCEPTED);
    assert.equal((await dataSource.getRepository(Payment).findOneByOrFail({ bookingId: externalPayment.id })).status, PaymentStatus.HELD);

    await t.test('serializes competing test charges and keeps the calculation server-side', async () => {
      const booking = await bookings.save({
        freelancerId: freelancer.id, customerId: customer.id, type: BookingType.APPOINTMENT,
        status: BookingStatus.ACCEPTED, date: '2030-11-01', time: '09:00', hours: 1, amount: 12000,
      });
      await assert.rejects(paymentsService.pay(customer.id, booking.id, { outcome: 'declined' }), { status: 402 });
      assert.equal(await paymentsService.findForBooking(booking.id), null);
      const attempts = await Promise.allSettled([
        paymentsService.pay(customer.id, booking.id, { outcome: 'success' }),
        paymentsService.pay(customer.id, booking.id, { outcome: 'success' }),
      ]);
      assert.equal(attempts.filter(({ status }) => status === 'fulfilled').length, 1);
      assert.equal(attempts.filter((attempt) => attempt.status === 'rejected' && attempt.reason.status === 409).length, 1);
      const payment = await paymentsService.findForBooking(booking.id);
      assert.equal(payment.status, PaymentStatus.HELD);
      assert.equal(payment.amount, 12000);
      assert.equal(payment.currency, 'SEK');
      assert.equal((await notifications.findBy({ bookingId: booking.id })).length, 1);
    });

    await t.test('does not record a charge when cancellation wins the booking lock', async () => {
      const booking = await bookings.save({
        freelancerId: freelancer.id, customerId: customer.id, type: BookingType.APPOINTMENT,
        status: BookingStatus.ACCEPTED, date: '2030-11-02', time: '09:00', hours: 1, amount: 12000,
      });
      const lock = dataSource.createQueryRunner();
      await lock.connect();
      await lock.startTransaction();
      let paymentResult;
      try {
        await lock.manager.getRepository(Booking).update(booking.id, { status: BookingStatus.CANCELLED });
        const [{ pid }] = await lock.query('SELECT pg_backend_pid() AS pid');
        paymentResult = paymentsService.pay(customer.id, booking.id, { outcome: 'success' })
          .then((value) => ({ value }), (error) => ({ error }));
        assert.equal(await waitForBlocked(pid), true);
        await lock.commitTransaction();
      } finally {
        if (lock.isTransactionActive) await lock.rollbackTransaction();
        await lock.release();
        if (paymentResult) assert.equal((await paymentResult).error?.status, 400);
      }
      assert.equal(await paymentsService.findForBooking(booking.id), null);
      assert.equal((await notifications.findBy({ bookingId: booking.id })).length, 0);
    });

    await t.test('release and cancellation cannot both settle a held payment', async () => {
      const booking = await createPaidBooking('2030-11-03');
      const results = await Promise.allSettled([
        paymentsService.release(customer.id, booking.id),
        cancellingService.cancel(customer.id, booking.id),
      ]);
      assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
      assert.equal(results.filter((attempt) => attempt.status === 'rejected' && attempt.reason.status === 400).length, 1);
      const saved = await bookings.findOneByOrFail({ id: booking.id });
      const released = saved.status === BookingStatus.COMPLETED;
      const payment = await paymentsService.findForBooking(booking.id);
      assert.equal(saved.status, released ? BookingStatus.COMPLETED : BookingStatus.CANCELLED);
      assert.equal(payment.status, released ? PaymentStatus.RELEASED : PaymentStatus.REFUNDED);
      assert.deepEqual(
        (await notifications.findBy({ bookingId: booking.id })).map(({ type }) => type),
        [released ? 'payment_released' : 'booking_cancelled'],
      );
    });

    await t.test('preserves the review, dispute, refund, and automatic release flows', async () => {
      const disputed = await createPaidBooking('2030-11-04');
      await cancellingService.markCompleted(freelancer.id, disputed.id);
      const report = await paymentsService.dispute(customer.id, disputed.id, { reason: 'Test dispute' });
      assert.equal(report.status, PaymentStatus.DISPUTED);
      assert.equal((await paymentsService.refundByFreelancer(freelancer.id, disputed.id)).status, PaymentStatus.REFUNDED);
      assert.equal((await bookings.findOneByOrFail({ id: disputed.id })).status, BookingStatus.CANCELLED);

      const overdue = await createPaidBooking('2030-11-05');
      await cancellingService.markCompleted(freelancer.id, overdue.id);
      await dataSource.getRepository(Payment).update(
        { bookingId: overdue.id }, { autoReleaseAt: new Date(0) },
      );
      const releases = await Promise.all([paymentsService.releaseOverdue(), paymentsService.releaseOverdue()]);
      assert.equal(releases[0] + releases[1], 1);
      assert.equal((await bookings.findOneByOrFail({ id: overdue.id })).status, BookingStatus.COMPLETED);
      assert.equal((await paymentsService.findForBooking(overdue.id)).status, PaymentStatus.RELEASED);
      assert.equal(await notifications.countBy({ bookingId: overdue.id, type: 'payment_released' }), 2);
    });
  } finally {
    if (schemaCreated) await dataSource.query(`DROP SCHEMA "${schema}" CASCADE`);
    await dataSource.destroy();
  }
});
