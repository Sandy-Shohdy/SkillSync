const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const bcrypt = require('bcrypt');
const { ValidationPipe } = require('@nestjs/common');
const { JwtService } = require('@nestjs/jwt');
const { ConfigService } = require('@nestjs/config');
const { AuthService } = require('../src/auth/auth.service');
const { AuthMailService } = require('../src/auth/auth-mail.service');
const { AccountPolicy } = require('../src/auth/account-policy');
const { SignupDto } = require('../src/auth/dto/signup.dto');
const { jwtOptions } = require('../src/auth/jwt-config.module');

const signup = {
  email: 'customer@example.test',
  fullName: 'Test Customer',
  role: 'customer',
  password: 'a sample passphrase',
};

test('requires a JWT secret, accepts sessions for two days, and rejects legacy sessions', async () => {
  assert.throws(() => jwtOptions(undefined), /JWT_SECRET/);
  assert.throws(() => jwtOptions('change-me'), /JWT_SECRET/);

  const secret = randomBytes(32).toString('hex');
  const jwt = new JwtService(jwtOptions(secret));
  const user = { id: 'demo', email: signup.email, role: signup.role, passwordHash: await bcrypt.hash(signup.password, 10) };
  const auth = new AuthService({ find: async () => [user] }, jwt, null, null, { allows: () => true });
  const response = await auth.login(signup);
  assert.equal(response.user.passwordHash, undefined);
  const verified = await jwt.verifyAsync(response.accessToken);
  assert.equal(verified.sub, user.id);
  const expiresAt = verified.iat + 2 * 24 * 60 * 60;
  assert.equal(verified.exp, expiresAt);
  assert.equal(response.expiresAt, expiresAt * 1000);
  await jwt.verifyAsync(response.accessToken, { clockTimestamp: expiresAt - 1 });
  await assert.rejects(jwt.verifyAsync(response.accessToken, { clockTimestamp: expiresAt }), {
    name: 'TokenExpiredError',
  });
  const oldToken = new JwtService({ secret }).sign({ sub: user.id }, { expiresIn: '7d' });
  await assert.rejects(jwt.verifyAsync(oldToken), { name: 'JsonWebTokenError' });
});

test('signup rejects short and overlong passwords before database writes', async () => {
  await assert.rejects(
    new ValidationPipe().transform({ ...signup, password: 'short password' }, {
      type: 'body', metatype: SignupDto,
    }),
    { status: 400 },
  );
  const auth = new AuthService({}, {});
  await assert.rejects(auth.signup({ ...signup, password: 'å'.repeat(37) }), { status: 400 });
});

test('wrong passwords and unknown accounts return the same sign-in error', async () => {
  const known = new AuthService({
    find: async () => [{ passwordHash: await bcrypt.hash(signup.password, 10) }],
  }, {});
  const unknown = new AuthService({ find: async () => [] }, {});
  const error = { status: 401, message: 'Invalid email or password' };
  await assert.rejects(known.login({ ...signup, password: 'wrong password' }), error);
  await assert.rejects(unknown.login({ ...signup, password: 'skillsync-dummy-password' }), error);
});

test('a staging pilot with no invitations stays closed without a mail provider', async () => {
  const config = new ConfigService({ PILOT_ONLY: 'true' });
  const policy = new AccountPolicy(config);
  const mail = new AuthMailService(config, policy);
  const auth = new AuthService({
    find: async () => [{ email: signup.email, emailVerifiedAt: new Date(), passwordHash: await bcrypt.hash(signup.password, 10) }],
  }, {}, {}, mail, policy);

  assert.deepEqual(auth.options(), { emailLinks: false, pilotOnly: true });
  assert.equal(policy.canUseAccount({ email: signup.email, emailVerifiedAt: new Date() }), false);
  await assert.rejects(auth.signup(signup), { status: 403 });
  await assert.rejects(auth.login(signup), { status: 401 });
  await assert.rejects(auth.requestLink('signup', signup.email), { status: 503 });
});

test('requires email setup in pilot mode and uses the configured frontend origin for account links', async (t) => {
  const config = new ConfigService({
    RESEND_API_KEY: `placeholder-${randomBytes(8).toString('hex')}`,
    AUTH_EMAIL_FROM: 'testing@example.test',
    AUTH_WEB_ORIGIN: 'https://skillsync.example.test',
    PILOT_INVITED_EMAILS: signup.email,
  });
  const policy = new AccountPolicy(config);
  assert.throws(() => new AuthMailService(new ConfigService(), policy), /required for the pilot/);
  const mail = new AuthMailService(config, policy);
  const token = randomBytes(32).toString('base64url');
  const send = t.mock.method(globalThis, 'fetch', async (endpoint, request) => {
    assert.equal(endpoint, 'https://api.resend.com/emails');
    assert.equal(request.redirect, 'error');
    const sent = JSON.parse(request.body);
    assert.deepEqual(sent.to, [signup.email]);
    const url = new URL(sent.text.split('\n')[1]);
    assert.equal(url.origin, 'https://skillsync.example.test');
    assert.equal(url.pathname, '/signup');
    assert.equal(url.search, '');
    assert.equal(new URLSearchParams(url.hash.slice(1)).get('token'), token);
    return Response.json({ id: 'fake-message' });
  });
  await mail.send('signup', signup.email, token);
  assert.equal(send.mock.callCount(), 1);
});
