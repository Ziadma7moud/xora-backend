// Writes the spec that Prism mocks: docs/api/ai-service.yaml without the request body schema.
// Prism cannot read lists of files in multipart requests, so with the schema in place it
// answers 422 to every correct /predict call. The responses stay exactly those of the contract.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);

const spec = parse(readFileSync(new URL('docs/api/ai-service.yaml', root), 'utf8'));
delete spec.paths['/predict'].post.requestBody.content['multipart/form-data'].schema;

mkdirSync(new URL('.tmp/', root), { recursive: true });
writeFileSync(new URL('.tmp/ai-service.mock.json', root), JSON.stringify(spec, null, 2));
