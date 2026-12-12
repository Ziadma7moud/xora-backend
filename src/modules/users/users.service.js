// Staff accounts, managed by the admin.
import { isValidObjectId } from 'mongoose';
import { env } from '../../config/env.js';
import { AuthToken, Department, User, Visit } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { issueLinkToken } from '../../services/authTokens.js';
import { unlockAccount } from '../../services/lockout.js';
import { sendEmail } from '../../services/mailer.js';
import { toUser } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { notifyPatient } from '../../services/patientNotifications.js';
import { escapeRegex } from '../../utils/escapeRegex.js';
import { withLock } from '../../utils/lock.js';
import { paging } from '../../utils/pagination.js';

const SORTS = {
  name: { name: 1, _id: 1 },
  '-name': { name: -1, _id: -1 },
  lastActiveAt: { lastActiveAt: 1, _id: 1 },
  '-lastActiveAt': { lastActiveAt: -1, _id: -1 },
};

const invalid = (field, problem) => ApiError.validation(`${field} ${problem}`, { [field]: problem });

const emailTaken = () => ApiError.conflict('A staff member already uses this email');

async function findUser(id) {
  const user = await User.findById(id).select('+passwordHash');
  if (!user) throw ApiError.notFound('Staff member not found');
  return user;
}

async function findDepartment(id) {
  const department = isValidObjectId(id) && (await Department.findById(id));
  if (!department) throw invalid('departmentId', 'is not a department');
  return department;
}

function cleanName(name) {
  const trimmed = name.trim();
  if (!trimmed) throw invalid('name', 'required');
  return trimmed;
}

async function sendInvite(user) {
  const token = await issueLinkToken('staff_invite', user._id);
  await sendEmail(user.email, `You are invited to Xora. Set your password: ${env.frontendUrl}/accept-invite?token=${token}`);
}

// The system must never be left without someone who can manage it.
async function keepAnAdmin(user) {
  if (user.role !== 'admin' || user.status !== 'active') return;
  if (!(await User.exists({ role: 'admin', status: 'active', _id: { $ne: user._id } }))) {
    throw ApiError.conflict('This is the only active admin');
  }
}

// A doctor who can no longer work gives their open cases back to the queue. Otherwise nobody else
// could take them.
async function releaseCases(doctorId) {
  const held = { assignedDoctor: doctorId, status: { $in: ['called', 'in_review'] } };
  const returned = await Visit.find(held);
  await Visit.updateMany({ ...held, priority: { $ne: null } }, { status: 'waiting_doctor', assignedDoctor: null });
  await Visit.updateMany({ ...held, priority: null }, { status: 'registered', assignedDoctor: null });
  await Visit.updateMany({ assignedDoctor: doctorId, status: 'waiting_xray' }, { assignedDoctor: null });
  for (const visit of returned) await notifyPatient(visit, 'waiting_doctor');
}

export async function list(query) {
  const { page, limit, skip } = paging(query);
  const filter = {};
  const text = query.search?.trim();
  if (text) {
    const match = new RegExp(escapeRegex(text), 'i');
    filter.$or = [{ name: match }, { email: match }, { phone: match }];
  }
  if (query.role) filter.role = query.role;
  if (query.status) filter.status = query.status;
  if (query.departmentId) {
    if (!isValidObjectId(query.departmentId)) throw invalid('departmentId', 'is not a department');
    filter.department = query.departmentId;
  }

  const [found, total] = await Promise.all([
    // The collation sorts names without caring about capital letters.
    User.find(filter).collation({ locale: 'en', strength: 2 }).sort(SORTS[query.sort ?? 'name']).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);
  return { items: await Promise.all(found.map(toUser)), meta: { page, limit, total } };
}

export async function getDetails(id) {
  return toUser(await findUser(id));
}

// The account starts as `invited`, until the person sets a password from the email.
export async function create({ name, email, phone, role, departmentId, shift }, admin) {
  const fields = {
    name: cleanName(name),
    email: email.trim().toLowerCase(),
    phone,
    role,
    department: (await findDepartment(departmentId))._id,
    shift,
  };
  if (await User.exists({ email: fields.email })) throw emailTaken();

  let user;
  try {
    user = await User.create(fields);
  } catch (err) {
    if (err.code === 11000) throw emailTaken();
    throw err;
  }
  await sendInvite(user);
  await logActivity(admin, 'users', `Added staff member ${user.name} (${user.role})`);
  return toUser(user);
}

export function update(id, { name, phone, role, departmentId, shift }, admin) {
  // One at a time, so two admins cannot demote each other at the same moment.
  return withLock('staff', async () => {
    const user = await findUser(id);
    const oldRole = user.role;
    const roleChanges = role !== undefined && role !== oldRole;
    if (roleChanges) {
      if (user.id === admin.id) throw ApiError.conflict('You cannot change your own role');
      await keepAnAdmin(user);
      user.role = role;
    }
    if (name !== undefined) user.name = cleanName(name);
    if (phone !== undefined) user.phone = phone;
    const oldShift = user.shift ?? '';
    const shiftChanges = shift !== undefined && shift.trim() !== oldShift;
    if (shiftChanges) user.shift = shift.trim();
    if (departmentId !== undefined) user.department = (await findDepartment(departmentId))._id;
    if (!user.isModified()) return toUser(user);

    const profileChanges = ['name', 'phone', 'department'].some((field) => user.isModified(field));
    await user.save();
    if (roleChanges && oldRole === 'doctor') await releaseCases(user._id);
    if (roleChanges) await logActivity(admin, 'users', `Changed the role of ${user.name} from ${oldRole} to ${role}`);
    else if (profileChanges) await logActivity(admin, 'users', `Edited staff member ${user.name}`);
    // A shift change always has its own line.
    if (shiftChanges) {
      const from = oldShift || 'none';
      await logActivity(admin, 'users', `Changed the shift of ${user.name} from ${from} to ${user.shift || 'none'}`);
    }
    return toUser(user);
  });
}

export async function unlock(id, admin) {
  await findUser(id); // 404 first
  await unlockAccount(id, admin);
  return getDetails(id);
}

export function setStatus(id, status, admin) {
  return withLock('staff', async () => {
    const user = await findUser(id);
    let action;
    if (status === 'inactive') {
      if (user.status === 'inactive') return toUser(user);
      if (user.id === admin.id) throw ApiError.conflict('You cannot deactivate your own account');
      await keepAnAdmin(user);
      user.status = 'inactive';
      // Ends every session, also if the account is activated again later.
      user.sessionsEndedAt = new Date();
      await user.save();
      await AuthToken.deleteMany({ kind: { $in: ['staff_invite', 'staff_reset'] }, subject: user._id });
      await releaseCases(user._id);
      action = `Deactivated the account of ${user.name}`;
    } else if (!user.passwordHash) {
      // Never set a password, so they cannot log in yet: send the invite again.
      user.status = 'invited';
      await user.save();
      await sendInvite(user);
      action = `Sent a new invite to ${user.name}`;
    } else {
      if (user.status === 'active') return toUser(user);
      user.status = 'active';
      await user.save();
      action = `Activated the account of ${user.name}`;
    }
    await logActivity(admin, 'users', action);
    return toUser(user);
  });
}
