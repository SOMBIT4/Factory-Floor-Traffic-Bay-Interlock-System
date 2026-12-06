import { JunctionAlreadyExistsError } from '../../application/errors.js';
import type {
  AuditEntry,
  JunctionRecord,
  JunctionRepository,
  NewJunction,
} from '../../application/ports/junction-repository.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { isUniqueViolation, translateDatabaseError } from '../database/database-errors.js';
import type { PrismaClient } from '../database/prisma-client.js';

const withState = { state: true } as const;
type JunctionRow = Prisma.JunctionGetPayload<{ include: typeof withState }>;

export class PrismaJunctionRepository implements JunctionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(junction: NewJunction, audit: AuditEntry): Promise<JunctionRecord> {
    try {
      // One nested write = one database transaction: junction, initial state and audit entry
      // are committed together or not at all.
      const row = await this.prisma.junction.create({
        data: {
          id: junction.id,
          name: junction.name,
          yellowMs: junction.timing.yellowMs,
          allRedMs: junction.timing.allRedMs,
          minGreenMs: junction.timing.minGreenMs,
          maxGreenMs: junction.timing.maxGreenMs,
          state: { create: { ...junction.initialState } },
          auditLogs: {
            create: {
              eventType: audit.eventType,
              actor: audit.actor,
              mode: audit.mode ?? null,
              details: toJsonObject(audit.details),
              requestId: audit.requestId ?? null,
            },
          },
        },
        include: withState,
      });
      return toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new JunctionAlreadyExistsError(junction.id);
      }
      throw translateDatabaseError(error);
    }
  }

  async findById(id: string): Promise<JunctionRecord | null> {
    try {
      const row = await this.prisma.junction.findUnique({ where: { id }, include: withState });
      return row ? toRecord(row) : null;
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }

  async list(): Promise<JunctionRecord[]> {
    try {
      // ORDER BY uses the column's COLLATE "C" (byte order), see the init migration.
      const rows = await this.prisma.junction.findMany({
        include: withState,
        orderBy: { id: 'asc' },
      });
      return rows.map(toRecord);
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }
}

/** Audit details are plain data; a JSON round-trip guarantees no class instances or undefineds. */
function toJsonObject(details: Readonly<Record<string, unknown>>): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(details)) as Prisma.InputJsonObject;
}

function toRecord(row: JunctionRow): JunctionRecord {
  const { state } = row;
  if (!state) {
    // Junction and state are always inserted together; a missing row is data corruption.
    throw new Error(`Junction ${row.id} has no state row`);
  }
  return {
    id: row.id,
    name: row.name,
    timing: {
      yellowMs: row.yellowMs,
      allRedMs: row.allRedMs,
      minGreenMs: row.minGreenMs,
      maxGreenMs: row.maxGreenMs,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    state: {
      mode: state.mode,
      desiredAspect: state.desiredAspect,
      desiredSince: state.desiredSince,
      actualAspect: state.actualAspect,
      actualSince: state.actualSince,
      controllerStatus: state.controllerStatus,
      syncStatus: state.syncStatus,
      faultReason: state.faultReason,
      revision: state.revision,
      updatedAt: state.updatedAt,
    },
  };
}
