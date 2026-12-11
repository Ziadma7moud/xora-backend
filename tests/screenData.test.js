// The data behind the dashboard screens: the registration form, "today", the average analysis
// time and the staff profile.
import {
  PASSWORD, assertError, assertForbidden, assertInvalid, assertOk, call, download, makeEveryRole,
  makePatient, makeStaff, makeVisit, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, describe, test } from 'node:test';
import { connectDb } from '../src/config/db.js';
import { Analysis, Department, Patient, User, Visit } from '../src/models/index.js';
import { issueLinkToken } from '../src/services/authTokens.js';
import { dayOf, startOfDay } from '../src/utils/day.js';

const UNKNOWN_ID = '6660a2c1f1e2a3b4c5d6e7f8';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const get = (path, who) => call('GET', path, { token: as[who].token });

describe('GET /patients/{id}/registration-form', () => {
  const form = (id, who = 'receptionist') => download(`/patients/${id}/registration-form`, as[who].token);

  test('gives the receptionist a PDF named by the file number', async () => {
    const patient = await makePatient({ fullName: 'منى عادل', allergies: 'Penicillin' });
    const res = await form(patient.id);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition'), new RegExp(`registration-${patient.patientCode}\\.pdf`));
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    // The font that has the Arabic letters is inside the file.
    assert.ok(bytes.includes('Amiri'));
  });

  test('works for a record with only the required details', async () => {
    assert.equal((await form((await makePatient()).id)).status, 200);
  });

  test('answers 404 for an unknown patient and 400 for a wrong parameter', async () => {
    assert.equal((await form(UNKNOWN_ID)).status, 404);
    assertInvalid(await get(`/patients/${UNKNOWN_ID}/registration-form?x=1`, 'receptionist'));
  });

  test('is for the receptionist only', async () => {
    const { id } = await makePatient();
    for (const who of ['doctor', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await get(`/patients/${id}/registration-form`, who));
    }
  });
});

describe('today is the day in Cairo', () => {
  test('starts at 22:00 UTC in winter and 21:00 UTC in summer', () => {
    assert.equal(startOfDay('2026-12-11').toISOString(), '2026-12-10T22:00:00.000Z');
    assert.equal(startOfDay('2026-07-15').toISOString(), '2026-07-14T21:00:00.000Z');
    assert.equal(dayOf(new Date('2026-12-10T21:59:59Z')), '2026-12-10');
    assert.equal(dayOf(new Date('2026-12-10T22:00:00Z')), '2026-12-11');
  });

  test('the reception dashboard counts the registrations since Cairo midnight', async () => {
    const since = startOfDay();
    const register = async (createdAt) => {
      const { _id } = await makePatient();
      // Past the timestamps of Mongoose, which would set it to now.
      await Patient.collection.updateOne({ _id }, { $set: { createdAt } });
    };
    await register(since);
    await register(new Date(since.getTime() - 1));

    const data = assertOk(await get('/dashboard/reception', 'receptionist'));
    assert.equal(data.todaySince, since.toISOString());
    // The one at midnight, and the patient every test starts with.
    assert.equal(data.registeredToday, 2);
  });

  test('so does ?date=today on the visit list', async () => {
    const since = startOfDay();
    const visit = async (arrivalTime) => makeVisit(await makePatient(), as.receptionist.user, { arrivalTime });
    const today = await visit(since);
    const yesterday = await visit(new Date(since.getTime() - 1));

    const ids = async (date) => assertOk(await get(`/visits?date=${date}`, 'receptionist')).map((v) => v.id);
    assert.deepEqual(await ids('today'), [today.id]);
    assert.deepEqual(await ids(dayOf(yesterday.arrivalTime)), [yesterday.id]);
  });
});

describe('average analysis time on the radiology dashboard', () => {
  async function analysis(seconds, completedAt = new Date(), status = 'completed') {
    const visit = await makeVisit(await makePatient(), as.receptionist.user);
    await Analysis.create({
      imagingRequestId: new Visit()._id,
      visitId: visit._id,
      status,
      startedAt: new Date(completedAt.getTime() - seconds * 1000),
      completedAt: status === 'completed' ? completedAt : null,
    });
  }
  const average = async () => assertOk(await get('/dashboard/radiology', 'radiographer')).averageAnalysisSeconds;

  test('is null when nothing was analysed today', async () => {
    assert.equal(await average(), null);
    await analysis(30, new Date(startOfDay().getTime() - 1000));
    await analysis(30, new Date(), 'failed');
    assert.equal(await average(), null);
  });

  test('averages the analyses completed today', async () => {
    await analysis(60);
    await analysis(181);
    await analysis(3600, new Date(startOfDay().getTime() - 1000));
    assert.equal(await average(), 121);
  });
});

describe('staff ID, shift and password change time', () => {
  const me = (token) => call('GET', '/me', { token });
  const newPassword = 'An0therPass!';

  test('every account gets its own staff ID', async () => {
    const users = await User.find();
    for (const user of users) assert.match(user.staffId, /^STF-\d{4}$/);
    assert.equal(new Set(users.map((u) => u.staffId)).size, users.length);
    assert.equal(assertOk(await me(as.doctor.token)).staffId, as.doctor.user.staffId);
  });

  test('accounts from before get one when the server starts', async () => {
    await User.collection.updateOne({ _id: as.doctor.user._id }, { $unset: { staffId: '' } });
    await connectDb();
    assert.match((await User.findById(as.doctor.user.id)).staffId, /^STF-\d{4}$/);
  });

  test('the admin sets the shift when creating and editing an account', async () => {
    const department = await Department.create({ name: 'Emergency' });
    const admin = { token: as.admin.token };
    const created = assertOk(
      await call('POST', '/users', {
        ...admin,
        body: {
          name: 'New Doctor',
          email: 'new.doctor@xora-hospital.eg',
          role: 'doctor',
          departmentId: department.id,
          shift: 'Night · 00:00–08:00',
        },
      }),
      201,
    );
    assert.equal(created.shift, 'Night · 00:00–08:00');
    assert.match(created.staffId, /^STF-\d{4}$/);

    const patch = (body) => call('PATCH', `/users/${created.id}`, { ...admin, body });
    const edited = assertOk(await patch({ shift: 'Morning · 08:00–16:00' }));
    assert.equal(edited.shift, 'Morning · 08:00–16:00');
    assert.equal(edited.staffId, created.staffId);
    assert.equal(assertOk(await patch({ shift: '' })).shift, undefined);
    assertInvalid(await patch({ shift: 'x'.repeat(61) }));
    assertInvalid(await patch({ shift: 5 }));
  });

  test('only the admin can set a shift, and nobody a staff ID', async () => {
    const { user, token } = as.doctor;
    assertForbidden(await call('PATCH', `/users/${user.id}`, { token, body: { shift: 'Night' } }));
    await call('PATCH', '/me', { token, body: { shift: 'Night', staffId: 'STF-9999' } });
    const after = assertOk(await me(token));
    assert.equal(after.shift, undefined);
    assert.equal(after.staffId, user.staffId);
  });

  test('changing the password records when', async () => {
    const { user, token } = await makeStaff('doctor', { passwordChangedAt: new Date('2026-01-01') });
    const started = Date.now();
    assertOk(await call('PATCH', '/me/password', { token, body: { currentPassword: PASSWORD, newPassword } }));
    const session = assertOk(await call('POST', '/auth/login', { body: { email: user.email, password: newPassword } }));
    assert.ok(Date.parse(session.user.passwordChangedAt) >= started);
  });

  test('so does resetting it', async () => {
    const { user } = await makeStaff('doctor', { passwordChangedAt: new Date('2026-01-01') });
    const resetToken = await issueLinkToken('staff_reset', user._id);
    const started = Date.now();
    assertOk(await call('POST', '/auth/reset-password', { body: { resetToken, newPassword } }));
    assert.ok((await User.findById(user.id)).passwordChangedAt >= started);
  });

  test('deactivating an account ends its session without touching that time', async () => {
    const changedAt = new Date('2026-01-01');
    const { user, token } = await makeStaff('doctor', { passwordChangedAt: changedAt });
    const status = (value) =>
      call('PATCH', `/users/${user.id}/status`, { token: as.admin.token, body: { status: value } });
    await sleep(1100); // a token is dated in whole seconds
    assertOk(await status('inactive'));
    assertOk(await status('active'));
    assertError(await me(token), 401, 'UNAUTHORIZED');
    assert.equal((await User.findById(user.id)).passwordChangedAt.getTime(), changedAt.getTime());
  });
});
