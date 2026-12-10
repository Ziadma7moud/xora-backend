// A doctor takes a case and starts the review; overdue cases are flagged.
import {
  assertError, assertForbidden, assertInvalid, assertOk, call, giveAiResult, makeEveryRole, makePatient,
  makeStaff, makeVisit, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { flagOverdueVisits } from '../src/modules/queue/queue.service.js';
import { Notification, Visit } from '../src/models/index.js';

const UNKNOWN_ID = '6660a2c1f1e2a3b4c5d6e7f8';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const by = (role) => ({ token: as[role].token });
const newVisit = async (overrides) => makeVisit(await makePatient(), as.receptionist.user, overrides);
const assign = (id, options = by('doctor')) => call('POST', `/visits/${id}/assign`, options);
const startReview = (id, options = by('doctor')) => call('POST', `/visits/${id}/start-review`, options);

describe('POST /visits/{id}/assign', () => {
  test('takes a visit for the first exam and tells reception', async () => {
    const visit = await newVisit();
    const data = assertOk(await assign(visit.id));
    assert.equal(data.status, 'called');
    assert.equal(data.priority, null);
    assert.deepEqual(data.assignedDoctor, { id: as.doctor.user.id, name: as.doctor.user.name });
    assert.equal(data.timeline.at(-1).event, 'assigned');
    assert.ok(await Notification.exists({ user: as.receptionist.user._id, type: 'visit_stage_changed' }));
  });

  test('takes a case for the review after the AI result', async () => {
    const visit = await giveAiResult(await newVisit(), 'urgent');
    const data = assertOk(await assign(visit.id));
    assert.equal(data.status, 'called');
    assert.equal(data.priority, 'urgent');
  });

  test('answers 409 when another doctor already took it', async () => {
    const visit = await newVisit();
    const other = await makeStaff('doctor');
    assertOk(await assign(visit.id));
    const error = assertError(await assign(visit.id, { token: other.token }), 409, 'CONFLICT');
    assert.match(error.message, /Another doctor/);
  });

  test('lets only one of two doctors win at the same moment', async () => {
    const visit = await newVisit();
    const other = await makeStaff('doctor');
    const answers = await Promise.all([assign(visit.id), assign(visit.id, { token: other.token })]);
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  });

  test('answers 409 for a visit that is not waiting for a doctor', async () => {
    for (const status of ['waiting_xray', 'ai_processing', 'completed', 'cancelled']) {
      assertError(await assign((await newVisit({ status })).id), 409, 'CONFLICT');
    }
  });

  test('answers 404 for an unknown visit', async () => assertError(await assign(UNKNOWN_ID), 404, 'NOT_FOUND'));

  test('rejects an unknown parameter', async () => {
    const visit = await newVisit();
    assertInvalid(await call('POST', `/visits/${visit.id}/assign?force=true`, by('doctor')));
  });

  test('refuses every other role', async () => {
    const visit = await newVisit();
    for (const role of ['receptionist', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await assign(visit.id, by(role)));
    }
    assert.equal((await Visit.findById(visit.id)).status, 'registered');
  });
});

describe('POST /visits/{id}/start-review', () => {
  test('moves the case of the assigned doctor to in_review', async () => {
    const visit = await newVisit();
    assertOk(await assign(visit.id));
    const data = assertOk(await startReview(visit.id));
    assert.equal(data.status, 'in_review');
    assert.equal(data.timeline.at(-1).event, 'review_started');
  });

  test('answers 409 before the case is taken, and to another doctor', async () => {
    const visit = await newVisit();
    assertError(await startReview(visit.id), 409, 'CONFLICT');
    assertOk(await assign(visit.id));
    const other = await makeStaff('doctor');
    assertError(await startReview(visit.id, { token: other.token }), 409, 'CONFLICT');
  });

  test('answers 404 for an unknown visit', async () =>
    assertError(await startReview(UNKNOWN_ID), 404, 'NOT_FOUND'));

  test('rejects an unknown parameter', async () => {
    const visit = await newVisit();
    assertInvalid(await call('POST', `/visits/${visit.id}/start-review?force=true`, by('doctor')));
  });

  test('refuses every other role', async () => {
    const visit = await newVisit();
    for (const role of ['receptionist', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await startReview(visit.id, by(role)));
    }
  });
});

describe('overdue cases', () => {
  const overdueFor = (user) => Notification.countDocuments({ user: user._id, type: 'visit_overdue' });

  test('tells reception and the doctors once when dueAt has passed', async () => {
    await giveAiResult(await newVisit(), 'urgent', { dueAt: minutesAgo(1) });
    await flagOverdueVisits();
    await flagOverdueVisits();
    assert.equal(await overdueFor(as.receptionist.user), 1);
    assert.equal(await overdueFor(as.doctor.user), 1);
    assert.equal(await overdueFor(as.radiographer.user), 0);
  });

  test('tells only the doctor who holds the case', async () => {
    const other = await makeStaff('doctor');
    const visit = await giveAiResult(await newVisit(), 'critical', { dueAt: minutesAgo(1) });
    assertOk(await assign(visit.id));
    await flagOverdueVisits();
    assert.equal(await overdueFor(as.doctor.user), 1);
    assert.equal(await overdueFor(other.user), 0);
  });

  test('leaves cases that are not due, already seen or closed', async () => {
    await giveAiResult(await newVisit(), 'normal', { dueAt: minutesAgo(-10) });
    for (const status of ['in_review', 'completed']) {
      const visit = await giveAiResult(await newVisit(), 'urgent', { dueAt: minutesAgo(1) });
      visit.status = status;
      await visit.save();
    }
    await newVisit();
    await flagOverdueVisits();
    assert.equal(await Notification.countDocuments({ type: 'visit_overdue' }), 0);
  });
});
