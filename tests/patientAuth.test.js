// Patient-app sign in, above all when a mother and her child share one phone.
import {
  assertError, assertInvalid, assertOk, call, makePatient, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, mock, test } from 'node:test';
import { connectDb } from '../src/config/db.js';
import { AuthToken, Patient } from '../src/models/index.js';

const PHONE = '01077777777';
const PASSWORD = 'F4milyPass!';

let texts; // the SMS messages the server "sent"
before(async () => {
  await startApi();
  mock.method(console, 'log', (line) => {
    if (String(line).startsWith('[sms]')) texts.push(String(line));
  });
});
after(async () => {
  mock.restoreAll();
  await stopApi();
});
beforeEach(async () => {
  texts = [];
  await resetDb();
});

const post = (path, body) => call('POST', `/patient/auth${path}`, { body });
const lastCode = () => texts.at(-1).match(/\d{6}$/)[0];
const profile = async (token) => assertOk(await call('GET', '/patient/me', { token }));

async function family() {
  const mother = await makePatient({ phone: PHONE, fullName: 'Mona Adel', createdAt: minutesAgo(10) });
  const child = await makePatient({ phone: PHONE, fullName: 'Youssef Hany' });
  return { mother, child };
}

// Start and verify: what the app does before the user picks.
async function verified() {
  assertOk(await post('/activate/start', { phone: PHONE }));
  return assertOk(await post('/activate/verify', { phone: PHONE, otp: lastCode() }));
}

async function activate(patient, password = PASSWORD) {
  const { activationToken } = await verified();
  return assertOk(await post('/activate/complete', { activationToken, password, patientId: patient.id }));
}

const login = (extra = {}) => post('/login', { phone: PHONE, password: PASSWORD, ...extra });

describe('one patient on a phone', () => {
  test('activates and logs in without picking, as before', async () => {
    const patient = await makePatient({ phone: PHONE });
    const { activationToken, patients } = await verified();
    assert.deepEqual(patients, [{ id: patient.id, fullName: patient.fullName }]);
    const session = assertOk(await post('/activate/complete', { activationToken, password: PASSWORD }));
    assert.equal(session.patient.id, patient.id);

    const again = assertOk(await login());
    assert.equal(again.patient.id, patient.id);
    assert.equal(again.patients, undefined);
    assert.equal((await profile(again.token)).id, patient.id);
  });

  test('refuses an unknown phone and an active account', async () => {
    assertError(await post('/activate/start', { phone: PHONE }), 404, 'NOT_FOUND');
    await activate(await makePatient({ phone: PHONE }));
    assertError(await post('/activate/start', { phone: PHONE }), 409, 'CONFLICT');
  });

  test('rejects a wrong code and wrong fields', async () => {
    await makePatient({ phone: PHONE });
    assertOk(await post('/activate/start', { phone: PHONE }));
    const wrong = lastCode() === '000000' ? '000001' : '000000';
    assertInvalid(await post('/activate/verify', { phone: PHONE, otp: wrong }));
    assertInvalid(await post('/activate/complete', { activationToken: 'nope', password: PASSWORD }));
    assertInvalid(await post('/login', { phone: PHONE }));
    assertInvalid(await login({ patientId: 5 }));
  });
});

describe('a shared phone', () => {
  test('lists the patients after the code and opens the picked one', async () => {
    const { mother, child } = await family();
    const { activationToken, patients } = await verified();
    assert.deepEqual(patients, [
      { id: mother.id, fullName: 'Mona Adel' },
      { id: child.id, fullName: 'Youssef Hany' },
    ]);

    const session = assertOk(
      await post('/activate/complete', { activationToken, password: PASSWORD, patientId: child.id }),
    );
    assert.equal(session.patient.id, child.id);
    assert.equal((await profile(session.token)).fullName, 'Youssef Hany');
    assert.equal((await Patient.findById(mother.id)).appActivated, false);
  });

  test('needs a pick, and lets the user try again', async () => {
    const { child } = await family();
    const stranger = await makePatient();
    const { activationToken } = await verified();
    const complete = (patientId) => post('/activate/complete', { activationToken, password: PASSWORD, patientId });

    assert.equal(assertInvalid(await complete(undefined)).fields.patientId, 'required');
    assert.ok(assertInvalid(await complete(stranger.id)).fields.patientId);
    assert.equal((await Patient.findById(stranger.id)).appActivated, false);
    assertOk(await complete(child.id));
    assertInvalid(await complete(child.id)); // the token works once
  });

  test('stays tied to the phone that got the code', async () => {
    const { mother, child } = await family();
    const { activationToken } = await verified();
    await Patient.updateOne({ _id: mother._id }, { phone: '01066666666' });
    assertInvalid(await post('/activate/complete', { activationToken, password: PASSWORD, patientId: mother.id }));
    assertOk(await post('/activate/complete', { activationToken, password: PASSWORD, patientId: child.id }));
  });

  test('asks which patient to open at login', async () => {
    const { mother, child } = await family();
    await activate(child);
    assert.equal(assertOk(await login()).patient.id, child.id); // only one is active so far
    await activate(mother);

    const choice = assertOk(await login());
    assert.equal(choice.token, undefined);
    assert.equal(choice.patient, undefined);
    assert.deepEqual(choice.patients.map((p) => p.id), [mother.id, child.id]);

    for (const patient of [mother, child]) {
      const session = assertOk(await login({ patientId: patient.id }));
      assert.equal((await profile(session.token)).id, patient.id);
    }
  });

  test('refuses a wrong password or a patient of another phone', async () => {
    const { child } = await family();
    await activate(child);
    const stranger = await makePatient({ appActivated: true });
    assertError(await login({ password: 'wrong-password' }), 401, 'UNAUTHORIZED');
    assertError(await login({ patientId: stranger.id }), 401, 'UNAUTHORIZED');
  });

  test('keeps each file apart', async () => {
    const { mother, child } = await family();
    await activate(child);
    await activate(mother);
    const { token } = assertOk(await login({ patientId: child.id }));
    assert.equal((await profile(token)).id, child.id);
    assert.deepEqual(assertOk(await call('GET', '/patient/visits', { token })), []);
  });

  // A password change logs out older sessions. JWT times are in whole seconds.
  const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));

  test('uses the newest password for everybody on the phone', async () => {
    const { mother, child } = await family();
    const first = await activate(child, 'FirstPass123!');
    await nextSecond();
    await activate(mother);
    assertError(await call('GET', '/patient/me', { token: first.token }), 401, 'UNAUTHORIZED');
    assertError(await login({ password: 'FirstPass123!' }), 401, 'UNAUTHORIZED');
    assert.equal(assertOk(await login()).patients.length, 2);
  });

  test('resets the password for everybody on the phone', async () => {
    const { mother, child } = await family();
    await activate(child);
    await activate(mother);
    assertOk(await post('/forgot-password', { phone: PHONE }));
    assertOk(await post('/reset-password', { phone: PHONE, otp: lastCode(), newPassword: 'N3wPassword!' }));
    assertError(await login(), 401, 'UNAUTHORIZED');
    assert.equal(assertOk(await login({ password: 'N3wPassword!' })).patients.length, 2);
  });

  test('changes the password for everybody on the phone', async () => {
    const { mother, child } = await family();
    await activate(child);
    await activate(mother);
    const { token } = assertOk(await login({ patientId: child.id }));
    const body = { currentPassword: PASSWORD, newPassword: 'N3wPassword!' };
    assertOk(await call('PATCH', '/patient/me/password', { token, body }));
    assert.equal(assertOk(await login({ password: 'N3wPassword!' })).patients.length, 2);
  });

  test('opens only the patient whose password was typed', async () => {
    // Reception moved an active account to this number, so the passwords differ.
    const { child } = await family();
    await activate(child);
    const moved = await makePatient({ phone: '01066666666' });
    assertOk(await post('/activate/start', { phone: moved.phone }));
    const { activationToken } = assertOk(await post('/activate/verify', { phone: moved.phone, otp: lastCode() }));
    assertOk(await post('/activate/complete', { activationToken, password: 'MovedPass123!' }));
    await Patient.updateOne({ _id: moved._id }, { phone: PHONE });

    assert.equal(assertOk(await login()).patient.id, child.id);
    assert.equal(assertOk(await login({ password: 'MovedPass123!' })).patient.id, moved.id);
    assertError(await login({ patientId: moved.id }), 401, 'UNAUTHORIZED');
  });
});

test('an old database loses the one-account-per-phone rule on start', async () => {
  await AuthToken.deleteMany({});
  const name = 'one_app_account_per_phone';
  await Patient.collection.createIndex(
    { phone: 1 },
    { name, unique: true, partialFilterExpression: { appActivated: true } },
  );
  await connectDb();
  assert.ok(!(await Patient.collection.indexes()).some((index) => index.name === name));
});
