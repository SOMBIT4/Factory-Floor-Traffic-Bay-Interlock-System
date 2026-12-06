import type {
  AuditRecord,
  AuditRepository,
  HistoryQuery,
} from '../../application/ports/audit-repository.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { translateDatabaseError } from '../database/database-errors.js';
import { fromJsonObject } from '../database/json.js';
import type { PrismaClient } from '../database/prisma-client.js';

export class PrismaAuditRepository implements AuditRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findHistory(query: HistoryQuery): Promise<AuditRecord[]> {
    const where: Prisma.AuditLogWhereInput = {
      junctionId: query.junctionId,
      ...(query.beforeId === undefined ? {} : { id: { lt: query.beforeId } }),
      ...(query.eventTypes?.length ? { eventType: { in: [...query.eventTypes] } } : {}),
      ...(query.direction === undefined ? {} : { direction: query.direction }),
      ...(query.mode === undefined ? {} : { mode: query.mode }),
      ...(query.from || query.to
        ? {
            occurredAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lt: query.to } : {}),
            },
          }
        : {}),
    };

    try {
      // Keyset pagination on the primary key: stable under concurrent inserts, no OFFSET scans.
      const rows = await this.prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        take: query.limit,
      });
      return rows.map((row) => ({
        id: row.id,
        junctionId: row.junctionId,
        eventType: row.eventType,
        actor: row.actor,
        direction: row.direction,
        mode: row.mode,
        details: fromJsonObject(row.details),
        requestId: row.requestId,
        occurredAt: row.occurredAt,
      }));
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }
}
