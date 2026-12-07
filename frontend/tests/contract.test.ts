import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CONTROLLER_STATUSES,
  JunctionSummarySchema,
  OBSERVED_ASPECTS,
  OPERATING_MODES,
  SIGNAL_ASPECTS,
  SYNC_STATUSES,
  TIMING_LIMITS_MS,
} from '@/lib/api/schemas';

/**
 * The console mirrors the backend contract by hand (no code generator). This test compares the
 * mirror with the OpenAPI document the backend exports, so a backend change cannot silently
 * break the console.
 */
interface SchemaNode {
  properties?: Record<string, SchemaNode & { enum?: string[]; minimum?: number; maximum?: number }>;
  required?: string[];
}
const openapi = JSON.parse(
  // Tests run from frontend/ (jsdom gives import.meta.url a non-file scheme).
  readFileSync(resolve(process.cwd(), '../docs/api/openapi.json'), 'utf8'),
) as { components: { schemas: Record<string, SchemaNode> } };
const schemas = openapi.components.schemas;

function property(schema: string, name: string) {
  const node = schemas[schema]?.properties?.[name];
  if (!node) throw new Error(`${schema}.${name} missing from openapi.json`);
  return node;
}

describe('frontend contract mirror vs docs/api/openapi.json', () => {
  it('junction summary has exactly the documented fields', () => {
    expect(Object.keys(JunctionSummarySchema.shape).sort()).toEqual(
      Object.keys(schemas.JunctionSummary?.properties ?? {}).sort(),
    );
  });

  it('status enums match', () => {
    expect([...OPERATING_MODES]).toEqual(property('JunctionSummary', 'mode').enum);
    expect([...SIGNAL_ASPECTS]).toEqual(property('JunctionSummary', 'desired_aspect').enum);
    expect([...OBSERVED_ASPECTS]).toEqual(property('JunctionSummary', 'actual_aspect').enum);
    expect([...CONTROLLER_STATUSES]).toEqual(property('JunctionSummary', 'controller_status').enum);
    expect([...SYNC_STATUSES]).toEqual(property('JunctionSummary', 'sync_status').enum);
  });

  it('timing limits match the create-junction request', () => {
    for (const [field, limits] of Object.entries(TIMING_LIMITS_MS)) {
      const documented = property('JunctionConfigInput', field);
      expect({ field, min: limits.min, max: limits.max }).toEqual({
        field,
        min: documented.minimum,
        max: documented.maximum,
      });
    }
  });

  it('the junction-exists code the form relies on is a documented error code', () => {
    const codes = property('ErrorResponse', 'error').properties?.code?.enum ?? [];
    expect(codes).toContain('JUNCTION_ALREADY_EXISTS');
    expect(codes).toContain('VALIDATION_ERROR');
  });
});
