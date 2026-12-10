import { sendOk } from '../../utils/respond.js';
import * as service from './activityLogs.service.js';

export async function list(req, res) {
  const { items, meta } = await service.list(req.query);
  sendOk(res, items, meta);
}
