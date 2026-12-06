/**
 * Writes the OpenAPI document served at /api-docs.json to docs/api/openapi.json.
 * Usage: npm run openapi:export (no database needed). A test fails if the file is stale.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildOpenApiDocument } from '../src/documentation/openapi.js';

const OPENAPI_EXPORT_PATH = fileURLToPath(new URL('../../docs/api/openapi.json', import.meta.url));

mkdirSync(fileURLToPath(new URL('../../docs/api/', import.meta.url)), { recursive: true });
writeFileSync(OPENAPI_EXPORT_PATH, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
console.info(`OpenAPI document written to ${OPENAPI_EXPORT_PATH}`);
