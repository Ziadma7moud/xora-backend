import { model, Schema } from 'mongoose';

// When each staff token was last used, for the session timeout. Removed once the token expires.
const sessionSchema = new Schema({
  jti: { type: String, required: true, unique: true },
  lastSeenAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = model('Session', sessionSchema);
