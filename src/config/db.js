import mongoose from 'mongoose';
import { WAIT_MINUTES } from '../constants/rules.js';
import { env } from './env.js';
import '../models/index.js';

export async function connectDb() {
  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 5000 });
  // Wait for the indexes, so a unique rule is never missing on the first request.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  await dropOldPhoneRule();
  await numberOldStaff();
  await giveCriticalWaitTime();
}

// Critical visits queued when their wait was 0 get today's, so queue and reports use one rule.
async function giveCriticalWaitTime() {
  const minutes = WAIT_MINUTES.critical;
  await mongoose.models.Visit.collection.updateMany({ priority: 'critical', maxWaitMinutes: 0 }, [
    { $set: { dueAt: { $add: ['$dueAt', minutes * 60_000] }, maxWaitMinutes: minutes } },
  ]);
}

// Accounts made before staff IDs existed get theirs, oldest first (saving assigns it).
async function numberOldStaff() {
  const unnumbered = await mongoose.models.User.find({ staffId: null }).sort({ createdAt: 1, _id: 1 });
  for (const user of unnumbered) await user.save();
}

// Databases made before family members could share a phone still hold the index that stops them.
async function dropOldPhoneRule() {
  try {
    await mongoose.models.Patient.collection.dropIndex('one_app_account_per_phone');
  } catch (err) {
    if (!['IndexNotFound', 'NamespaceNotFound'].includes(err.codeName)) throw err;
  }
}

export const disconnectDb = () => mongoose.disconnect();

export const isDbConnected = () => mongoose.connection.readyState === 1;
