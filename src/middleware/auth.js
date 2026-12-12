import { Patient, User } from '../models/index.js';
import { readToken, revokeToken } from '../services/jwt.js';
import { passwordExpired } from '../services/passwordExpiry.js';
import { useSession } from '../services/sessions.js';
import { loadSettings } from '../services/settings.js';
import { ApiError } from '../utils/ApiError.js';

const LOGIN_AGAIN = 'Your session has expired. Please log in again';

// Who is calling? Sets req.auth = { role, user | patient, token }.
export async function authenticate(req) {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme.toLowerCase() !== 'bearer' || !token) throw ApiError.unauthorized();

  const payload = await readToken(token);
  if (!payload) throw ApiError.unauthorized(LOGIN_AGAIN);

  const isPatient = payload.role === 'patient';
  const account = await (isPatient ? Patient : User).findById(payload.sub);
  const isActive = isPatient ? account?.appActivated : account?.status === 'active';
  if (!isActive) throw ApiError.unauthorized(LOGIN_AGAIN);

  // A password change (or a deactivation) logs out every older session. JWT times are in whole
  // seconds.
  const endedAt = Math.max(account.passwordChangedAt?.getTime() ?? 0, account.sessionsEndedAt?.getTime() ?? 0);
  if (payload.iat < Math.floor(endedAt / 1000)) throw ApiError.unauthorized(LOGIN_AGAIN);

  if (!isPatient) await checkStaffSession(req, account, payload);

  req.auth = isPatient
    ? { role: 'patient', patient: account, token: payload }
    : { role: account.role, user: account, token: payload };
}

// The admin's security settings. Patient app sessions are not affected.
async function checkStaffSession(req, user, payload) {
  const { security } = await loadSettings();
  if (passwordExpired(user, security)) throw ApiError.unauthorized('Your password has expired');
  const idle = req.get('x-xora-idle') === '1';
  if (!(await useSession(payload, security.sessionTimeoutMinutes, idle))) {
    // Stays ended, also if the timeout is made longer afterwards.
    await revokeToken(payload);
    throw ApiError.unauthorized(LOGIN_AGAIN);
  }
}

// May this role call the endpoint? The contract's x-roles decides.
export function authorize(req) {
  const allowedRoles = req.openapi.schema['x-roles'] ?? [];
  if (!allowedRoles.includes(req.auth.role)) throw ApiError.forbidden();
}
