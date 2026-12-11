import mongoose from 'mongoose';
import { env } from './env.js';
import '../models/index.js';

export async function connectDb() {
  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 5000 });
  // Wait for the indexes, so a unique rule is never missing on the first request.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  await dropOldPhoneRule();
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
