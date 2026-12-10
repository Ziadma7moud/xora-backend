// The only error type controllers and services should throw on purpose.
export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra; // more keys for the error object: fields, existingPatientId
  }

  static validation(message, fields) {
    return new ApiError(400, 'VALIDATION_ERROR', message, fields ? { fields } : {});
  }

  static unauthorized(message = 'Please log in') {
    return new ApiError(401, 'UNAUTHORIZED', message);
  }

  static forbidden(message = 'You are not allowed to do this') {
    return new ApiError(403, 'FORBIDDEN', message);
  }

  static notFound(message = 'Not found') {
    return new ApiError(404, 'NOT_FOUND', message);
  }

  static conflict(message, extra) {
    return new ApiError(409, 'CONFLICT', message, extra);
  }
}
