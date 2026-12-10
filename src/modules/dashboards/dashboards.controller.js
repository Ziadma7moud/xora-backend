import { sendOk } from '../../utils/respond.js';
import * as service from './dashboards.service.js';

export async function reception(req, res) {
  sendOk(res, await service.reception());
}

export async function radiology(req, res) {
  sendOk(res, await service.radiology(req.auth.user));
}

export async function doctor(req, res) {
  sendOk(res, await service.doctor());
}

export async function admin(req, res) {
  sendOk(res, await service.admin(req.auth.user));
}
