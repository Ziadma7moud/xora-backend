import {
  assertForbidden, assertInvalid, assertOk, call, giveAiResult, makeEveryRole, makePatient, makeVisit,
  minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const by = (role) => ({ token: as[role].token });
const queue = (query = '', who = 'receptionist') => call('GET', `/queue${query}`, by(who));

async function arrive(minutes, overrides = {}) {
  return makeVisit(await makePatient(), as.receptionist.user, { arrivalTime: minutesAgo(minutes), ...overrides });
}
const ready = async (priority, arrived, dueIn = 0) =>
  giveAiResult(await arrive(arrived), priority, { dueAt: minutesAgo(-dueIn) });

// A case a doctor took after its AI result, and has finished since.
async function taken(priority, minutes) {
  const visit = await ready(priority, 200);
  visit.status = 'completed';
  visit.timeline.push({ event: 'assigned', label: 'Taken', at: minutesAgo(minutes) });
  await visit.save();
}

describe('GET /queue', () => {
  test('orders by priority, then due time, with cases awaiting a priority last', async () => {
    const newExam = await arrive(1);
    const oldExam = await arrive(50);
    const normal = await ready('normal', 40);
    const urgentLater = await ready('urgent', 30, 10);
    const urgentSooner = await ready('urgent', 20, 5);
    const critical = await ready('critical', 10);
    const atXray = await arrive(30, { status: 'waiting_xray' });
    const atAi = await arrive(20, { status: 'ai_processing' });
    for (const status of ['completed', 'cancelled']) await arrive(5, { status });

    const data = assertOk(await queue());
    assert.deepEqual(
      data.items.map((i) => i.visitId),
      [critical, urgentSooner, urgentLater, normal, oldExam, atXray, atAi, newExam].map((v) => v.id),
    );
    assert.deepEqual(data.items.map((i) => i.position), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(data.counts, { all: 8, ready: 4, awaiting: 4, critical: 1, urgent: 2, normal: 1 });
    assert.equal(data.fairnessBanner, false);
    assert.equal(data.items[4].priority, null);
    assert.ok(data.serverTime);
  });

  test('keeps a case a doctor holds: ready with a priority, awaiting without', async () => {
    const firstExam = await arrive(40, { status: 'called' });
    const reviewing = await ready('critical', 30);
    reviewing.status = 'in_review';
    await reviewing.save();
    const called = await ready('urgent', 20);
    called.status = 'called';
    await called.save();
    const waiting = await ready('normal', 10);

    const data = assertOk(await queue());
    assert.deepEqual(
      data.items.map((i) => [i.visitId, i.status]),
      [[reviewing.id, 'in_review'], [called.id, 'called'], [waiting.id, 'waiting_doctor'], [firstExam.id, 'called']],
    );
    assert.equal(data.counts.ready, 3);
    assert.equal(data.counts.awaiting, 1);
  });

  test('filters without changing the counts or positions', async () => {
    await arrive(1);
    await ready('critical', 10);
    const urgent = await ready('urgent', 10);
    const data = assertOk(await queue('?filter=urgent', 'doctor'));
    assert.deepEqual(data.items.map((i) => [i.visitId, i.position]), [[urgent.id, 2]]);
    assert.equal(data.counts.all, 3);
    assert.equal(assertOk(await queue('?filter=ready')).items.length, 2);
    assert.equal(assertOk(await queue('?filter=awaiting')).items.length, 1);
  });

  test('after 3 critical cases in a row, the longest-waiting patient goes first', async () => {
    for (const minutes of [3, 2, 1]) await taken('critical', minutes);
    const critical = await ready('critical', 5);
    const longestWaiting = await ready('normal', 90);

    const data = assertOk(await queue());
    assert.equal(data.fairnessBanner, true);
    assert.deepEqual(data.items.map((i) => i.visitId), [longestWaiting.id, critical.id]);
    assert.deepEqual(data.items.map((i) => i.fairnessApplied), [true, false]);
  });

  test('gives the fairness slot to a waiting patient, not to one a doctor holds', async () => {
    for (const minutes of [3, 2, 1]) await taken('critical', minutes);
    const held = await ready('normal', 300);
    held.status = 'in_review';
    await held.save();
    const critical = await ready('critical', 5);
    const waiting = await ready('urgent', 90);

    const data = assertOk(await queue());
    assert.deepEqual(data.items.map((i) => i.visitId), [waiting.id, critical.id, held.id]);
    assert.equal(data.fairnessBanner, true);
  });

  test('changes nothing when the longest-waiting patient is critical', async () => {
    for (const minutes of [3, 2, 1]) await taken('critical', minutes);
    await ready('normal', 5);
    const critical = await ready('critical', 90);

    const data = assertOk(await queue());
    assert.equal(data.fairnessBanner, false);
    assert.equal(data.items[0].visitId, critical.id);
  });

  test('counts the cases doctors take through the API, and resets after the fairness slot', async () => {
    const criticals = [];
    for (const arrived of [10, 9, 8, 7]) criticals.push(await ready('critical', arrived));
    const normal = await ready('normal', 90);
    const take = (visit) => call('POST', `/visits/${visit.id}/assign`, by('doctor'));

    for (const visit of criticals.slice(0, 2)) assertOk(await take(visit));
    assert.equal(assertOk(await queue()).fairnessBanner, false, 'two in a row is not enough');
    assertOk(await take(criticals[2]));

    const due = assertOk(await queue());
    assert.equal(due.fairnessBanner, true);
    assert.equal(due.items[0].visitId, normal.id);

    assert.equal(assertOk(await take(normal)).fairnessApplied, true);
    const reset = assertOk(await queue());
    assert.equal(reset.fairnessBanner, false);
    assert.equal(reset.items.find((i) => i.visitId === criticals[3].id).fairnessApplied, false);
  });

  test('does not apply fairness when the run of critical cases was broken', async () => {
    await taken('critical', 4);
    await taken('critical', 3);
    await taken('normal', 2);
    await taken('critical', 1);
    const critical = await ready('critical', 5);
    await ready('normal', 90);

    const data = assertOk(await queue());
    assert.equal(data.fairnessBanner, false);
    assert.equal(data.items[0].visitId, critical.id);
  });

  test('rejects an unknown filter', async () => assertInvalid(await queue('?filter=red')));
  test('refuses other roles', async () => {
    for (const role of ['radiographer', 'admin', 'patient']) assertForbidden(await queue('', role));
  });
});

describe('GET /dashboard/reception', () => {
  const dashboard = (who = 'receptionist', query = '') => call('GET', `/dashboard/reception${query}`, by(who));

  test('shows the 5 newest registrations and the queue counts', async () => {
    for (let i = 0; i < 5; i += 1) await makePatient({ createdAt: minutesAgo(100 + i) });
    const newest = await makePatient({ createdAt: new Date(Date.now() + 1000) });
    await makeVisit(newest, as.receptionist.user);

    const data = assertOk(await dashboard());
    assert.equal(data.recentRegistrations.length, 5);
    assert.equal(data.recentRegistrations[0].id, newest.id);
    assert.deepEqual(data.queueCounts, { all: 1, ready: 0, awaiting: 1, critical: 0, urgent: 0, normal: 0 });
  });
  test('rejects an unknown parameter', async () => assertInvalid(await dashboard('receptionist', '?x=1')));
  test('refuses every other role', async () => {
    for (const role of ['doctor', 'radiographer', 'admin', 'patient']) assertForbidden(await dashboard(role));
  });
});
