// The X-ray flow: order, verify, upload, AI result, AI failure and retry.
import {
  assertError, assertForbidden, assertInvalid, assertOk, call, fetchFile, makeEveryRole, makePatient,
  makeStaff, makeVisit, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, describe, test } from 'node:test';
import { flagOverdueImaging } from '../src/modules/imaging/alerts.service.js';
import { resumeAnalyses } from '../src/modules/imaging/analysis.service.js';
import { ActivityLog, Analysis, ImagingRequest, Notification, Patient, Visit, XrayImage } from '../src/models/index.js';
import { signToken } from '../src/services/jwt.js';
import { storage } from '../src/services/storage.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Buffer.from('89504e470d0a1a0a01020304', 'hex');
const UNKNOWN_ID = '6660a2c1f1e2a3b4c5d6e7f8';

// ---------- a fake AI service ----------

const prediction = (suspicion) => ({
  suspicion,
  region: 'distal radius',
  model: 'fake-model',
  version: '1.0',
  results: [{ view: 'AP', suspicion, boxes: [{ x: 0.42, y: 0.51, w: 0.18, h: 0.15, score: 0.78 }] }],
});

const ai = { calls: [], reply: null };
const answer = (suspicion) => () => ({ status: 200, body: prediction(suspicion) });

const aiServer = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const form = await new Response(Buffer.concat(chunks), {
    headers: { 'content-type': req.headers['content-type'] },
  }).formData();
  ai.calls.push({ path: req.url, views: form.getAll('views'), images: form.getAll('images') });
  const { status, body } = await ai.reply(ai.calls.length);
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
});

let as;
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
  ai.calls = [];
  ai.reply = answer(78);
});

// ---------- steps ----------

const by = (role) => ({ token: as[role].token });

const ORDER = {
  exam: 'Wrist X-ray',
  bodyPart: 'Distal radius / wrist',
  side: 'left',
  views: ['AP', 'Lateral'],
  clinicalNote: 'Fall on outstretched hand.',
};

const order = (visitId, body = ORDER, who = 'doctor') =>
  call('POST', `/visits/${visitId}/imaging-requests`, { ...by(who), body });

async function newVisit(overrides) {
  const patient = await makePatient();
  const visit = await makeVisit(patient, as.receptionist.user, overrides);
  return { patient, visit };
}

async function ordered(input = ORDER) {
  const { patient, visit } = await newVisit();
  const request = assertOk(await order(visit.id, input), 201);
  return { patient, visit, request };
}

const identity = ({ patient, visit }) => ({
  dateOfBirth: patient.dateOfBirth,
  visitCode: visit.visitCode,
  bodyPart: ORDER.bodyPart,
});

const verify = (id, body, who = 'radiographer') =>
  call('POST', `/imaging-requests/${id}/verify`, { ...by(who), body });

async function verified(input) {
  const made = await ordered(input);
  assertOk(await verify(made.request.id, identity(made)));
  return made;
}

function upload(id, view, { bytes = JPEG, name = 'wrist.jpg', type = 'image/jpeg', who = 'radiographer' } = {}) {
  const body = new FormData();
  if (bytes) body.set('image', new Blob([bytes], { type }), name);
  if (view) body.set('view', view);
  return call('POST', `/imaging-requests/${id}/images`, { ...by(who), body });
}

const getAnalysis = (id, who = 'radiographer') => call('GET', `/imaging-requests/${id}/analysis`, by(who));
const retry = (id, who = 'radiographer') => call('POST', `/imaging-requests/${id}/analysis/retry`, by(who));
const removeImage = (id, who = 'radiographer') => call('DELETE', `/images/${id}`, by(who));

async function settled(requestId) {
  for (let i = 0; i < 200; i += 1) {
    const data = assertOk(await getAnalysis(requestId));
    if (data.status !== 'processing') return data;
    await sleep(25);
  }
  throw new Error('the analysis did not finish');
}

async function uploadBoth(id) {
  const ap = assertOk(await upload(id, 'AP'), 201);
  const lateral = assertOk(await upload(id, 'Lateral', { bytes: PNG, name: 'side.png', type: 'image/png' }), 201);
  return [ap, lateral];
}

async function analyzed() {
  const made = await verified();
  const images = await uploadBoth(made.request.id);
  const analysis = await settled(made.request.id);
  return { ...made, images, analysis };
}

// An AI that answers only when the test says so.
function heldAi() {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  ai.reply = async () => {
    await gate;
    return answer(78)();
  };
  return release;
}

// ---------- order ----------

describe('POST /visits/{id}/imaging-requests', () => {
  test('creates the request, moves the visit to waiting_xray and tells radiology', async () => {
    const { visit, request } = await ordered();
    assert.equal(request.status, 'pending');
    assert.equal(request.visitCode, visit.visitCode);
    assert.deepEqual(request.views, ['AP', 'Lateral']);
    assert.equal(request.requestedBy, as.doctor.user.name);

    const saved = await Visit.findById(visit._id);
    assert.equal(saved.status, 'waiting_xray');
    assert.equal(saved.priority, null);
    assert.equal(String(saved.assignedDoctor), as.doctor.user.id);
    assert.equal(saved.timeline.at(-1).event, 'xray_requested');

    const note = await Notification.findOne({ user: as.radiographer.user._id });
    assert.equal(note.type, 'xray_requested');
    assert.equal(note.link, `/imaging-requests/${request.id}`);
  });

  test('rejects a wrong body', async () => {
    const { visit } = await newVisit();
    for (const body of [
      {},
      { ...ORDER, views: [] },
      { ...ORDER, views: ['AP', 'AP'] },
      { ...ORDER, views: ['Top'] },
      { ...ORDER, side: 'up' },
      { ...ORDER, exam: '   ' },
    ]) {
      assertInvalid(await order(visit.id, body));
    }
    assert.equal(await ImagingRequest.countDocuments(), 0);
    assert.equal((await Visit.findById(visit._id)).status, 'registered');
  });

  test('refuses every other role', async () => {
    const { visit } = await newVisit();
    for (const role of ['receptionist', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await order(visit.id, ORDER, role));
    }
  });

  test('is refused after the first exam, or when another doctor has the case', async () => {
    const { visit } = await ordered();
    assertError(await order(visit.id), 409, 'CONFLICT');

    const other = await makeStaff('doctor');
    const taken = await newVisit({ status: 'called', assignedDoctor: other.user._id });
    assertError(await order(taken.visit.id), 409, 'CONFLICT');

    assertError(await order((await newVisit({ status: 'cancelled' })).visit.id), 409, 'CONFLICT');
    assertError(await order(UNKNOWN_ID), 404, 'NOT_FOUND');
  });
});

// ---------- verify ----------

describe('POST /imaging-requests/{id}/verify', () => {
  test('confirms the identity, ignoring letter case', async () => {
    const made = await ordered();
    const body = { ...identity(made), visitCode: made.visit.visitCode.toLowerCase(), bodyPart: ' distal radius / WRIST ' };
    const data = assertOk(await verify(made.request.id, body));
    assert.equal(data.status, 'verified');
    assert.ok(data.verifiedAt);
  });

  test('answers 409 on any mismatch and leaves the request pending', async () => {
    const made = await ordered();
    for (const wrong of [{ dateOfBirth: '1990-01-01' }, { visitCode: 'ER-2000-00001' }, { bodyPart: 'Ankle' }]) {
      assertError(await verify(made.request.id, { ...identity(made), ...wrong }), 409, 'CONFLICT');
    }
    assert.equal((await ImagingRequest.findById(made.request.id)).status, 'pending');
  });

  test('rejects a wrong body and every other role', async () => {
    const made = await ordered();
    assertInvalid(await verify(made.request.id, {}));
    assertInvalid(await verify(made.request.id, { ...identity(made), dateOfBirth: 'yesterday' }));
    for (const role of ['receptionist', 'doctor', 'admin', 'patient']) {
      assertForbidden(await verify(made.request.id, identity(made), role));
    }
  });
});

// ---------- upload ----------

describe('POST /imaging-requests/{id}/images', () => {
  test('waits for every view before calling the AI', async () => {
    const { visit, request } = await verified();
    const image = assertOk(await upload(request.id, 'AP', { name: 'أشعة.jpg' }), 201);
    assert.equal(image.view, 'AP');
    assert.equal(image.fileName, 'أشعة.jpg');
    assert.equal(image.sizeBytes, JPEG.length);
    assert.equal(image.uploadedBy, as.radiographer.user.name);

    assert.equal((await ImagingRequest.findById(request.id)).status, 'verified');
    assert.equal((await Visit.findById(visit._id)).status, 'waiting_xray');
    assertError(await getAnalysis(request.id), 404, 'NOT_FOUND');
    assert.equal(ai.calls.length, 0);
  });

  test('after the last view: calls the AI, sets the priority and queues the patient', async () => {
    const { visit, request, images, analysis } = await analyzed();

    assert.equal(ai.calls.length, 1);
    assert.equal(ai.calls[0].path, '/predict');
    assert.deepEqual(ai.calls[0].views, ['AP', 'Lateral']);
    assert.deepEqual(Buffer.from(await ai.calls[0].images[0].arrayBuffer()), JPEG);
    assert.deepEqual(Buffer.from(await ai.calls[0].images[1].arrayBuffer()), PNG);

    assert.equal(analysis.status, 'completed');
    assert.equal(analysis.suspicion, 78);
    assert.equal(analysis.attempts, 1);
    assert.equal(analysis.modelName, 'fake-model');
    assert.equal(analysis.boxes[0].imageId, images[0].id);

    const saved = await Visit.findById(visit._id);
    assert.equal(saved.status, 'waiting_doctor');
    assert.equal(saved.priority, 'critical');
    assert.equal(saved.maxWaitMinutes, 0);
    assert.equal(saved.assignedDoctor, null);
    assert.deepEqual(saved.timeline.slice(-2).map((e) => e.event), ['xray_uploaded', 'ai_completed']);

    const data = assertOk(await call('GET', `/imaging-requests/${request.id}`, by('radiographer')));
    assert.equal(data.status, 'analyzed');
    assert.equal(data.analysisStatus, 'completed');
    const note = await Notification.findOne({ user: as.doctor.user._id, type: 'analysis_completed' });
    assert.equal(note.link, `/cases/${visit.id}`);
    assert.equal(assertOk(await call('GET', '/queue', by('doctor'))).items[0].visitId, visit.id);
  });

  for (const [suspicion, priority, minutes] of [
    [100, 'critical', 0],
    [70, 'critical', 0],
    [69, 'urgent', 15],
    [40, 'urgent', 15],
    [39, 'normal', 30],
    [0, 'normal', 30],
  ]) {
    test(`suspicion ${suspicion} is ${priority}, due in ${minutes} minutes`, async () => {
      ai.reply = answer(suspicion);
      const { visit } = await analyzed();
      const saved = await Visit.findById(visit._id);
      assert.equal(saved.priority, priority);
      assert.equal(saved.dueAt - saved.prioritySetAt, minutes * 60_000);
    });
  }

  test('starts one analysis when both views arrive together', async () => {
    const { request } = await verified();
    const results = await Promise.all([upload(request.id, 'AP'), upload(request.id, 'Lateral')]);
    for (const res of results) assertOk(res, 201);
    await settled(request.id);
    assert.equal(ai.calls.length, 1);
    assert.equal(await Analysis.countDocuments(), 1);
  });

  test('rejects wrong files and views', async () => {
    const { request } = await verified();
    const field = async (res) => assertInvalid(res).fields;

    assert.equal((await field(await upload(request.id, 'AP', { bytes: Buffer.from('%PDF-1.7') }))).image, 'type');
    const huge = Buffer.concat([JPEG, Buffer.alloc(20 * 1024 * 1024)]);
    assert.equal((await field(await upload(request.id, 'AP', { bytes: huge }))).image, 'size');
    assert.equal((await field(await upload(request.id, 'Oblique'))).view, 'invalid');
    assert.ok((await field(await upload(request.id, 'AP', { bytes: null }))).image);
    assert.ok((await field(await upload(request.id, null))).view);
    assert.equal(await XrayImage.countDocuments(), 0);
  });

  test('needs a verified patient and an open visit', async () => {
    const { request } = await ordered();
    assertError(await upload(request.id, 'AP'), 409, 'CONFLICT');

    const cancelled = await verified();
    await Visit.updateOne({ _id: cancelled.visit._id }, { status: 'cancelled' });
    assertError(await upload(cancelled.request.id, 'AP'), 409, 'CONFLICT');
    assertError(await upload(UNKNOWN_ID, 'AP'), 404, 'NOT_FOUND');
  });

  test('refuses every other role', async () => {
    const { request } = await verified();
    for (const who of ['receptionist', 'doctor', 'admin', 'patient']) {
      assertForbidden(await upload(request.id, 'AP', { who }));
    }
  });

  test('replacing a view clears the result and runs the AI again', async () => {
    const { visit, request, images, analysis } = await analyzed();
    const release = heldAi();
    assertOk(await upload(request.id, 'AP', { name: 'better.jpg' }), 201);

    const during = await Visit.findById(visit._id);
    assert.equal(during.status, 'ai_processing');
    assert.equal(during.priority, null);
    assert.equal(during.dueAt, null);

    release();
    const next = await settled(request.id);
    assert.notEqual(next.id, analysis.id);
    assert.equal((await Visit.findById(visit._id)).priority, 'critical');
    assert.equal(await XrayImage.countDocuments(), 2);
    assert.equal((await fetchFile(images[0].fileUrl)).status, 404, 'the old file is gone');
  });

  test('no replacing once a doctor has taken the case', async () => {
    const { visit, request } = await analyzed();
    await Visit.updateOne({ _id: visit._id }, { status: 'called', assignedDoctor: as.doctor.user._id });
    assertError(await upload(request.id, 'AP'), 409, 'CONFLICT');
    assert.equal((await Visit.findById(visit._id)).priority, 'critical');
  });

  test('a visit cancelled while the AI works stays cancelled', async () => {
    const release = heldAi();
    const { visit, request } = await verified();
    await uploadBoth(request.id);
    assertOk(await call('POST', `/visits/${visit.id}/cancel`, { ...by('doctor'), body: { reason: 'Left' } }));
    release();
    await settled(request.id);
    const saved = await Visit.findById(visit._id);
    assert.equal(saved.status, 'cancelled');
    assert.equal(saved.priority, null);
  });
});

// ---------- AI failure ----------

describe('when the AI fails', () => {
  const broken = () => ({ status: 500, body: {} });

  async function failed() {
    const made = await verified();
    await uploadBoth(made.request.id);
    return { ...made, analysis: await settled(made.request.id) };
  }

  test('retries once, then queues the patient as urgent, marked "AI unavailable"', async () => {
    ai.reply = broken;
    const { visit, request, analysis } = await failed();

    assert.equal(ai.calls.length, 2);
    assert.equal(analysis.status, 'failed');
    assert.equal(analysis.error, 'The AI service answered with status 500');
    assert.equal(analysis.suspicion, null);

    const saved = await Visit.findById(visit._id);
    assert.equal(saved.status, 'waiting_doctor');
    assert.equal(saved.priority, 'urgent');
    assert.equal(saved.aiUnavailable, true);
    assert.equal(saved.dueAt - saved.prioritySetAt, 15 * 60_000);
    assert.equal(saved.assignedDoctor, null);
    assert.equal(saved.timeline.at(-1).event, 'ai_failed');
    assert.equal((await ImagingRequest.findById(request.id)).status, 'failed');
    for (const who of ['radiographer', 'admin', 'doctor']) {
      assert.ok(await Notification.exists({ user: as[who].user._id, type: 'analysis_failed' }), who);
    }
  });

  test('the automatic retry can save the day', async () => {
    ai.reply = (call_) => (call_ === 1 ? broken() : answer(50)());
    const { analysis } = await analyzed();
    assert.equal(ai.calls.length, 2);
    assert.equal(analysis.status, 'completed');
    assert.equal(analysis.attempts, 1);
  });

  test('shows why the AI could not read the image', async () => {
    ai.reply = () => ({ status: 422, body: { detail: 'Image is not a readable X-ray' } });
    assert.equal((await failed()).analysis.error, 'Image is not a readable X-ray');
  });

  test('treats an unreadable answer as a failure', async () => {
    ai.reply = () => ({ status: 200, body: { hello: 'world' } });
    assert.equal((await failed()).analysis.status, 'failed');
  });

  test('treats an unreachable service as a failure', async () => {
    const url = process.env.AI_SERVICE_URL;
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:1';
    try {
      assert.equal((await failed()).analysis.error, 'The AI service could not be reached');
    } finally {
      process.env.AI_SERVICE_URL = url;
    }
  });

  for (const who of ['radiographer', 'admin', 'doctor']) {
    test(`the ${who} can retry`, async () => {
      ai.reply = broken;
      const { visit, request } = await failed();

      ai.reply = answer(55);
      const data = assertOk(await retry(request.id, who));
      assert.equal(data.status, 'processing');
      assert.equal(data.attempts, 2);

      assert.equal((await settled(request.id)).status, 'completed');
      const saved = await Visit.findById(visit._id);
      assert.equal(saved.status, 'waiting_doctor');
      assert.equal(saved.priority, 'urgent');
      assert.equal(saved.aiUnavailable, false);
    });
  }

  test('retry: only a failed analysis, only these roles', async () => {
    const { request } = await analyzed();
    assertError(await retry(request.id), 409, 'CONFLICT');
    assertError(await retry(UNKNOWN_ID), 404, 'NOT_FOUND');
    assertInvalid(await call('POST', `/imaging-requests/${request.id}/analysis/retry?x=1`, by('radiographer')));
    for (const who of ['receptionist', 'patient']) assertForbidden(await retry(request.id, who));
  });

  test('an analysis cut off by a restart runs again', async () => {
    ai.reply = broken;
    const { request } = await failed();
    await Analysis.updateOne({ imagingRequestId: request.id }, { status: 'processing' });
    ai.reply = answer(10);
    await resumeAnalyses();
    assert.equal((await settled(request.id)).status, 'completed');
  });
});

// ---------- reads, images, history ----------

describe('analysis and images', () => {
  test('the doctor reads the images and the analysis of a visit', async () => {
    const { visit, request, analysis } = await analyzed();
    const images = assertOk(await call('GET', `/visits/${visit.id}/images`, by('doctor')));
    assert.deepEqual(images.map((i) => i.view), ['AP', 'Lateral']);
    assert.equal(assertOk(await call('GET', `/visits/${visit.id}/analysis`, by('doctor'))).id, analysis.id);
    assert.equal(assertOk(await getAnalysis(request.id, 'doctor')).id, analysis.id);
  });

  test('a visit with no X-ray has no images and no analysis', async () => {
    const { visit } = await newVisit();
    assert.deepEqual(assertOk(await call('GET', `/visits/${visit.id}/images`, by('doctor'))), []);
    assertError(await call('GET', `/visits/${visit.id}/analysis`, by('doctor')), 404, 'NOT_FOUND');
    assertError(await call('GET', `/visits/${UNKNOWN_ID}/images`, by('doctor')), 404, 'NOT_FOUND');
  });

  test('radiology reads back the images it uploaded', async () => {
    const { visit } = await analyzed();
    const images = assertOk(await call('GET', `/visits/${visit.id}/images`, by('radiographer')));
    assert.deepEqual(images.map((i) => i.view), ['AP', 'Lateral']);
    assert.equal((await fetchFile(images[0].fileUrl)).status, 200);
  });

  test('those reads check the parameters and the role', async () => {
    const { visit, request } = await analyzed();
    for (const path of [`/visits/${visit.id}/images`, `/visits/${visit.id}/analysis`]) {
      assertInvalid(await call('GET', `${path}?x=1`, by('doctor')));
      for (const who of ['receptionist', 'admin', 'patient']) {
        assertForbidden(await call('GET', path, by(who)));
      }
    }
    // The AI findings stay with the doctor.
    assertForbidden(await call('GET', `/visits/${visit.id}/analysis`, by('radiographer')));
    for (const who of ['receptionist', 'admin', 'patient']) assertForbidden(await getAnalysis(request.id, who));
  });

  test('a file link works as given and not when changed', async () => {
    const { images } = await analyzed();
    assert.ok(images[0].fileUrl.startsWith('http://files.xora.test/uploads/xrays/'), images[0].fileUrl);
    const res = await fetchFile(images[0].fileUrl);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), JPEG);

    const [path] = images[0].fileUrl.split('?');
    assert.equal((await fetchFile(path)).status, 403);
    assert.equal((await fetchFile(images[0].fileUrl.replace(path, images[1].fileUrl.split('?')[0]))).status, 403);
    assert.equal((await fetchFile(images[0].fileUrl.replace(/expires=\d+/, 'expires=9999999999'))).status, 403);
  });

  test('PATCH /images/{id} marks a view as reviewed', async () => {
    const { images } = await analyzed();
    const mark = (id, body, who = 'doctor') => call('PATCH', `/images/${id}`, { ...by(who), body });
    assert.equal(assertOk(await mark(images[0].id, { reviewedByDoctor: true })).reviewedByDoctor, true);
    assertInvalid(await mark(images[0].id, {}));
    assertInvalid(await mark(images[0].id, { reviewedByDoctor: 'maybe' }));
    assertError(await mark(UNKNOWN_ID, { reviewedByDoctor: true }), 404, 'NOT_FOUND');
    for (const who of ['receptionist', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await mark(images[0].id, { reviewedByDoctor: true }, who));
    }
  });

  test('DELETE /images/{id} removes a wrong upload before the analysis', async () => {
    const { request } = await verified();
    const image = assertOk(await upload(request.id, 'AP'), 201);
    for (const who of ['receptionist', 'doctor', 'admin', 'patient']) {
      assertForbidden(await removeImage(image.id, who));
    }
    assertInvalid(await call('DELETE', `/images/${image.id}?x=1`, by('radiographer')));
    assert.equal((await removeImage(image.id)).status, 204);
    assert.equal(await XrayImage.countDocuments(), 0);
    assert.equal((await fetchFile(image.fileUrl)).status, 404);
    assertError(await removeImage(image.id), 404, 'NOT_FOUND');
  });

  test('DELETE /images/{id} is refused after the analysis started', async () => {
    const { images } = await analyzed();
    assertError(await removeImage(images[0].id), 409, 'CONFLICT');
  });

  test('imaging history keeps a cancelled visit, the work list does not', async () => {
    const { visit, request } = await verified();
    assertOk(await upload(request.id, 'AP'), 201);
    await Visit.updateOne({ _id: visit._id }, { status: 'cancelled' });
    const ids = async (query) =>
      assertOk(await call('GET', `/imaging-requests${query}`, by('radiographer'))).map((r) => r.id);
    assert.deepEqual(await ids('?uploadedBy=me'), [request.id]);
    assert.deepEqual(await ids(''), []);
  });
});

// ---------- activity log and radiology alerts ----------

const alerts = async () => assertOk(await call('GET', '/dashboard/radiology', by('radiographer'))).alerts;
const actions = async () => (await ActivityLog.find({ module: 'imaging' }).sort({ at: 1, _id: 1 })).map((l) => l.action);

describe('activity log of the imaging flow', () => {
  test('records the uploads and the AI result', async () => {
    const { visit } = await analyzed();
    assert.deepEqual(await actions(), [
      `Uploaded the AP X-ray of visit ${visit.visitCode}`,
      `Uploaded the Lateral X-ray of visit ${visit.visitCode}`,
      `AI result received for visit ${visit.visitCode}`,
    ]);
  });
});

describe('radiology alerts', () => {
  test('a failed analysis raises one, and a retry clears it', async () => {
    ai.reply = () => ({ status: 500, body: {} });
    const { patient, visit, request } = await verified();
    await uploadBoth(request.id);
    await settled(request.id);

    const [alert, ...others] = await alerts();
    assert.equal(others.length, 0);
    assert.equal(alert.type, 'analysis_failed');
    assert.equal(alert.link, `/imaging-requests/${request.id}`);
    assert.equal((await ActivityLog.findOne({ result: 'failed' })).action, `AI analysis failed for visit ${visit.visitCode}`);
    const toAdmin = await Notification.findOne({ user: as.admin.user._id });
    assert.ok(!toAdmin.body.includes(patient.fullName), 'the admin gets no patient name');

    ai.reply = answer(78);
    assertOk(await retry(request.id, 'admin'));
    await settled(request.id);
    assert.deepEqual(await alerts(), []);
    assert.ok((await actions()).includes(`Retried the AI analysis of visit ${visit.visitCode}`));
  });

  test('an X-ray that waits too long raises one, once, until it is uploaded', async () => {
    const { patient, request } = await verified();
    await flagOverdueImaging();
    assert.deepEqual(await alerts(), []);

    const later = new Date(Date.now() + 31 * 60_000);
    await flagOverdueImaging(later);
    await flagOverdueImaging(later);
    const [alert, ...others] = await alerts();
    assert.equal(others.length, 0);
    assert.equal(alert.title, 'Imaging request overdue');
    assert.ok(alert.body.includes(patient.fullName));

    await uploadBoth(request.id);
    await settled(request.id);
    assert.deepEqual(await alerts(), []);
  });

  test('a cancelled visit takes its alert with it', async () => {
    const { visit } = await verified();
    await flagOverdueImaging(new Date(Date.now() + 31 * 60_000));
    assert.equal((await alerts()).length, 1);
    assertOk(await call('POST', `/visits/${visit.id}/cancel`, { ...by('receptionist'), body: { reason: 'Left' } }));
    assert.deepEqual(await alerts(), []);
  });

  test('an upload the server cannot save raises one', async (t) => {
    const { patient, request } = await verified();
    t.mock.method(storage, 'save', async () => {
      throw new Error('disk full');
    });
    t.mock.method(console, 'error', () => {});
    assertError(await upload(request.id, 'AP'), 500, 'SERVER_ERROR');

    const [alert] = await alerts();
    assert.equal(alert.title, 'Upload interrupted');
    assert.equal(alert.body, `wrist.jpg for ${patient.fullName} was not saved. Retry the upload.`);
  });
});

// ---------- side and technician note ----------

function uploadWith(id, view, fields) {
  const body = new FormData();
  body.set('image', new Blob([view === 'AP' ? JPEG : PNG]), `${view}.jpg`);
  body.set('view', view);
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return call('POST', `/imaging-requests/${id}/images`, { ...by('radiographer'), body });
}

describe('side and technician note of an upload', () => {
  test('are saved and shown in the doctor’s case', async () => {
    const { visit, request } = await verified();
    const note = 'لا يستطيع فرد المعصم · splint kept on';
    const ap = assertOk(await uploadWith(request.id, 'AP', { side: 'right', technicianNote: `  ${note} ` }), 201);
    assert.equal(ap.side, 'right');
    assert.equal(ap.technicianNote, note);

    const { images, imagingRequests } = assertOk(await call('GET', `/visits/${visit.id}/case`, by('doctor')));
    assert.equal(images[0].side, 'right');
    assert.equal(images[0].technicianNote, note);
    // The doctor's order is not rewritten.
    assert.equal(imagingRequests[0].side, 'left');
  });

  test('are optional', async () => {
    const { request } = await verified();
    const image = assertOk(await uploadWith(request.id, 'AP', { technicianNote: '   ' }), 201);
    assert.equal(image.side, undefined);
    assert.equal(image.technicianNote, undefined);
  });

  test('are checked', async () => {
    const { request } = await verified();
    assertInvalid(await uploadWith(request.id, 'AP', { side: 'upper' }));
    assertInvalid(await uploadWith(request.id, 'AP', { technicianNote: 'x'.repeat(501) }));
    assert.equal(await XrayImage.countDocuments(), 0);
  });

  test('the note is not sent to the patient app', async () => {
    const { patient, request } = await verified();
    assertOk(await uploadWith(request.id, 'AP', { side: 'left', technicianNote: 'Staff only' }), 201);
    await Patient.updateOne({ _id: patient._id }, { appActivated: true });
    const token = signToken(patient.id, 'patient');
    const [image] = assertOk(await call('GET', '/patient/xrays', { token }));
    assert.equal(image.side, 'left');
    assert.equal('technicianNote' in image, false);
  });
});

// ---------- report mismatch ----------

const REASON = 'Wristband PT-009999 does not match this request';
const mismatch = (id, body = { reason: REASON }, who = 'radiographer') =>
  call('POST', `/imaging-requests/${id}/mismatch`, { ...by(who), body });

const reportsTo = (role) =>
  Notification.find({ user: as[role].user._id, title: 'Identity mismatch reported' });

describe('POST /imaging-requests/{id}/mismatch', () => {
  test('puts the request on hold, tells reception and the doctor, and logs it', async () => {
    const { patient, visit, request } = await ordered();
    const held = assertOk(await mismatch(request.id));
    assert.equal(held.status, 'pending');
    assert.equal(held.hold.reason, REASON);
    assert.equal(held.hold.reportedBy, as.radiographer.user.name);

    const [toReception] = await reportsTo('receptionist');
    assert.equal(toReception.type, 'system');
    assert.equal(toReception.link, `/visits/${visit.id}`);
    assert.match(toReception.body, new RegExp(`${patient.fullName}.*${REASON}`));
    const [toDoctor] = await reportsTo('doctor');
    assert.equal(toDoctor.link, `/cases/${visit.id}`);

    const entry = await ActivityLog.findOne({ action: `Reported an identity mismatch on visit ${visit.visitCode}` });
    assert.ok(entry);
    assert.ok(!entry.action.includes(patient.fullName));
  });

  test('stops the upload until the patient is verified again', async () => {
    const made = await verified();
    const held = assertOk(await mismatch(made.request.id));
    assert.equal(held.status, 'pending');
    assert.equal(held.verifiedAt, null);
    assertError(await upload(made.request.id, 'AP'), 409, 'CONFLICT');

    const cleared = assertOk(await verify(made.request.id, identity(made)));
    assert.equal(cleared.status, 'verified');
    assert.equal(cleared.hold, null);
    assertOk(await upload(made.request.id, 'AP'), 201);
  });

  test('a second report changes nothing', async () => {
    const { request } = await ordered();
    assertOk(await mismatch(request.id));
    assert.equal(assertOk(await mismatch(request.id, { reason: 'Another reason' })).hold.reason, REASON);
    assert.equal((await reportsTo('receptionist')).length, 1);
  });

  test('a held request raises no overdue alert', async () => {
    const { request } = await ordered();
    assertOk(await mismatch(request.id));
    await ImagingRequest.updateOne({ _id: request.id }, { requestedAt: new Date(Date.now() - 3_600_000) });
    await flagOverdueImaging();
    assert.equal(await Notification.countDocuments({ title: 'Imaging request overdue' }), 0);
  });

  test('is refused once the X-ray is uploaded, and for a closed visit', async () => {
    const { request } = await analyzed();
    assertError(await mismatch(request.id), 409, 'CONFLICT');
    const other = await ordered();
    await Visit.updateOne({ _id: other.visit.id }, { status: 'cancelled' });
    assertError(await mismatch(other.request.id), 409, 'CONFLICT');
  });

  test('needs a reason, a known request and the radiographer', async () => {
    const { request } = await ordered();
    assertInvalid(await mismatch(request.id, {}));
    assertInvalid(await mismatch(request.id, { reason: '   ' }));
    assertInvalid(await mismatch(request.id, { reason: 'x'.repeat(501) }));
    assertError(await mismatch(UNKNOWN_ID), 404, 'NOT_FOUND');
    for (const who of ['receptionist', 'doctor', 'admin', 'patient']) {
      assertForbidden(await mismatch(request.id, { reason: REASON }, who));
    }
  });
});

// ---------- escalate ----------

const escalate = (id, body = { reason: 'The AI analysis failed 2 times' }, who = 'radiographer') =>
  call('POST', `/imaging-requests/${id}/analysis/escalate`, { ...by(who), body });

async function failedAnalysis() {
  ai.reply = () => ({ status: 500, body: {} });
  const made = await verified();
  await uploadBoth(made.request.id);
  assert.equal((await settled(made.request.id)).status, 'failed');
  return made;
}

const escalationsTo = (role) => Notification.find({ user: as[role].user._id, title: 'AI analysis escalated' });

describe('POST /imaging-requests/{id}/analysis/escalate', () => {
  test('tells the requesting doctor and the admin, and logs it', async () => {
    const { patient, visit, request } = await failedAnalysis();
    const escalated = assertOk(await escalate(request.id));
    assert.ok(escalated.escalatedAt);
    assert.equal(escalated.escalationReason, 'The AI analysis failed 2 times');
    assert.equal(assertOk(await getAnalysis(request.id)).escalatedAt, escalated.escalatedAt);

    const [toDoctor] = await escalationsTo('doctor');
    assert.equal(toDoctor.type, 'analysis_failed');
    assert.equal(toDoctor.link, `/cases/${visit.id}`);
    assert.ok(toDoctor.body.includes(patient.fullName));
    // The admin sees the visit code and the reason, never the patient.
    const [toAdmin] = await escalationsTo('admin');
    assert.ok(toAdmin.body.includes(visit.visitCode));
    assert.ok(toAdmin.body.includes('failed 2 times'));
    assert.ok(!toAdmin.body.includes(patient.fullName));

    assert.ok(await ActivityLog.exists({ action: `Escalated the failed AI analysis of visit ${visit.visitCode}` }));
  });

  test('a second escalation changes nothing', async () => {
    const { request } = await failedAnalysis();
    const first = assertOk(await escalate(request.id));
    const second = assertOk(await escalate(request.id, { reason: 'Again' }));
    assert.equal(second.escalatedAt, first.escalatedAt);
    assert.equal((await escalationsTo('admin')).length, 1);
  });

  test('a retry clears it', async () => {
    const { request } = await failedAnalysis();
    assertOk(await escalate(request.id));
    ai.reply = answer(10);
    assert.equal(assertOk(await retry(request.id)).escalatedAt, null);
    assert.equal((await settled(request.id)).escalatedAt, null);
  });

  test('only a failed analysis can be escalated', async () => {
    const { request } = await analyzed();
    assertError(await escalate(request.id), 409, 'CONFLICT');
  });

  test('needs a reason, an analysis and the radiographer', async () => {
    const { request } = await failedAnalysis();
    assertInvalid(await escalate(request.id, {}));
    assertInvalid(await escalate(request.id, { reason: '  ' }));
    assertError(await escalate(UNKNOWN_ID), 404, 'NOT_FOUND');
    for (const who of ['receptionist', 'doctor', 'admin', 'patient']) {
      assertForbidden(await escalate(request.id, { reason: 'x' }, who));
    }
  });
});
