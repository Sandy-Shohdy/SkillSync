const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ValidationPipe } = require('@nestjs/common');
const { PayBookingDto } = require('../src/payments/dto/pay-booking.dto');
const { MockPaymentProvider } = require('../src/payments/payment-provider');

test('checkout accepts a test result, not card details', async () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const metadata = { type: 'body', metatype: PayBookingDto };
  await pipe.transform({ outcome: 'success' }, metadata);
  await assert.rejects(pipe.transform({ outcome: 'live' }, metadata), { status: 400 });
  await assert.rejects(
    pipe.transform({ outcome: 'success', cardNumber: '4242424242424242', cvc: '123' }, metadata),
    { status: 400 },
  );
});

test('checkout can simulate declines without creating a payment reference', () => {
  const provider = new MockPaymentProvider();
  assert.throws(() => provider.simulateCharge('declined'), { status: 402 });
  assert.throws(() => provider.simulateCharge('insufficient_funds'), { status: 402 });
});
