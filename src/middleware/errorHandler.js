import mongoose from 'mongoose';
import { ApiError } from '../utils/ApiError.js';

// /body/emergencyContact/phone -> emergencyContact.phone
const fieldName = (path) => path.replace(/^\/(body|query|params|headers)\/?/, '').replaceAll('/', '.') || 'body';

function fromFields(fields) {
  const [name, problem] = Object.entries(fields)[0];
  return ApiError.validation(problem === 'required' ? `${name} is required` : `${name} ${problem}`, fields);
}

const PASSWORD_FIELDS = ['password', 'newPassword'];
const PASSWORD_RULE = 'Use at least 8 characters with an uppercase letter, a lowercase letter, a number and a symbol';

const isWeakPassword = (e) =>
  PASSWORD_FIELDS.includes(fieldName(e.path)) && /^(pattern|minLength)\./.test(e.errorCode ?? '');

function fromContractErrors(errors) {
  // The validator's own message would be the regular expression.
  const weak = errors.find(isWeakPassword);
  if (weak) return ApiError.validation(PASSWORD_RULE, { [fieldName(weak.path)]: 'is too weak' });
  return fromFields(
    Object.fromEntries(
      errors.map((e) => [fieldName(e.path), e.errorCode?.startsWith('required.') ? 'required' : e.message]),
    ),
  );
}

function fromMongooseErrors(errors) {
  return fromFields(
    Object.fromEntries(
      Object.entries(errors).map(([path, e]) => [path, e.kind === 'required' ? 'required' : e.message]),
    ),
  );
}

// Turns any error into one of the contract's error codes.
function toApiError(err) {
  if (err instanceof ApiError) return err;

  if (err instanceof mongoose.Error.ValidationError) return fromMongooseErrors(err.errors);
  if (err instanceof mongoose.Error.CastError) {
    return err.path === '_id' ? ApiError.notFound() : fromFields({ [err.path]: 'is not valid' });
  }
  if (err.code === 11000) {
    return ApiError.conflict(`This ${Object.keys(err.keyPattern ?? {})[0] ?? 'value'} is already in use`);
  }

  const status = err.status ?? err.statusCode ?? 500;
  // The upload parser's size limit. The front-end looks for fields.image = "size".
  if (status === 413 && err.message === 'File too large') {
    return ApiError.validation('The image is larger than 20 MB', { image: 'size' });
  }
  if (status === 401) return ApiError.unauthorized(/^(unauthorized|authorization)/i.test(err.message) ? undefined : err.message);
  if (status === 403) return ApiError.forbidden(err.message);
  if (status === 404 || status === 405) return ApiError.notFound('This endpoint does not exist');
  if (status >= 400 && status < 500) {
    return err.errors?.length && status === 400 ? fromContractErrors(err.errors) : ApiError.validation(err.message);
  }
  return new ApiError(500, 'SERVER_ERROR', 'Something went wrong on the server');
}

export function notFound(req, res, next) {
  next(ApiError.notFound(req.openapi ? 'This endpoint is not built yet' : 'This endpoint does not exist'));
}

// Express recognises an error handler by its four parameters.
export function errorHandler(err, req, res, next) {
  const apiError = toApiError(err);
  if (apiError.status >= 500) console.error(`${req.method} ${req.originalUrl}`, err);
  if (res.headersSent) return next(err);

  const body = {
    success: false,
    error: { code: apiError.code, message: apiError.message, ...apiError.extra },
  };
  // Not res.json(): the response validator hooks it and rejects statuses the contract leaves out, such as 403.
  res.status(apiError.status).type('json').send(JSON.stringify(body));
}
