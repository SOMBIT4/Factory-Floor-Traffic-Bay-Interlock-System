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

async function boundaryViolations(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  if (!result) throw new Error('ESLint returned no result');

  const fatal = result.messages.filter((message) => message.fatal);
  if (fatal.length > 0) {
    throw new Error(`Probe could not be parsed: ${fatal.map((m) => m.message).join('; ')}`);
  }
  return result.messages
    .filter((message) => message.ruleId === 'no-restricted-imports')
    .map((message) => message.message);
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

  it('allows imports between domain modules and of Node built-ins such as node:crypto', async () => {
    const code =
      "import { authorize } from '../safety/kernel.js';\n" +
      "import { randomUUID } from 'node:crypto';\n" +
      'export const x = [authorize, randomUUID];';

    await expect(boundaryViolations(code, DOMAIN_FILE)).resolves.toEqual([]);
  });

  it('does not restrict layers outside the domain', async () => {
    const code = "import express from 'express';\nexport const x = express;";

    await expect(boundaryViolations(code, 'src/api/routes/probe.ts')).resolves.toEqual([]);
  });
});
