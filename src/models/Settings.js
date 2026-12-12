import { model } from 'mongoose';
import { schemas } from '../config/openapi.js';
import { MAX_AI_RETRIES, SECURITY_DEFAULTS } from '../constants/rules.js';
import { baseSchema } from './baseSchema.js';

// A whole number in the range the contract allows for this security setting.
const securityNumber = (name) => {
  const { minimum, maximum } = schemas.SecuritySettings.properties[name];
  return { type: Number, default: SECURITY_DEFAULTS[name], min: minimum, max: maximum };
};

// A single document. The read-only settings (waits, quota, thresholds) are in constants/rules.js.
const settingsSchema = baseSchema({
  key: { type: String, enum: ['global'], default: 'global', unique: true, immutable: true },
  ai: {
    autoStart: { type: Boolean, default: true },
    retries: {
      type: Number,
      default: 1,
      min: [0, 'must be 0 or more'],
      max: [MAX_AI_RETRIES, `must be ${MAX_AI_RETRIES} or less`],
    },
    escalateToAdmins: { type: Boolean, default: true },
  },
  security: {
    // Postponed by the team: always off, whatever is sent.
    adminTwoStep: { type: Boolean, default: false, set: () => false },
    ...Object.fromEntries(Object.keys(SECURITY_DEFAULTS).map((name) => [name, securityNumber(name)])),
  },
  notifications: {
    lockedAccountEmail: { type: Boolean, default: true },
    dailySummary: { type: Boolean, default: true },
    dailySummaryAt: {
      type: String,
      default: '07:00',
      match: [/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time like 07:00'],
    },
  },
});

export const Settings = model('Settings', settingsSchema);
