import { Patient } from '../../models/index.js';
import { toPatientSummaries } from '../../services/serializers.js';
import { getQueue } from '../queue/queue.service.js';

const RECENT = 5;

export async function reception() {
  const [recent, queue] = await Promise.all([
    Patient.find().sort({ createdAt: -1, _id: -1 }).limit(RECENT),
    getQueue(),
  ]);
  return { recentRegistrations: await toPatientSummaries(recent), queueCounts: queue.counts };
}
