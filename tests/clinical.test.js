// The doctor's case: bundle, diagnosis, report, prescription, completion.
import {
  assertError, assertForbidden, assertInvalid, assertOk, call, fetchFile, giveAiResult, makeEveryRole,
  makePatient, makeStaff, makeVisit, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Analysis, DiagnosisCode, ImagingRequest, Medication, Notification } from '../src/models/index.js';

const UNKNOWN_ID = '6660a2c1f1e2a3b4c5d6e7f8';
const OTHER_ROLES = ['receptionist', 'radiographer', 'admin', 'patient'];

const DIAGNOSIS = {
  primaryDiagnosis: { code: 'S52.5', label: 'Distal radius fracture' },
  clinicalFindings: 'Swelling and tenderness over the distal radius.',
  severity: 'moderate',
  disposition: 'discharge_follow_up',
  isDraft: false,
};
const REPORT = {
  findingsAndPlan: 'Closed fracture. Cast for six weeks.',
  patientSummary: 'You have a small crack in the wrist bone.',
  isDraft: false,
};
const PRESCRIPTION = {
  medications: [
    { name: 'Ibuprofen 400 mg tablet', dose: '1 tablet', route: 'oral', frequency: 'Every 8 hours', duration: '5 days' },
  ],
  instructions: 'Take with food.',
};

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const by = (role) => ({ token: as[role].token });
const getCase = (id, who = 'doctor') => call('GET', `/visits/${id}/case`, by(who));
const put = (id, part, body, options = by('doctor')) => call('PUT', `/visits/${id}/${part}`, { ...options, body });
const complete = (id, options = by('doctor')) => call('POST', `/visits/${id}/complete`, options);

async function newVisit(patientFields) {
  return makeVisit(await makePatient(patientFields), as.receptionist.user);
}

async function taken(visit) {
  assertOk(await call('POST', `/visits/${visit.id}/assign`, by('doctor')));
  return visit;
}

// A case without an X-ray, held by the doctor.
const myCase = async (patientFields) => taken(await newVisit(patientFields));

async function addAiResult(visit) {
  const request = await ImagingRequest.create({
    visitId: visit._id,
    patient: visit.patient,
    exam: 'Wrist X-ray',
    bodyPart: 'Distal radius / wrist',
    side: 'left',
    views: ['AP'],
    status: 'analyzed',
    requestedBy: as.doctor.user._id,
  });
  await Analysis.create({
    imagingRequestId: request._id,
    visitId: visit._id,
    status: 'completed',
    suspicion: 78,
    attempts: 1,
    startedAt: new Date(),
    completedAt: new Date(),
  });
}

// A case that went through imaging, back with the doctor for the review.
async function myReviewCase() {
  const visit = await giveAiResult(await newVisit(), 'critical');
  await addAiResult(visit);
  return taken(visit);
}

async function written(visit, diagnosis = DIAGNOSIS) {
  assertOk(await put(visit.id, 'diagnosis', diagnosis));
  assertOk(await put(visit.id, 'report', REPORT));
  return visit;
}

describe('GET /visits/{id}/case', () => {
  test('returns an empty case before anything is written', async () => {
    const visit = await myCase();
    const data = assertOk(await getCase(visit.id));
    assert.equal(data.visit.id, visit.id);
    assert.equal(data.patient.id, String(visit.patient));
    assert.deepEqual([data.imagingRequests, data.images], [[], []]);
    assert.deepEqual([data.analysis, data.diagnosis, data.report, data.prescription], [null, null, null, null]);
    assert.deepEqual(data.nextSteps.filter((s) => !s.optional).map((s) => [s.key, s.done]), [
      ['diagnosis', false], ['report', false], ['complete', false],
    ]);
  });

  test('returns everything once it is written', async () => {
    const visit = await written(await myReviewCase(), { ...DIAGNOSIS, aiComparison: 'agree' });
    assertOk(await put(visit.id, 'prescription', PRESCRIPTION));
    const data = assertOk(await getCase(visit.id));
    assert.equal(data.imagingRequests.length, 1);
    assert.equal(data.analysis.suspicion, 78);
    assert.equal(data.diagnosis.aiComparison, 'agree');
    assert.equal(data.report.findingsAndPlan, REPORT.findingsAndPlan);
    assert.equal(data.prescription.medications.length, 1);
    const done = data.nextSteps.filter((s) => s.done).map((s) => s.key);
    assert.deepEqual(done, ['xray_ordered', 'ai_completed', 'diagnosis', 'report', 'prescription']);
  });

  test('answers 404 for an unknown visit', async () =>
    assertError(await getCase(UNKNOWN_ID), 404, 'NOT_FOUND'));
  test('rejects an unknown parameter', async () =>
    assertInvalid(await call('GET', `/visits/${UNKNOWN_ID}/case?x=1`, by('doctor'))));
  test('refuses every other role', async () => {
    for (const role of OTHER_ROLES) assertForbidden(await getCase(UNKNOWN_ID, role));
  });
});

describe('PUT /visits/{id}/diagnosis', () => {
  test('saves a final diagnosis with no X-ray and no verdict on the AI', async () => {
    const visit = await myCase();
    const data = assertOk(await put(visit.id, 'diagnosis', DIAGNOSIS));
    assert.deepEqual(data.primaryDiagnosis, DIAGNOSIS.primaryDiagnosis);
    assert.equal(data.aiComparison, null);
    assert.equal(data.doctor, as.doctor.user.name);
    const bundle = assertOk(await getCase(visit.id));
    assert.equal(bundle.visit.disposition, 'discharge_follow_up');
    assert.equal(bundle.visit.timeline.at(-1).event, 'diagnosis_saved');
  });

  test('saves an empty draft, then replaces it', async () => {
    const visit = await myCase();
    const draft = assertOk(await put(visit.id, 'diagnosis', { isDraft: true }));
    assert.equal(draft.isDraft, true);
    assert.equal(draft.clinicalFindings, undefined);
    const final = assertOk(await put(visit.id, 'diagnosis', DIAGNOSIS));
    assert.equal(final.id, draft.id);
  });

  test('approves or rejects the AI result', async () => {
    const visit = await myReviewCase();
    for (const aiComparison of ['agree', 'disagree', 'unclear']) {
      const data = assertOk(await put(visit.id, 'diagnosis', { ...DIAGNOSIS, aiComparison }));
      assert.equal(data.aiComparison, aiComparison);
    }
  });

  test('needs the verdict when there is an AI result', async () => {
    const visit = await myReviewCase();
    const error = assertInvalid(await put(visit.id, 'diagnosis', DIAGNOSIS));
    assert.deepEqual(error.fields, { aiComparison: 'required' });
  });

  test('lists what a final diagnosis is missing', async () => {
    const visit = await myCase();
    const error = assertInvalid(await put(visit.id, 'diagnosis', { isDraft: false, clinicalFindings: '  ' }));
    assert.deepEqual(Object.keys(error.fields), ['primaryDiagnosis', 'clinicalFindings', 'disposition']);
  });

  test('rejects a body the contract does not allow', async () => {
    const visit = await myCase();
    assertInvalid(await put(visit.id, 'diagnosis', {}));
    assertInvalid(await put(visit.id, 'diagnosis', { ...DIAGNOSIS, disposition: 'home' }));
  });

  test('answers 409 unless this doctor holds the case', async () => {
    assertError(await put((await newVisit()).id, 'diagnosis', DIAGNOSIS), 409, 'CONFLICT');
    const other = await makeStaff('doctor');
    assertError(await put((await myCase()).id, 'diagnosis', DIAGNOSIS, { token: other.token }), 409, 'CONFLICT');
  });

  test('refuses every other role', async () => {
    for (const role of OTHER_ROLES) assertForbidden(await put(UNKNOWN_ID, 'diagnosis', DIAGNOSIS, by(role)));
  });
});

describe('PUT /visits/{id}/report', () => {
  test('saves an empty draft, then the final report', async () => {
    const visit = await myCase();
    const draft = assertOk(await put(visit.id, 'report', { findingsAndPlan: '', isDraft: true }));
    assert.equal(draft.pdfUrl, null);
    const final = assertOk(await put(visit.id, 'report', REPORT));
    assert.equal(final.id, draft.id);
    assert.equal(final.visitCode, visit.visitCode);
  });

  test('needs text in a final report', async () => {
    const visit = await myCase();
    const error = assertInvalid(await put(visit.id, 'report', { findingsAndPlan: ' ', isDraft: false }));
    assert.deepEqual(error.fields, { findingsAndPlan: 'required' });
    assertInvalid(await put(visit.id, 'report', { findingsAndPlan: 'x' }));
  });

  test('answers 409 unless this doctor holds the case', async () =>
    assertError(await put((await newVisit()).id, 'report', REPORT), 409, 'CONFLICT'));

  test('refuses every other role', async () => {
    for (const role of OTHER_ROLES) assertForbidden(await put(UNKNOWN_ID, 'report', REPORT, by(role)));
  });
});

describe('PUT /visits/{id}/prescription', () => {
  test('saves it and warns about an allergy on file', async () => {
    const visit = await myCase({ allergies: 'Penicillin (skin rash)' });
    const data = assertOk(await put(visit.id, 'prescription', PRESCRIPTION));
    assert.equal(data.allergyWarning, 'Allergy on record: Penicillin (skin rash)');
    assert.deepEqual(data.medications, PRESCRIPTION.medications);
  });

  test('has no warning without an allergy', async () => {
    for (const allergies of ['No known allergies', 'None', undefined]) {
      const visit = await myCase({ allergies });
      assert.equal(assertOk(await put(visit.id, 'prescription', PRESCRIPTION)).allergyWarning, null);
    }
  });

  test('rejects an empty list or an incomplete medication', async () => {
    const visit = await myCase();
    assertInvalid(await put(visit.id, 'prescription', { medications: [] }));
    const [medication] = PRESCRIPTION.medications;
    assertInvalid(await put(visit.id, 'prescription', { medications: [{ ...medication, route: 'nasal' }] }));
    assertInvalid(await put(visit.id, 'prescription', { medications: [{ ...medication, dose: '  ' }] }));
    assertInvalid(await put(visit.id, 'prescription', {}));
  });

  test('refuses every other role', async () => {
    for (const role of OTHER_ROLES) {
      assertForbidden(await put(UNKNOWN_ID, 'prescription', PRESCRIPTION, by(role)));
    }
  });
});

describe('GET /diagnoses/codes and /medications', () => {
  beforeEach(async () => {
    await DiagnosisCode.create([
      { code: 'S93.4', label: 'Ankle sprain' },
      { code: 'S52.5', label: 'Distal radius fracture' },
    ]);
    await Medication.create([{ name: 'Paracetamol 500 mg tablet' }, { name: 'Ibuprofen 400 mg tablet' }]);
  });

  test('lists and searches the codes', async () => {
    const all = assertOk(await call('GET', '/diagnoses/codes', by('doctor')));
    assert.deepEqual(all.map((c) => c.code), ['S52.5', 'S93.4']);
    for (const search of ['radius', 's52']) {
      const found = assertOk(await call('GET', `/diagnoses/codes?search=${search}`, by('doctor')));
      assert.deepEqual(found, [{ code: 'S52.5', label: 'Distal radius fracture' }]);
    }
  });

  test('lists and searches the medications', async () => {
    assert.equal(assertOk(await call('GET', '/medications', by('doctor'))).length, 2);
    assert.deepEqual(assertOk(await call('GET', '/medications?search=ibu', by('doctor'))), ['Ibuprofen 400 mg tablet']);
  });

  test('reject an unknown parameter and every other role', async () => {
    for (const path of ['/diagnoses/codes', '/medications']) {
      assertInvalid(await call('GET', `${path}?x=1`, by('doctor')));
      for (const role of OTHER_ROLES) assertForbidden(await call('GET', path, by(role)));
    }
  });
});

describe('POST /visits/{id}/complete', () => {
  test('completes a case with no X-ray, with no priority, and builds the PDFs', async () => {
    const visit = await written(await myCase());
    assertOk(await put(visit.id, 'prescription', PRESCRIPTION));
    const data = assertOk(await complete(visit.id));
    assert.equal(data.status, 'completed');
    assert.equal(data.priority, null);
    assert.equal(data.dueAt, null);
    assert.equal(data.disposition, 'discharge_follow_up');
    assert.ok(data.completedAt);
    assert.equal(data.timeline.at(-1).event, 'completed');

    const { report, prescription } = assertOk(await getCase(visit.id));
    for (const url of [report.pdfUrl, prescription.pdfUrl]) {
      assert.ok(url.startsWith('http://files.xora.test/uploads/'), url);
      const file = await fetchFile(url);
      assert.equal(file.status, 200);
      assert.equal(file.headers.get('content-type'), 'application/pdf');
      assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    }
    assert.ok(await Notification.exists({ patient: visit.patient, type: 'documents_ready' }));
    assert.equal(assertOk(await call('GET', '/queue', by('doctor'))).counts.all, 0);
  });

  test('completes a reviewed case without a prescription', async () => {
    const visit = await written(await myReviewCase(), { ...DIAGNOSIS, aiComparison: 'disagree' });
    const data = assertOk(await complete(visit.id));
    assert.equal(data.status, 'completed');
    assert.equal(data.priority, 'critical');
  });

  test('lists what is missing', async () => {
    const visit = await myCase();
    const nothing = assertInvalid(await complete(visit.id));
    assert.deepEqual(Object.keys(nothing.fields), ['diagnosis', 'report', 'disposition']);

    assertOk(await put(visit.id, 'diagnosis', DIAGNOSIS));
    assertOk(await put(visit.id, 'report', { ...REPORT, isDraft: true }));
    assert.deepEqual(assertInvalid(await complete(visit.id)).fields, { report: 'required' });
  });

  test('asks for the verdict when the diagnosis was written before the AI result', async () => {
    const visit = await written(await myCase());
    await addAiResult(visit);
    assert.deepEqual(assertInvalid(await complete(visit.id)).fields, { aiComparison: 'required' });
  });

  test('answers 409 the second time, and to a doctor who does not hold the case', async () => {
    const visit = await written(await myCase());
    const other = await makeStaff('doctor');
    assertError(await complete(visit.id, { token: other.token }), 409, 'CONFLICT');
    assertOk(await complete(visit.id));
    assertError(await complete(visit.id), 409, 'CONFLICT');
    assertError(await put(visit.id, 'report', REPORT), 409, 'CONFLICT');
  });

  test('refuses every other role', async () => {
    for (const role of OTHER_ROLES) assertForbidden(await complete(UNKNOWN_ID, by(role)));
  });
});
