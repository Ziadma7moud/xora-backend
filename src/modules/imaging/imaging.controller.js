import { sendOk } from '../../utils/respond.js';
import * as service from './imaging.service.js';

export async function list(req, res) {
  const { items, meta } = await service.list(req.query, req.auth.user);
  sendOk(res, items, meta);
}

export async function getOne(req, res) {
  sendOk(res, await service.getDetails(req.params.id));
}
