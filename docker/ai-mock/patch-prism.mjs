// Run while the AI mock image is built: node patch-prism.mjs <Prism's server.js>
//
// Prism reads every request body into memory as text, and refuses one over 10 MB. For the
// multipart upload of X-rays that is too much: reading 10 MB takes about 1 GB of memory. This
// mock never looks at the images (docs/api/ai-service.yaml has no request rules in the copy it
// serves), so this makes Prism read a multipart body off the socket and throw it away. It gets
// a short text instead: with no body at all, Prism answers its 422 example ("body is required").
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
const code = readFileSync(file, 'utf8');

const anchor = "if (typeIs(request, ['application/json', 'application/*+json'])) {";
if (code.split(anchor).length !== 2) {
  console.error(`Cannot patch ${file}: the line to change is not there once. Did Prism change?`);
  process.exit(1);
}

const skipMultipart = `if (typeIs(request, ['multipart/form-data'])) {
        return new Promise((resolve, reject) => {
            request.once('end', () => resolve('(files not read)'));
            request.once('error', reject);
            request.resume();
        });
    }
    `;

writeFileSync(file, code.replace(anchor, skipMultipart + anchor));
console.log(`Patched ${file}`);
