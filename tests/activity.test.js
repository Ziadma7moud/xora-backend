// What ends up in the activity log. Uploads and AI results are tested with the imaging flow.
import {
  PASSWORD, assertOk, call, makeEveryRole, patientInput, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

let as;
before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
});

const by = (role) => ({ token: as[role].token });
const post = (path, body, who) => call('POST', path, { ...by(who), body });
const recentActivity = async () => assertOk(await call('GET', '/dashboard/admin', by('admin'))).recentActivity;

describe('activity log', () => {
  test('records sign-ins, also the failed ones', async () => {
    const { email } = as.doctor.user;
    await call('POST', '/auth/login', { body: { email, password: 'wrong-password' } });
    await call('POST', '/auth/login', { body: { email: 'nobody@xora-hospital.eg', password: PASSWORD } });
    const { token } = assertOk(await call('POST', '/auth/login', { body: { email, password: PASSWORD } }));
    await call('POST', '/auth/logout', { token });

    const log = await recentActivity();
    assert.deepEqual(
      log.map(({ action, result, user }) => [action, result, user?.name]),
      [
        ['Signed out', 'success', as.doctor.user.name],
        ['Signed in', 'success', as.doctor.user.name],
        ['Failed sign-in', 'failed', undefined],
        ['Failed sign-in', 'failed', as.doctor.user.name],
      ],
    );
  });

  test('records a patient from registration to completion, by code only', async () => {
    const input = patientInput({ fullName: 'Secret Name' });
    const patient = assertOk(await post('/patients', input, 'receptionist'), 201);
    const visit = assertOk(
      await post('/visits', { patientId: patient.id, reasonForVisit: 'Secret reason' }, 'receptionist'),
      201,
    );
    assertOk(await post(`/visits/${visit.id}/assign`, undefined, 'doctor'));
    const put = (part, body) => call('PUT', `/visits/${visit.id}/${part}`, { ...by('doctor'), body });
    assertOk(
      await put('diagnosis', {
        primaryDiagnosis: { code: 'S52.5', label: 'Distal radius fracture' },
        clinicalFindings: 'Swelling.',
        disposition: 'discharge',
        isDraft: false,
      }),
    );
    assertOk(await put('report', { findingsAndPlan: 'Cast.', isDraft: false }));
    assertOk(await post(`/visits/${visit.id}/complete`, undefined, 'doctor'));

    const log = await recentActivity();
    assert.deepEqual(
      log.map(({ action, module }) => [module, action]),
      [
        ['clinical', `Completed visit ${visit.visitCode}`],
        ['visits', `Opened visit ${visit.visitCode}`],
        ['patients', `Registered patient ${patient.patientCode}`],
      ],
    );
    assert.doesNotMatch(JSON.stringify(log), /Secret|radius/);
  });

  test('records nothing for an action that was refused', async () => {
    await post('/patients', {}, 'receptionist');
    await post('/visits', { patientId: '6660a2c1f1e2a3b4c5d6e7f8', reasonForVisit: 'x' }, 'receptionist');
    assert.deepEqual(await recentActivity(), []);
  });
});
