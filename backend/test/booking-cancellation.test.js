const assert = require('node:assert/strict');
const { test } = require('node:test');
const { BookingsService } = require('../src/bookings/bookings.service');
const { Booking, BookingStatus, BookingType } = require('../src/bookings/entities/booking.entity');
const { Payment } = require('../src/payments/entities/payment.entity');

function fixture(overrides = {}) {
  const booking = {
    id: 'booking',
    customerId: 'customer',
    freelancerId: 'freelancer',
    status: BookingStatus.PENDING,
    type: BookingType.INQUIRY,
    customer: { id: 'customer', fullName: 'Customer' },
    freelancer: { id: 'freelancer', fullName: 'Freelancer' },
    ...overrides,
  };
  const notifications = [];
  let refunds = 0;
  const bookingRepository = {
    async findOne() { return { ...booking }; },
    async findOneOrFail() { return { ...booking }; },
    async update(_where, values) { Object.assign(booking, values); },
  };
  const manager = {
    getRepository(entity) {
      if (entity === Booking) return bookingRepository;
      assert.equal(entity, Payment);
      return { async findOne() { return null; } };
    },
  };
  const service = new BookingsService(
    { manager: { transaction: (work) => work(manager) } },
    {},
    { async create(...args) { notifications.push(args); } },
    { async refundIfHeld() { refunds++; return false; } },
    { canUseAccount: () => true },
  );
  return { service, booking, notifications, refundCount: () => refunds };
}

test('cancels a pending or accepted booking once and notifies the freelancer', async () => {
  for (const status of [BookingStatus.PENDING, BookingStatus.ACCEPTED]) {
    const { service, booking, notifications, refundCount } = fixture({ status });
    const result = await service.cancel('customer', 'booking');
    assert.equal(result.status, BookingStatus.CANCELLED);
    assert.equal(booking.status, BookingStatus.CANCELLED);
    assert.equal(refundCount(), 1);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0][0], 'freelancer');
    assert.equal(notifications[0][1], 'booking_cancelled');
    await assert.rejects(service.cancel('customer', 'booking'), { status: 400 });
  }
});

test('rejects unauthorized, closed, and completed-work cancellations without side effects', async () => {
  const unauthorized = fixture();
  await assert.rejects(unauthorized.service.cancel('other', 'booking'), { status: 403 });
  for (const options of [
    { status: BookingStatus.DECLINED },
    { status: BookingStatus.CANCELLED },
    { status: BookingStatus.COMPLETED },
    { status: BookingStatus.ACCEPTED, workCompletedAt: new Date() },
  ]) {
    const state = fixture(options);
    await assert.rejects(state.service.cancel('customer', 'booking'), { status: 400 });
    assert.equal(state.refundCount(), 0);
    assert.equal(state.notifications.length, 0);
  }
  assert.equal(unauthorized.refundCount(), 0);
  assert.equal(unauthorized.notifications.length, 0);
});
