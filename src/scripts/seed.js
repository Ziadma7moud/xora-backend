// Creates one test user per role. Safe to run again: it never deletes anything, and it
// sets the test users back to the values below.
import { connectDb, disconnectDb } from '../config/db.js';
import { env } from '../config/env.js';
import { DEFAULT_ROLES } from '../constants/roles.js';
import { Department, DiagnosisCode, Medication, Patient, Role, Settings, User } from '../models/index.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { nextPatientCode } from '../utils/sequence.js';

const DEPARTMENTS = ['Emergency', 'Radiology', 'Reception', 'Administration'];

// The dropdowns of the doctor's case.
const DIAGNOSIS_CODES = [
  { code: 'S42.0', label: 'Clavicle fracture' },
  { code: 'S52.5', label: 'Distal radius fracture' },
  { code: 'S62.0', label: 'Scaphoid fracture' },
  { code: 'S62.6', label: 'Finger fracture' },
  { code: 'S63.5', label: 'Wrist sprain' },
  { code: 'S82.6', label: 'Lateral malleolus fracture' },
  { code: 'S92.3', label: 'Metatarsal fracture' },
  { code: 'S93.4', label: 'Ankle sprain' },
];
const MEDICATIONS = [
  'Ibuprofen 400 mg tablet',
  'Paracetamol 500 mg tablet',
  'Diclofenac gel 1%',
  'Naproxen 250 mg tablet',
  'Tramadol 50 mg capsule',
];

const STAFF = [
  { role: 'admin', name: 'Sara Hassan', email: 'sara.hassan@xora-hospital.eg', phone: '01012345671', department: 'Administration', shift: 'Morning · 08:00–16:00' },
  { role: 'receptionist', name: 'Mona Fathy', email: 'mona.fathy@xora-hospital.eg', phone: '01012345672', department: 'Reception', shift: 'Morning · 08:00–16:00' },
  { role: 'doctor', name: 'Dr. Karim Adel', email: 'karim.adel@xora-hospital.eg', phone: '01012345673', department: 'Emergency', shift: 'Evening · 16:00–00:00' },
  { role: 'radiographer', name: 'Omar Nabil', email: 'omar.nabil@xora-hospital.eg', phone: '01012345674', department: 'Radiology', shift: 'Morning · 08:00–16:00' },
];

const PATIENT = {
  nationalId: '29708211234567',
  fullName: 'Mona Adel',
  dateOfBirth: '1997-08-21',
  gender: 'female',
  phone: '01012345678',
  emergencyContact: { name: 'Hany Adel', phone: '01012345679' },
  allergies: 'No known allergies',
  medicalConditions: 'None reported',
  appActivated: true,
};

async function seed() {
  for (const role of DEFAULT_ROLES) {
    await Role.updateOne({ key: role.key }, { $setOnInsert: role }, { upsert: true });
  }
  // Also turns two-step login off in databases seeded before the team postponed it.
  await Settings.updateOne(
    { key: 'global' },
    { $set: { 'security.adminTwoStep': false } },
    { upsert: true, setDefaultsOnInsert: true },
  );

  for (const { code, label } of DIAGNOSIS_CODES) {
    await DiagnosisCode.updateOne({ code }, { label }, { upsert: true });
  }
  for (const name of MEDICATIONS) {
    await Medication.updateOne({ name }, {}, { upsert: true });
  }

  const departmentIds = {};
  for (const name of DEPARTMENTS) {
    const department = await Department.findOneAndUpdate({ name }, {}, { upsert: true, returnDocument: 'after' });
    departmentIds[name] = department._id;
  }

  const passwordHash = await hashPassword(env.seedPassword);

  for (const { department, ...person } of STAFF) {
    const user = (await User.findOne({ email: person.email })) ?? new User();
    user.set({ ...person, department: departmentIds[department], status: 'active' });
    user.set({ failedLogins: 0, firstFailedAt: undefined, lockedAt: undefined, lockedUntil: undefined });
    // Only a real change of password moves passwordChangedAt (which also ends old sessions).
    const stored = user.isNew ? null : (await User.findById(user._id).select('+passwordHash')).passwordHash;
    // Also before it can expire, so the test users never stop working after a while.
    const old = Date.now() - user.passwordChangedAt > 30 * 24 * 60 * 60_000;
    if (!user.passwordChangedAt || old || !(await verifyPassword(env.seedPassword, stored))) {
      user.set({ passwordHash, passwordChangedAt: new Date() });
    }
    await user.save();
  }

  const patient =
    (await Patient.findOne({ nationalId: PATIENT.nationalId })) ??
    new Patient({ nationalId: PATIENT.nationalId, patientCode: await nextPatientCode() });
  patient.set({ ...PATIENT, passwordHash });
  await patient.save();

  console.table([
    ...STAFF.map(({ role, email }) => ({ role, login: email, password: env.seedPassword })),
    { role: 'patient', login: PATIENT.phone, password: env.seedPassword },
  ]);
}

if (env.isProduction) {
  console.error('The seed creates accounts with a known password, so it does not run in production.');
  process.exit(1);
}

try {
  await connectDb();
  await seed();
} catch (err) {
  console.error('Seed failed:', err);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
