import { model } from 'mongoose';
import { PERMISSIONS, STAFF_ROLES } from '../constants/enums.js';
import { baseSchema } from './baseSchema.js';

const roleSchema = baseSchema({
  key: { type: String, enum: STAFF_ROLES, required: true, unique: true, immutable: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  permissions: [{ type: String, enum: PERMISSIONS }],
  lockedPermissions: [{ type: String, enum: PERMISSIONS }],
});

export const Role = model('Role', roleSchema);
