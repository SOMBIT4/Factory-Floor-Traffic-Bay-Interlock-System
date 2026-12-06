import type { Prisma } from '../../generated/prisma/client.js';

/** Audit/outcome details are plain data; a JSON round-trip guarantees no class instances or undefineds. */
export function toJsonObject(details: Readonly<Record<string, unknown>>): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(details)) as Prisma.InputJsonObject;
}

/** Reads a JSONB column that is constrained to hold an object. */
export function fromJsonObject(value: Prisma.JsonValue): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
}
