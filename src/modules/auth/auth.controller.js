import { sendNoContent, sendOk } from '../../utils/respond.js';
import { logActivity } from '../../services/activityLog.js';
import { revokeToken } from '../../services/jwt.js';
import * as service from './auth.service.js';

export async function login(req, res) {
  const { email, password } = req.body;
  sendOk(res, await service.login(email, password));
}

export async function logout(req, res) {
  await revokeToken(req.auth.token);
  await logActivity(req.auth.user, 'auth', 'Signed out');
  sendNoContent(res);
}

export async function forgotPassword(req, res) {
  await service.forgotPassword(req.body.email);
  sendOk(res);
}

export async function resetPassword(req, res) {
  const { resetToken, newPassword } = req.body;
  await service.resetPassword(resetToken, newPassword);
  sendOk(res);
}

export async function acceptInvite(req, res) {
  const { inviteToken, password } = req.body;
  sendOk(res, await service.acceptInvite(inviteToken, password));
}
