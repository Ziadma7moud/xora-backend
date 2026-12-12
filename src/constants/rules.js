// "Today" on every dashboard and list is today in this time zone.
export const TIME_ZONE = 'Africa/Cairo';

// AI suspicion (%) at or above which a visit becomes critical or urgent. Below urgent it is normal.
export const PRIORITY_THRESHOLDS = Object.freeze({ critical: 70, urgent: 40 });

// Longest wait, in minutes, for each priority. dueAt = time of the AI result + this.
// A critical patient needs a doctor at once, but counts as overdue only after these 5 minutes.
export const WAIT_MINUTES = Object.freeze({ critical: 5, urgent: 15, normal: 30 });

// After this many critical cases in a row, the longest-waiting case goes next.
export const FAIRNESS_QUOTA = 3;

// A patient whose AI analysis failed still needs a doctor. This is their priority until a retry
// gives a real one.
export const AI_UNAVAILABLE_PRIORITY = 'urgent';

export const AI_TIMEOUT_MS = 30_000;

// With a priority, a visit in one of these is "ready" in the queue. Every other open visit is
// "awaiting". Same lists as the front-end (config/queue.ts).
export const READY_STATUSES = Object.freeze(['waiting_doctor', 'called', 'in_review']);

// The patient has not been seen yet, so passing dueAt makes the case overdue.
export const OVERDUE_STATUSES = Object.freeze(['waiting_doctor', 'called']);
export const OVERDUE_CHECK_MS = 30_000;

// An X-ray not uploaded this long after the order raises a radiology alert.
export const IMAGING_OVERDUE_MINUTES = 30;

// Staff who signed in this recently count as "on shift" in the department overview.
export const SHIFT_HOURS = 12;

// The security settings a new system starts with. The admin changes them in Settings; the
// allowed ranges are in the contract (SecuritySettings).
export const SECURITY_DEFAULTS = Object.freeze({
  sessionTimeoutMinutes: 30,
  lockoutThreshold: 5,
  lockoutMinutes: 15,
  passwordExpiryDays: 90,
});

// The most automatic AI retries an admin can set.
export const MAX_AI_RETRIES = 5;

export function priorityFor(suspicion) {
  if (suspicion >= PRIORITY_THRESHOLDS.critical) return 'critical';
  if (suspicion >= PRIORITY_THRESHOLDS.urgent) return 'urgent';
  return 'normal';
}
