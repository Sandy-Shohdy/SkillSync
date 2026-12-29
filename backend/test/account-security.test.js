const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const bcrypt = require('bcrypt');
const { ValidationPipe } = require('@nestjs/common');
const { JwtService } = require('@nestjs/jwt');
const { AuthService } = require('../src/auth/auth.service');
const { SignupDto } = require('../src/auth/dto/signup.dto');
const { jwtOptions } = require('../src/auth/jwt-config.module');

const signup = {
  email: 'customer@example.test',
  fullName: 'Test Customer',
  role: 'customer',
  password: 'a sample passphrase',
};

test('requires a JWT secret and rejects expired or legacy sessions', async () => {
  assert.throws(() => jwtOptions(undefined), /JWT_SECRET/);
  assert.throws(() => jwtOptions('change-me'), /JWT_SECRET/);

  const secret = randomBytes(32).toString('hex');
  const jwt = new JwtService(jwtOptions(secret));
  const user = { id: 'demo', email: signup.email, role: signup.role, passwordHash: await bcrypt.hash(signup.password, 10) };
  const auth = new AuthService({ findOne: async () => user }, jwt);
  const response = await auth.login(signup);
  assert.equal(response.user.passwordHash, undefined);
  const verified = await jwt.verifyAsync(response.accessToken);
  assert.equal(verified.sub, user.id);
  assert.equal(verified.exp - verified.iat, 30 * 60);
  assert.equal(response.expiresAt, verified.exp * 1000);
  await assert.rejects(jwt.verifyAsync(response.accessToken, { clockTimestamp: verified.exp }), {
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
    findOne: async () => ({ passwordHash: await bcrypt.hash(signup.password, 10) }),
  }, {});
  const unknown = new AuthService({ findOne: async () => null }, {});
  const error = { status: 401, message: 'Invalid email or password' };
  await assert.rejects(known.login({ ...signup, password: 'wrong password' }), error);
  await assert.rejects(unknown.login({ ...signup, password: 'skillsync-dummy-password' }), error);
});
