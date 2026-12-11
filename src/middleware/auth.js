import { Patient, User } from '../models/index.js';
import { readToken } from '../services/jwt.js';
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

  req.auth = isPatient
    ? { role: 'patient', patient: account, token: payload }
    : { role: account.role, user: account, token: payload };
}

// May this role call the endpoint? The contract's x-roles decides.
export function authorize(req) {
  const allowedRoles = req.openapi.schema['x-roles'] ?? [];
  if (!allowedRoles.includes(req.auth.role)) throw ApiError.forbidden();
}
