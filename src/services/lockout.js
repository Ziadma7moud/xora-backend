// Locks a staff account after too many wrong passwords, for a while or until an admin unlocks it.
// Every lock and unlock goes to the activity log. A lock only stops new logins: ending open
// sessions would let anyone who knows an email throw that person out.
import { notify } from '../modules/notifications/notifications.service.js';
import { User } from '../models/index.js';
import { logActivity } from './activityLog.js';
import { sendEmail } from './mailer.js';
import { loadSettings } from './settings.js';

const NO_LOCK = { $set: { failedLogins: 0 }, $unset: { firstFailedAt: 1, lockedAt: 1, lockedUntil: 1 } };

export const isLocked = (user) => user.lockedUntil > new Date();

async function tellAdmins(user, attempts, emailToo) {
  const admins = await User.find({ role: 'admin', status: 'active' }).select('email');
  const body = `${user.name}'s account was locked after ${attempts} failed sign-in attempts.`;
  await notify(admins.map((admin) => admin._id), {
    type: 'account_locked',
    title: 'Account locked',
    body,
    link: `/users/${user.id}`,
  });
  if (emailToo) await Promise.all(admins.map((admin) => sendEmail(admin.email, body)));
}

// Counts one wrong password, and locks the account when it is one too many.
export async function countFailedLogin(user) {
  const { security, notifications } = await loadSettings();
  const now = new Date();
  user.failedLogins += 1;
  if (user.failedLogins === 1) user.firstFailedAt = now;
  const attempts = user.failedLogins;
  const locks = attempts >= security.lockoutThreshold;
  if (locks) {
    user.lockedAt = now;
    user.lockedUntil = new Date(now.getTime() + security.lockoutMinutes * 60_000);
  }
  await user.save();
  if (!locks) return;
  await logActivity(user, 'auth', `Account of ${user.name} locked after ${attempts} failed sign-ins`);
  await tellAdmins(user, attempts, notifications.lockedAccountEmail);
}

// Ends the locks whose time is over. Each one is logged once, also when two callers meet.
export async function releaseExpiredLocks(filter = {}) {
  for (;;) {
    const user = await User.findOneAndUpdate({ ...filter, lockedUntil: { $lte: new Date() } }, NO_LOCK);
    if (!user) return;
    await logActivity(null, 'auth', `Account of ${user.name} unlocked after the lock time ended`);
  }
}

// The admin's Unlock. Unlocking an account that is not locked does nothing.
export async function unlockAccount(userId, admin) {
  await releaseExpiredLocks({ _id: userId });
  const user = await User.findOneAndUpdate({ _id: userId, lockedUntil: { $gt: new Date() } }, NO_LOCK);
  if (user) await logActivity(admin, 'users', `Unlocked the account of ${user.name}`);
}
