import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const file = new URL('../../docs/api/openapi.yaml', import.meta.url);

export const openapiSpec = parse(readFileSync(file, 'utf8'));
export const schemas = openapiSpec.components.schemas;
