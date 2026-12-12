import { env } from '../../config/env.js';
import { User } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { findLinkToken, issueLinkToken, useLinkToken } from '../../services/authTokens.js';
import { signToken } from '../../services/jwt.js';
import { countFailedLogin, isLocked, releaseExpiredLocks } from '../../services/lockout.js';
import { sendEmail } from '../../services/mailer.js';
import { passwordExpired } from '../../services/passwordExpiry.js';
import { toUser } from '../../services/serializers.js';
import { loadSettings } from '../../services/settings.js';
import { ApiError } from '../../utils/ApiError.js';
import { withLock } from '../../utils/lock.js';
import { hashPassword, rejectSamePassword, verifyPassword } from '../../utils/password.js';

const findByEmail = (email) => User.findOne({ email: email.trim().toLowerCase() });

async function startSession(user) {
  user.lastActiveAt = new Date();
  await user.save();
  return { token: signToken(user.id, user.role), user: await toUser(user) };
}

export function login(email, password) {
  // One at a time per email, so guesses sent together cannot all slip in before the lock.
  return withLock(`login:${email.trim().toLowerCase()}`, () => attemptLogin(email, password));
}

async function attemptLogin(email, password) {
  await releaseExpiredLocks({ email: email.trim().toLowerCase() });
  const user = await findByEmail(email).select('+passwordHash');
  const passwordIsRight = await verifyPassword(password, user?.passwordHash);
  const locked = Boolean(user) && isLocked(user);
  // One message for every case, so it never reveals which emails exist, are inactive or locked.
  if (!passwordIsRight || user.status !== 'active' || locked) {
    await logActivity(user, 'auth', 'Failed sign-in', 'failed');
    if (!passwordIsRight && !locked && user?.status === 'active') await countFailedLogin(user);
    throw ApiError.unauthorized('Invalid email or password');
  }
  const { security } = await loadSettings();
  if (passwordExpired(user, security)) {
    await logActivity(user, 'auth', 'Sign-in refused: the password has expired', 'failed');
    throw new ApiError(401, 'UNAUTHORIZED', 'Your password has expired. Set a new one with "Forget password?"', {
      fields: { password: 'expired' },
    });
  }
  user.failedLogins = 0;
  const session = await startSession(user);
  await logActivity(user, 'auth', 'Signed in');
  return session;
}

export async function forgotPassword(email) {
  const user = await findByEmail(email);
  if (user?.status !== 'active') return; // the answer is 200 either way
  const token = await issueLinkToken('staff_reset', user._id);
  await sendEmail(user.email, `Reset your Xora password: ${env.frontendUrl}/reset-password?token=${token}`);
}

export async function resetPassword(resetToken, newPassword) {
  // Looked at first, so a refused password does not use up the link.
  const link = await findLinkToken('staff_reset', resetToken);
  const current = link && (await User.findById(link.subject).select('+passwordHash'));
  if (current) await rejectSamePassword(newPassword, current.passwordHash);
  const userId = await useLinkToken('staff_reset', resetToken);
  const user = userId && (await User.findOne({ _id: userId, status: 'active' }));
  if (!user) {
    throw ApiError.validation('This reset link is invalid or has expired', { resetToken: 'invalid or expired' });
  }
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
  user.failedLogins = 0;
  await user.save();
  await logActivity(user, 'auth', 'Reset their password');
}

export async function acceptInvite(inviteToken, password) {
  const userId = await useLinkToken('staff_invite', inviteToken);
  const user = userId && (await User.findOne({ _id: userId, status: 'invited' }));
  if (!user) {
    throw ApiError.validation('This invite link is invalid or has expired', { inviteToken: 'invalid or expired' });
  }
  user.passwordHash = await hashPassword(password);
  user.passwordChangedAt = new Date();
  user.status = 'active';
  const session = await startSession(user);
  await logActivity(user, 'auth', 'Accepted the invite and signed in');
  return session;
}
