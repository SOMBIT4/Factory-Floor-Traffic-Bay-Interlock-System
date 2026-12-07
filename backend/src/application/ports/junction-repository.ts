import type {
  ControllerStatus,
  Direction,
  InitialJunctionState,
  JunctionTiming,
  ObservedAspect,
  OperatingMode,
  SignalAspect,
  SyncStatus,
} from '../../domain/junction/junction.js';
import type { Axis, GoalAspect } from '../../domain/junction/aspects.js';
import type { WaitingVehicle } from '../../domain/scheduling/scheduler.js';
import type { GoalSource } from '../../domain/control/junction-control-state.js';

/** Vehicles currently waiting on one approach (COUNT of ACTIVE presences, ED-011). */
export interface DirectionQueue {
  readonly count: number;
  readonly emergencyCount: number;
  /** Server receive time of the longest-waiting vehicle, or null when the queue is empty. */
  readonly oldestArrivalAt: Date | null;
}

/** Persisted junction with its current control state and queues (read model). */
export interface JunctionRecord {
  readonly id: string;
  readonly name: string;
  readonly timing: JunctionTiming;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly queues: Readonly<Record<Direction, DirectionQueue>>;
  /** ACTIVE vehicles (single-junction reads only; empty in lists). */
  readonly waitingVehicles: readonly WaitingVehicle[];
  readonly state: {
    readonly mode: OperatingMode;
    readonly desiredAspect: SignalAspect;
    readonly desiredSince: Date;
    readonly actualAspect: ObservedAspect;
    readonly actualSince: Date | null;
    readonly controllerStatus: ControllerStatus;
    readonly syncStatus: SyncStatus;
    readonly faultReason: string | null;
    readonly revision: number;
    readonly updatedAt: Date;
    readonly goal: {
      readonly aspect: GoalAspect;
      readonly source: GoalSource;
      readonly since: Date;
    };
    readonly emergencyAxis: Axis | null;
    readonly manualOverride: {
      readonly axis: Axis;
      readonly expiresAt: Date;
      readonly commandId: string;
      readonly operatorId: string;
    } | null;
    readonly pendingCommand: {
      readonly commandId: string;
      readonly target: SignalAspect;
      readonly issuedAt: Date;
      readonly ackDeadline: Date;
    } | null;
  };
}

export interface NewJunction {
  readonly id: string;
  readonly name: string;
  readonly timing: JunctionTiming;
  readonly initialState: InitialJunctionState;
}

export interface AuditEntry {
  readonly eventType: string;
  readonly actor: string;
  readonly mode?: OperatingMode;
  readonly details: Readonly<Record<string, unknown>>;
  readonly requestId?: string;
}

export interface JunctionRepository {
  /**
   * Atomically inserts the junction, its initial state and the audit entry.
   * Throws JunctionAlreadyExistsError if the identifier is taken. The primary key enforces
   * this, so concurrent creators cannot both succeed.
   */
  create(junction: NewJunction, audit: AuditEntry): Promise<JunctionRecord>;
  findById(id: string): Promise<JunctionRecord | null>;
  exists(id: string): Promise<boolean>;
  /** All junctions ordered by identifier. */
  list(): Promise<JunctionRecord[]>;
}
