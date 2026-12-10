import {
  PASSWORD, assertError, assertForbidden, assertInvalid, assertOk, call, makeEveryRole, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

let as;
before(async () => {
  await startApi();
  as = await makeEveryRole();
});
after(stopApi);

const reception = () => ({ token: as.receptionist.token });
const patientApp = () => ({ token: as.patient.token });

describe('GET /me', () => {
  test('returns the logged-in staff member', async () => {
    const me = assertOk(await call('GET', '/me', reception()));
    assert.equal(me.role, 'receptionist');
    assert.ok(me.permissions.includes('patients.write'));
    assert.equal(me.passwordHash, undefined);
  });
  test('rejects an unknown parameter', async () => assertInvalid(await call('GET', '/me?x=1', reception())));
  test('refuses a patient', async () => assertForbidden(await call('GET', '/me', patientApp())));
  test('needs a login', async () => assertError(await call('GET', '/me'), 401, 'UNAUTHORIZED'));
});

describe('PATCH /me', () => {
  test('edits name and phone, and ignores other fields', async () => {
    const body = { name: 'Mona Fathy', phone: '01011111111', role: 'admin' };
    const me = assertOk(await call('PATCH', '/me', { ...reception(), body }));
    assert.equal(me.name, 'Mona Fathy');
    assert.equal(me.phone, '01011111111');
    assert.equal(me.role, 'receptionist');
  });
  test('rejects a wrong phone', async () => {
    const error = assertInvalid(await call('PATCH', '/me', { ...reception(), body: { phone: '123' } }));
    assert.ok(error.fields.phone);
  });
  test('refuses a patient', async () => {
    assertForbidden(await call('PATCH', '/me', { ...patientApp(), body: { name: 'x' } }));
  });
});

describe('PATCH /me/password', () => {
  const change = (account, body) => call('PATCH', '/me/password', { token: account.token, body });

  test('rejects a short new password', async () => {
    assertInvalid(await change(as.receptionist, { currentPassword: PASSWORD, newPassword: 'short' }));
  });
  test('rejects a wrong current password', async () => {
    const error = assertInvalid(await change(as.receptionist, { currentPassword: 'nope', newPassword: 'N3wPassword!' }));
    assert.ok(error.fields.currentPassword);
  });
  test('refuses a patient', async () => {
    assertForbidden(await change(as.patient, { currentPassword: PASSWORD, newPassword: 'N3wPassword!' }));
  });
  test('changes the password', async () => {
    assertOk(await change(as.receptionist, { currentPassword: PASSWORD, newPassword: 'N3wPassword!' }));
    const body = { email: as.receptionist.user.email, password: 'N3wPassword!' };
    assertOk(await call('POST', '/auth/login', { body }));
  });
});

describe('POST /auth/logout', () => {
  test('rejects an unknown parameter', async () => {
    assertInvalid(await call('POST', '/auth/logout?x=1', { token: as.doctor.token }));
  });
  test('refuses a patient', async () => assertForbidden(await call('POST', '/auth/logout', patientApp())));
  test('ends the session', async () => {
    assert.equal((await call('POST', '/auth/logout', { token: as.doctor.token })).status, 204);
    assertError(await call('GET', '/me', { token: as.doctor.token }), 401, 'UNAUTHORIZED');
  });
});
