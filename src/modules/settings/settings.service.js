import { FAIRNESS_QUOTA, PRIORITY_THRESHOLDS, WAIT_MINUTES } from '../../constants/rules.js';
import { Settings } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';

// What the admin may change. security.adminTwoStep is not here: the team postponed two-step
// login, so it stays false whatever is sent.
const EDITABLE = [
  'ai.autoStart',
  'ai.retries',
  'ai.escalateToAdmins',
  'notifications.lockedAccountEmail',
  'notifications.dailySummary',
  'notifications.dailySummaryAt',
];

const load = async () => (await Settings.findOne({ key: 'global' })) ?? new Settings();

// Contract schema: Settings
function toSettings({ ai, notifications }) {
  return {
    waitMinutes: { ...WAIT_MINUTES },
    fairnessQuota: FAIRNESS_QUOTA,
    priorityThresholds: { ...PRIORITY_THRESHOLDS },
    ai: { autoStart: ai.autoStart, retries: ai.retries, escalateToAdmins: ai.escalateToAdmins },
    security: { adminTwoStep: false },
    notifications: {
      lockedAccountEmail: notifications.lockedAccountEmail,
      dailySummary: notifications.dailySummary,
      dailySummaryAt: notifications.dailySummaryAt,
    },
  };
}

export async function get() {
  return toSettings(await load());
}

export async function update(input, admin) {
  const settings = await load();
  const changed = [];
  for (const path of EDITABLE) {
    const [section, field] = path.split('.');
    const value = input[section]?.[field];
    if (value === undefined || value === settings.get(path)) continue;
    settings.set(path, value);
    changed.push(path);
  }
  await settings.save();
  if (changed.length) await logActivity(admin, 'settings', `Changed settings: ${changed.join(', ')}`);
  return toSettings(settings);
}
