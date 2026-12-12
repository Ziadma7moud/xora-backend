import {
  assertError, assertForbidden, assertInvalid, assertOk, call, makeEveryRole, makePatient, makeVisit,
  minutesAgo, patientInput, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ActivityLog, Patient } from '../src/models/index.js';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const reception = (body) => ({ token: as.receptionist.token, body });
const by = (role, body) => ({ token: as[role].token, body });

describe('POST /patients', () => {
  const register = (body, who = 'receptionist') => call('POST', '/patients', by(who, body));

  test('registers a patient with an inactive app account', async () => {
    const input = patientInput({ allergies: 'Penicillin' });
    const patient = assertOk(await register(input), 201);
    assert.match(patient.patientCode, /^PT-\d{6}$/);
    assert.equal(patient.nationalId, input.nationalId);
    assert.equal(patient.appActivated, false);
    assert.equal(patient.hasOpenVisit, false);
    assert.equal(patient.isIncomplete, true);
  });

  test('accepts a phone that another patient already uses', async () => {
    assertOk(await register(patientInput({ phone: '01055555555' })), 201);
    assertOk(await register(patientInput({ phone: '01055555555' })), 201);
    // Even when that phone already has an active app account.
    assertOk(await register(patientInput({ phone: as.patient.patient.phone })), 201);
  });

  test('ignores fields a client may not set', async () => {
    const patient = assertOk(await register({ ...patientInput(), appActivated: true, patientCode: 'PT-999999' }), 201);
    assert.equal(patient.appActivated, false);
    assert.notEqual(patient.patientCode, 'PT-999999');
  });

  test('answers 409 with existingPatientId for a known national ID', async () => {
    const existing = await makePatient();
    const error = assertError(await register(patientInput({ nationalId: existing.nationalId })), 409, 'CONFLICT');
    assert.equal(error.existingPatientId, existing.id);
  });

  test('creates one file when the same person is registered twice at once', async () => {
    const input = patientInput();
    const results = await Promise.all([register(input), register(input)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await Patient.countDocuments({ nationalId: input.nationalId }), 1);
  });

  test('rejects missing and wrong fields', async () => {
    const { nationalId, ...withoutId } = patientInput();
    assert.equal(assertInvalid(await register(withoutId)).fields.nationalId, 'required');
    assertInvalid(await register(patientInput({ nationalId: '123' })));
    assertInvalid(await register(patientInput({ phone: '0123' })));
    assertInvalid(await register(patientInput({ gender: 'other' })));
    assertInvalid(await register(patientInput({ fullName: '   ' })));
    assertInvalid(await register(patientInput({ dateOfBirth: '2999-01-01' })));
  });

  test('refuses every other role', async () => {
    for (const role of ['doctor', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await register(patientInput(), role));
    }
  });
});

describe('GET /patients', () => {
  const search = (query, who = 'receptionist') => call('GET', `/patients${query}`, by(who));

  test('searches by name, national ID, phone and patient code', async () => {
    const mona = await makePatient({ fullName: 'Mona Adel', phone: '01077777777', nationalId: '29001011111111' });
    for (const text of ['mona', '29001011111111', '01077777777', mona.patientCode]) {
      const found = assertOk(await search(`?search=${text}`));
      assert.deepEqual(found.map((p) => p.id), [mona.id], text);
    }
  });

  test('lists newest first with paging, and shows open visits', async () => {
    const patient = await makePatient({ createdAt: new Date(Date.now() + 1000) });
    await makeVisit(patient, as.receptionist.user);
    const res = await search('?limit=1');
    const [first] = assertOk(res);
    assert.equal(first.id, patient.id);
    assert.equal(first.hasOpenVisit, true);
    assert.equal(first.nationalId, undefined);
    assert.deepEqual(res.body.meta, { page: 1, limit: 1, total: 2 });
  });

  test('treats the search text as plain text', async () => {
    assert.deepEqual(assertOk(await search('?search=.%2A')), []);
  });
  test('rejects page 0', async () => assertInvalid(await search('?page=0')));
  test('allows doctors', async () => assertOk(await search('', 'doctor')));
  test('refuses other roles', async () => {
    for (const role of ['radiographer', 'admin', 'patient']) assertForbidden(await search('', role));
  });
});

describe('GET /patients/{id}', () => {
  const get = (id, who = 'receptionist', query = '') => call('GET', `/patients/${id}${query}`, by(who));

  test('gives reception and doctors the full file', async () => {
    const patient = await makePatient();
    for (const role of ['receptionist', 'doctor']) {
      const file = assertOk(await get(patient.id, role));
      assert.equal(file.nationalId, patient.nationalId);
      assert.equal(file.emergencyContact.name, 'Hany Adel');
    }
  });

  test('gives radiographers the limited fields only', async () => {
    const patient = await makePatient({ allergies: 'Penicillin' });
    const file = assertOk(await get(patient.id, 'radiographer'));
    assert.deepEqual(Object.keys(file).sort(), ['age', 'dateOfBirth', 'fullName', 'gender', 'id', 'patientCode']);
  });

  test('answers 404 for an unknown patient', async () => {
    assertError(await get('6660a2c1f1e2a3b4c5d6e7f8'), 404, 'NOT_FOUND');
    assertError(await get('abc'), 404, 'NOT_FOUND');
  });
  test('rejects an unknown parameter', async () => assertInvalid(await get('abc', 'receptionist', '?x=1')));
  test('refuses admins and patients', async () => {
    for (const role of ['admin', 'patient']) assertForbidden(await get(as.patient.patient.id, role));
  });
});

describe('PATCH /patients/{id}', () => {
  const edit = (id, body, who = 'receptionist') => call('PATCH', `/patients/${id}`, by(who, body));

  test('edits the file', async () => {
    const patient = await makePatient();
    const body = { fullName: 'New Name', allergies: 'None', medicalConditions: 'Asthma' };
    const updated = assertOk(await edit(patient.id, body));
    assert.equal(updated.fullName, 'New Name');
    assert.equal(updated.isIncomplete, false);
    assert.equal(updated.phone, patient.phone);
  });

  test('never changes the national ID', async () => {
    const patient = await makePatient();
    const error = assertInvalid(await edit(patient.id, { nationalId: '11111111111111' }));
    assert.ok(error.fields.nationalId);
    assert.equal((await Patient.findById(patient.id)).nationalId, patient.nationalId);
    assertOk(await edit(patient.id, { nationalId: patient.nationalId }));
  });

  test('allows a shared phone, also between two active app accounts', async () => {
    const inactive = await makePatient();
    assertOk(await edit(inactive.id, { phone: as.patient.patient.phone }));
    const active = await makePatient({ appActivated: true });
    assertOk(await edit(active.id, { phone: as.patient.patient.phone }));
  });

  test('rejects wrong fields', async () => {
    const patient = await makePatient();
    assertInvalid(await edit(patient.id, { phone: '12' }));
    assertInvalid(await edit(patient.id, { emergencyContact: { name: 'No phone' } }));
    assertInvalid(await edit(patient.id, { fullName: '' }));
  });

  test('answers 404 for an unknown patient', async () => {
    assertError(await edit('6660a2c1f1e2a3b4c5d6e7f8', { fullName: 'x' }), 404, 'NOT_FOUND');
  });
  test('refuses every other role', async () => {
    for (const role of ['doctor', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await edit(as.patient.patient.id, { fullName: 'x' }, role));
    }
  });
});

describe('GET /patients/{id}/visits', () => {
  const history = (id, who = 'receptionist', query = '') => call('GET', `/patients/${id}/visits${query}`, by(who));

  test('lists the visits, newest first', async () => {
    const patient = await makePatient();
    const old = await makeVisit(patient, as.receptionist.user, { status: 'completed', arrivalTime: minutesAgo(999) });
    const current = await makeVisit(patient, as.receptionist.user);
    const visits = assertOk(await history(patient.id));
    assert.deepEqual(visits.map((v) => v.id), [current.id, old.id]);
    assert.equal(visits[0].patient.id, patient.id);
    assert.equal(visits[0].priority, null);
  });
  test('answers 404 for an unknown patient', async () => {
    assertError(await history('6660a2c1f1e2a3b4c5d6e7f8'), 404, 'NOT_FOUND');
  });
  test('rejects an unknown parameter', async () => assertInvalid(await history('abc', 'receptionist', '?x=1')));
  test('allows doctors', async () => assertOk(await history(as.patient.patient.id, 'doctor')));
  test('refuses other roles', async () => {
    for (const role of ['radiographer', 'admin', 'patient']) {
      assertForbidden(await history(as.patient.patient.id, role));
    }
  });
});

describe('PATCH /patients/{id}/medical-history', () => {
  const HISTORY = {
    bloodType: 'A+',
    currentMedications: 'Levothyroxine 50 mcg daily',
    pregnancyStatus: 'not_pregnant',
    address: 'Nasr City, Cairo',
    pastSurgeries: 'Appendectomy (2012)',
    familyHistory: 'Diabetes (father)',
    smoking: 'non_smoker',
  };
  const edit = (id, body, who = 'doctor') => call('PATCH', `/patients/${id}/medical-history`, by(who, body));
  const read = async (id, who) => assertOk(await call('GET', `/patients/${id}`, by(who)));

  test('the doctor fills it in and the activity log records it', async () => {
    const patient = await makePatient();
    const empty = await read(patient.id, 'doctor');
    for (const key of Object.keys(HISTORY)) assert.ok(!(key in empty), `${key} is left out while empty`);

    const saved = assertOk(await edit(patient.id, HISTORY));
    for (const [key, value] of Object.entries(HISTORY)) assert.equal(saved[key], value);
    assert.equal((await read(patient.id, 'doctor')).smoking, 'non_smoker');
    const log = await ActivityLog.findOne({ user: as.doctor.user._id });
    assert.equal(log.action, `Edited the medical history of patient ${patient.patientCode}`);
  });

  test('changes only what is sent; an empty value clears a field', async () => {
    const patient = await makePatient(HISTORY);
    const saved = assertOk(await edit(patient.id, { bloodType: null, familyHistory: '' }));
    assert.ok(!('bloodType' in saved));
    assert.ok(!('familyHistory' in saved));
    assert.equal(saved.pastSurgeries, HISTORY.pastSurgeries);
  });

  test('cannot change the registration data', async () => {
    const patient = await makePatient();
    const saved = assertOk(await edit(patient.id, { smoking: 'smoker', fullName: 'Someone Else', phone: '01000000000' }));
    assert.equal(saved.fullName, patient.fullName);
    assert.equal(saved.phone, patient.phone);
  });

  test('rejects wrong values', async () => {
    const patient = await makePatient();
    for (const body of [{}, { bloodType: 'C+' }, { smoking: 'sometimes' }, { address: 'x'.repeat(201) }, { fullName: 'A B' }]) {
      assertInvalid(await edit(patient.id, body));
    }
    const man = await makePatient({ gender: 'male' });
    assert.ok(assertInvalid(await edit(man.id, { pregnancyStatus: 'pregnant' })).fields.pregnancyStatus);
    assertError(await edit('6660a2c1f1e2a3b4c5d6e7f8', { smoking: 'smoker' }), 404, 'NOT_FOUND');
  });

  test('only doctors edit and read it; reception keeps the address', async () => {
    const patient = await makePatient(HISTORY);
    for (const role of ['receptionist', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await edit(patient.id, { smoking: 'smoker' }, role));
    }
    const forReception = await read(patient.id, 'receptionist');
    assert.equal(forReception.address, HISTORY.address);
    for (const key of Object.keys(HISTORY).filter((k) => k !== 'address')) assert.ok(!(key in forReception), key);
    assert.ok(!('address' in (await read(patient.id, 'radiographer'))));
  });

  test('reception can give the address at registration and edit it', async () => {
    const made = assertOk(await call('POST', '/patients', reception(patientInput({ address: 'Dokki, Giza' }))), 201);
    assert.equal(made.address, 'Dokki, Giza');
    const edited = assertOk(await call('PATCH', `/patients/${made.id}`, reception({ address: 'Maadi, Cairo' })));
    assert.equal(edited.address, 'Maadi, Cairo');
  });
});
