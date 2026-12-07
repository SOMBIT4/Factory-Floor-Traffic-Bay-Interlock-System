import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  CONTROLLER_STATUSES,
  JunctionSnapshotSchema,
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

type OpenApiNode = {
  $ref?: string;
  properties?: Record<string, OpenApiNode>;
  enum?: (string | null)[];
};

function deref(node: OpenApiNode | undefined): OpenApiNode | undefined {
  if (node?.$ref) return schemas[node.$ref.split('/').at(-1) ?? ''] as OpenApiNode;
  return node;
}

/** Walks a Zod schema next to its OpenAPI node; returns every difference found. */
function compare(zodSchema: z.ZodType, node: OpenApiNode | undefined, path: string): string[] {
  const resolved = deref(node);
  if (!resolved) return [`${path}: missing in openapi.json`];
  const inner = zodSchema instanceof z.ZodNullable ? (zodSchema.unwrap() as z.ZodType) : zodSchema;

  if (inner instanceof z.ZodObject) {
    const ours = Object.keys(inner.shape).sort();
    const theirs = Object.keys(resolved.properties ?? {}).sort();
    if (JSON.stringify(ours) !== JSON.stringify(theirs)) {
      return [`${path}: fields ${ours.join(',')} vs documented ${theirs.join(',')}`];
    }
    return ours.flatMap((key) =>
      compare(inner.shape[key] as z.ZodType, resolved.properties?.[key], `${path}.${key}`),
    );
  }
  if (inner instanceof z.ZodEnum) {
    const ours = [...(inner.options as string[])];
    const theirs = (resolved.enum ?? []).filter((value): value is string => value !== null);
    return JSON.stringify(ours) === JSON.stringify(theirs)
      ? []
      : [`${path}: enum ${ours.join(',')} vs documented ${theirs.join(',')}`];
  }
  return [];
}

describe('junction snapshot mirror', () => {
  it('matches JunctionSnapshot field by field, enums included', () => {
    expect(
      compare(JunctionSnapshotSchema, schemas.JunctionSnapshot as OpenApiNode, 'snapshot'),
    ).toEqual([]);
  });

  it('the comparison detects a drift (self-check)', () => {
    const drifted = JunctionSnapshotSchema.extend({ mode: z.enum(['AUTOMATIC']) });
    expect(compare(drifted, schemas.JunctionSnapshot as OpenApiNode, 'snapshot')).toEqual([
      'snapshot.mode: enum AUTOMATIC vs documented AUTOMATIC,MANUAL,EMERGENCY,DEGRADED',
    ]);
  });
});
