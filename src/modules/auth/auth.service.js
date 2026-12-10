import { env } from '../../config/env.js';
import { User } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { issueLinkToken, useLinkToken } from '../../services/authTokens.js';
import { signToken } from '../../services/jwt.js';
import { sendEmail } from '../../services/mailer.js';
import { toUser } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';

const findByEmail = (email) => User.findOne({ email: email.trim().toLowerCase() });

async function startSession(user) {
  user.lastActiveAt = new Date();
  await user.save();
  return { token: signToken(user.id, user.role), user: await toUser(user) };
}

export async function login(email, password) {
  const user = await findByEmail(email).select('+passwordHash');
  const passwordIsRight = await verifyPassword(password, user?.passwordHash);
  // One message for every case, so it never reveals which emails exist or are inactive.
  if (!passwordIsRight || user.status !== 'active') {
    await logActivity(user, 'auth', 'Failed sign-in', 'failed');
    throw ApiError.unauthorized('Invalid email or password');
  }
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
  const userId = await useLinkToken('staff_reset', resetToken);
  const user = userId && (await User.findOne({ _id: userId, status: 'active' }));
  if (!user) {
    throw ApiError.validation('This reset link is invalid or has expired', { resetToken: 'invalid or expired' });
  }
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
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
