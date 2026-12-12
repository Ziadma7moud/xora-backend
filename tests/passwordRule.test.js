// The one password rule: 8 characters, uppercase, lowercase, number and symbol.
import { PASSWORD, assertInvalid, assertOk, call, makeEveryRole, makeStaff, resetDb, startApi, stopApi } from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { hashPassword } from '../src/utils/password.js';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const WEAK = {
  'seven characters': 'Ab1!xyz',
  'no uppercase letter': 'abcdef1!',
  'no lowercase letter': 'ABCDEF1!',
  'no number': 'Abcdefg!',
  'no symbol': 'Abcdefg1',
  'only a space as a symbol': 'Abcdef1 ',
};

// Every endpoint that sets a password, and the field that carries the new one.
const setters = () => [
  ['POST', '/auth/accept-invite', 'password', { inviteToken: 'x' }],
  ['POST', '/auth/reset-password', 'newPassword', { resetToken: 'x' }],
  ['PATCH', '/me/password', 'newPassword', { currentPassword: PASSWORD }, as.doctor.token],
  ['POST', '/patient/auth/activate/complete', 'password', { activationToken: 'x' }],
  ['POST', '/patient/auth/reset-password', 'newPassword', { phone: '01099999999', otp: '123456' }],
  ['PATCH', '/patient/me/password', 'newPassword', { currentPassword: PASSWORD }, as.patient.token],
];

describe('password rule', () => {
  test('refuses a weak password everywhere a password is set', async () => {
    for (const [method, path, field, rest, token] of setters()) {
      for (const [why, password] of Object.entries(WEAK)) {
        const error = assertInvalid(await call(method, path, { token, body: { ...rest, [field]: password } }));
        assert.deepEqual(error.fields, { [field]: 'is too weak' }, `${path}: ${why}`);
        assert.match(error.message, /uppercase letter, a lowercase letter, a number and a symbol/);
      }
    }
  });

  test('lets a password that follows the rule through', async () => {
    for (const [method, path, field, rest, token] of setters()) {
      const res = await call(method, path, { token, body: { ...rest, [field]: 'Abcdef1!' } });
      // The made-up links and codes are still refused, but not because of the password.
      assert.equal(res.body.error?.fields?.[field], undefined, path);
    }
  });

  test('does not apply to signing in with an older password', async () => {
    const { user } = await makeStaff('doctor', { passwordHash: await hashPassword('oldpassword') });
    assertOk(await call('POST', '/auth/login', { body: { email: user.email, password: 'oldpassword' } }));
  });
});
