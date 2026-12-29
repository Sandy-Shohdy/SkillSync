const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { test } = require('node:test');
const bcrypt = require('bcrypt');
const { Module, ValidationPipe } = require('@nestjs/common');
const { ConfigModule } = require('@nestjs/config');
const { NestFactory } = require('@nestjs/core');
const { TypeOrmModule } = require('@nestjs/typeorm');
const { DataSource } = require('typeorm');
const { AuthModule } = require('../src/auth/auth.module');
const { AuthMailService } = require('../src/auth/auth-mail.service');
const { AuthToken } = require('../src/auth/auth-token.entity');
const { AuthRateLimit } = require('../src/auth/auth-rate-limit.entity');
const { BookingsModule } = require('../src/bookings/bookings.module');
const { Booking } = require('../src/bookings/entities/booking.entity');
const { Notification } = require('../src/notifications/entities/notification.entity');
const { Payment } = require('../src/payments/entities/payment.entity');
const { User } = require('../src/users/entities/user.entity');

const customer = { email: 'customer@example.test', fullName: 'Pilot Customer', role: 'customer', password: 'a sample passphrase' };
const freelancer = { ...customer, email: 'freelancer@example.test', fullName: 'Pilot Freelancer', role: 'freelancer', pricePerHour: 350 };
const legacy = { ...customer, email: 'Legacy@example.test' };
const outsider = { ...customer, email: 'outside@example.test' };

test('invite-only pilot on two API instances with the deployment schema', {
  skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set',
}, async (t) => {
  const schema = `pilot_test_${randomUUID().replace(/-/g, '')}`;
  const base = {
    type: 'postgres', url: process.env.TEST_DATABASE_URL,
    installExtensions: false, uuidExtension: 'pgcrypto',
  };
  const admin = await new DataSource(base).initialize();
  t.after(async () => {
    try { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
    finally { await admin.destroy(); }
  });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const database = {
    ...base, schema, extra: { options: `-c search_path=${schema},public` },
    entities: [User, Booking, Payment, Notification],
  };
  const setup = await new DataSource(database).initialize();
  try {
    await setup.synchronize();
    await setup.query('ALTER TABLE users DROP COLUMN "emailVerifiedAt", DROP COLUMN "sessionVersion"');
    await setup.query('INSERT INTO users (email, "fullName", "passwordHash", role) VALUES ($1, $2, $3, $4)', [
      legacy.email, legacy.fullName, await bcrypt.hash(legacy.password, 10), legacy.role,
    ]);
    await setup.query(await readFile(join(__dirname, '../sql/001-account-pilot.sql'), 'utf8'));
    const [existing] = await setup.query('SELECT "emailVerifiedAt", "sessionVersion" FROM users');
    assert.deepEqual(existing, { emailVerifiedAt: null, sessionVersion: 0 });
  } finally {
    await setup.destroy();
  }

  const delivered = [];
  const config = {
    JWT_SECRET: randomBytes(32).toString('hex'),
    PILOT_ONLY: 'true',
    PILOT_INVITED_EMAILS: [customer.email, freelancer.email, legacy.email].join(','),
    AUTH_WEB_ORIGIN: 'https://skillsync.example.test',
    AUTH_EMAIL_FROM: 'testing@example.test',
    RESEND_API_KEY: `placeholder-${randomUUID()}`,
  };

  async function start() {
    class TestModule {}
    Module({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, skipProcessEnv: true, load: [() => config] }),
        TypeOrmModule.forRoot({ ...database, entities: [...database.entities, AuthRateLimit, AuthToken] }),
        AuthModule,
        BookingsModule,
      ],
    })(TestModule);
    const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
    app.get(AuthMailService).send = async (purpose, email, token) => delivered.push({ purpose, email, token });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    return app;
  }

  const first = await start();
  let second;
  try {
    second = await start();
    async function request(app, path, { method = 'POST', body, token, headers } = {}) {
      const response = await fetch(`${await app.getUrl()}${path}`, {
        method,
        headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          ...(token && { Authorization: `Bearer ${token}` }),
          ...headers,
        },
        body: body && JSON.stringify(body),
      });
      return { status: response.status, headers: response.headers, body: response.status === 204 ? undefined : await response.json() };
    }

    await t.test('caps concurrent requests across instances and returns Retry-After until expiry', async () => {
      const requests = Array.from({ length: 14 }, (_, index) => request(index % 2 ? first : second, '/auth/login', {
        body: { email: index % 2 ? outsider.email : outsider.email.toUpperCase(), password: outsider.password },
        headers: { 'x-forWARDED-for': `192.0.2.${index + 1}` },
      }));
      const results = await Promise.all(requests);
      assert.equal(results.filter(({ status }) => status === 401).length, 10);
      const denied = results.filter(({ status }) => status === 429);
      assert.equal(denied.length, 4);
      for (const { headers } of denied) {
        assert.ok(Number(headers.get('retry-after')) > 0 && Number(headers.get('retry-after')) <= 900);
        assert.equal(headers.get('cache-control'), 'no-store');
      }

      const ds = first.get(DataSource);
      await ds.query(`UPDATE auth_rate_limits SET "expiresAt" = now() - interval '1 second'`);
      assert.equal((await request(second, '/auth/login', { body: { email: outsider.email, password: outsider.password } })).status, 401);
    });

    let customerSession;
    let freelancerSession;
    await t.test('only invited mailbox owners can register and browse the private directory', async () => {
      const options = await request(first, '/auth/options', { method: 'GET' });
      assert.deepEqual(options.body, { emailLinks: true, pilotOnly: true });
      const noInvite = request(first, '/auth/signup-link', { body: { email: outsider.email } });
      const invited = request(second, '/auth/signup-link', { body: { email: customer.email.toUpperCase() } });
      const inviteFreelancer = request(first, '/auth/signup-link', { body: { email: freelancer.email } });
      const [ignored, received] = await Promise.all([noInvite, invited, inviteFreelancer]);
      assert.equal(ignored.status, 202);
      assert.deepEqual(ignored.body, received.body);
      assert.equal(delivered.some(({ email }) => email === outsider.email), false);
      const signupToken = delivered.find(({ email }) => email === customer.email).token;
      const freelancerToken = delivered.find(({ email }) => email === freelancer.email).token;

      assert.equal((await request(first, '/auth/signup', { body: outsider })).status, 403);
      assert.equal((await request(first, '/auth/signup', { body: customer })).status, 400);
      assert.equal((await request(first, '/auth/signup', { body: { ...freelancer, verificationToken: signupToken } })).status, 400);
      const signup = { ...customer, verificationToken: signupToken };
      const results = await Promise.all([
        request(first, '/auth/signup', { body: signup }), request(second, '/auth/signup', { body: signup }),
      ]);
      const winners = results.filter(({ status }) => status === 201);
      assert.equal(winners.length, 1);
      ({ body: customerSession } = winners[0]);
      assert.ok(customerSession.user.emailVerifiedAt);
      assert.equal(customerSession.user.sessionVersion, undefined);
      const seller = await request(first, '/auth/signup', { body: { ...freelancer, verificationToken: freelancerToken } });
      assert.equal(seller.status, 201);
      freelancerSession = seller.body;
      assert.equal((await request(first, '/freelancers', { method: 'GET' })).status, 401);
      const directory = await request(second, '/freelancers', { method: 'GET', token: customerSession.accessToken });
      assert.deepEqual(directory.body.map(({ id }) => id), [freelancerSession.user.id]);
    });

    await t.test('takes a pilot booking through decline, simulated payment and cancellation', async () => {
      const token = customerSession.accessToken;
      const booked = await request(first, '/bookings', { token, body: {
        freelancerId: freelancerSession.user.id, type: 'appointment', date: '2099-01-02', time: '10:00', hours: 2,
      } });
      assert.equal(booked.status, 201);
      const id = booked.body.id;
      assert.ok(id);
      const accepted = await request(second, `/bookings/${id}/status`, {
        method: 'PATCH', token: freelancerSession.accessToken, body: { status: 'accepted' },
      });
      assert.equal(accepted.body.status, 'accepted');
      const payment = `/payments/bookings/${id}/pay`;
      assert.equal((await request(first, payment, { token, body: { outcome: 'declined' } })).status, 402);
      assert.equal((await request(second, payment, { token, body: { outcome: 'success' } })).status, 201);
      const cancelled = await request(first, `/bookings/${id}/cancel`, { method: 'PATCH', token });
      assert.equal(cancelled.body.status, 'cancelled');
      assert.equal(cancelled.body.payment.status, 'refunded');
    });

    await t.test('recovers accounts once, rejects expired links, and revokes existing sessions', async () => {
      const oldPassword = { email: customer.email, password: customer.password };
      const legacyLogin = { email: legacy.email.toLowerCase(), password: legacy.password };
      assert.equal((await request(first, '/auth/login', { body: legacyLogin })).status, 403);
      const requestReset = (app, email) => request(app, '/auth/password-reset-link', { body: { email } });
      const [unknown, known] = await Promise.all([
        requestReset(first, outsider.email), requestReset(second, customer.email),
        requestReset(first, customer.email), requestReset(second, legacyLogin.email),
      ]);
      assert.equal(known.status, 202);
      assert.deepEqual(unknown.body, known.body);
      assert.equal(delivered.some(({ email }) => email === outsider.email), false);
      const [firstLink, secondLink] = delivered.filter(({ email, purpose }) => email === customer.email && purpose === 'reset');
      const password = 'a changed sample passphrase';
      const reset = (app, token) => request(app, '/auth/reset-password', { body: { token, password } });
      const results = await Promise.all([reset(first, firstLink.token), reset(second, secondLink.token)]);
      assert.deepEqual(results.map(({ status }) => status).sort(), [204, 400]);
      assert.equal((await reset(second, firstLink.token)).status, 400);
      assert.equal((await reset(first, secondLink.token)).status, 400);
      assert.equal((await request(second, '/users/me', { method: 'GET', token: customerSession.accessToken })).status, 401);
      assert.equal((await request(first, '/auth/login', { body: oldPassword })).status, 401);
      const renewed = await request(first, '/auth/login', { body: { ...oldPassword, password } });
      assert.equal(renewed.status, 201);
      assert.equal((await request(second, '/users/me', { method: 'GET', token: renewed.body.accessToken })).status, 200);

      const legacyLink = delivered.find(({ email, purpose }) => email === legacyLogin.email && purpose === 'reset');
      assert.equal((await reset(first, legacyLink.token)).status, 204);
      const recovered = await request(second, '/auth/login', { body: { ...legacyLogin, password } });
      assert.equal(recovered.status, 201);
      assert.ok(recovered.body.user.emailVerifiedAt);
      await requestReset(first, customer.email);
      const expired = delivered.at(-1);
      await first.get(DataSource).query(`UPDATE auth_tokens SET "expiresAt" = now() - interval '1 second'`);
      assert.equal((await reset(first, expired.token)).status, 400);
    });
  } finally {
    await Promise.all([first.close(), second?.close()]);
  }
});
