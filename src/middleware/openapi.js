import * as OpenApiValidator from 'express-openapi-validator';
import { openapiSpec } from '../config/openapi.js';
import { env } from '../config/env.js';
import { authenticate, authorize } from './auth.js';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

// The validator is stricter than OpenAPI 3.0 about "nullable": it needs a "type" next to it, and
// null inside the enum. This rewrites our in-memory copy to mean the same thing in its terms.
function allowNulls(node) {
  if (Array.isArray(node)) return node.map(allowNulls);
  if (node === null || typeof node !== 'object') return node;

  const schema = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, allowNulls(value)]));
  if (schema.nullable !== true) return schema;
  if (schema.type) {
    return schema.enum ? { ...schema, enum: [...new Set([...schema.enum, null])] } : schema;
  }
  const { nullable, ...rest } = schema;
  return { anyOf: [rest, { enum: [null] }] };
}

// GET /patients/{id} gives radiographers "the limited fields only", but its response schema is the
// full Patient. This lets our in-memory copy accept exactly the limited shape too, and nothing in
// between. See docs/CONTRACT_GAPS.md.
function allowLimitedPatient(spec) {
  const { properties } = spec.components.schemas.PatientLimited;
  const body = spec.paths['/patients/{id}'].get.responses['200'].content['application/json'].schema;
  const { data } = body.allOf[1].properties;
  body.allOf[1].properties.data = {
    anyOf: [data, { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }],
  };
  return spec;
}

// The contract also lists the Prism mock, which has no /api prefix. Only /api is ours.
const apiSpec = { ...allowLimitedPatient(allowNulls(openapiSpec)), servers: [{ url: '/api' }] };

async function bearerAuth(req) {
  try {
    await authenticate(req);
    authorize(req);
    return true;
  } catch (err) {
    // Without a status the validator answers 401, which would hide a real server error.
    err.status ??= 500;
    throw err;
  }
}

// Runs on every contract endpoint, in this order: login, role, request body and parameters.
export const contract = OpenApiValidator.middleware({
  apiSpec,
  validateRequests: true,
  validateResponses: env.validateResponses,
  validateSecurity: { handlers: { bearerAuth } },
  // defParamCharset keeps non-English file names readable.
  fileUploader: { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 }, defParamCharset: 'utf8' },
});
