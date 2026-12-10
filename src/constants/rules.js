// AI suspicion (%) at or above which a visit becomes critical or urgent. Below urgent it is normal.
export const PRIORITY_THRESHOLDS = Object.freeze({ critical: 70, urgent: 40 });

// Longest wait, in minutes, for each priority. dueAt = time of the AI result + this.
export const WAIT_MINUTES = Object.freeze({ critical: 0, urgent: 15, normal: 30 });

// After this many critical cases in a row, the longest-waiting case goes next.
export const FAIRNESS_QUOTA = 3;

export const AI_TIMEOUT_MS = 30_000;

export function priorityFor(suspicion) {
  if (suspicion >= PRIORITY_THRESHOLDS.critical) return 'critical';
  if (suspicion >= PRIORITY_THRESHOLDS.urgent) return 'urgent';
  return 'normal';
}
