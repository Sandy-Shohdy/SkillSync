const assert = require('node:assert/strict');
const { test } = require('node:test');
const { BookingsService } = require('../src/bookings/bookings.service');
const { Booking, BookingStatus, BookingType } = require('../src/bookings/entities/booking.entity');
const { User } = require('../src/users/entities/user.entity');
const { Notification } = require('../src/notifications/entities/notification.entity');

function fixture(initialBookings) {
  const bookings = new Map(initialBookings.map((booking) => [booking.id, { ...booking }]));
  const notifications = [];
  let lastLock = Promise.resolve();

  const service = new BookingsService(
    {
      async findOne({ where }) {
        const booking = bookings.get(where.id);
        return booking ? { ...booking } : null;
      },
      async save(booking) {
        bookings.set(booking.id, { ...booking });
        return booking;
      },
      manager: {
        async transaction(work) {
          let unlock;
          const manager = {
            getRepository(entity) {
              if (entity === User) {
                return {
                  async findOne(options) {
                    if (options.lock?.mode === 'pessimistic_write') {
                      const previous = lastLock;
                      lastLock = new Promise((resolve) => { unlock = resolve; });
                      await previous;
                    }
                    return { id: options.where.id };
                  },
                };
              }
              if (entity === Notification) {
                return {
                  create: (notification) => notification,
                  async save(notification) {
                    notifications.push(notification);
                    return notification;
                  },
                };
              }
              assert.equal(entity, Booking);
              return {
                async findOne({ where }) {
                  const booking = bookings.get(where.id);
                  return booking ? { ...booking } : null;
                },
                async find({ where }) {
                  const [start, end] = where.date.value;
                  return [...bookings.values()].filter((booking) =>
                    booking.freelancerId === where.freelancerId &&
                    booking.type === where.type &&
                    where.status.value.includes(booking.status) &&
                    booking.date >= start && booking.date <= end,
                  );
                },
                async update(where, update) {
                  const booking = bookings.get(where.id);
                  if (!booking || booking.status !== where.status) return { affected: 0 };
                  Object.assign(booking, update);
                  return { affected: 1 };
                },
              };
            },
          };
          try {
            return await work(manager);
          } finally {
            if (unlock) unlock();
          }
        },
      },
    },
    {},
    {
      async create(userId, type, message, bookingId, manager) {
        if (!manager) {
          notifications.push({ userId, type, message, bookingId });
          return;
        }
        const repo = manager.getRepository(Notification);
        return repo.save(repo.create({ userId, type, message, bookingId }));
      },
    },
    {},
    { canUseAccount: () => true },
  );
  return { service, bookings, notifications };
}

function appointment(id, date, time, hours, status = BookingStatus.PENDING) {
  return {
    id,
    freelancerId: 'freelancer',
    customerId: `customer-${id}`,
    type: BookingType.APPOINTMENT,
    status,
    date,
    time,
    hours,
    customer: { id: `customer-${id}`, fullName: 'Customer' },
    freelancer: { id: 'freelancer', fullName: 'Freelancer' },
  };
}

test('rejects overlapping accepted appointments but permits adjacent ones', async () => {
  const existing = appointment('existing', '2030-05-20', '09:00', 2, BookingStatus.ACCEPTED);
  const overlap = appointment('overlap', '2030-05-20', '10:00', 2);
  const adjacent = appointment('adjacent', '2030-05-20', '11:00', 1);
  const { service, bookings } = fixture([existing, overlap, adjacent]);

  await assert.rejects(service.updateStatus('freelancer', 'overlap', { status: 'accepted' }), {
    status: 409,
  });
  assert.equal(bookings.get('overlap').status, BookingStatus.PENDING);
  await service.updateStatus('freelancer', 'adjacent', { status: 'accepted' });
  assert.equal(bookings.get('adjacent').status, BookingStatus.ACCEPTED);
});

test('detects an overlap across midnight and ignores cancelled appointments', async () => {
  const existing = appointment('existing', '2030-05-20', '23:00', 2, BookingStatus.ACCEPTED);
  const overlap = appointment('overlap', '2030-05-21', '00:00', 1);
  const cancelled = appointment('cancelled', '2030-05-21', '04:00', 1, BookingStatus.CANCELLED);
  const available = appointment('available', '2030-05-21', '04:00', 1);
  const { service } = fixture([existing, overlap, cancelled, available]);

  await assert.rejects(service.updateStatus('freelancer', 'overlap', { status: 'accepted' }), {
    status: 409,
  });
  await service.updateStatus('freelancer', 'available', { status: 'accepted' });
});

test('serializes competing acceptances and sends only the successful notification', async () => {
  const { service, bookings, notifications } = fixture([
    appointment('first', '2030-05-20', '09:00', 2),
    appointment('second', '2030-05-20', '10:00', 1),
  ]);
  const results = await Promise.allSettled([
    service.updateStatus('freelancer', 'first', { status: 'accepted' }),
    service.updateStatus('freelancer', 'second', { status: 'accepted' }),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.status === 409).length, 1);
  assert.equal([...bookings.values()].filter((booking) => booking.status === BookingStatus.ACCEPTED).length, 1);
  assert.equal(notifications.length, 1);
});

test('allows accepting an inquiry and declining an overlapping request', async () => {
  const existing = appointment('existing', '2030-05-20', '09:00', 2, BookingStatus.ACCEPTED);
  const inquiry = { ...appointment('inquiry', '2030-05-20', '09:00', 1), type: BookingType.INQUIRY };
  const decline = appointment('decline', '2030-05-20', '09:00', 1);
  const { service, bookings } = fixture([existing, inquiry, decline]);
  await service.updateStatus('freelancer', 'inquiry', { status: 'accepted' });
  await service.updateStatus('freelancer', 'decline', { status: 'declined' });
  assert.equal(bookings.get('inquiry').status, BookingStatus.ACCEPTED);
  assert.equal(bookings.get('decline').status, BookingStatus.DECLINED);
});

test('completed appointments block overlaps, but another freelancer does not', async () => {
  const completed = appointment('completed', '2030-05-20', '09:00', 1, BookingStatus.COMPLETED);
  const other = {
    ...appointment('other', '2030-05-20', '10:00', 1, BookingStatus.ACCEPTED),
    freelancerId: 'another-freelancer',
  };
  const overlap = appointment('overlap', '2030-05-20', '09:00', 1);
  const available = appointment('available', '2030-05-20', '10:00', 1);
  const { service } = fixture([completed, other, overlap, available]);
  await assert.rejects(service.updateStatus('freelancer', 'overlap', { status: 'accepted' }), {
    status: 409,
  });
  await service.updateStatus('freelancer', 'available', { status: 'accepted' });
});

test('does not allow a freelancer to answer another freelancer’s booking', async () => {
  const { service, bookings, notifications } = fixture([
    appointment('booking', '2030-05-20', '09:00', 1),
  ]);
  await assert.rejects(service.updateStatus('another-freelancer', 'booking', { status: 'accepted' }), {
    status: 403,
  });
  assert.equal(bookings.get('booking').status, BookingStatus.PENDING);
  assert.equal(notifications.length, 0);
});

test('rejects legacy appointments with incomplete scheduling details', async () => {
  const incomplete = { ...appointment('incomplete', '2030-05-20', '09:00', 1), time: null };
  const { service, bookings } = fixture([incomplete]);
  await assert.rejects(service.updateStatus('freelancer', 'incomplete', { status: 'accepted' }), {
    status: 400,
  });
  assert.equal(bookings.get('incomplete').status, BookingStatus.PENDING);
});
