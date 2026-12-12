import { Settings } from '../models/index.js';

// The single settings document; the defaults until the admin saves something.
export const loadSettings = async () => (await Settings.findOne({ key: 'global' })) ?? new Settings();
