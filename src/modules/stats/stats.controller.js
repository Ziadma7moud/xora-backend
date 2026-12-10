import { sendOk } from '../../utils/respond.js';
import * as service from './stats.service.js';

export async function get(req, res) {
  sendOk(res, await service.get(Number(req.query.weeks ?? 4)));
}
