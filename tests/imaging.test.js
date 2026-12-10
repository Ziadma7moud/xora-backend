import {
  assertError, assertForbidden, assertInvalid, assertOk, call, makeEveryRole, makePatient, makeVisit,
  minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ImagingRequest, XrayImage } from '../src/models/index.js';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const by = (role) => ({ token: as[role].token });

async function order(minutes, visitOverrides = {}) {
  const patient = await makePatient();
  const visit = await makeVisit(patient, as.receptionist.user, { status: 'waiting_xray', ...visitOverrides });
  const request = await ImagingRequest.create({
    visitId: visit._id,
    patient: patient._id,
    exam: 'Wrist X-ray',
    bodyPart: 'Distal radius / wrist',
    side: 'left',
    views: ['AP', 'Lateral'],
    requestedBy: as.doctor.user._id,
    requestedAt: minutesAgo(minutes),
  });
  return { patient, visit, request };
}

describe('GET /imaging-requests', () => {
  const list = (query = '', who = 'radiographer') => call('GET', `/imaging-requests${query}`, by(who));
  const ids = (res) => assertOk(res).map((r) => r.id);

  test('lists the longest waiting first, without cancelled visits', async () => {
    const recent = await order(5);
    const old = await order(18);
    await order(60, { status: 'cancelled' });
    const res = await list();
    assert.deepEqual(ids(res), [old.request.id, recent.request.id]);
    assert.equal(res.body.meta.total, 2);
    assert.equal(res.body.data[0].waitingMinutes, 18);
    assert.deepEqual(ids(await list('?status=uploaded')), []);
  });

  test('uploadedBy=me is the imaging history', async () => {
    await order(5);
    const { patient, visit, request } = await order(10);
    await XrayImage.create({
      imagingRequestId: request._id,
      visitId: visit._id,
      patient: patient._id,
      view: 'AP',
      fileUrl: '/uploads/xrays/a.jpg',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 10,
      uploadedBy: as.radiographer.user._id,
    });
    const res = await list('?uploadedBy=me');
    assert.deepEqual(ids(res), [request.id]);
    assert.deepEqual(res.body.data[0].uploadedViews, ['AP']);
  });

  test('rejects wrong filters', async () => {
    assertInvalid(await list('?status=lost'));
    assertInvalid(await list('?uploadedBy=someone'));
  });
  test('refuses every other role', async () => {
    for (const role of ['receptionist', 'doctor', 'admin', 'patient']) assertForbidden(await list('', role));
  });
});

describe('GET /imaging-requests/{id}', () => {
  const get = (id, who = 'radiographer', query = '') => call('GET', `/imaging-requests/${id}${query}`, by(who));

  test('shows what radiology needs to verify identity, and nothing more', async () => {
    const { patient, visit, request } = await order(5);
    const data = assertOk(await get(request.id));
    assert.equal(data.visitCode, visit.visitCode);
    assert.equal(data.bodyPart, 'Distal radius / wrist');
    assert.equal(data.patient.fullName, patient.fullName);
    assert.equal(data.patient.dateOfBirth, patient.dateOfBirth);
    assert.deepEqual(
      Object.keys(data.patient).sort(),
      ['age', 'dateOfBirth', 'fullName', 'gender', 'id', 'patientCode'],
    );
    assertOk(await get(request.id, 'doctor'));
  });

  test('answers 404 for an unknown request', async () => {
    assertError(await get('6660a2c1f1e2a3b4c5d6e7f8'), 404, 'NOT_FOUND');
  });
  test('rejects an unknown parameter', async () => assertInvalid(await get('abc', 'radiographer', '?x=1')));
  test('refuses other roles', async () => {
    const { request } = await order(5);
    for (const role of ['receptionist', 'admin', 'patient']) assertForbidden(await get(request.id, role));
  });
});
