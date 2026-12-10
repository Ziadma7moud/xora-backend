import { model } from 'mongoose';
import { baseSchema } from './baseSchema.js';

const departmentSchema = baseSchema({
  name: { type: String, required: true, unique: true, trim: true },
});

export const Department = model('Department', departmentSchema);
