// The four staff roles. Their permissions are what the screens show; which endpoints a role may
// call is fixed by the contract (x-roles).
import { PERMISSIONS } from '../../constants/enums.js';
import { DEFAULT_ROLES, MEDICAL_PERMISSIONS } from '../../constants/roles.js';
import { Role, User } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { ApiError } from '../../utils/ApiError.js';

// The saved role, or the starting one when the database was never seeded.
async function toRoleInfo(defaults, staffCount) {
  const saved = await Role.findOne({ key: defaults.key }).lean();
  const { key, name, description, permissions } = saved ?? defaults;
  return {
    key,
    name,
    description,
    staffCount,
    permissions: [...permissions],
    lockedPermissions: [...defaults.lockedPermissions],
  };
}

// Active accounts, like the admin dashboard.
const countStaff = (role) => User.countDocuments({ role, status: 'active' });

export function list() {
  return Promise.all(DEFAULT_ROLES.map(async (role) => toRoleInfo(role, await countStaff(role.key))));
}

export async function update(key, permissions, admin) {
  const defaults = DEFAULT_ROLES.find((role) => role.key === key);
  const wanted = PERMISSIONS.filter((permission) => permissions.includes(permission));

  const removed = defaults.lockedPermissions.filter((permission) => !wanted.includes(permission));
  if (removed.length) {
    throw ApiError.conflict(`These permissions are locked and cannot be removed: ${removed.join(', ')}`);
  }
  const medical = key === 'admin' ? wanted.filter((p) => MEDICAL_PERMISSIONS.includes(p)) : [];
  if (medical.length) {
    throw ApiError.conflict(`The admin cannot see patient data, so it cannot have: ${medical.join(', ')}`);
  }

  const staffCount = await countStaff(key);
  const before = (await toRoleInfo(defaults, staffCount)).permissions;
  const { name, description, lockedPermissions } = defaults;
  await Role.updateOne(
    { key },
    { $set: { permissions: wanted }, $setOnInsert: { name, description, lockedPermissions } },
    { upsert: true },
  );

  const changes = [
    ...wanted.filter((p) => !before.includes(p)).map((p) => `+${p}`),
    ...before.filter((p) => !wanted.includes(p)).map((p) => `-${p}`),
  ];
  if (changes.length) {
    await logActivity(admin, 'roles', `Changed the permissions of the ${name} role: ${changes.join(', ')}`);
  }
  return toRoleInfo(defaults, staffCount);
}
