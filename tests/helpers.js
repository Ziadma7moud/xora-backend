import './env.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { Patient, User, Visit } from '../src/models/index.js';
import { signToken } from '../src/services/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { nextPatientCode, nextVisitCode } from '../src/utils/sequence.js';

export const PASSWORD = 'Str0ngPass!';

let server;
let baseUrl;

export async function startApi() {
  await connectDb();
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
}

export async function stopApi() {
  server.close();
  server.closeAllConnections();
  assert.match(mongoose.connection.name, /^xora_test_/);
  await mongoose.connection.dropDatabase();
  await disconnectDb();
  await rm(env.uploadDir, { recursive: true, force: true });
}

// Empties every collection but keeps the indexes.
export const resetDb = () =>
  Promise.all(Object.values(mongoose.models).map((model) => model.deleteMany({})));

// A FormData body is sent as multipart, anything else as JSON.
export async function call(method, path, { token, body, headers } = {}) {
  const json = body && !(body instanceof FormData);
  const res = await fetch(baseUrl + path, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(json && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: json ? JSON.stringify(body) : body,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// For the endpoints that answer with a file instead of JSON.
export const download = (path, token) => fetch(baseUrl + path, { headers: { authorization: `Bearer ${token}` } });

// For uploaded files, which are outside /api. File links point at PUBLIC_BASE_URL, so the
// same path is fetched from the test server.
export function fetchFile(url) {
  const { pathname, search } = new URL(url);
  return fetch(new URL(pathname + search, baseUrl));
}

export function assertOk(res, status = 200) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.success, true);
  return res.body.data;
}

export function assertError(res, status, code) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, code);
  return res.body.error;
}

export const assertInvalid = (res) => assertError(res, 400, 'VALIDATION_ERROR');
export const assertForbidden = (res) => assertError(res, 403, 'FORBIDDEN');

let counter = 0;
const unique = () => String(++counter).padStart(4, '0');

export async function makeStaff(role, overrides = {}) {
  const user = await User.create({
    name: `Test ${role}`,
    email: `${role}.${unique()}@xora-hospital.eg`,
    role,
    status: 'active',
    passwordHash: await hashPassword(PASSWORD),
    ...overrides,
  });
  return { user, token: signToken(user.id, role) };
}

// One logged-in account per role, plus a patient-app account.
export async function makeEveryRole() {
  const staff = {};
  for (const role of ['admin', 'receptionist', 'doctor', 'radiographer']) {
    staff[role] = await makeStaff(role);
  }
  const patient = await makePatient({ appActivated: true, phone: '01099999999' });
  staff.patient = { patient, token: signToken(patient.id, 'patient') };
  return staff;
}

export function patientInput(overrides = {}) {
  const n = unique();
  return {
    nationalId: `2970821123${n}`,
    fullName: `Patient ${n}`,
    dateOfBirth: '1997-08-21',
    gender: 'female',
    phone: `0101234${n}`,
    emergencyContact: { name: 'Hany Adel', phone: '01012345679' },
    ...overrides,
  };
}

export async function makePatient(overrides = {}) {
  return Patient.create({ ...patientInput(overrides), patientCode: await nextPatientCode() });
}

export async function makeVisit(patient, creator, overrides = {}) {
  return Visit.create({
    visitCode: await nextVisitCode(),
    patient: patient._id,
    reasonForVisit: 'Left wrist pain after a fall',
    createdBy: creator._id,
    ...overrides,
  });
}

export const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000);

// What the AI module will do: all the priority fields at once.
export async function giveAiResult(visit, priority, { dueAt = new Date(), setAt = minutesAgo(30) } = {}) {
  visit.set({
    status: 'waiting_doctor',
    priority,
    priorityAnalysis: new mongoose.Types.ObjectId(),
    prioritySetAt: setAt,
    dueAt,
    maxWaitMinutes: 0,
  });
  return visit.save();
}
