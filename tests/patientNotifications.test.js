// The patient is told about every step of their visit, through the real staff endpoints.
import {
  assertError, assertOk, call, makeEveryRole, makePatient, makeStaff, makeVisit, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Notification } from '../src/models/index.js';
import { signToken } from '../src/services/jwt.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const OPENED = 'Visit opened';
const XRAY = 'X-ray requested';
const ANALYSIS = 'X-ray under analysis';
const WAITING = 'Waiting for the doctor';
const CALLED = 'The doctor is calling you';
const COMPLETED = 'Visit completed';
const CANCELLED = 'Visit cancelled';
const DOCUMENTS = 'Your documents are ready';

let aiWorks;
const aiServer = createServer((req, res) => {
  req.resume().on('end', () => {
    const body = { suspicion: 82, region: 'distal radius', model: 'fake', version: '1', results: [] };
    res.writeHead(aiWorks ? 200 : 500, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
});

let as;
let me;
before(async () => {
  aiServer.listen(0, '127.0.0.1');
  await once(aiServer, 'listening');
  process.env.AI_SERVICE_URL = `http://127.0.0.1:${aiServer.address().port}`;
  await startApi();
});
after(async () => {
  aiServer.close();
  aiServer.closeAllConnections();
  await stopApi();
});
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
  me = as.patient;
  aiWorks = true;
});

const by = (role) => ({ token: as[role].token });
const post = (path, role, body) => call('POST', path, { ...by(role), body });

// Oldest first.
const inbox = async (token = me.token) =>
  assertOk(await call('GET', '/patient/notifications', { token })).reverse();
const titles = async () => (await inbox()).map((n) => n.title);

const openVisit = async () =>
  assertOk(await post('/visits', 'receptionist', { patientId: me.patient.id, reasonForVisit: 'Wrist pain' }), 201);

// A visit that exists already, so it has sent nothing yet.
const quietVisit = () => makeVisit(me.patient, as.receptionist.user);

const assign = (visit) => post(`/visits/${visit.id}/assign`, 'doctor');
const cancel = (visit) => post(`/visits/${visit.id}/cancel`, 'receptionist', { reason: 'Left the hospital' });

async function orderXray(visit, views = ['AP']) {
  const body = { exam: 'Wrist X-ray', bodyPart: 'Wrist', side: 'left', views };
  const request = assertOk(await post(`/visits/${visit.id}/imaging-requests`, 'doctor', body), 201);
  const identity = { dateOfBirth: me.patient.dateOfBirth, visitCode: visit.visitCode, bodyPart: 'Wrist' };
  assertOk(await post(`/imaging-requests/${request.id}/verify`, 'radiographer', identity));
  return request;
}

async function upload(request, view = 'AP') {
  const body = new FormData();
  body.set('image', new Blob([JPEG], { type: 'image/jpeg' }), 'wrist.jpg');
  body.set('view', view);
  assertOk(await post(`/imaging-requests/${request.id}/images`, 'radiographer', body), 201);
}

async function analysed(request) {
  for (let i = 0; i < 200; i += 1) {
    const analysis = assertOk(await call('GET', `/imaging-requests/${request.id}/analysis`, by('radiographer')));
    if (analysis.status !== 'processing') return analysis;
    await sleep(25);
  }
  throw new Error('the analysis did not finish');
}

async function complete(visit) {
  const put = async (part, body) =>
    assertOk(await call('PUT', `/visits/${visit.id}/${part}`, { ...by('doctor'), body }));
  await put('diagnosis', {
    primaryDiagnosis: { code: 'S52.5', label: 'Distal radius fracture' },
    clinicalFindings: 'Tender distal radius.',
    disposition: 'discharge',
    aiComparison: 'agree',
    isDraft: false,
  });
  await put('report', { findingsAndPlan: 'Cast for six weeks.', isDraft: false });
  assertOk(await post(`/visits/${visit.id}/complete`, 'doctor'));
}

// From reception to the completed visit, with an X-ray.
async function wholeVisit() {
  const visit = await openVisit();
  const request = await orderXray(visit);
  await upload(request);
  await analysed(request);
  assertOk(await assign(visit));
  assertOk(await post(`/visits/${visit.id}/start-review`, 'doctor'));
  await complete(visit);
  return visit;
}

describe('patient notifications', () => {
  test('tell the patient every step of a visit, in order', async () => {
    const visit = await wholeVisit();
    const messages = await inbox();
    assert.deepEqual(
      messages.map((n) => [n.title, n.type]),
      [
        [OPENED, 'visit_stage_changed'],
        [XRAY, 'xray_requested'],
        [ANALYSIS, 'visit_stage_changed'],
        [WAITING, 'visit_stage_changed'],
        [CALLED, 'visit_stage_changed'],
        [COMPLETED, 'visit_stage_changed'],
        [DOCUMENTS, 'documents_ready'],
      ],
    );
    assert.ok(messages.every((n) => n.read === false && n.link === `/visits/${visit.id}`));
  });

  test('hold nothing medical and no names', async () => {
    await wholeVisit();
    const text = (await inbox()).map((n) => `${n.title} ${n.body}`).join(' ');
    assert.doesNotMatch(text, /critical|urgent|priority|suspicion|fracture|radius|Test doctor/i);
  });

  test('go to the patient of the visit only', async () => {
    const other = await makePatient({ appActivated: true });
    await openVisit();
    assert.deepEqual(await inbox(signToken(other.id, 'patient')), []);
  });

  test('say when a visit is cancelled, without the reason', async () => {
    assertOk(await cancel(await quietVisit()));
    const [message, ...rest] = await inbox();
    assert.equal(message.title, CANCELLED);
    assert.doesNotMatch(message.body, /Left the hospital/);
    assert.deepEqual(rest, []);
  });

  test('are not sent when the change is refused', async () => {
    const visit = await quietVisit();
    assertOk(await assign(visit));
    const second = await makeStaff('doctor');
    assertError(await call('POST', `/visits/${visit.id}/assign`, { token: second.token }), 409, 'CONFLICT');
    assertOk(await cancel(visit));
    assertError(await cancel(visit), 409, 'CONFLICT');
    assert.deepEqual(await titles(), [CALLED, CANCELLED]);
  });

  test('wait for the last view before saying the X-ray is under analysis', async () => {
    const request = await orderXray(await quietVisit(), ['AP', 'Lateral']);
    await upload(request, 'AP');
    assert.deepEqual(await titles(), [XRAY]);
    await upload(request, 'Lateral');
    await analysed(request);
    assert.deepEqual(await titles(), [XRAY, ANALYSIS, WAITING]);
  });

  test('say "waiting for the doctor" after an AI failure too, and not again after a retry', async () => {
    aiWorks = false;
    const request = await orderXray(await quietVisit());
    await upload(request);
    assert.equal((await analysed(request)).status, 'failed');
    assert.deepEqual(await titles(), [XRAY, ANALYSIS, WAITING]);

    aiWorks = true;
    assertOk(await post(`/imaging-requests/${request.id}/analysis/retry`, 'radiographer'));
    await analysed(request);
    assert.deepEqual(await titles(), [XRAY, ANALYSIS, WAITING]);
  });

  test('repeat the analysis steps when a waiting patient has an image replaced', async () => {
    const request = await orderXray(await quietVisit());
    await upload(request);
    await analysed(request);
    await upload(request);
    await analysed(request);
    assert.deepEqual(await titles(), [XRAY, ANALYSIS, WAITING, ANALYSIS, WAITING]);
  });

  test('send the patient back to waiting when their doctor is deactivated', async () => {
    assertOk(await assign(await quietVisit()));
    const body = { status: 'inactive' };
    assertOk(await call('PATCH', `/users/${as.doctor.user.id}/status`, { ...by('admin'), body }));
    assert.deepEqual(await titles(), [CALLED, WAITING]);
  });
});

describe('notification settings', () => {
  const turnOff = async (body) =>
    assertOk(await call('PATCH', '/patient/me/notification-settings', { token: me.token, body }));

  test('visitUpdates off leaves only the documents message', async () => {
    await turnOff({ visitUpdates: false });
    await wholeVisit();
    assert.deepEqual(await titles(), [DOCUMENTS]);
  });

  test('documentsReady off keeps the visit updates', async () => {
    await turnOff({ documentsReady: false });
    await wholeVisit();
    assert.deepEqual(await titles(), [OPENED, XRAY, ANALYSIS, WAITING, CALLED, COMPLETED]);
  });

  test('both off sends nothing', async () => {
    await turnOff({ visitUpdates: false, documentsReady: false });
    await wholeVisit();
    assert.equal(await Notification.countDocuments({ patient: me.patient._id }), 0);
  });
});
