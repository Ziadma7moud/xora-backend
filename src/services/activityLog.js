// The admin's audit log. Entries name patients and visits by their code only, never by name and
// never with anything medical: the admin may not see that.
import { ActivityLog } from '../models/index.js';

// `user` is the staff member who did it; leave it null for the system's own steps.
export async function logActivity(user, module, action, result = 'success') {
  try {
    await ActivityLog.create({ user: user?._id, module, action, result });
  } catch (err) {
    // The action itself already happened, so it must not fail now.
    console.error(`Could not write to the activity log: ${action}`, err);
  }
}
