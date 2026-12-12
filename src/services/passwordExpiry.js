const DAY_MS = 24 * 60 * 60_000;

// 0 days means passwords never expire. An account from before passwordChangedAt was recorded
// counts from the day it was made.
export function passwordExpired(user, { passwordExpiryDays }) {
  if (!passwordExpiryDays) return false;
  const since = user.passwordChangedAt ?? user.createdAt;
  return Date.now() - since > passwordExpiryDays * DAY_MS;
}
