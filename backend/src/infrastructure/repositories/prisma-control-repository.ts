import type {
  ChangeContext,
  CommandRecord,
  CommandStatus,
  ControlRepository,
  ControlTransaction,
  StoredOperatorCommand,
} from '../../application/ports/control-repository.js';
import type { ControlEffect, DomainRecord } from '../../domain/control/control-effects.js';
import {
  syncStatusOf,
  type JunctionControlState,
} from '../../domain/control/junction-control-state.js';
import type { TransitionResult } from '../../domain/control/junction-state-machine.js';
import { GOAL_ASPECTS, type GoalAspect } from '../../domain/junction/aspects.js';
import type { OperatingMode } from '../../domain/junction/junction.js';
import type { WaitingVehicle } from '../../domain/scheduling/scheduler.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { translateDatabaseError } from '../database/database-errors.js';
import { fromJsonObject, toJsonObject } from '../database/json.js';
import type { PrismaClient } from '../database/prisma-client.js';

type Tx = Prisma.TransactionClient;
type CommandRow = Prisma.ControllerCommandGetPayload<object>;

/** How the previous pending command ended, from the records of the transition that resolved it. */
function resolutionOf(effects: readonly ControlEffect[]): CommandStatus {
  const types = new Set(
    effects.flatMap((effect) => (effect.type === 'RECORD' ? [effect.record.type] : [])),
  );
  if (types.has('COMMAND_CONFIRMED')) return 'CONFIRMED';
  if (types.has('COMMAND_REJECTED')) return 'NACKED';
  if (types.has('COMMAND_TIMED_OUT')) return 'TIMED_OUT';
  if (types.has('COMMAND_ABANDONED')) return 'ABANDONED';
  return 'FAULTED';
}

function toGoalAspect(value: string): GoalAspect {
  const goal = GOAL_ASPECTS.find((aspect) => aspect === value);
  // The database CHECK makes any other value impossible; refuse rather than guess.
  if (!goal) throw new Error(`Invalid goal aspect ${value} in junction_states`);
  return goal;
}

function toCommandRecord(row: CommandRow): CommandRecord {
  return {
    commandId: row.commandId,
    junctionId: row.junctionId,
    fromAspect: row.fromAspect,
    targetAspect: row.targetAspect,
    status: row.status,
    issuedAt: row.issuedAt,
    ackDeadline: row.ackDeadline,
    resolvedAt: row.resolvedAt,
    dispatchedAt: row.dispatchedAt,
  };
}

class PrismaControlTransaction implements ControlTransaction {
  constructor(private readonly tx: Tx) {}

  async load(junctionId: string): Promise<JunctionControlState | null> {
    const row = await this.tx.junctionState.findUnique({
      where: { junctionId },
      include: { junction: true },
    });
    if (!row) return null;
    const pending = await this.tx.controllerCommand.findFirst({
      where: { junctionId, status: 'PENDING' },
    });
    return {
      junctionId,
      timing: {
        yellowMs: row.junction.yellowMs,
        allRedMs: row.junction.allRedMs,
        minGreenMs: row.junction.minGreenMs,
        maxGreenMs: row.junction.maxGreenMs,
      },
      mode: row.mode,
      goal: {
        aspect: toGoalAspect(row.goalAspect),
        source: row.goalSource,
        since: row.goalSince.getTime(),
      },
      desiredAspect: row.desiredAspect,
      desiredSince: row.desiredSince.getTime(),
      actualAspect: row.actualAspect,
      actualSince: row.actualSince?.getTime() ?? null,
      possibleAspects: row.possibleAspects,
      controllerStatus: row.controllerStatus,
      pendingCommand: pending
        ? {
            commandId: pending.commandId,
            from: pending.fromAspect,
            target: pending.targetAspect,
            issuedAt: pending.issuedAt.getTime(),
            ackDeadline: pending.ackDeadline.getTime(),
          }
        : null,
      faultReason: row.faultReason,
      emergencyAxis: row.emergencyAxis,
      manualOverride:
        row.manualAxis && row.manualExpiresAt && row.manualCommandId && row.manualOperatorId
          ? {
              axis: row.manualAxis,
              expiresAt: row.manualExpiresAt.getTime(),
              commandId: row.manualCommandId,
              operatorId: row.manualOperatorId,
            }
          : null,
      revision: row.revision,
    };
  }

  async save(
    previous: JunctionControlState,
    result: TransitionResult,
    context: ChangeContext,
    at: Date,
  ): Promise<void> {
    const next = result.state;
    const { junctionId } = previous;

    if (next !== previous) {
      // Resolve the old command first: the partial unique index allows one PENDING per junction.
      const oldPending = previous.pendingCommand;
      if (oldPending && next.pendingCommand?.commandId !== oldPending.commandId) {
        await this.tx.controllerCommand.updateMany({
          where: { commandId: oldPending.commandId, status: 'PENDING' },
          data: { status: resolutionOf(result.effects), resolvedAt: at },
        });
      }

      // Optimistic concurrency (ED-017): only the revision we loaded may be replaced.
      const updated = await this.tx.junctionState.updateMany({
        where: { junctionId, revision: previous.revision },
        data: {
          mode: next.mode,
          desiredAspect: next.desiredAspect,
          desiredSince: new Date(next.desiredSince),
          actualAspect: next.actualAspect,
          actualSince: next.actualSince === null ? null : new Date(next.actualSince),
          controllerStatus: next.controllerStatus,
          syncStatus: syncStatusOf(next),
          faultReason: next.faultReason,
          goalAspect: next.goal.aspect,
          goalSource: next.goal.source,
          goalSince: new Date(next.goal.since),
          possibleAspects: [...next.possibleAspects],
          emergencyAxis: next.emergencyAxis,
          manualAxis: next.manualOverride?.axis ?? null,
          manualExpiresAt: next.manualOverride ? new Date(next.manualOverride.expiresAt) : null,
          manualCommandId: next.manualOverride?.commandId ?? null,
          manualOperatorId: next.manualOverride?.operatorId ?? null,
          revision: next.revision,
        },
      });
      if (updated.count !== 1) {
        throw new Error(
          `Revision conflict on junction ${junctionId} (expected ${String(previous.revision)})`,
        );
      }

      for (const effect of result.effects) {
        if (effect.type !== 'ISSUE_COMMAND') continue;
        const { command } = effect;
        await this.tx.controllerCommand.create({
          data: {
            commandId: command.commandId,
            junctionId,
            fromAspect: command.from,
            targetAspect: command.target,
            issuedAt: new Date(command.issuedAt),
            ackDeadline: new Date(command.ackDeadline),
          },
        });
      }
    }

    for (const effect of result.effects) {
      if (effect.type === 'RECORD') {
        await this.appendAudit(junctionId, effect.record, next.mode, context);
      }
    }
  }

  async loadWaitingVehicles(junctionId: string): Promise<WaitingVehicle[]> {
    const rows = await this.tx.vehicle.findMany({
      where: { junctionId, status: 'ACTIVE' },
      select: { vehicleType: true, direction: true, arrivedAt: true },
    });
    // ACTIVE rows always have arrived_at (database CHECK).
    return rows.flatMap((row) =>
      row.arrivedAt
        ? [
            {
              vehicleType: row.vehicleType,
              direction: row.direction,
              arrivedAt: row.arrivedAt.getTime(),
            },
          ]
        : [],
    );
  }

  async findOperatorCommand(commandId: string): Promise<StoredOperatorCommand | null> {
    const row = await this.tx.operatorCommand.findUnique({ where: { commandId } });
    return row
      ? {
          commandId: row.commandId,
          junctionId: row.junctionId,
          type: row.type,
          operatorId: row.operatorId,
          payloadHash: row.payloadHash,
          result: fromJsonObject(row.result),
          receivedAt: row.receivedAt,
        }
      : null;
  }

  async insertOperatorCommand(command: StoredOperatorCommand): Promise<void> {
    await this.tx.operatorCommand.create({
      data: { ...command, result: toJsonObject(command.result) },
    });
  }

  async findCommand(commandId: string): Promise<CommandRecord | null> {
    const row = await this.tx.controllerCommand.findUnique({ where: { commandId } });
    return row ? toCommandRecord(row) : null;
  }

  async appendAudit(
    junctionId: string,
    record: DomainRecord,
    mode: OperatingMode,
    context: ChangeContext,
  ): Promise<void> {
    await this.tx.auditLog.create({
      data: {
        junctionId,
        eventType: record.type,
        actor: context.actor,
        mode,
        details: toJsonObject(record.details),
        requestId: context.requestId ?? null,
      },
    });
  }
}

export class PrismaControlRepository implements ControlRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async inTransaction<T>(work: (tx: ControlTransaction) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction((tx) => work(new PrismaControlTransaction(tx)), {
        maxWait: 10_000,
        timeout: 15_000,
      });
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }

  async markDispatched(commandId: string, at: Date): Promise<void> {
    await this.guard(() =>
      this.prisma.controllerCommand.update({
        where: { commandId },
        data: { dispatchedAt: at, dispatchAttempts: { increment: 1 } },
      }),
    );
  }

  async listJunctionIds(): Promise<string[]> {
    const rows = await this.guard(() =>
      this.prisma.junction.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
    );
    return rows.map((row) => row.id);
  }

  async findUndispatched(issuedBefore: Date): Promise<CommandRecord[]> {
    const rows = await this.guard(() =>
      this.prisma.controllerCommand.findMany({
        where: { status: 'PENDING', dispatchedAt: null, issuedAt: { lt: issuedBefore } },
      }),
    );
    return rows.map(toCommandRecord);
  }

  async findOverdueJunctions(now: Date): Promise<string[]> {
    const rows = await this.guard(() =>
      this.prisma.controllerCommand.findMany({
        where: { status: 'PENDING', ackDeadline: { lte: now } },
        select: { junctionId: true },
        distinct: ['junctionId'],
      }),
    );
    return rows.map((row) => row.junctionId);
  }

  async findRecentCommands(junctionId: string, limit: number): Promise<CommandRecord[]> {
    const rows = await this.guard(() =>
      this.prisma.controllerCommand.findMany({
        where: { junctionId },
        orderBy: { issuedAt: 'desc' },
        take: limit,
      }),
    );
    return rows.map(toCommandRecord);
  }

  private async guard<T>(query: () => Promise<T>): Promise<T> {
    try {
      return await query();
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }
}
