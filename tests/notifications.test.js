import {
  assertError, assertForbidden, assertInvalid, assertOk, call, makeEveryRole, minutesAgo, resetDb, startApi, stopApi,
} from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Notification } from '../src/models/index.js';

let as;
let older;
let newer;
let someoneElses;

before(startApi);
after(stopApi);
beforeEach(async () => {
  await resetDb();
  as = await makeEveryRole();
  const note = (user, title, extra) => Notification.create({ user: user._id, type: 'system', title, ...extra });
  older = await note(as.receptionist.user, 'Older', { read: true, createdAt: minutesAgo(10) });
  newer = await note(as.receptionist.user, 'Newer');
  someoneElses = await note(as.doctor.user, 'For the doctor');
});

const reception = () => ({ token: as.receptionist.token });
const patientApp = () => ({ token: as.patient.token });

describe('GET /notifications', () => {
  test('lists own notifications, newest first', async () => {
    const res = await call('GET', '/notifications', reception());
    assert.deepEqual(assertOk(res).map((n) => n.title), ['Newer', 'Older']);
    assert.deepEqual(res.body.meta, { page: 1, limit: 20, total: 2 });
  });
  test('filters unread and pages', async () => {
    assert.deepEqual(assertOk(await call('GET', '/notifications?unread=true', reception())).map((n) => n.title), ['Newer']);
    assert.deepEqual(assertOk(await call('GET', '/notifications?page=2&limit=1', reception())).map((n) => n.title), ['Older']);
  });
  test('rejects a limit over 100', async () => assertInvalid(await call('GET', '/notifications?limit=101', reception())));
  test('refuses a patient', async () => assertForbidden(await call('GET', '/notifications', patientApp())));
});

describe('PATCH /notifications/{id}/read', () => {
  const read = (id, who, query = '') => call('PATCH', `/notifications/${id}/read${query}`, who);

  test('marks one as read', async () => {
    assertOk(await read(newer.id, reception()));
    assert.equal((await Notification.findById(newer.id)).read, true);
  });
  test("hides someone else's notification", async () => {
    assertError(await read(someoneElses.id, reception()), 404, 'NOT_FOUND');
  });
  test('answers 404 for a bad id', async () => assertError(await read('abc', reception()), 404, 'NOT_FOUND'));
  test('rejects an unknown parameter', async () => assertInvalid(await read(older.id, reception(), '?x=1')));
  test('refuses a patient', async () => assertForbidden(await read(newer.id, patientApp())));
});

describe('PATCH /notifications/read-all', () => {
  test('marks only own notifications as read', async () => {
    assertOk(await call('PATCH', '/notifications/read-all', reception()));
    assert.equal(await Notification.countDocuments({ read: false }), 1);
    assert.equal((await Notification.findById(someoneElses.id)).read, false);
  });
  test('rejects an unknown parameter', async () => {
    assertInvalid(await call('PATCH', '/notifications/read-all?x=1', reception()));
  });
  test('refuses a patient', async () => {
    assertForbidden(await call('PATCH', '/notifications/read-all', patientApp()));
  });
});
