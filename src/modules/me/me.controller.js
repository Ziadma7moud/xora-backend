import { toUser } from '../../services/serializers.js';
import { sendOk } from '../../utils/respond.js';
import * as service from './me.service.js';

export async function getMe(req, res) {
  sendOk(res, await toUser(req.auth.user));
}

export async function updateMe(req, res) {
  const { name, phone } = req.body;
  sendOk(res, await service.updateProfile(req.auth.user, { name, phone }));
}

export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  await service.changePassword(req.auth.user.id, currentPassword, newPassword);
  sendOk(res);
}
