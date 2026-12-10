import { sendOk } from '../../utils/respond.js';
import * as service from './notifications.service.js';

export async function list(req, res) {
  const { items, meta } = await service.list(req.auth.user._id, req.query);
  sendOk(res, items, meta);
}

export async function readOne(req, res) {
  await service.markRead(req.auth.user._id, req.params.id);
  sendOk(res);
}

export async function readAll(req, res) {
  await service.markAllRead(req.auth.user._id);
  sendOk(res);
}
