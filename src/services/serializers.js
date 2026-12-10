// Turn documents into the exact shapes of the contract.
import { DEFAULT_ROLES } from '../constants/roles.js';
import { OPEN_VISIT_STATUSES } from '../constants/enums.js';
import { Role, Visit } from '../models/index.js';

async function permissionsOf(roleKey) {
  const role = await Role.findOne({ key: roleKey }).lean();
  return role?.permissions ?? DEFAULT_ROLES.find(({ key }) => key === roleKey).permissions;
}

// Contract schema: User
export async function toUser(user) {
  await user.populate('department');
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    department: user.department ? { id: user.department.id, name: user.department.name } : undefined,
    status: user.status,
    permissions: await permissionsOf(user.role),
    lastActiveAt: user.lastActiveAt,
    createdAt: user.createdAt,
  };
}

// Contract schema: Patient
export async function toPatient(patient) {
  const openVisit = await Visit.exists({ patient: patient._id, status: { $in: OPEN_VISIT_STATUSES } });
  return {
    id: patient.id,
    patientCode: patient.patientCode,
    nationalId: patient.nationalId,
    fullName: patient.fullName,
    dateOfBirth: patient.dateOfBirth,
    age: patient.age,
    gender: patient.gender,
    phone: patient.phone,
    emergencyContact: { name: patient.emergencyContact.name, phone: patient.emergencyContact.phone },
    allergies: patient.allergies,
    medicalConditions: patient.medicalConditions,
    hasOpenVisit: Boolean(openVisit),
    isIncomplete: patient.isIncomplete,
    appActivated: patient.appActivated,
    createdAt: patient.createdAt,
  };
}
