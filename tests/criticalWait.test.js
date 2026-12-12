// A critical visit is overdue only after 5 minutes without a doctor. Also the seed's password dates.
import {
  assertOk, call, giveAiResult, makeEveryRole, makePatient, makeStaff, makeVisit, minutesAgo,
  resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, beforeEach, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { connectDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { WAIT_MINUTES } from '../src/constants/rules.js';
import { Notification, User, Visit } from '../src/models/index.js';
import { flagOverdueVisits } from '../src/modules/queue/queue.service.js';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

// A critical visit whose AI result came `minutes` ago.
async function critical(minutes) {
  const visit = await makeVisit(await makePatient(), as.receptionist.user);
  const setAt = minutesAgo(minutes);
  return giveAiResult(visit, 'critical', { setAt, dueAt: new Date(setAt.getTime() + WAIT_MINUTES.critical * 60_000) });
}
const overdueVisits = async () => assertOk(await call('GET', '/stats', { token: as.admin.token })).overdueVisits;
const alerts = () => Notification.countDocuments({ type: 'visit_overdue' });

describe('critical waiting time', () => {
  test('is 5 minutes', () => assert.equal(WAIT_MINUTES.critical, 5));

  test('is not overdue after 4 minutes', async () => {
    await critical(4);
    await flagOverdueVisits();
    assert.equal(await alerts(), 0);
    assert.equal(await overdueVisits(), 0);
  });

  test('is overdue after 6 minutes, for the alerts and the reports', async () => {
    await critical(6);
    await flagOverdueVisits();
    assert.ok((await alerts()) > 0);
    assert.equal(await overdueVisits(), 1);
  });

  test('moves critical visits saved with no wait, once', async () => {
    const visit = await makeVisit(await makePatient(), as.receptionist.user);
    const setAt = minutesAgo(2);
    await giveAiResult(visit, 'critical', { setAt, dueAt: setAt });
    for (let i = 0; i < 2; i += 1) {
      await connectDb();
      const saved = await Visit.findById(visit._id);
      assert.equal(saved.maxWaitMinutes, 5);
      assert.equal(saved.dueAt - saved.prioritySetAt, 5 * 60_000);
    }
  });
});

describe('seed', () => {
  test('starts every password now, and every role can sign in', async () => {
    const old = minutesAgo(400 * 24 * 60);
    await makeStaff('doctor', { passwordChangedAt: old });
    const started = new Date();
    await promisify(execFile)(process.execPath, ['src/scripts/seed.js'], { env: process.env });

    for (const user of await User.find()) assert.ok(user.passwordChangedAt >= started, user.email);
    for (const role of ['admin', 'receptionist', 'doctor', 'radiographer']) {
      const { email } = await User.findOne({ role, email: /^[a-z]+\.[a-z]+@/ });
      const session = assertOk(await call('POST', '/auth/login', { body: { email, password: env.seedPassword } }));
      assert.equal(session.user.role, role);
    }
    assertOk(await call('POST', '/patient/auth/login', { body: { phone: '01012345678', password: env.seedPassword } }));
  });
});
