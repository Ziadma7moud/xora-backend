// What the doctor can do when the X-ray or the AI lets them down: go on without the AI, retry it,
// remind radiology, and ask for a new image.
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
import { ActivityLog, Analysis, Diagnosis, ImagingRequest, Notification, Visit } from '../src/models/index.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const UNKNOWN_ID = '6660a2c1f1e2a3b4c5d6e7f8';
const BODY_PART = 'Distal radius / wrist';
const REASON = 'The AP view is blurred';

// The fake AI: a suspicion, or `null` to fail. `hold` keeps it busy until the test lets go.
const ai = { suspicion: 78, hold: null };
const aiServer = createServer(async (req, res) => {
  req.resume();
  await once(req, 'end');
  await ai.hold;
  const { suspicion } = ai;
  const body = { suspicion, region: 'distal radius', model: 'fake', version: '1', results: [] };
  res
    .writeHead(suspicion === null ? 500 : 200, { 'content-type': 'application/json' })
    .end(JSON.stringify(suspicion === null ? {} : body));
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
  Object.assign(ai, { suspicion: 78, hold: null });
});

const by = (role, body) => ({ token: as[role].token, body });
const post = (path, body, who = 'doctor') => call('POST', path, by(who, body));
const remind = (id, who) => post(`/imaging-requests/${id}/notify-radiology`, undefined, who);
const newImage = (id, body = { views: ['AP'], reason: REASON }, who = 'doctor') =>
  post(`/imaging-requests/${id}/new-image`, body, who);
const retry = (id, who) => post(`/imaging-requests/${id}/analysis/retry`, undefined, who);
const take = async (visit) => {
  assertOk(await post(`/visits/${visit.id}/assign`));
  assertOk(await post(`/visits/${visit.id}/start-review`));
};
const getCase = async (id) => assertOk(await call('GET', `/visits/${id}/case`, by('doctor')));
const reload = (visit) => Visit.findById(visit._id);
const lastAction = async () => (await ActivityLog.findOne({ user: as.doctor.user._id }).sort({ at: -1, _id: -1 }))?.action;

async function ordered() {
  const patient = await makePatient();
  const visit = await makeVisit(patient, as.receptionist.user);
  const request = assertOk(
    await post(`/visits/${visit.id}/imaging-requests`, {
      exam: 'Wrist X-ray', bodyPart: BODY_PART, side: 'left', views: ['AP', 'Lateral'],
    }),
    201,
  );
  return { patient, visit, request };
}

async function verify({ patient, visit, request }) {
  const body = { dateOfBirth: patient.dateOfBirth, visitCode: visit.visitCode, bodyPart: BODY_PART };
  assertOk(await post(`/imaging-requests/${request.id}/verify`, body, 'radiographer'));
}

async function upload(request, view) {
  const body = new FormData();
  body.set('image', new Blob([JPEG], { type: 'image/jpeg' }), `${view}.jpg`);
  body.set('view', view);
  return assertOk(await post(`/imaging-requests/${request.id}/images`, body, 'radiographer'), 201);
}

async function settled(request) {
  for (let i = 0; i < 200; i += 1) {
    const analysis = await Analysis.findOne({ imagingRequestId: request.id });
    if (analysis && analysis.status !== 'processing') return analysis;
    await sleep(25);
  }
  throw new Error('the analysis did not finish');
}

async function analyzed(suspicion = 78) {
  ai.suspicion = suspicion;
  const made = await ordered();
  await verify(made);
  const images = [await upload(made.request, 'AP'), await upload(made.request, 'Lateral')];
  await settled(made.request);
  return { ...made, images };
}
const aiFailed = () => analyzed(null);

const DIAGNOSIS = {
  primaryDiagnosis: { code: 'S52.5', label: 'Distal radius fracture' },
  clinicalFindings: 'Swelling over the distal radius.',
  disposition: 'discharge_follow_up',
  isDraft: false,
};

describe('a case without the AI', () => {
  test('shows as urgent and "AI unavailable" in the queue, the visit and the case', async () => {
    const { visit } = await aiFailed();
    const queue = assertOk(await call('GET', '/queue?filter=ready', by('doctor')));
    assert.equal(queue.items[0].visitId, visit.id);
    assert.equal(queue.items[0].priority, 'urgent');
    assert.equal(queue.items[0].aiUnavailable, true);
    assert.equal((await getCase(visit.id)).visit.aiUnavailable, true);

    const dashboard = assertOk(await call('GET', '/dashboard/doctor', by('doctor')));
    assert.deepEqual(dashboard.pendingReviews.map((r) => r.visitId), [visit.id]);
  });

  test('is diagnosed and completed as usual, with no verdict on the AI', async () => {
    const { visit } = await aiFailed();
    await take(visit);
    assertOk(await call('PUT', `/visits/${visit.id}/diagnosis`, by('doctor', DIAGNOSIS)));
    assertOk(await call('PUT', `/visits/${visit.id}/report`, by('doctor', { findingsAndPlan: 'Cast.', isDraft: false })));
    const done = assertOk(await post(`/visits/${visit.id}/complete`));
    assert.equal(done.status, 'completed');
    assert.equal(done.aiUnavailable, true);
  });

  test('leaves the radiology work list and alerts once it is completed', async () => {
    const { visit, request } = await aiFailed();
    const board = async () => ({
      failed: assertOk(await call('GET', '/imaging-requests?status=failed', by('radiographer'))).map((r) => r.id),
      alerts: assertOk(await call('GET', '/dashboard/radiology', by('radiographer'))).alerts.map((a) => a.type),
      mine: assertOk(await call('GET', '/imaging-requests?uploadedBy=me', by('radiographer'))).length,
    });
    assert.deepEqual(await board(), { failed: [request.id], alerts: ['analysis_failed'], mine: 1 });
    await take(visit);
    assertOk(await call('PUT', `/visits/${visit.id}/diagnosis`, by('doctor', DIAGNOSIS)));
    assertOk(await call('PUT', `/visits/${visit.id}/report`, by('doctor', { findingsAndPlan: 'Cast.', isDraft: false })));
    assertOk(await post(`/visits/${visit.id}/complete`));
    assert.deepEqual(await board(), { failed: [], alerts: [], mine: 1 });
  });

  test('a normal AI result is not marked', async () => {
    const { visit } = await analyzed(10);
    assert.equal((await reload(visit)).aiUnavailable, false);
  });

  test('visits left in ai_processing by an older version are released at startup', async () => {
    const { visit } = await aiFailed();
    await Visit.collection.updateOne(
      { _id: visit._id },
      {
        $set: { status: 'ai_processing', priority: null, priorityAnalysis: null, prioritySetAt: null, dueAt: null, maxWaitMinutes: null },
        $unset: { aiUnavailable: '' },
      },
    );
    await resumeAnalyses();
    const saved = await reload(visit);
    assert.equal(saved.status, 'waiting_doctor');
    assert.equal(saved.priority, 'urgent');
    assert.equal(saved.aiUnavailable, true);
  });
});

describe('the doctor requests the analysis again', () => {
  test('tells radiology, writes the log, and leaves the case open meanwhile', async () => {
    const { visit, request } = await aiFailed();
    await take(visit);
    let release;
    ai.hold = new Promise((resolve) => (release = resolve));
    ai.suspicion = 85;
    assert.equal(assertOk(await retry(request.id)).status, 'processing');

    const note = await Notification.findOne({ user: as.radiographer.user._id, title: 'AI analysis requested' });
    assert.equal(note.link, `/imaging-requests/${request.id}`);
    assert.equal(await lastAction(), `Retried the AI analysis of visit ${visit.visitCode}`);

    const during = await reload(visit);
    assert.equal(during.status, 'in_review');
    assert.equal(during.priority, 'urgent');
    assertOk(await call('PUT', `/visits/${visit.id}/diagnosis`, by('doctor', DIAGNOSIS)));

    release();
    await settled(request);
    const saved = await reload(visit);
    assert.equal(saved.status, 'in_review', 'the doctor keeps the case');
    assert.ok(saved.assignedDoctor.equals(as.doctor.user._id));
    assert.equal(saved.priority, 'critical');
    assert.equal(saved.aiUnavailable, false);
    assert.equal(+saved.dueAt, +during.dueAt, 'the wait was already over');

    // Now there is a result to judge.
    assertOk(await call('PUT', `/visits/${visit.id}/report`, by('doctor', { findingsAndPlan: 'Cast.', isDraft: false })));
    assert.equal(assertInvalid(await post(`/visits/${visit.id}/complete`)).fields.aiComparison, 'required');
  });

  test('a waiting patient gets the real priority and a new waiting time', async () => {
    const { visit, request } = await aiFailed();
    ai.suspicion = 10;
    assertOk(await retry(request.id));
    await settled(request);
    const saved = await reload(visit);
    assert.equal(saved.status, 'waiting_doctor');
    assert.equal(saved.priority, 'normal');
    assert.equal(saved.dueAt - saved.prioritySetAt, 30 * 60_000);
  });

  test('a second failure changes nothing but the attempts', async () => {
    const { visit, request } = await aiFailed();
    const before_ = await reload(visit);
    assertOk(await retry(request.id));
    const analysis = await settled(request);
    assert.equal(analysis.attempts, 2);
    const saved = await reload(visit);
    assert.equal(saved.priority, 'urgent');
    assert.equal(+saved.dueAt, +before_.dueAt);
  });

  test('a visit completed while the AI works stays completed', async () => {
    const { visit, request } = await aiFailed();
    let release;
    ai.hold = new Promise((resolve) => (release = resolve));
    ai.suspicion = 85;
    assertOk(await retry(request.id));
    await Visit.updateOne({ _id: visit._id }, { status: 'completed', completedAt: new Date() });
    release();
    await settled(request);
    const saved = await reload(visit);
    assert.equal(saved.status, 'completed');
    assert.equal(saved.priority, 'urgent');
  });

  test('is refused while another doctor has the case, and once it is closed', async () => {
    const { visit, request } = await aiFailed();
    const other = await makeStaff('doctor');
    await Visit.updateOne({ _id: visit._id }, { status: 'called', assignedDoctor: other.user._id });
    assertError(await retry(request.id), 409, 'CONFLICT');
    await Visit.updateOne({ _id: visit._id }, { status: 'completed', assignedDoctor: as.doctor.user._id });
    assertError(await retry(request.id), 409, 'CONFLICT');
  });
});

describe('POST /imaging-requests/{id}/notify-radiology', () => {
  test('reminds radiology once and writes the log', async () => {
    const { patient, visit, request } = await ordered();
    const data = assertOk(await remind(request.id));
    assert.ok(data.remindedAt);
    assert.equal(assertOk(await remind(request.id)).remindedAt, data.remindedAt);

    const notes = await Notification.find({ user: as.radiographer.user._id, title: 'X-ray reminder' });
    assert.equal(notes.length, 1);
    assert.ok(notes[0].body.includes(patient.fullName));
    assert.equal(notes[0].link, `/imaging-requests/${request.id}`);
    assert.equal(await lastAction(), `Reminded radiology about the X-ray of visit ${visit.visitCode}`);
    assert.equal(await ActivityLog.countDocuments({ action: /^Reminded/ }), 1);
  });

  test('is refused once the X-ray is in, for a closed visit and for another doctor’s case', async () => {
    assertError(await remind((await analyzed()).request.id), 409, 'CONFLICT');

    const cancelled = await ordered();
    await Visit.updateOne({ _id: cancelled.visit._id }, { status: 'cancelled' });
    assertError(await remind(cancelled.request.id), 409, 'CONFLICT');

    const { visit, request } = await ordered();
    await Visit.updateOne({ _id: visit._id }, { assignedDoctor: (await makeStaff('doctor')).user._id });
    assertError(await remind(request.id), 409, 'CONFLICT');
    assertError(await remind(UNKNOWN_ID), 404, 'NOT_FOUND');
    assert.equal(await Notification.countDocuments({ title: 'X-ray reminder' }), 0);
  });

  test('refuses every other role', async () => {
    const { request } = await ordered();
    for (const who of ['receptionist', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await remind(request.id, who));
    }
  });
});

describe('POST /imaging-requests/{id}/new-image', () => {
  test('sends the chosen view back to radiology and clears the AI result', async () => {
    const { visit, request, images } = await analyzed();
    await take(visit);
    assertOk(await call('PUT', `/visits/${visit.id}/diagnosis`, by('doctor', { ...DIAGNOSIS, aiComparison: 'agree' })));

    const data = assertOk(await newImage(request.id));
    assert.equal(data.status, 'pending');
    assert.deepEqual(data.uploadedViews, ['Lateral']);
    assert.deepEqual(data.retake.views, ['AP']);
    assert.equal(data.retake.reason, REASON);
    assert.equal(data.retake.requestedBy, as.doctor.user.name);

    const saved = await reload(visit);
    assert.equal(saved.status, 'waiting_xray');
    assert.equal(saved.priority, null);
    assert.equal(saved.dueAt, null);
    assert.ok(saved.assignedDoctor.equals(as.doctor.user._id));
    assert.equal(await Analysis.countDocuments(), 0);
    assert.equal((await Diagnosis.findOne({ visitId: visit._id })).aiComparison, null);

    // The doctor can still look at the old image.
    assert.equal((await getCase(visit.id)).images.length, 2);
    assert.equal((await fetchFile(images[0].fileUrl)).status, 200);

    const note = await Notification.findOne({ user: as.radiographer.user._id, title: 'New image requested' });
    assert.ok(note.body.includes(REASON));
    const alerts = assertOk(await call('GET', '/dashboard/radiology', by('radiographer'))).alerts;
    assert.deepEqual(alerts.map((a) => a.title), ['New image requested']);
    const action = await lastAction();
    assert.equal(action, `Requested a new AP image for visit ${visit.visitCode}`);
    assert.ok(!action.includes(REASON), 'the admin reads this log');
  });

  test('the new image replaces the old one and the AI runs again', async () => {
    const made = await analyzed();
    assertOk(await newImage(made.request.id));
    ai.suspicion = 45;
    await verify(made);
    const image = await upload(made.request, 'AP');
    await settled(made.request);

    const { visit, imagingRequests, images } = await getCase(made.visit.id);
    assert.equal(visit.status, 'waiting_doctor');
    assert.equal(visit.priority, 'urgent');
    assert.equal(imagingRequests[0].retake, null);
    assert.deepEqual(images.map((i) => i.id).sort(), [made.images[1].id, image.id].sort());
    assert.equal((await fetchFile(made.images[0].fileUrl)).status, 404);
    assert.equal(await Notification.countDocuments({ title: 'New image requested', read: false }), 0);
  });

  test('waits for every chosen view', async () => {
    const made = await analyzed();
    assertOk(await newImage(made.request.id, { views: ['AP', 'Lateral'], reason: REASON }));
    await verify(made);
    await upload(made.request, 'Lateral');
    assert.equal((await reload(made.visit)).status, 'waiting_xray');
    assert.equal(await Analysis.countDocuments(), 0);
    const { imagingRequests } = await getCase(made.visit.id);
    assert.deepEqual(imagingRequests[0].retake.views, ['AP']);
    await upload(made.request, 'AP');
    assert.equal((await settled(made.request)).status, 'completed');
  });

  test('works after an AI failure, and stops an analysis that is still running', async () => {
    const { visit, request } = await aiFailed();
    let release;
    ai.hold = new Promise((resolve) => (release = resolve));
    assertOk(await retry(request.id));
    assertOk(await newImage(request.id));
    release();
    await sleep(200);
    const saved = await reload(visit);
    assert.equal(saved.status, 'waiting_xray');
    assert.equal(saved.priority, null);
    assert.equal(saved.aiUnavailable, false);

    const alerts = assertOk(await call('GET', '/dashboard/radiology', by('radiographer'))).alerts;
    assert.deepEqual(alerts.map((a) => a.title), ['New image requested'], 'the failure is not an alert any more');
  });

  test('is overdue half an hour after the doctor asked, not after the first order', async () => {
    const { request } = await analyzed();
    await ImagingRequest.updateOne({ _id: request.id }, { requestedAt: new Date(Date.now() - 60 * 60_000) });
    const data = assertOk(await newImage(request.id));
    assert.equal(data.waitingMinutes, 0);
    // The lists sort by that time too.
    const { request: newer } = await ordered();
    await ImagingRequest.updateOne({ _id: newer.id }, { requestedAt: new Date(Date.now() - 5 * 60_000) });
    for (const list of [
      assertOk(await call('GET', '/imaging-requests', by('radiographer'))),
      assertOk(await call('GET', '/dashboard/radiology', by('radiographer'))).pendingRequests,
    ]) {
      assert.deepEqual(list.map((r) => r.id), [newer.id, request.id]);
    }
    await ImagingRequest.deleteOne({ _id: newer.id });

    const overdue = () => Notification.countDocuments({ title: 'Imaging request overdue' });
    await flagOverdueImaging();
    assert.equal(await overdue(), 0);
    await flagOverdueImaging(new Date(Date.now() + 31 * 60_000));
    assert.equal(await overdue(), 1);
  });

  test('rejects wrong views and an empty reason', async () => {
    const { request } = await analyzed();
    for (const body of [
      {},
      { views: ['AP'] },
      { views: [], reason: REASON },
      { views: ['AP', 'AP'], reason: REASON },
      { views: ['Oblique'], reason: REASON },
      { views: ['AP'], reason: '   ' },
    ]) {
      assertInvalid(await newImage(request.id, body));
    }
    assert.equal((await ImagingRequest.findById(request.id)).status, 'analyzed');
  });

  test('is refused before the upload, once closed and while another doctor has the case', async () => {
    assertError(await newImage((await ordered()).request.id), 409, 'CONFLICT');
    const { visit, request } = await analyzed();
    await Visit.updateOne({ _id: visit._id }, { status: 'called', assignedDoctor: (await makeStaff('doctor')).user._id });
    assertError(await newImage(request.id), 409, 'CONFLICT');
    await Visit.updateOne({ _id: visit._id }, { status: 'completed' });
    assertError(await newImage(request.id), 409, 'CONFLICT');
    assertError(await newImage(UNKNOWN_ID), 404, 'NOT_FOUND');
    for (const who of ['receptionist', 'radiographer', 'admin', 'patient']) {
      assertForbidden(await newImage(request.id, undefined, who));
    }
  });
});
