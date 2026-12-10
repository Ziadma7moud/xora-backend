import { sendOk } from '../../utils/respond.js';
import * as service from './roles.service.js';

export async function list(req, res) {
  sendOk(res, await service.list());
}

export async function update(req, res) {
  sendOk(res, await service.update(req.params.key, req.body.permissions, req.auth.user));
}
