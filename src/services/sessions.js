// The session timeout: a staff token that was not used for too long is refused.
import { Session } from '../models/index.js';

// Saving every request would be a write per call; this is accurate enough.
const TOUCH_EVERY_MS = 10_000;

// False when the session timed out. `idle` requests (made while nobody is at the screen) are
// checked like any other but do not count as use.
export async function useSession({ jti, iat, exp }, timeoutMinutes, idle) {
  const now = Date.now();
  const session = await Session.findOne({ jti }).lean();
  // A token with no record yet was last used when it was made.
  const lastSeen = session?.lastSeenAt.getTime() ?? iat * 1000;
  if (now - lastSeen > timeoutMinutes * 60_000) return false;
  if (!idle && (!session || now - lastSeen > TOUCH_EVERY_MS)) {
    await Session.updateOne({ jti }, { lastSeenAt: new Date(now), expiresAt: new Date(exp * 1000) }, { upsert: true });
  }
  return true;
}
