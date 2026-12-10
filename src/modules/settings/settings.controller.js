import { sendOk } from '../../utils/respond.js';
import * as service from './settings.service.js';

export async function get(req, res) {
  sendOk(res, await service.get());
}

export async function update(req, res) {
  sendOk(res, await service.update(req.body, req.auth.user));
}
