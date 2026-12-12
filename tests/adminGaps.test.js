// Account lockout, the security settings, the report figures and PDF, and the shift log line.
import {
  PASSWORD, assertError, assertForbidden, assertInvalid, assertOk, call, download, giveAiResult,
  makeEveryRole, makePatient, makeStaff, makeVisit, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import mongoose from 'mongoose';
import { ActivityLog, Analysis, Department, Notification, Session, User } from '../src/models/index.js';
import { releaseExpiredLocks } from '../src/services/lockout.js';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const admin = () => ({ token: as.admin.token });
const login = (email, password = PASSWORD) => call('POST', '/auth/login', { body: { email, password } });
const settings = (security) => call('PATCH', '/settings', { ...admin(), body: { security } });
const actions = async () => (await ActivityLog.find().sort({ at: 1, _id: 1 })).map((l) => l.action);
const lockLines = async () => (await actions()).filter((a) => /locked/i.test(a));

async function fail(email, times) {
  for (let i = 0; i < times; i += 1) assertError(await login(email, 'Wrong-pass-1'), 401, 'UNAUTHORIZED');
}

// Runs `action` and returns what the mailer printed meanwhile.
async function printedBy(action) {
  const original = console.log;
  let printed = '';
  console.log = (...args) => (printed += args.join(' '));
  try {
    await action();
    return printed;
  } finally {
    console.log = original;
  }
}

describe('account lockout', () => {
  test('locks after 5 wrong passwords, tells the admins, and keeps open sessions', async () => {
    const { user, token } = as.doctor;
    await fail(user.email, 4);
    assert.equal(assertOk(await call('GET', `/users/${user.id}`, admin())).lock, undefined);
    const printed = await printedBy(() => fail(user.email, 1));
    assert.match(printed, /account was locked after 5 failed sign-in attempts/);

    // The right password gets the same answer as a wrong one.
    const refused = assertError(await login(user.email), 401, 'UNAUTHORIZED');
    assert.equal(refused.message, 'Invalid email or password');
    assertOk(await call('GET', '/me', { token }));

    const { lock } = assertOk(await call('GET', `/users/${user.id}`, admin()));
    assert.equal(lock.failedAttempts, 5);
    assert.equal(Date.parse(lock.until) - Date.parse(lock.lockedAt), 15 * 60_000);
    assert.ok(lock.firstFailedAt);
    assert.ok(assertOk(await call('GET', '/users', admin())).find((u) => u.id === user.id).lock);
    assert.equal(assertOk(await call('GET', '/dashboard/admin', admin())).lockedAccounts, 1);

    const [alert] = await Notification.find({ user: as.admin.user._id, type: 'account_locked' });
    assert.equal(alert.link, `/users/${user.id}`);
    assert.deepEqual(await lockLines(), [`Account of ${user.name} locked after 5 failed sign-ins`]);
  });

  test('the admin unlocks it, once', async () => {
    const { user } = as.doctor;
    await fail(user.email, 5);
    const unlock = () => call('POST', `/users/${user.id}/unlock`, admin());
    assert.equal(assertOk(await unlock()).lock, undefined);
    assertOk(await unlock());
    assertOk(await login(user.email));
    assert.deepEqual((await lockLines()).slice(1), [`Unlocked the account of ${user.name}`]);
  });

  test('ends by itself after the lock time, with one log line', async () => {
    const { user } = as.doctor;
    await fail(user.email, 5);
    await User.updateOne({ _id: user._id }, { lockedUntil: minutesAgo(1) });
    await Promise.all([releaseExpiredLocks(), releaseExpiredLocks()]);
    assertOk(await login(user.email));
    assert.deepEqual((await lockLines()).slice(1), [`Account of ${user.name} unlocked after the lock time ended`]);
  });

  test('follows the settings, counts only wrong passwords in a row, and can stop the email', async () => {
    assertOk(await settings({ lockoutThreshold: 3, lockoutMinutes: 60 }));
    assertOk(await call('PATCH', '/settings', { ...admin(), body: { notifications: { lockedAccountEmail: false } } }));
    const { user } = as.receptionist;
    await fail(user.email, 2);
    assertOk(await login(user.email));
    await fail(user.email, 2);
    const printed = await printedBy(() => fail(user.email, 1));
    assert.equal(printed, '');
    const { lock } = assertOk(await call('GET', `/users/${user.id}`, admin()));
    assert.equal(Date.parse(lock.until) - Date.parse(lock.lockedAt), 60 * 60_000);
  });

  test('cannot be beaten by guesses sent at the same moment', async () => {
    const { user } = as.doctor;
    await Promise.all(Array.from({ length: 8 }, () => login(user.email, 'Wrong-pass-1')));
    assert.equal((await User.findById(user.id)).failedLogins, 5);
    assert.equal((await lockLines()).length, 1);
  });

  test('unlock refuses other roles and unknown accounts', async () => {
    for (const role of ['receptionist', 'doctor', 'radiographer', 'patient']) {
      assertForbidden(await call('POST', `/users/${as.doctor.user.id}/unlock`, { token: as[role].token }));
    }
    assertError(await call('POST', '/users/6660a2c1f1e2a3b4c5d6e7f8/unlock', admin()), 404, 'NOT_FOUND');
  });
});

describe('session timeout', () => {
  const me = (token, headers) => call('GET', '/me', { token, headers });
  const lastSeen = (minutes) => Session.updateMany({}, { lastSeenAt: minutesAgo(minutes) });

  test('ends a session that was not used for too long, for good', async () => {
    const { token } = as.doctor;
    assertOk(await me(token));
    await lastSeen(29);
    assertOk(await me(token));
    await lastSeen(31);
    assertError(await me(token), 401, 'UNAUTHORIZED');
    await lastSeen(0);
    assertError(await me(token), 401, 'UNAUTHORIZED');
  });

  test('does not count requests made while nobody is at the screen', async () => {
    const { token } = as.doctor;
    assertOk(await me(token));
    await lastSeen(20);
    const before = (await Session.findOne()).lastSeenAt.getTime();
    assertOk(await me(token, { 'x-xora-idle': '1' }));
    assert.equal((await Session.findOne()).lastSeenAt.getTime(), before);
  });

  test('follows the setting', async () => {
    const { token } = as.doctor;
    assertOk(await me(token));
    assertOk(await settings({ sessionTimeoutMinutes: 60 }));
    await lastSeen(45);
    assertOk(await me(token));
  });
});

describe('password expiry', () => {
  const old = () => minutesAgo(91 * 24 * 60);

  test('refuses the login and open sessions until the password is changed', async () => {
    const { user, token } = await makeStaff('doctor', { passwordChangedAt: old() });
    const error = assertError(await login(user.email), 401, 'UNAUTHORIZED');
    assert.deepEqual(error.fields, { password: 'expired' });
    assertError(await call('GET', '/me', { token }), 401, 'UNAUTHORIZED');
    // A wrong password does not learn that it expired.
    assert.equal(assertError(await login(user.email, 'Wrong-pass-1'), 401, 'UNAUTHORIZED').fields, undefined);
  });

  test('can be turned off', async () => {
    const { user } = await makeStaff('doctor', { passwordChangedAt: old() });
    assertOk(await settings({ passwordExpiryDays: 0 }));
    assertOk(await login(user.email));
  });

  test('is not satisfied by the same password again, and the link still works after that', async () => {
    const { user } = await makeStaff('doctor', { passwordChangedAt: old() });
    let token;
    const printed = await printedBy(() => call('POST', '/auth/forgot-password', { body: { email: user.email } }));
    token = printed.match(/reset-password\?token=([\w-]+)/)[1];
    const reset = (newPassword) =>
      call('POST', '/auth/reset-password', { body: { resetToken: token, newPassword } });
    assert.equal(assertInvalid(await reset(PASSWORD)).fields.newPassword, 'is unchanged');
    assertOk(await reset('Another-Pass-2'));
    assertOk(await login(user.email, 'Another-Pass-2'));

    const same = { currentPassword: PASSWORD, newPassword: PASSWORD };
    assertInvalid(await call('PATCH', '/me/password', { token: as.doctor.token, body: same }));
  });
});

describe('security settings', () => {
  test('are saved and logged', async () => {
    const security = { sessionTimeoutMinutes: 60, lockoutThreshold: 4, lockoutMinutes: 30, passwordExpiryDays: 180 };
    assert.deepEqual(assertOk(await settings(security)).security, { adminTwoStep: false, ...security });
    assert.match((await actions()).at(-1), /security\.lockoutThreshold/);
  });

  test('stay in range', async () => {
    for (const [field, value] of [
      ['sessionTimeoutMinutes', 0], ['lockoutThreshold', 0], ['lockoutThreshold', 11],
      ['lockoutMinutes', 0], ['passwordExpiryDays', -1], ['passwordExpiryDays', 400],
    ]) {
      const error = assertInvalid(await settings({ [field]: value }));
      assert.ok(error.fields[`security.${field}`], field);
    }
  });
});

describe('reports', () => {
  async function visit(overrides, priority, dueAt, takenAt) {
    const made = await makeVisit(await makePatient(), overrides.createdBy ?? as.receptionist.user, overrides);
    await giveAiResult(made, priority, { setAt: minutesAgo(60), dueAt });
    if (takenAt) {
      made.timeline.push({ event: 'assigned', label: 'Doctor took the case', at: takenAt });
      await made.save();
    }
    return made;
  }
  const analysis = (made, status, seconds) =>
    Analysis.create({
      imagingRequestId: new mongoose.Types.ObjectId(),
      visitId: made._id,
      status,
      startedAt: minutesAgo(50),
      completedAt: new Date(minutesAgo(50).getTime() + seconds * 1000),
    });
  const stats = async (query = '') => assertOk(await call('GET', `/stats${query}`, admin()));

  async function setup() {
    const emergency = await Department.create({ name: 'Emergency' });
    const arabic = await Department.create({ name: 'قسم العظام' });
    await User.updateOne({ _id: as.doctor.user._id }, { department: emergency._id });
    const bones = await makeStaff('receptionist', { department: arabic._id });
    const late = await visit({ assignedDoctor: as.doctor.user._id }, 'urgent', minutesAgo(30), minutesAgo(10));
    const onTime = await visit({ createdBy: bones.user }, 'normal', minutesAgo(10), minutesAgo(20));
    await visit({}, 'urgent', minutesAgo(5)); // still waiting, past due
    await analysis(late, 'completed', 100);
    await analysis(onTime, 'completed', 140);
    await analysis(await visit({}, 'urgent', new Date(Date.now() + 600_000)), 'failed', 5);
    return { emergency, arabic };
  }

  test('counts overdue visits and the AI analysis time, for all or one department', async () => {
    const { emergency, arabic } = await setup();
    const all = await stats();
    assert.equal(all.overdueVisits, 2);
    assert.equal(all.averageAnalysisSeconds, 120);
    assert.equal(all.analysisCompletedPercent, 67);

    const er = await stats(`?departmentId=${emergency.id}`);
    assert.deepEqual([er.overdueVisits, er.averageAnalysisSeconds], [1, 100]);
    const bones = await stats(`?departmentId=${arabic.id}`);
    assert.deepEqual([bones.overdueVisits, bones.averageAnalysisSeconds], [0, 140]);
    assertInvalid(await call('GET', '/stats?departmentId=abc', admin()));
  });

  test('has no analysis figures without analyses', async () => {
    const empty = await stats();
    assert.deepEqual(
      [empty.overdueVisits, empty.averageAnalysisSeconds, empty.analysisCompletedPercent],
      [0, null, null],
    );
  });

  test('exports a PDF, also with an Arabic department', async () => {
    const { arabic } = await setup();
    for (const query of ['', `?weeks=12&departmentId=${arabic.id}`]) {
      const res = await download(`/stats/pdf${query}`, as.admin.token);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/pdf');
      assert.match(res.headers.get('content-disposition'), /xora-report-.*\.pdf/);
      assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    }
    assertInvalid(await call('GET', '/stats/pdf?departmentId=abc', admin()));
    assertForbidden(await call('GET', '/stats/pdf', { token: as.doctor.token }));
  });
});

describe('shift changes in the activity log', () => {
  const edit = async (body) => {
    await ActivityLog.deleteMany({});
    assertOk(await call('PATCH', `/users/${as.receptionist.user.id}`, { ...admin(), body }));
    return actions();
  };
  const name = () => as.receptionist.user.name;

  test('have their own line, alone or with other changes', async () => {
    assert.deepEqual(await edit({ shift: 'Morning' }), [`Changed the shift of ${name()} from none to Morning`]);
    assert.deepEqual(await edit({ shift: 'Morning' }), []);
    assert.deepEqual(await edit({ shift: 'Night', phone: '01012345000' }), [
      `Edited staff member ${name()}`,
      `Changed the shift of ${name()} from Morning to Night`,
    ]);
    assert.deepEqual(await edit({ shift: '', role: 'doctor' }), [
      `Changed the role of ${name()} from receptionist to doctor`,
      `Changed the shift of ${name()} from Night to none`,
    ]);
  });
});
