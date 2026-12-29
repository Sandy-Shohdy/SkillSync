const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ValidationPipe } = require('@nestjs/common');
const { CreateBookingDto } = require('../src/bookings/dto/create-booking.dto');

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const metadata = { type: 'body', metatype: CreateBookingDto };
const freelancerId = 'c0a80123-4567-489a-9bcd-123456789abc';
const appointment = {
  freelancerId,
  date: '2030-05-20',
  time: '09:00',
  hours: 2,
};

test('accepts a complete appointment and a callback without appointment details', async () => {
  await pipe.transform(appointment, metadata);
  await pipe.transform({ ...appointment, type: 'appointment' }, metadata);
  await pipe.transform({ freelancerId, type: 'inquiry', phone: '123456789' }, metadata);
});

test('rejects missing or null appointment details', async () => {
  for (const field of ['date', 'time', 'hours']) {
    const missing = { ...appointment };
    delete missing[field];
    await assert.rejects(pipe.transform(missing, metadata), { status: 400 });
    await assert.rejects(pipe.transform({ ...appointment, [field]: null }, metadata), {
      status: 400,
    });
  }
});

test('rejects malformed or impossible appointment dates and times', async () => {
  for (const date of ['2030-02-30', '2030-05-20T09:00:00Z', 'not-a-date']) {
    await assert.rejects(pipe.transform({ ...appointment, date }, metadata), {
      status: 400,
    });
  }
  for (const time of ['', '24:00', '9:00']) {
    await assert.rejects(pipe.transform({ ...appointment, time }, metadata), {
      status: 400,
    });
  }
});

test('still validates appointment details supplied with callback requests', async () => {
  await assert.rejects(
    pipe.transform({ freelancerId, type: 'inquiry', time: '25:00' }, metadata),
    { status: 400 },
  );
});
