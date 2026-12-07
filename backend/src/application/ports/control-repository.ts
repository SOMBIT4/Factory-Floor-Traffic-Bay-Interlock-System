import type { DomainRecord } from '../../domain/control/control-effects.js';
import type { JunctionControlState } from '../../domain/control/junction-control-state.js';
import type { TransitionResult } from '../../domain/control/junction-state-machine.js';
import type { WaitingVehicle } from '../../domain/scheduling/scheduler.js';
import type {
  ObservedAspect,
  OperatingMode,
  SignalAspect,
} from '../../domain/junction/junction.js';

export const COMMAND_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'NACKED',
  'TIMED_OUT',
  'ABANDONED',
  'FAULTED',
] as const;
export type CommandStatus = (typeof COMMAND_STATUSES)[number];

export interface CommandRecord {
  readonly commandId: string;
  readonly junctionId: string;
  readonly fromAspect: ObservedAspect;
  readonly targetAspect: SignalAspect;
  readonly status: CommandStatus;
  readonly issuedAt: Date;
  readonly ackDeadline: Date;
  readonly resolvedAt: Date | null;
  readonly dispatchedAt: Date | null;
}

export type OperatorCommandType = 'MANUAL_GREEN_REQUEST' | 'RETURN_TO_AUTOMATIC';

/** A processed operator command, stored for idempotent replay (MAN-006). */
export interface StoredOperatorCommand {
  readonly commandId: string;
  readonly junctionId: string;
  readonly type: OperatorCommandType;
  readonly operatorId: string;
  readonly payloadHash: string;
  readonly result: Readonly<Record<string, unknown>>;
  readonly receivedAt: Date;
}

/** Who caused a transition: recorded as the audit actor. */
export interface ChangeContext {
  readonly actor: string;
  readonly requestId?: string | undefined;
}

/** Operations available inside one database transaction. */
export interface ControlTransaction {
  /** Current control state, or null if the junction does not exist. */
  load(junctionId: string): Promise<JunctionControlState | null>;
  /**
   * Persists a state-machine transition atomically: the new state (only if the stored revision
   * still equals `previous.revision`), resolution of the previous pending command, any newly
   * issued command (outbox row) and one audit entry per domain record.
   */
  save(
    previous: JunctionControlState,
    result: TransitionResult,
    context: ChangeContext,
    at: Date,
  ): Promise<void>;
  findCommand(commandId: string): Promise<CommandRecord | null>;
  findOperatorCommand(commandId: string): Promise<StoredOperatorCommand | null>;
  insertOperatorCommand(command: StoredOperatorCommand): Promise<void>;
  /** ACTIVE vehicles of the junction (scheduler input, ED-011/ED-012). */
  loadWaitingVehicles(junctionId: string): Promise<WaitingVehicle[]>;
  /** Audit-only record (e.g. ignored late feedback); no state change. */
  appendAudit(
    junctionId: string,
    record: DomainRecord,
    mode: OperatingMode,
    context: ChangeContext,
  ): Promise<void>;
}

export interface ControlRepository {
  inTransaction<T>(work: (tx: ControlTransaction) => Promise<T>): Promise<T>;
  markDispatched(commandId: string, at: Date): Promise<void>;
  listJunctionIds(): Promise<string[]>;
  /** PENDING commands never dispatched (crash between commit and dispatch). */
  findUndispatched(issuedBefore: Date): Promise<CommandRecord[]>;
  /** Junctions whose PENDING command is past its acknowledgement deadline. */
  findOverdueJunctions(now: Date): Promise<string[]>;
  findRecentCommands(junctionId: string, limit: number): Promise<CommandRecord[]>;
}
