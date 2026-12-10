import { sendOk } from '../../utils/respond.js';
import * as service from './queue.service.js';

export async function getQueue(req, res) {
  sendOk(res, await service.getQueue(req.query.filter));
}
