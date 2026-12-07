import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '../../src/api/validators/common.schemas.js';
import { buildOpenApiDocument } from '../../src/documentation/openapi.js';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'generated' ? [] : sourceFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

type Json = Record<string, unknown>;
const document = buildOpenApiDocument() as unknown as {
  paths: Record<string, Record<string, Json>>;
  components: { schemas: Record<string, Json> };
};

/** Every property name that a request body schema accepts, $refs resolved, recursively. */
function propertyNames(schema: unknown, seen = new Set<string>()): string[] {
  if (typeof schema !== 'object' || schema === null) return [];
  const node = schema as Json;
  if (typeof node.$ref === 'string') {
    const name = node.$ref.split('/').at(-1) ?? '';
    if (seen.has(name)) return [];
    seen.add(name);
    return propertyNames(document.components.schemas[name], seen);
  }
  const own = node.properties ? Object.keys(node.properties) : [];
  const nested = Object.values(node).flatMap((value) =>
    Array.isArray(value)
      ? value.flatMap((item) => propertyNames(item, seen))
      : propertyNames(value, seen),
  );
  return [...own, ...nested];
}

/**
 * SAF-004: clients submit intents only. No request may carry a signal colour, an aspect or a
 * goal. The single exception is the controller's own feedback (reported_signals), which is
 * validated and can only ever cause a fault, never a green.
 */
const FORBIDDEN_FIELDS = new Set([
  'aspect',
  'desired',
  'desired_aspect',
  'actual',
  'actual_aspect',
  'signals',
  'signal',
  'colour',
  'color',
  'goal',
  'NORTH',
  'SOUTH',
  'EAST',
  'WEST',
]);
const CONTROLLER_FEEDBACK = 'POST /api/controller/ack';

describe('API contract (SAF-004, API-011, ARC-005)', () => {
  it('no client request can set a signal colour, aspect or goal (intents only)', () => {
    const offenders: string[] = [];
    for (const [path, operations] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        const route = `${method.toUpperCase()} ${path}`;
        const request = operation.requestBody as Json | undefined;
        const parameters = (operation.parameters as { name: string }[] | undefined) ?? [];
        const names = [...propertyNames(request), ...parameters.map((p) => p.name)];
        const allowed =
          route === CONTROLLER_FEEDBACK
            ? new Set(['reported_signals', 'NORTH', 'SOUTH', 'EAST', 'WEST'])
            : new Set<string>();
        for (const name of names) {
          if (FORBIDDEN_FIELDS.has(name) && !allowed.has(name)) offenders.push(`${route}: ${name}`);
        }
      }
    }

    expect(offenders).toEqual([]);
    // Guard against a vacuous scan: the collector really sees request fields.
    const telemetryFields = propertyNames(
      document.paths['/api/telemetry/events']?.post?.requestBody,
    );
    expect(telemetryFields).toEqual(
      expect.arrayContaining(['event_id', 'vehicle_type', 'direction']),
    );
    expect(propertyNames({ properties: { desired_aspect: {} } })).toContain('desired_aspect');
  });

  it('documents exactly the error codes the implementation can produce', () => {
    const code = (
      document.components.schemas.ErrorResponse as {
        properties: { error: { properties: { code: { enum: string[] } } } };
      }
    ).properties.error.properties.code;
    expect([...code.enum].sort()).toEqual([...ERROR_CODES].sort());

    const produced = new Set<string>();
    for (const file of sourceFiles(join(BACKEND, 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/readonly code = '([A-Z_]+)'/g))
        produced.add(match[1] ?? '');
      for (const match of text.matchAll(/new HttpError\(\s*[\w.]+,\s*'([A-Z_]+)'/g)) {
        produced.add(match[1] ?? '');
      }
    }
    // Policy rejections of operator commands are forwarded as 409 with their own code.
    for (const rejection of [
      'EMERGENCY_ACTIVE',
      'JUNCTION_DEGRADED',
      'MANUAL_TRANSITION_IN_PROGRESS',
      'RECOVERY_PRECONDITIONS_NOT_MET',
    ]) {
      produced.add(rejection);
    }

    expect([...produced].filter((c) => !(ERROR_CODES as readonly string[]).includes(c))).toEqual(
      [],
    );
    expect(produced.size).toBeGreaterThanOrEqual(15); // the scan really found the codes
  });

  it('never hardcodes Junction A outside the seed (ARC-005)', () => {
    // API documentation examples (validators, OpenAPI builder) may name the seeded junction.
    const exempt = ['src/api/validators/', 'src/documentation/'];
    const offenders = sourceFiles(join(BACKEND, 'src'))
      .map((file) => relative(BACKEND, file).replaceAll('\\', '/'))
      .filter((file) => !exempt.some((prefix) => file.startsWith(prefix)))
      // Whole word only: JUNCTION_ALREADY_EXISTS is an error code, not the junction.
      .filter((file) => /\bJUNCTION_A\b/.test(readFileSync(join(BACKEND, file), 'utf8')));

    expect(offenders).toEqual([]);
    expect(readFileSync(join(BACKEND, 'prisma/seed.ts'), 'utf8')).toContain("'JUNCTION_A'");
  });

  it('exposes no endpoint that deletes or edits history', () => {
    const destructive = Object.entries(document.paths).flatMap(([path, operations]) =>
      Object.keys(operations)
        .filter((method) => ['delete', 'patch'].includes(method))
        .map((method) => `${method.toUpperCase()} ${path}`),
    );
    const puts = Object.entries(document.paths)
      .filter(([, operations]) => 'put' in operations)
      .map(([path]) => path);

    expect(destructive).toEqual([]);
    expect(puts).toEqual(['/api/controller/simulator/{junctionId}']); // simulator settings only
  });
});
