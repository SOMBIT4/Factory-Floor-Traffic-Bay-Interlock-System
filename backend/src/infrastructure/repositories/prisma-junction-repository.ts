import { JunctionAlreadyExistsError } from '../../application/errors.js';
import type {
  AuditEntry,
  DirectionQueue,
  JunctionRecord,
  JunctionRepository,
  NewJunction,
} from '../../application/ports/junction-repository.js';
import { GOAL_ASPECTS } from '../../domain/junction/aspects.js';
import { DIRECTIONS, type Direction } from '../../domain/junction/junction.js';
import type { WaitingVehicle } from '../../domain/scheduling/scheduler.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { isUniqueViolation, translateDatabaseError } from '../database/database-errors.js';
import { toJsonObject } from '../database/json.js';
import type { PrismaClient } from '../database/prisma-client.js';

const withState = {
  state: true,
  commands: { where: { status: 'PENDING' as const }, take: 1 },
} as const;
type JunctionRow = Prisma.JunctionGetPayload<{ include: typeof withState }>;
type Queues = Record<Direction, DirectionQueue>;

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
      return toRecord(row, emptyQueues());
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
      if (!row) return null;
      const queues = await this.queuesFor([id]);
      const waiting = await this.prisma.vehicle.findMany({
        where: { junctionId: id, status: 'ACTIVE' },
        select: { vehicleType: true, direction: true, arrivedAt: true },
      });
      return toRecord(
        row,
        queues.get(id) ?? emptyQueues(),
        waiting.flatMap((v) =>
          v.arrivedAt
            ? [
                {
                  vehicleType: v.vehicleType,
                  direction: v.direction,
                  arrivedAt: v.arrivedAt.getTime(),
                },
              ]
            : [],
        ),
      );
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }

  async exists(id: string): Promise<boolean> {
    try {
      return (await this.prisma.junction.count({ where: { id } })) > 0;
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
      const queues = await this.queuesFor(rows.map((row) => row.id));
      return rows.map((row) => toRecord(row, queues.get(row.id) ?? emptyQueues()));
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }

  /** Queues are derived: COUNT of ACTIVE vehicles per direction (ED-011); never below zero. */
  private async queuesFor(junctionIds: string[]): Promise<Map<string, Queues>> {
    const result = new Map<string, Queues>();
    if (junctionIds.length === 0) return result;

    const groups = await this.prisma.vehicle.groupBy({
      by: ['junctionId', 'direction', 'vehicleType'],
      where: { junctionId: { in: junctionIds }, status: 'ACTIVE' },
      _count: { _all: true },
      _min: { arrivedAt: true },
    });

    for (const group of groups) {
      const queues = result.get(group.junctionId) ?? emptyQueues();
      const queue = queues[group.direction];
      const oldest = group._min.arrivedAt;
      queues[group.direction] = {
        count: queue.count + group._count._all,
        emergencyCount:
          queue.emergencyCount + (group.vehicleType === 'EMERGENCY' ? group._count._all : 0),
        oldestArrivalAt:
          oldest && (!queue.oldestArrivalAt || oldest < queue.oldestArrivalAt)
            ? oldest
            : queue.oldestArrivalAt,
      };
      result.set(group.junctionId, queues);
    }
    return result;
  }
}

function emptyQueues(): Queues {
  const empty: DirectionQueue = { count: 0, emergencyCount: 0, oldestArrivalAt: null };
  return Object.fromEntries(DIRECTIONS.map((direction) => [direction, empty])) as Queues;
}

function toRecord(
  row: JunctionRow,
  queues: Queues,
  waitingVehicles: WaitingVehicle[] = [],
): JunctionRecord {
  const { state } = row;
  const [pending] = row.commands;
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
    queues,
    waitingVehicles,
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
      goal: {
        aspect: GOAL_ASPECTS.find((aspect) => aspect === state.goalAspect) ?? 'ALL_RED',
        source: state.goalSource,
        since: state.goalSince,
      },
      emergencyAxis: state.emergencyAxis,
      manualOverride:
        state.manualAxis && state.manualExpiresAt && state.manualCommandId && state.manualOperatorId
          ? {
              axis: state.manualAxis,
              expiresAt: state.manualExpiresAt,
              commandId: state.manualCommandId,
              operatorId: state.manualOperatorId,
            }
          : null,
      pendingCommand: pending
        ? {
            commandId: pending.commandId,
            target: pending.targetAspect,
            issuedAt: pending.issuedAt,
            ackDeadline: pending.ackDeadline,
          }
        : null,
    },
  };
}
