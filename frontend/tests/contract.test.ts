import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  CONTROLLER_STATUSES,
  ControllerAckResponseSchema,
  HistoryResponseSchema,
  JunctionSnapshotSchema,
  OperatorCommandResponseSchema,
  SIMULATOR_MODES,
  SIMULATOR_RESPONSES,
  SimulatorStateSchema,
  TelemetryEventResponseSchema,
  VEHICLE_TYPES,
  type TelemetryEventRequest,
  JunctionSummarySchema,
  OBSERVED_ASPECTS,
  OPERATING_MODES,
  SIGNAL_ASPECTS,
  SYNC_STATUSES,
  TIMING_LIMITS_MS,
} from '@/lib/api/schemas';
import { AUDIT_TYPES } from '@/lib/audit-events';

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
  items?: OpenApiNode;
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
  let inner = zodSchema;
  while (inner instanceof z.ZodNullable || inner instanceof z.ZodOptional) {
    inner = inner.unwrap() as z.ZodType;
  }
  if (inner instanceof z.ZodArray) {
    return compare(inner.element as z.ZodType, resolved.items, `${path}[]`);
  }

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

describe('write-side mirrors', () => {
  it.each([
    ['TelemetryEventResponse', TelemetryEventResponseSchema],
    ['OperatorCommandResponse', OperatorCommandResponseSchema],
    ['ControllerAckResponse', ControllerAckResponseSchema],
    ['SimulatorState', SimulatorStateSchema],
  ] as const)('%s matches field by field', (name, schema) => {
    expect(compare(schema, schemas[name] as OpenApiNode, name)).toEqual([]);
  });

  it('request enums and telemetry fields match what the backend accepts', () => {
    const telemetry = schemas.TelemetryEventRequest as OpenApiNode;
    expect([...VEHICLE_TYPES]).toEqual(telemetry.properties?.vehicle_type?.enum);
    const sample: Record<keyof TelemetryEventRequest, true> = {
      event_id: true,
      event_type: true,
      junction_id: true,
      vehicle_id: true,
      vehicle_type: true,
      direction: true,
      sequence_no: true,
      timestamp: true,
    };
    expect(Object.keys(sample).sort()).toEqual(Object.keys(telemetry.properties ?? {}).sort());
    const update = schemas.SimulatorUpdate as OpenApiNode;
    expect([...SIMULATOR_MODES]).toEqual(update.properties?.mode?.enum);
    expect([...SIMULATOR_RESPONSES]).toEqual(
      update.properties?.next_response?.enum?.filter((value) => value !== null),
    );
  });
});

describe('audit history mirror', () => {
  it('HistoryResponse matches field by field', () => {
    expect(
      compare(HistoryResponseSchema, schemas.HistoryResponse as OpenApiNode, 'history'),
    ).toEqual([]);
  });

  it('every event type the console names is one the backend records', () => {
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = resolve(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== 'generated') walk(path);
        } else if (path.endsWith('.ts')) sources.push(readFileSync(path, 'utf8'));
      }
    };
    walk(resolve(process.cwd(), '../backend/src'));
    const backend = sources.join('\n');
    const missing = Object.keys(AUDIT_TYPES).filter((type) => !backend.includes(`'${type}'`));
    expect(missing).toEqual([]);
    // Self-check: the scan really reads the backend.
    expect(backend).toContain("record('GOAL_CHANGED'");
  });
});
