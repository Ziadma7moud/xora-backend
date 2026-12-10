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

// A case a doctor already took after its AI result.
async function taken(priority, minutes) {
  const visit = await ready(priority, 200);
  visit.status = 'called';
  visit.timeline.push({ event: 'assigned', label: 'Taken', at: minutesAgo(minutes) });
  await visit.save();
}

describe('GET /queue', () => {
  test('orders by priority, then due time, with first exams last', async () => {
    const newExam = await arrive(1);
    const oldExam = await arrive(50);
    const normal = await ready('normal', 40);
    const urgentLater = await ready('urgent', 30, 10);
    const urgentSooner = await ready('urgent', 20, 5);
    const critical = await ready('critical', 10);
    for (const status of ['waiting_xray', 'ai_processing', 'completed', 'cancelled']) await arrive(5, { status });

    const data = assertOk(await queue());
    assert.deepEqual(
      data.items.map((i) => i.visitId),
      [critical, urgentSooner, urgentLater, normal, oldExam, newExam].map((v) => v.id),
    );
    assert.deepEqual(data.items.map((i) => i.position), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(data.counts, { all: 6, ready: 4, awaiting: 2, critical: 1, urgent: 2, normal: 1 });
    assert.equal(data.fairnessBanner, false);
    assert.equal(data.items[4].priority, null);
    assert.ok(data.serverTime);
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
