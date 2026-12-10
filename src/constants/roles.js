// Permissions that open patient data. The admin role can never have them.
export const MEDICAL_PERMISSIONS = [
  'patients.write',
  'patients.view',
  'imaging.view',
  'imaging.upload',
  'analysis.view',
  'clinical.view',
  'clinical.write',
];

// Starting permissions of each staff role. An admin can change them, except the locked ones.
export const DEFAULT_ROLES = [
  {
    key: 'admin',
    name: 'Admin',
    description: 'Manages staff, roles, settings and the activity log.',
    permissions: ['staff.manage', 'roles.manage', 'activity.view', 'settings.manage'],
    lockedPermissions: ['staff.manage', 'roles.manage'],
  },
  {
    key: 'receptionist',
    name: 'Receptionist',
    description: 'Registers patients and opens emergency visits.',
    permissions: ['patients.write', 'patients.view'],
    lockedPermissions: [],
  },
  {
    key: 'radiographer',
    name: 'Radiology Technician',
    description: 'Verifies patients and uploads X-ray views.',
    permissions: ['imaging.view', 'imaging.upload', 'analysis.view'],
    lockedPermissions: [],
  },
  {
    key: 'doctor',
    name: 'Doctor',
    description: 'Examines patients, orders X-rays and completes cases.',
    permissions: ['patients.view', 'imaging.view', 'analysis.view', 'clinical.view', 'clinical.write'],
    lockedPermissions: [],
  },
];
