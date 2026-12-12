import mongoose from 'mongoose';
import { ApiError } from '../utils/ApiError.js';

export const timelineEvent = (event, label, by) => ({ event, label, at: new Date(), by });

// A case that another doctor is working on is not ours to move.
export function assertNotTaken(visit, user) {
  if (visit.assignedDoctor && !visit.assignedDoctor.equals(user._id)) {
    throw ApiError.conflict('Another doctor already took this case');
  }
}

// save() runs the priority rule of the model. `$where` refuses the write when someone else
// (a cancel, a doctor taking the case) moved the visit on since we read it.
export async function saveVisit(visit, allowedStatuses) {
  visit.$where = { status: { $in: allowedStatuses } };
  try {
    await visit.save();
  } catch (err) {
    if (err instanceof mongoose.Error.DocumentNotFoundError) {
      throw ApiError.conflict('This visit changed in the meantime. Reload and try again');
    }
    throw err;
  }
}
