import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

/**
 * Guards ARC-002: the domain engine must not depend on frameworks, persistence,
 * HTTP, outer layers or frontend code. Runs the project's real ESLint config against
 * virtual files, so the rule is proven before any domain code exists.
 * Type-aware rules are disabled for these probes because virtual files are not part of
 * the TypeScript project; the import-boundary rule does not need type information.
 */
const eslint = new ESLint({
  overrideConfig: [{ files: ['**/*.ts'], ...tseslint.configs.disableTypeChecked }],
});

const DETERMINISM_RULES = new Set([
  'no-restricted-globals',
  'no-restricted-properties',
  'no-restricted-syntax',
  'no-restricted-imports',
]);

async function violations(
  code: string,
  filePath: string,
  rules: ReadonlySet<string>,
): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  if (!result) throw new Error('ESLint returned no result');

  const fatal = result.messages.filter((message) => message.fatal);
  if (fatal.length > 0) {
    throw new Error(`Probe could not be parsed: ${fatal.map((m) => m.message).join('; ')}`);
  }
  return result.messages
    .filter((message) => message.ruleId !== null && rules.has(message.ruleId))
    .map((message) => message.message);
}

function boundaryViolations(code: string, filePath: string): Promise<string[]> {
  return violations(code, filePath, new Set(['no-restricted-imports']));
}

const DOMAIN_FILE = 'src/domain/junction/probe.ts';

describe('domain layer import boundaries', () => {
  it.each([
    ['express (value)', "import express from 'express';\nexport const x = express;"],
    ['express (type only)', "import type { Request } from 'express';\nexport type X = Request;"],
    [
      'Prisma client',
      "import { PrismaClient } from '@prisma/client';\nexport const x = PrismaClient;",
    ],
    ['pg driver', "import pg from 'pg';\nexport const x = pg;"],
    ['node:http', "import { createServer } from 'node:http';\nexport const x = createServer;"],
    ['pino logger', "import pino from 'pino';\nexport const x = pino;"],
    ['react', "import { useState } from 'react';\nexport const x = useState;"],
    [
      'infrastructure (relative)',
      "import { repo } from '../../infrastructure/repositories/junction.js';\nexport const x = repo;",
    ],
    [
      'api (relative)',
      "import { route } from '../../api/routes/telemetry.js';\nexport const x = route;",
    ],
    [
      'application (relative)',
      "import { useCase } from '../../application/use-cases/ingest.js';\nexport const x = useCase;",
    ],
    [
      'frontend (relative)',
      "import { client } from '../../../../frontend/src/lib/api.js';\nexport const x = client;",
    ],
    [
      'infrastructure (non-relative)',
      "import { repo } from 'src/infrastructure/repositories/junction.js';\nexport const x = repo;",
    ],
  ])('rejects %s', async (_label, code) => {
    const violations = await boundaryViolations(code, DOMAIN_FILE);

    expect(violations).toHaveLength(1);
  });

  it('allows imports between domain modules and deterministic Node built-ins (node:crypto hashing)', async () => {
    const code =
      "import { authorize } from '../safety/kernel.js';\n" +
      "import { createHash } from 'node:crypto';\n" +
      'export const x = [authorize, createHash];';

    await expect(boundaryViolations(code, DOMAIN_FILE)).resolves.toEqual([]);
  });

  it('does not restrict layers outside the domain', async () => {
    const code = "import express from 'express';\nexport const x = express;";

    await expect(boundaryViolations(code, 'src/api/routes/probe.ts')).resolves.toEqual([]);
  });
});

/**
 * SCH-003 / SCH-004: the domain is deterministic. It never reads the clock, generates random
 * values or schedules timers; time and identifiers are passed in by the caller.
 */
describe('domain layer determinism', () => {
  it.each([
    ['Date.now()', 'export const t = Date.now();'],
    ['new Date()', 'export const t = new Date();'],
    ['new Date(value)', 'export const t = new Date(0);'],
    ['Math.random()', 'export const r = Math.random();'],
    ['crypto.randomUUID()', 'export const id = crypto.randomUUID();'],
    [
      'randomUUID imported from node:crypto',
      "import { randomUUID } from 'node:crypto';\nexport const id = randomUUID();",
    ],
    ['setTimeout', 'setTimeout(() => undefined, 10);'],
    ['setInterval', 'setInterval(() => undefined, 10);'],
    ['performance.now()', 'export const t = performance.now();'],
    ['process.hrtime', 'export const t = process.hrtime;'],
  ])('rejects %s', async (_label, code) => {
    await expect(violations(code, DOMAIN_FILE, DETERMINISM_RULES)).resolves.toHaveLength(1);
  });

  it('allows the same calls outside the domain (e.g. the application clock)', async () => {
    const code = 'export const t = Date.now();\nsetTimeout(() => undefined, 10);';

    await expect(
      violations(code, 'src/infrastructure/clock.ts', DETERMINISM_RULES),
    ).resolves.toEqual([]);
  });
});
