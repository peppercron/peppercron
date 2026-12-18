// Fails when the minified ESM bundle exceeds its share of the 30 KB v1 budget (raised to 14 KB for describe, 16 KB for convert).
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const LIMIT = 16 * 1024;
const bytes = gzipSync(readFileSync(new URL('../dist/index.js', import.meta.url))).length;
console.log(`dist/index.js: ${bytes} bytes gzipped (limit ${LIMIT})`);
if (bytes > LIMIT) {
  console.error('Size budget exceeded.');
  process.exit(1);
}
