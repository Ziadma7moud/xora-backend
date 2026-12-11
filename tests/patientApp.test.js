// The patient app: a patient sees their own visits, queue place, X-rays, documents,
// notifications and profile, and nothing of anybody else.
import {
  PASSWORD, assertError, assertForbidden, assertInvalid, assertOk, call, download, giveAiResult, makeEveryRole,
  makePatient, makeVisit, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ImagingRequest, Notification, Patient, SupportMessage, XrayImage } from '../src/models/index.js';
import { signToken } from '../src/services/jwt.js';
import { storage, storedPath } from '../src/services/storage.js';
import { hashPassword } from '../src/utils/password.js';

const UNKNOWN_ID = '6660a2c1f1e2a3b4c5d6e7f8';
const STAFF_ROLES = ['receptionist', 'doctor', 'radiographer', 'admin'];
const IMAGE = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

// Every endpoint of the module.
const ENDPOINTS = [
  ['GET', '/patient/home'],
  ['GET', '/patient/visits/active'],
  ['GET', '/patient/visits'],
  ['GET', `/patient/visits/${UNKNOWN_ID}`],
  ['GET', '/patient/records'],
  ['GET', '/patient/xrays'],
  ['GET', `/patient/xrays/${UNKNOWN_ID}/file`],
  ['GET', '/patient/reports'],
  ['GET', `/patient/reports/${UNKNOWN_ID}`],
  ['GET', `/patient/reports/${UNKNOWN_ID}/pdf`],
  ['GET', '/patient/prescriptions'],
  ['GET', `/patient/prescriptions/${UNKNOWN_ID}`],
  ['GET', `/patient/prescriptions/${UNKNOWN_ID}/pdf`],
  ['GET', '/patient/notifications'],
  ['PATCH', `/patient/notifications/${UNKNOWN_ID}/read`],
  ['GET', '/patient/me'],
  ['PATCH', '/patient/me', { emergencyContact: { name: 'Hany Adel', phone: '01012345679' } }],
  ['PATCH', '/patient/me/password', { currentPassword: PASSWORD, newPassword: 'N3wPassword!' }],
  ['GET', '/patient/me/notification-settings'],
  ['PATCH', '/patient/me/notification-settings', { visitUpdates: false }],
  ['POST', '/patient/support', { subject: 'Help', message: 'I cannot open my report.' }],
];

let as;
let me;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
  me = as.patient;
});

const mine = (path) => call('GET', `/patient${path}`, { token: me.token });
const send = (method, path, body, token = me.token) => call(method, `/patient${path}`, { token, body });

async function otherPatient() {
  const patient = await makePatient({ appActivated: true });
  return { patient, token: signToken(patient.id, 'patient') };
}

const visitFor = (patient, overrides) => makeVisit(patient, as.receptionist.user, overrides);

async function addXray(visit, name = 'wrist_left_ap.jpg') {
  const request = await ImagingRequest.create({
    visitId: visit._id,
    patient: visit.patient,
    exam: 'Wrist X-ray',
    bodyPart: 'Wrist',
    side: 'left',
    views: ['AP'],
    status: 'uploaded',
    requestedBy: as.doctor.user._id,
  });
  const key = `xrays/${visit.visitCode}/${request.id}.jpg`;
  await storage.save(key, IMAGE);
  return XrayImage.create({
    imagingRequestId: request._id,
    visitId: visit._id,
    patient: visit.patient,
    view: 'AP',
    fileUrl: storedPath(key),
    fileName: name,
    mimeType: 'image/jpeg',
    sizeBytes: IMAGE.length,
    uploadedBy: as.radiographer.user._id,
  });
}

// A doctor takes the case and writes everything, then completes it unless told not to.
async function doctorCase(patient, { finish = true } = {}) {
  const visit = await visitFor(patient);
  const doctor = { token: as.doctor.token };
  assertOk(await call('POST', `/visits/${visit.id}/assign`, doctor));
  const put = async (part, body) => assertOk(await call('PUT', `/visits/${visit.id}/${part}`, { ...doctor, body }));
  await put('diagnosis', {
    primaryDiagnosis: { code: 'S52.5', label: 'Distal radius fracture' },
    clinicalFindings: 'Tender distal radius.',
    disposition: 'discharge_follow_up',
    isDraft: false,
  });
  const report = await put('report', { findingsAndPlan: 'Cast for six weeks.', isDraft: false });
  const prescription = await put('prescription', {
    medications: [
      { name: 'Ibuprofen 400 mg tablet', dose: '1 tablet', route: 'oral', frequency: 'Every 8 hours', duration: '5 days' },
    ],
  });
  if (finish) assertOk(await call('POST', `/visits/${visit.id}/complete`, doctor));
  return { visit, reportId: report.id, prescriptionId: prescription.id };
}

describe('who may call the patient app', () => {
  test('refuses every staff role on every endpoint', async () => {
    for (const [method, path, body] of ENDPOINTS) {
      for (const role of STAFF_ROLES) {
        assertForbidden(await call(method, path, { token: as[role].token, body }));
      }
    }
  });
  test('needs a login on every endpoint', async () => {
    for (const [method, path, body] of ENDPOINTS) {
      assertError(await call(method, path, { body }), 401, 'UNAUTHORIZED');
    }
  });
  test('rejects an unknown parameter', async () => assertInvalid(await mine('/visits?patientId=x')));
});

describe('tracking the open visit', () => {
  test('is null when there is no open visit', async () => {
    await visitFor(me.patient, { status: 'completed' });
    await visitFor((await otherPatient()).patient);
    assert.equal(assertOk(await mine('/visits/active')), null);
    assert.equal(assertOk(await mine('/home')).activeVisit, null);
  });

  test('shows the stage and the place in line before the first exam', async () => {
    await visitFor(await makePatient(), { arrivalTime: minutesAgo(20) });
    const visit = await visitFor(me.patient);
    const tracking = assertOk(await mine('/visits/active'));
    assert.equal(tracking.visitId, visit.id);
    assert.equal(tracking.stage, 'waiting_first_exam');
    assert.equal(tracking.queuePosition, 2);
    assert.equal(tracking.estimatedWaitMinutes, null);
    assert.equal(tracking.delayed, false);
  });

  test('follows the queue order after the AI result', async () => {
    const inTenMinutes = new Date(Date.now() + 10 * 60_000);
    await giveAiResult(await visitFor(await makePatient()), 'critical');
    await visitFor(await makePatient(), { arrivalTime: minutesAgo(90) }); // no priority: behind us
    const visit = await visitFor(me.patient);
    await giveAiResult(visit, 'normal', { dueAt: inTenMinutes });

    const tracking = assertOk(await mine('/visits/active'));
    assert.equal(tracking.stage, 'waiting_doctor');
    assert.equal(tracking.queuePosition, 2);
    assert.equal(tracking.estimatedWaitMinutes, 10);
    assert.equal(tracking.delayed, false);
  });

  test('says when the wait is over the limit', async () => {
    await giveAiResult(await visitFor(me.patient), 'urgent', { dueAt: minutesAgo(5) });
    const tracking = assertOk(await mine('/visits/active'));
    assert.equal(tracking.delayed, true);
    assert.equal(tracking.estimatedWaitMinutes, null);
  });

  test('has no place in line once a doctor took the case', async () => {
    const visit = await visitFor(me.patient);
    assertOk(await call('POST', `/visits/${visit.id}/assign`, { token: as.doctor.token }));
    const tracking = assertOk(await mine('/visits/active'));
    assert.equal(tracking.stage, 'doctor_reviewing');
    assert.equal(tracking.queuePosition, null);
  });

  test('keeps staff names and internal steps out of the timeline', async () => {
    const at = new Date();
    await visitFor(me.patient, {
      timeline: [
        { event: 'visit_created', label: 'Visit created', by: 'Mona Fathy', at },
        { event: 'ai_failed', label: 'AI analysis failed', at },
        { event: 'diagnosis_saved', label: 'Diagnosis saved', by: 'Dr. Karim Adel', at },
      ],
    });
    const { timeline } = assertOk(await mine('/visits/active'));
    assert.deepEqual(timeline.map((e) => e.event), ['visit_created']);
    assert.equal(timeline[0].by, undefined);
  });
});

describe('visit history', () => {
  test('lists only own visits, newest first', async () => {
    const old = await visitFor(me.patient, { status: 'completed', arrivalTime: minutesAgo(999) });
    const open = await visitFor(me.patient);
    await visitFor((await otherPatient()).patient);
    const list = assertOk(await mine('/visits'));
    assert.deepEqual(list.map((v) => v.id), [open.id, old.id]);
    assert.ok(list.every((v) => v.patient.id === me.patient.id));
  });

  test('opens one visit', async () => {
    const { visit } = await doctorCase(me.patient);
    const tracking = assertOk(await mine(`/visits/${visit.id}`));
    assert.equal(tracking.stage, 'completed');
    assert.equal(tracking.queuePosition, null);
    assert.ok(tracking.timeline.some((e) => e.event === 'completed'));
  });

  test('hides the visit of another patient', async () => {
    const theirs = await visitFor((await otherPatient()).patient);
    assertError(await mine(`/visits/${theirs.id}`), 404, 'NOT_FOUND');
  });

  test('answers 404 for an id that is not an id', async () => {
    assertError(await mine('/visits/abc'), 404, 'NOT_FOUND');
  });
});

describe('X-rays', () => {
  test('lists own images and downloads the file', async () => {
    const image = await addXray(await visitFor(me.patient), 'أشعة الرسغ.jpg');
    await addXray(await visitFor((await otherPatient()).patient));

    const list = assertOk(await mine('/xrays'));
    assert.deepEqual(list.map((i) => i.id), [image.id]);

    const file = await download(`/patient/xrays/${image.id}/file`, me.token);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), IMAGE);
  });

  test('hides the image of another patient', async () => {
    const theirs = await addXray(await visitFor((await otherPatient()).patient));
    assertError(await mine(`/xrays/${theirs.id}/file`), 404, 'NOT_FOUND');
  });

  test('answers 404 when the file is gone', async () => {
    const image = await addXray(await visitFor(me.patient));
    await storage.remove(image.fileUrl.replace('/uploads/', ''));
    assertError(await mine(`/xrays/${image.id}/file`), 404, 'NOT_FOUND');
  });
});

describe('reports and prescriptions', () => {
  test('shows them with their PDFs after the visit is completed', async () => {
    const { visit, reportId, prescriptionId } = await doctorCase(me.patient);
    for (const [kind, id] of [['reports', reportId], ['prescriptions', prescriptionId]]) {
      const list = assertOk(await mine(`/${kind}`));
      assert.deepEqual(list.map((d) => d.id), [id]);
      assert.equal(assertOk(await mine(`/${kind}/${id}`)).visitCode, visit.visitCode);

      const file = await download(`/patient/${kind}/${id}/pdf`, me.token);
      assert.equal(file.status, 200);
      assert.equal(file.headers.get('content-type'), 'application/pdf');
      assert.match(file.headers.get('content-disposition'), new RegExp(visit.visitCode));
      assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    }
  });

  test('hides them while the visit is still open', async () => {
    const { reportId, prescriptionId } = await doctorCase(me.patient, { finish: false });
    for (const [kind, id] of [['reports', reportId], ['prescriptions', prescriptionId]]) {
      assert.deepEqual(assertOk(await mine(`/${kind}`)), []);
      assertError(await mine(`/${kind}/${id}`), 404, 'NOT_FOUND');
      assertError(await mine(`/${kind}/${id}/pdf`), 404, 'NOT_FOUND');
    }
  });

  test('hides the documents of another patient', async () => {
    const { reportId, prescriptionId } = await doctorCase((await otherPatient()).patient);
    for (const [kind, id] of [['reports', reportId], ['prescriptions', prescriptionId]]) {
      assert.deepEqual(assertOk(await mine(`/${kind}`)), []);
      assertError(await mine(`/${kind}/${id}`), 404, 'NOT_FOUND');
      assertError(await mine(`/${kind}/${id}/pdf`), 404, 'NOT_FOUND');
    }
  });

  test('counts own records only', async () => {
    const { visit } = await doctorCase(me.patient);
    await addXray(visit);
    await visitFor(me.patient);
    await doctorCase((await otherPatient()).patient);
    assert.deepEqual(assertOk(await mine('/records')), { xrays: 1, reports: 1, prescriptions: 1, visits: 2 });
  });
});

describe('notifications', () => {
  const notice = (patient, title) => Notification.create({ patient: patient._id, type: 'system', title });

  test('lists own notifications, and the latest five on the home screen', async () => {
    for (let i = 1; i <= 6; i += 1) await notice(me.patient, `Update ${i}`);
    await notice((await otherPatient()).patient, 'Not yours');
    const all = assertOk(await mine('/notifications'));
    assert.equal(all.length, 6);
    assert.equal(all[0].title, 'Update 6');
    assert.equal(assertOk(await mine('/home')).latestUpdates.length, 5);
  });

  test('tells the patient when the documents are ready', async () => {
    await doctorCase(me.patient);
    assert.equal(assertOk(await mine('/notifications'))[0].type, 'documents_ready');
  });

  test('marks one as read', async () => {
    const { id } = await notice(me.patient, 'Hello');
    assertOk(await send('PATCH', `/notifications/${id}/read`));
    assert.equal((await Notification.findById(id)).read, true);
  });

  test('cannot mark the notification of another patient', async () => {
    const { id } = await notice((await otherPatient()).patient, 'Not yours');
    assertError(await send('PATCH', `/notifications/${id}/read`), 404, 'NOT_FOUND');
    assert.equal((await Notification.findById(id)).read, false);
  });
});

describe('profile', () => {
  test('shows own file', async () => {
    const profile = assertOk(await mine('/me'));
    assert.equal(profile.id, me.patient.id);
    assert.equal(profile.passwordHash, undefined);
  });

  test('changes the emergency contact and nothing else', async () => {
    const emergencyContact = { name: 'Sara Adel', phone: '01055555555' };
    const body = { emergencyContact, fullName: 'Someone else', phone: '01000000000' };
    const profile = assertOk(await send('PATCH', '/me', body));
    assert.deepEqual(profile.emergencyContact, emergencyContact);
    assert.equal(profile.fullName, me.patient.fullName);
    assert.equal(profile.phone, me.patient.phone);
  });

  test('rejects a wrong emergency contact', async () => {
    assertInvalid(await send('PATCH', '/me', { emergencyContact: { name: 'Sara', phone: '123' } }));
    assertInvalid(await send('PATCH', '/me', { emergencyContact: { name: 'No phone' } }));
  });
});

describe('password', () => {
  beforeEach(async () => {
    await Patient.updateOne({ _id: me.patient._id }, { passwordHash: await hashPassword(PASSWORD) });
  });

  const change = (currentPassword, newPassword) => send('PATCH', '/me/password', { currentPassword, newPassword });

  test('changes it', async () => {
    assertOk(await change(PASSWORD, 'N3wPassword!'));
    const body = { phone: me.patient.phone, password: 'N3wPassword!' };
    assert.ok(assertOk(await call('POST', '/patient/auth/login', { body })).token);
  });

  test('rejects a wrong current password and a short new one', async () => {
    assert.ok(assertInvalid(await change('nope', 'N3wPassword!')).fields.currentPassword);
    assertInvalid(await change(PASSWORD, 'short'));
  });
});

describe('notification settings', () => {
  test('reads and changes them, and keeps safety messages on', async () => {
    const all = { visitUpdates: true, documentsReady: true, safetyMessages: true };
    assert.deepEqual(assertOk(await mine('/me/notification-settings')), all);
    const changed = assertOk(await send('PATCH', '/me/notification-settings', { documentsReady: false }));
    assert.deepEqual(changed, { ...all, documentsReady: false });
    assert.deepEqual(assertOk(await mine('/me/notification-settings')), changed);
  });

  test('stops the documents message when it is off', async () => {
    assertOk(await send('PATCH', '/me/notification-settings', { documentsReady: false }));
    await doctorCase(me.patient);
    assert.ok(assertOk(await mine('/notifications')).every((n) => n.type !== 'documents_ready'));
  });

  test('rejects wrong values, and turning safety messages off', async () => {
    assertInvalid(await send('PATCH', '/me/notification-settings', { visitUpdates: 'maybe' }));
    assertInvalid(await send('PATCH', '/me/notification-settings', { safetyMessages: false }));
  });
});

describe('support', () => {
  test('saves the message', async () => {
    const res = await send('POST', '/support', { subject: 'Help', message: 'I cannot open my report.' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const saved = await SupportMessage.findOne({ patient: me.patient._id });
    assert.equal(saved.subject, 'Help');
  });

  test('needs a subject and a message', async () => {
    assertInvalid(await send('POST', '/support', { subject: 'Help' }));
    assertInvalid(await send('POST', '/support', { subject: '  ', message: 'text' }));
    assert.equal(await SupportMessage.countDocuments(), 0);
  });
});
