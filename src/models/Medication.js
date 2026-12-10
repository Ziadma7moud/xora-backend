import { model } from 'mongoose';
import { baseSchema } from './baseSchema.js';

// Names for the prescription dropdown.
const medicationSchema = baseSchema({
  name: { type: String, required: true, unique: true, trim: true },
});

export const Medication = model('Medication', medicationSchema);
