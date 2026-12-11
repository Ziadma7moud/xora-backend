import { Counter } from '../models/Counter.js';

async function nextNumber(name) {
  const counter = await Counter.findByIdAndUpdate(
    name,
    { $inc: { value: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  return counter.value;
}

// PT-000001, PT-000002, ...
export async function nextPatientCode() {
  return `PT-${String(await nextNumber('patient')).padStart(6, '0')}`;
}

// STF-0001, STF-0002, ...
export async function nextStaffId() {
  return `STF-${String(await nextNumber('staff')).padStart(4, '0')}`;
}

// ER-2026-00001, ... The number restarts every year.
export async function nextVisitCode(now = new Date()) {
  const year = now.getUTCFullYear();
  return `ER-${year}-${String(await nextNumber(`visit-${year}`)).padStart(5, '0')}`;
}
