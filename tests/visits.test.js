import {
  assertError, assertForbidden, assertInvalid, assertOk, call, giveAiResult, makeEveryRole, makePatient,
  makeVisit, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Visit } from '../src/models/index.js';
import { dayOf } from '../src/utils/day.js';

let as;
let patient;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
  patient = await makePatient();
});

const by = (role, body) => ({ token: as[role].token, body });

describe('POST /visits', () => {
  const open = (body, who = 'receptionist') => call('POST', '/visits', by(who, body));
  const input = () => ({ patientId: patient.id, reasonForVisit: 'Left wrist pain after a fall' });

  test('opens a visit as registered, with no priority, and puts it in the queue', async () => {
    const visit = assertOk(await open({ ...input(), priority: 'critical', status: 'completed' }), 201);
    assert.match(visit.visitCode, /^ER-\d{4}-\d{5}$/);
    assert.equal(visit.status, 'registered');
    assert.equal(visit.priority, null);
    assert.equal(visit.dueAt, null);
    assert.equal(visit.assignedDoctor, null);
    assert.equal(visit.createdBy, as.receptionist.user.name);
    assert.equal(visit.patient.hasOpenVisit, true);
    assert.deepEqual(visit.timeline.map((e) => e.event), ['visit_created']);

    const queue = assertOk(await call('GET', '/queue?filter=awaiting', by('doctor')));
    assert.deepEqual(queue.items.map((i) => i.visitId), [visit.id]);
  });

  test('answers 409 when the patient already has an open visit', async () => {
    assertOk(await open(input()), 201);
    assertError(await open(input()), 409, 'CONFLICT');
  });

  test('opens one visit when asked twice at once', async () => {
    const results = await Promise.all([open(input()), open(input())]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  });

  test('answers 404 for an unknown patient', async () => {
    assertError(await open({ ...input(), patientId: '6660a2c1f1e2a3b4c5d6e7f8' }), 404, 'NOT_FOUND');
  });

  test('rejects a missing or empty reason', async () => {
    assert.equal(assertInvalid(await open({ patientId: patient.id })).fields.reasonForVisit, 'required');
    assertInvalid(await open({ ...input(), reasonForVisit: '  ' }));
  });

  test('refuses every other role', async () => {
    for (const role of ['doctor', 'radiographer', 'admin', 'patient']) assertForbidden(await open(input(), role));
  });
});

describe('GET /visits', () => {
  const list = (query = '', who = 'receptionist') => call('GET', `/visits${query}`, by(who));
  const ids = (res) => assertOk(res).map((v) => v.id);

  test('lists newest first and filters', async () => {
    const old = await makeVisit(patient, as.receptionist.user, {
      status: 'completed',
      arrivalTime: minutesAgo(3 * 24 * 60),
      assignedDoctor: as.doctor.user._id,
    });
    const urgent = await giveAiResult(await makeVisit(await makePatient(), as.receptionist.user), 'urgent');

    assert.deepEqual(ids(await list()), [urgent.id, old.id]);
    assert.deepEqual(ids(await list('?status=completed')), [old.id]);
    assert.deepEqual(ids(await list('?priority=urgent')), [urgent.id]);
    assert.deepEqual(ids(await list('?date=today')), [urgent.id]);
    assert.deepEqual(ids(await list(`?date=${dayOf(old.arrivalTime)}`)), [old.id]);
    assert.deepEqual(ids(await list('?assignedTo=me', 'doctor')), [old.id]);
    assert.equal((await list('?limit=1')).body.meta.total, 2);
  });

  test('rejects wrong filters', async () => {
    assertInvalid(await list('?status=sleeping'));
    assertInvalid(await list('?date=yesterday'));
    assertInvalid(await list('?assignedTo=somebody'));
  });

  test('refuses other roles', async () => {
    for (const role of ['radiographer', 'admin', 'patient']) assertForbidden(await list('', role));
  });
});

describe('GET /visits/{id}', () => {
  const get = (id, who = 'receptionist', query = '') => call('GET', `/visits/${id}${query}`, by(who));

  test('gives the details to every staff role', async () => {
    const visit = await makeVisit(patient, as.receptionist.user);
    for (const role of ['receptionist', 'doctor', 'radiographer', 'admin']) {
      assert.equal(assertOk(await get(visit.id, role)).visitCode, visit.visitCode);
    }
    assert.equal(assertOk(await get(visit.id, 'doctor')).patient.phone, patient.phone);
  });

  test('hides the phone from radiographers and admins', async () => {
    const visit = await makeVisit(patient, as.receptionist.user);
    for (const role of ['radiographer', 'admin']) {
      const found = assertOk(await get(visit.id, role));
      assert.deepEqual(Object.keys(found.patient).sort(), ['age', 'fullName', 'gender', 'id', 'patientCode']);
    }
  });

  test('answers 404 for an unknown visit', async () => {
    assertError(await get('6660a2c1f1e2a3b4c5d6e7f8'), 404, 'NOT_FOUND');
  });
  test('rejects an unknown parameter', async () => assertInvalid(await get('abc', 'receptionist', '?x=1')));
  test('refuses a patient', async () => {
    const visit = await makeVisit(patient, as.receptionist.user);
    assertForbidden(await get(visit.id, 'patient'));
  });
});

describe('POST /visits/{id}/cancel', () => {
  const cancel = (id, body = { reason: 'Left before the exam' }, who = 'receptionist') =>
    call('POST', `/visits/${id}/cancel`, by(who, body));

  test('cancels an open visit, then a new one can be opened', async () => {
    const visit = await makeVisit(patient, as.receptionist.user);
    const cancelled = assertOk(await cancel(visit.id));
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.cancelReason, 'Left before the exam');
    assert.equal(cancelled.timeline.at(-1).event, 'cancelled');
    assertOk(await call('POST', '/visits', by('receptionist', { patientId: patient.id, reasonForVisit: 'Back' })), 201);
  });

  test('allows doctors', async () => {
    const visit = await makeVisit(patient, as.receptionist.user);
    assertOk(await cancel(visit.id, { reason: 'Duplicate' }, 'doctor'));
  });

  test('answers 409 for a closed visit', async () => {
    const visit = await makeVisit(patient, as.receptionist.user, { status: 'completed' });
    assertError(await cancel(visit.id), 409, 'CONFLICT');
    assert.equal((await Visit.findById(visit.id)).status, 'completed');
  });

  test('answers 404 for an unknown visit', async () => {
    assertError(await cancel('6660a2c1f1e2a3b4c5d6e7f8'), 404, 'NOT_FOUND');
  });

  test('needs a reason', async () => {
    const visit = await makeVisit(patient, as.receptionist.user);
    assert.equal(assertInvalid(await cancel(visit.id, {})).fields.reason, 'required');
    assertInvalid(await cancel(visit.id, { reason: ' ' }));
  });

  test('refuses other roles', async () => {
    const visit = await makeVisit(patient, as.receptionist.user);
    for (const role of ['radiographer', 'admin', 'patient']) {
      assertForbidden(await cancel(visit.id, { reason: 'x' }, role));
    }
  });
});
