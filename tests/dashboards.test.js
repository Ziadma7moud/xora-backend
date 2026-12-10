// The radiology, doctor and admin dashboards. Reception's is tested with the queue.
import {
  assertForbidden, assertInvalid, assertOk, call, giveAiResult, makeEveryRole, makePatient, makeStaff,
  makeVisit, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ActivityLog, ImagingRequest, Notification, XrayImage } from '../src/models/index.js';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const dashboard = (name, who, query = '') => call('GET', `/dashboard/${name}${query}`, { token: as[who].token });
const newVisit = async (overrides) => makeVisit(await makePatient(), as.receptionist.user, overrides);

async function imaging(visit, status, requestedAt = new Date()) {
  return ImagingRequest.create({
    visitId: visit._id,
    patient: visit.patient,
    exam: 'Wrist X-ray',
    bodyPart: 'Distal radius / wrist',
    side: 'left',
    views: ['AP'],
    status,
    requestedBy: as.doctor.user._id,
    requestedAt,
  });
}

const image = (request, uploadedAt) =>
  XrayImage.create({
    imagingRequestId: request._id,
    visitId: request.visitId,
    patient: request.patient,
    view: 'AP',
    fileUrl: '/uploads/xrays/a.jpg',
    fileName: 'a.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 10,
    uploadedBy: as.radiographer.user._id,
    uploadedAt,
  });

const notification = (user, fields) => Notification.create({ user: user._id, title: 'Message', ...fields });

function refusesOthers(name, own) {
  test('rejects an unknown parameter', async () => assertInvalid(await dashboard(name, own, '?x=1')));
  test('refuses every other role', async () => {
    for (const role of ['admin', 'receptionist', 'doctor', 'radiographer', 'patient']) {
      if (role !== own) assertForbidden(await dashboard(name, role));
    }
  });
}

describe('GET /dashboard/radiology', () => {
  test('shows waiting requests, today’s uploads and upload alerts', async () => {
    const newer = await imaging(await newVisit(), 'pending', minutesAgo(5));
    const older = await imaging(await newVisit(), 'verified', minutesAgo(50));
    await imaging(await newVisit({ status: 'cancelled' }), 'pending');
    const first = await imaging(await newVisit(), 'analyzed');
    const second = await imaging(await newVisit(), 'uploaded');
    await image(first, minutesAgo(0.2));
    await image(second, new Date());
    await image(await imaging(await newVisit(), 'analyzed'), minutesAgo(2 * 24 * 60));

    const { user } = as.radiographer;
    const alert = await notification(user, { type: 'system', link: `/imaging-requests/${newer.id}` });
    await notification(user, { type: 'system', link: `/imaging-requests/${older.id}`, read: true });
    await notification(user, { type: 'xray_requested', link: `/imaging-requests/${newer.id}` });

    const data = assertOk(await dashboard('radiology', 'radiographer'));
    assert.deepEqual(data.pendingRequests.map((r) => r.id), [older.id, newer.id]);
    assert.deepEqual(data.recentUploads.map((r) => r.id), [second.id, first.id]);
    assert.deepEqual(data.alerts.map((a) => a.id), [alert.id]);
  });

  refusesOthers('radiology', 'radiographer');
});

describe('GET /dashboard/doctor', () => {
  test('shows the top of the ready queue and the analyzed X-rays of open cases', async () => {
    await newVisit(); // awaiting: not in queueTop
    const critical = await giveAiResult(await newVisit(), 'critical');
    for (let i = 0; i < 5; i += 1) await giveAiResult(await newVisit(), 'normal');
    const open = await imaging(critical, 'analyzed');
    await imaging(await newVisit({ status: 'completed' }), 'analyzed');

    const data = assertOk(await dashboard('doctor', 'doctor'));
    assert.equal(data.queueTop.length, 5);
    assert.equal(data.queueTop[0].visitId, critical.id);
    assert.equal(data.readyForReview, 6);
    assert.deepEqual(data.pendingReviews.map((r) => r.id), [open.id]);
  });

  refusesOthers('doctor', 'doctor');
});

describe('GET /dashboard/admin', () => {
  test('shows unread alerts, active staff per role and recent activity', async () => {
    await makeStaff('doctor');
    await makeStaff('doctor', { status: 'inactive' });
    const { user } = as.admin;
    const alert = await notification(user, { type: 'analysis_failed' });
    await notification(user, { type: 'system', read: true });
    await ActivityLog.create({ user: user._id, action: 'Logged in', module: 'auth', result: 'success' });

    const data = assertOk(await dashboard('admin', 'admin'));
    assert.deepEqual(data.alerts.map((a) => a.id), [alert.id]);
    assert.deepEqual(data.staffByRole, { admin: 1, receptionist: 1, radiographer: 1, doctor: 2 });
    assert.equal(data.recentActivity[0].action, 'Logged in');
    assert.deepEqual(data.recentActivity[0].user, { id: user.id, name: user.name });
  });

  refusesOthers('admin', 'admin');
});
