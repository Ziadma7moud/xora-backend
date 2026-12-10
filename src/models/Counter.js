import { Schema, model } from 'mongoose';

// Running numbers behind PT-000001 and ER-2026-00001.
const counterSchema = new Schema({
  _id: String,
  value: { type: Number, default: 0 },
});

export const Counter = model('Counter', counterSchema);
