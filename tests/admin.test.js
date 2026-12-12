// The 13 admin endpoints: for each one success, a validation error and a wrong role.
import {
  PASSWORD, assertError, assertForbidden, assertInvalid, assertOk, call, giveAiResult, makeEveryRole,
  makePatient, makeStaff, makeVisit, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import {
  ActivityLog, Department, ImagingRequest, Settings, User, Visit,
} from '../src/models/index.js';

const UNKNOWN_ID = '6660a2c1f1e2a3b4c5d6e7f8';

let as;
let emergency;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
  emergency = await Department.create({ name: 'Emergency' });
});

const by = (role) => ({ token: as[role].token });
const get = (path, who = 'admin') => call('GET', path, by(who));
const post = (path, body, who = 'admin') => call('POST', path, { ...by(who), body });
const patch = (path, body, who = 'admin') => call('PATCH', path, { ...by(who), body });

async function refusesOthers(request) {
  for (const role of ['receptionist', 'doctor', 'radiographer', 'patient']) {
    assertForbidden(await request(role));
  }
}

const newStaff = (overrides) => ({
  name: 'Hoda Ali',
  email: 'hoda.ali@xora-hospital.eg',
  phone: '01012345600',
  role: 'receptionist',
  departmentId: emergency.id,
  ...overrides,
});

// No email provider is connected: the invite link is printed in the terminal.
async function inviteTokenFrom(action) {
  const original = console.log;
  let printed = '';
  console.log = (...args) => (printed += args.join(' '));
  try {
    const result = await action();
    return { result, token: printed.match(/accept-invite\?token=([\w-]+)/)?.[1] };
  } finally {
    console.log = original;
  }
}

const accept = (inviteToken) =>
  call('POST', '/auth/accept-invite', { body: { inviteToken, password: PASSWORD } });

describe('GET /users', () => {
  test('lists staff by name, with search, filters, sort and pages', async () => {
    await makeStaff('doctor', { name: 'adam Zaki', department: emergency._id });
    await makeStaff('doctor', { name: 'Zeina Omar', status: 'inactive', lastActiveAt: new Date() });

    const all = await get('/users');
    const names = assertOk(all).map((u) => u.name);
    assert.equal(all.body.meta.total, 6);
    assert.equal(names[0], 'adam Zaki'); // capital letters do not matter
    assert.equal(names.at(-1), 'Zeina Omar');
    assert.equal(assertOk(await get('/users?sort=-name'))[0].name, 'Zeina Omar');
    assert.equal(assertOk(await get('/users?sort=-lastActiveAt'))[0].name, 'Zeina Omar');

    assert.deepEqual(assertOk(await get('/users?search=zeina')).map((u) => u.name), ['Zeina Omar']);
    assert.equal(assertOk(await get('/users?role=doctor&status=active')).length, 2);
    const [inEmergency] = assertOk(await get(`/users?departmentId=${emergency.id}`));
    assert.deepEqual(inEmergency.department, { id: emergency.id, name: 'Emergency' });
    assert.equal(assertOk(await get('/users?limit=2&page=2')).length, 2);
  });

  test('rejects wrong filters', async () => {
    for (const query of ['?role=nurse', '?status=locked', '?sort=email', '?limit=0', '?departmentId=abc']) {
      assertInvalid(await get(`/users${query}`));
    }
  });

  test('refuses every other role', () => refusesOthers((role) => get('/users', role)));
});

describe('POST /users', () => {
  test('adds an invited staff member, who sets a password from the email', async () => {
    const { result, token } = await inviteTokenFrom(() => post('/users', newStaff()));
    const created = assertOk(result, 201);
    assert.equal(created.status, 'invited');
    assert.equal(created.department.name, 'Emergency');
    assert.deepEqual(created.permissions, ['patients.write', 'patients.view']);
    assert.ok(token, 'an invite link was sent');

    const session = assertOk(await accept(token));
    assert.equal(session.user.status, 'active');
    const [added] = await ActivityLog.find({ module: 'users' });
    assert.equal(added.action, 'Added staff member Hoda Ali (receptionist)');
  });

  test('rejects a wrong body', async () => {
    for (const body of [
      {},
      newStaff({ email: 'not-an-email' }),
      newStaff({ role: 'nurse' }),
      newStaff({ phone: '123' }),
      newStaff({ name: '  ' }),
      newStaff({ departmentId: UNKNOWN_ID }),
      newStaff({ departmentId: 'abc' }),
    ]) {
      assertInvalid(await post('/users', body));
    }
    assert.equal(await User.countDocuments(), 4);
  });

  test('refuses an email that is already used', async () => {
    assertError(await post('/users', newStaff({ email: as.doctor.user.email.toUpperCase() })), 409, 'CONFLICT');
  });

  test('refuses every other role', () => refusesOthers((role) => post('/users', newStaff(), role)));
});

describe('GET /users/{id}', () => {
  test('gives one staff member, never the password', async () => {
    const found = assertOk(await get(`/users/${as.doctor.user.id}`));
    assert.equal(found.email, as.doctor.user.email);
    assert.equal(found.passwordHash, undefined);
  });

  test('answers 404 for an unknown one', async () => {
    assertError(await get(`/users/${UNKNOWN_ID}`), 404, 'NOT_FOUND');
  });
  test('rejects an unknown parameter', async () => assertInvalid(await get(`/users/${as.doctor.user.id}?x=1`)));
  test('refuses every other role', () => refusesOthers((role) => get(`/users/${as.admin.user.id}`, role)));
});

describe('PATCH /users/{id}', () => {
  const edit = (id, body, who) => patch(`/users/${id}`, body, who);

  test('edits the profile and changes the role, which applies at once', async () => {
    const { user, token } = as.receptionist;
    const updated = assertOk(await edit(user.id, { name: 'Nour Samir', role: 'doctor', departmentId: emergency.id }));
    assert.equal(updated.role, 'doctor');
    assert.equal(updated.name, 'Nour Samir');
    assert.equal(updated.department.id, emergency.id);
    assertOk(await call('GET', '/dashboard/doctor', { token }));
    const log = await ActivityLog.findOne({ module: 'users' });
    assert.equal(log.action, 'Changed the role of Nour Samir from receptionist to doctor');
  });

  test('ignores fields that cannot change', async () => {
    const updated = assertOk(await edit(as.doctor.user.id, { email: 'new@xora-hospital.eg', status: 'inactive' }));
    assert.equal(updated.email, as.doctor.user.email);
    assert.equal(updated.status, 'active');
  });

  test('puts a doctor’s open cases back in the queue when the role changes', async () => {
    const { user } = as.doctor;
    const first = await makeVisit(await makePatient(), as.receptionist.user, { status: 'called', assignedDoctor: user._id });
    const second = await giveAiResult(await makeVisit(await makePatient(), as.receptionist.user), 'urgent');
    second.set({ status: 'in_review', assignedDoctor: user._id });
    await second.save();

    assertOk(await edit(user.id, { role: 'receptionist' }));
    const [a, b] = await Promise.all([Visit.findById(first._id), Visit.findById(second._id)]);
    assert.deepEqual([a.status, a.assignedDoctor], ['registered', null]);
    assert.deepEqual([b.status, b.assignedDoctor, b.priority], ['waiting_doctor', null, 'urgent']);
  });

  test('does not let admins change their own role', async () => {
    assertError(await edit(as.admin.user.id, { role: 'doctor' }), 409, 'CONFLICT');
  });

  test('rejects a wrong body', async () => {
    for (const body of [{ phone: '55' }, { role: 'nurse' }, { name: ' ' }, { departmentId: UNKNOWN_ID }]) {
      assertInvalid(await edit(as.doctor.user.id, body));
    }
  });

  test('refuses every other role', () => refusesOthers((role) => edit(as.admin.user.id, { name: 'X' }, role)));
});

describe('PATCH /users/{id}/status', () => {
  const setStatus = (id, status, who) => patch(`/users/${id}/status`, { status }, who);

  test('deactivating ends the session; activating lets the person log in again', async () => {
    const { user, token } = as.doctor;
    assert.equal(assertOk(await setStatus(user.id, 'inactive')).status, 'inactive');
    assertError(await call('GET', '/me', { token }), 401, 'UNAUTHORIZED');

    assert.equal(assertOk(await setStatus(user.id, 'active')).status, 'active');
    assertOk(await call('POST', '/auth/login', { body: { email: user.email, password: PASSWORD } }));
  });

  test('sends a new invite to someone who never set a password', async () => {
    const first = await inviteTokenFrom(() => post('/users', newStaff()));
    const { id } = assertOk(first.result, 201);

    assert.equal(assertOk(await setStatus(id, 'inactive')).status, 'inactive');
    assertInvalid(await accept(first.token));

    const again = await inviteTokenFrom(() => setStatus(id, 'active'));
    assert.equal(assertOk(again.result).status, 'invited');
    assertOk(await accept(again.token));
  });

  test('does not let admins deactivate themselves', async () => {
    assertError(await setStatus(as.admin.user.id, 'inactive'), 409, 'CONFLICT');
  });

  test('keeps one admin when two deactivate each other at the same moment', async () => {
    const second = await makeStaff('admin');
    await Promise.all([
      setStatus(second.user.id, 'inactive'),
      call('PATCH', `/users/${as.admin.user.id}/status`, { token: second.token, body: { status: 'inactive' } }),
    ]);
    assert.ok(await User.exists({ role: 'admin', status: 'active' }));
  });

  test('rejects a wrong status and an unknown account', async () => {
    assertInvalid(await setStatus(as.doctor.user.id, 'invited'));
    assertInvalid(await patch(`/users/${as.doctor.user.id}/status`, {}));
    assertError(await setStatus(UNKNOWN_ID, 'active'), 404, 'NOT_FOUND');
  });

  test('refuses every other role', () => refusesOthers((role) => setStatus(as.admin.user.id, 'inactive', role)));
});

describe('GET /roles', () => {
  test('lists the 4 roles with their active staff and permissions', async () => {
    await makeStaff('doctor');
    await makeStaff('doctor', { status: 'inactive' });
    const roles = assertOk(await get('/roles'));
    assert.deepEqual(roles.map((r) => r.key).sort(), ['admin', 'doctor', 'radiographer', 'receptionist']);
    assert.equal(roles.find((r) => r.key === 'doctor').staffCount, 2);
    assert.deepEqual(roles.find((r) => r.key === 'admin').lockedPermissions, ['staff.manage', 'roles.manage']);
  });

  test('rejects an unknown parameter', async () => assertInvalid(await get('/roles?x=1')));
  test('refuses every other role', () => refusesOthers((role) => get('/roles', role)));
});

describe('PATCH /roles/{key}', () => {
  const change = (key, permissions, who) => patch(`/roles/${key}`, { permissions }, who);

  test('saves the permissions, and the staff of the role get them', async () => {
    const role = assertOk(await change('receptionist', ['patients.view', 'patients.view']));
    assert.deepEqual(role.permissions, ['patients.view']);
    assert.equal(role.name, 'Receptionist');
    assert.deepEqual(assertOk(await get('/me', 'receptionist')).permissions, ['patients.view']);
    const log = await ActivityLog.findOne({ module: 'roles' });
    assert.equal(log.action, 'Changed the permissions of the Receptionist role: -patients.write');
  });

  test('never removes a locked admin permission', async () => {
    for (const permissions of [[], ['staff.manage'], ['roles.manage', 'activity.view']]) {
      assertError(await change('admin', permissions), 409, 'CONFLICT');
    }
    const role = assertOk(await change('admin', ['staff.manage', 'roles.manage']));
    assert.deepEqual(role.permissions, ['staff.manage', 'roles.manage']);
  });

  test('never gives the admin access to patient data', async () => {
    for (const permission of ['patients.view', 'clinical.view', 'imaging.view', 'analysis.view']) {
      assertError(await change('admin', ['staff.manage', 'roles.manage', permission]), 409, 'CONFLICT');
    }
  });

  test('rejects a wrong body or role', async () => {
    assertInvalid(await change('doctor', ['everything']));
    assertInvalid(await patch('/roles/doctor', {}));
    assertInvalid(await change('nurse', []));
  });

  test('refuses every other role', () => refusesOthers((role) => change('doctor', [], role)));
});

describe('GET /departments', () => {
  test('lists the departments by name', async () => {
    const admin = await Department.create({ name: 'Administration' });
    assert.deepEqual(assertOk(await get('/departments')), [
      { id: admin.id, name: 'Administration' },
      { id: emergency.id, name: 'Emergency' },
    ]);
  });

  test('rejects an unknown parameter', async () => assertInvalid(await get('/departments?x=1')));
  test('refuses every other role', () => refusesOthers((role) => get('/departments', role)));
});

describe('GET /departments/overview', () => {
  test('shows staffing and load, without any patient data', async () => {
    const radiology = await Department.create({ name: 'Radiology' });
    const empty = await Department.create({ name: 'Storage' });
    await User.updateOne({ _id: as.doctor.user._id }, { department: emergency._id, lastActiveAt: new Date() });
    await makeStaff('doctor', { department: emergency._id, lastActiveAt: minutesAgo(3 * 24 * 60) });
    await User.updateOne({ _id: as.radiographer.user._id }, { department: radiology._id });

    const patient = await makePatient({ fullName: 'Secret Name' });
    const late = await giveAiResult(await makeVisit(patient, as.receptionist.user), 'critical', {
      dueAt: minutesAgo(5),
    });
    await ImagingRequest.create({
      visitId: late._id,
      patient: patient._id,
      exam: 'Wrist X-ray',
      bodyPart: 'Wrist',
      side: 'left',
      views: ['AP'],
      requestedBy: as.doctor.user._id,
    });

    const res = await get('/departments/overview');
    const { departments, updatedAt } = assertOk(res);
    assert.ok(updatedAt);
    const [er, rad, store] = departments;
    assert.deepEqual([er.staffTotal, er.staffOnShift, er.load, er.note], [2, 1, 'high', '1 overdue patient']);
    assert.deepEqual(er.metrics[0], { label: 'Active cases', value: '1' });
    assert.deepEqual(rad.metrics[0], { label: 'Pending X-rays', value: '1' });
    assert.equal(rad.load, 'normal');
    assert.deepEqual([store.id, store.staffTotal, store.metrics], [empty.id, 0, []]);
    assert.doesNotMatch(JSON.stringify(res.body), /Secret Name/);
  });

  test('rejects an unknown parameter', async () => assertInvalid(await get('/departments/overview?x=1')));
  test('refuses every other role', () => refusesOthers((role) => get('/departments/overview', role)));
});

describe('GET /activity-logs', () => {
  const add = (user, module, result, at) =>
    ActivityLog.create({ user: user?._id, module, result, at, action: `${module} ${result}` });

  test('lists newest first and filters', async () => {
    await add(as.doctor.user, 'auth', 'failed', minutesAgo(60));
    await add(as.admin.user, 'users', 'success', minutesAgo(30));
    await add(null, 'imaging', 'success', minutesAgo(1));
    const actions = async (query = '') => assertOk(await get(`/activity-logs${query}`)).map((l) => l.action);

    assert.deepEqual(await actions(), ['imaging success', 'users success', 'auth failed']);
    assert.deepEqual(await actions(`?userId=${as.admin.user.id}`), ['users success']);
    assert.deepEqual(await actions('?module=auth'), ['auth failed']);
    assert.deepEqual(await actions('?result=failed'), ['auth failed']);
    const iso = (minutes) => encodeURIComponent(minutesAgo(minutes).toISOString());
    assert.deepEqual(await actions(`?from=${iso(45)}&to=${iso(10)}`), ['users success']);

    const paged = await get('/activity-logs?limit=1&page=2');
    assert.equal(paged.body.meta.total, 3);
    assert.deepEqual(paged.body.data[0].user, { id: as.admin.user.id, name: as.admin.user.name });
  });

  test('rejects wrong filters', async () => {
    for (const query of ['?result=maybe', '?from=yesterday', '?userId=abc', '?page=0']) {
      assertInvalid(await get(`/activity-logs${query}`));
    }
  });

  test('refuses every other role', () => refusesOthers((role) => get('/activity-logs', role)));
});

describe('GET /stats', () => {
  test('counts visits per week and averages the wait for a doctor', async () => {
    const newVisit = async (overrides) => makeVisit(await makePatient(), as.receptionist.user, overrides);
    const taken = await giveAiResult(await newVisit(), 'urgent', { setAt: minutesAgo(30) });
    taken.timeline.push({ event: 'assigned', label: 'Doctor took the case', at: minutesAgo(18) });
    await taken.save();
    await giveAiResult(await newVisit(), 'critical');
    await giveAiResult(await newVisit({ arrivalTime: minutesAgo(8 * 24 * 60) }), 'normal');
    await newVisit(); // no priority: not counted

    const data = assertOk(await get('/stats'));
    assert.equal(data.visitsPerWeek.length, 4);
    const thisWeek = data.visitsPerWeek.at(-1);
    assert.equal(new Date(thisWeek.weekStart).getUTCDay(), 1);
    assert.deepEqual([thisWeek.critical, thisWeek.urgent], [1, 1]);
    assert.equal(data.visitsPerWeek.reduce((sum, w) => sum + w.normal, 0), 1);
    assert.deepEqual(data.averageWaitMinutes, { urgent: 12 });

    assert.equal(assertOk(await get('/stats?weeks=12')).visitsPerWeek.length, 12);
  });

  test('rejects a wrong number of weeks', async () => {
    for (const weeks of ['0', '13', 'two']) assertInvalid(await get(`/stats?weeks=${weeks}`));
  });

  test('refuses every other role', () => refusesOthers((role) => get('/stats', role)));
});

describe('GET /settings', () => {
  test('gives the rules and the editable settings, with two-step login off', async () => {
    const settings = assertOk(await get('/settings'));
    assert.deepEqual(settings.waitMinutes, { critical: 5, urgent: 15, normal: 30 });
    assert.equal(settings.fairnessQuota, 3);
    assert.deepEqual(settings.priorityThresholds, { critical: 70, urgent: 40 });
    assert.deepEqual(settings.ai, { autoStart: true, retries: 1, escalateToAdmins: true });
    assert.deepEqual(settings.security, {
      adminTwoStep: false,
      sessionTimeoutMinutes: 30,
      lockoutThreshold: 5,
      lockoutMinutes: 15,
      passwordExpiryDays: 90,
    });
  });

  test('rejects an unknown parameter', async () => assertInvalid(await get('/settings?x=1')));
  test('refuses every other role', () => refusesOthers((role) => get('/settings', role)));
});

describe('PATCH /settings', () => {
  test('changes only what was sent', async () => {
    const updated = assertOk(
      await patch('/settings', { ai: { retries: 2 }, notifications: { dailySummaryAt: '08:30' } }),
    );
    assert.deepEqual(updated.ai, { autoStart: true, retries: 2, escalateToAdmins: true });
    assert.equal(updated.notifications.dailySummaryAt, '08:30');
    assert.equal(assertOk(await get('/settings')).ai.retries, 2);
    const log = await ActivityLog.findOne({ module: 'settings' });
    assert.equal(log.action, 'Changed settings: ai.retries, notifications.dailySummaryAt');
  });

  test('keeps two-step login off and ignores the read-only rules', async () => {
    const updated = assertOk(
      await patch('/settings', { security: { adminTwoStep: true }, fairnessQuota: 9, waitMinutes: { urgent: 99 } }),
    );
    assert.equal(updated.security.adminTwoStep, false);
    assert.equal(updated.fairnessQuota, 3);
    assert.equal(updated.waitMinutes.urgent, 15);
    assert.equal((await Settings.findOne({ key: 'global' })).security.adminTwoStep, false);
    assert.equal(await ActivityLog.countDocuments(), 0);
  });

  test('rejects wrong values', async () => {
    for (const body of [
      { ai: { retries: -1 } },
      { ai: { retries: 100 } },
      { ai: { retries: 1.5 } },
      { ai: { autoStart: 'yes please' } },
      { notifications: { dailySummaryAt: '25:00' } },
    ]) {
      assertInvalid(await patch('/settings', body));
    }
  });

  test('refuses every other role', () => refusesOthers((role) => patch('/settings', {}, role)));
});

describe('the admin and patient data', () => {
  test('is refused every patient and clinical read', async () => {
    const patient = await makePatient();
    const visit = await makeVisit(patient, as.receptionist.user);
    for (const path of [
      '/patients',
      `/patients/${patient.id}`,
      `/patients/${patient.id}/visits`,
      '/visits',
      '/queue',
      `/visits/${visit.id}/case`,
      `/visits/${visit.id}/images`,
      `/visits/${visit.id}/analysis`,
      '/imaging-requests',
    ]) {
      assertForbidden(await get(path));
    }
  });

  test('sees a visit without anything medical or the phone', async () => {
    const patient = await makePatient({ allergies: 'Penicillin' });
    const visit = await giveAiResult(await makeVisit(patient, as.receptionist.user), 'critical');
    const found = assertOk(await get(`/visits/${visit.id}`));
    assert.equal(found.visitCode, visit.visitCode);
    assert.equal(found.reasonForVisit, undefined);
    assert.equal(found.priority, null);
    assert.equal(found.patient.phone, undefined);
  });
});
