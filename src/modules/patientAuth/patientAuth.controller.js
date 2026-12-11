import { sendOk } from '../../utils/respond.js';
import * as service from './patientAuth.service.js';

export async function startActivation(req, res) {
  await service.startActivation(req.body.phone);
  sendOk(res);
}

export async function verifyActivation(req, res) {
  const { phone, otp } = req.body;
  sendOk(res, await service.verifyActivation(phone, otp));
}

export async function completeActivation(req, res) {
  const { activationToken, password, patientId } = req.body;
  sendOk(res, await service.completeActivation(activationToken, password, patientId));
}

export async function login(req, res) {
  const { phone, password, patientId } = req.body;
  sendOk(res, await service.login(phone, password, patientId));
}

export async function forgotPassword(req, res) {
  await service.forgotPassword(req.body.phone);
  sendOk(res);
}

export async function resetPassword(req, res) {
  const { phone, otp, newPassword } = req.body;
  await service.resetPassword(phone, otp, newPassword);
  sendOk(res);
}
