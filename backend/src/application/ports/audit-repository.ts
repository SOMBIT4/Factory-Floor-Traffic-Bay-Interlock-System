import type { Direction, OperatingMode } from '../../domain/junction/junction.js';

export interface AuditRecord {
  readonly id: bigint;
  readonly junctionId: string | null;
  readonly eventType: string;
  readonly actor: string;
  readonly direction: Direction | null;
  readonly mode: OperatingMode | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly requestId: string | null;
  readonly occurredAt: Date;
}

export interface HistoryQuery {
  readonly junctionId: string;
  /** Maximum entries to return. */
  readonly limit: number;
  /** Keyset pagination: only entries with an id lower than this (newest first). */
  readonly beforeId?: bigint | undefined;
  readonly eventTypes?: readonly string[] | undefined;
  readonly direction?: Direction | undefined;
  readonly mode?: OperatingMode | undefined;
  /** Inclusive lower bound on occurred_at. */
  readonly from?: Date | undefined;
  /** Exclusive upper bound on occurred_at. */
  readonly to?: Date | undefined;
}

export interface AuditRepository {
  /** Entries for one junction, newest first (by id), filtered as requested. */
  findHistory(query: HistoryQuery): Promise<AuditRecord[]>;
}
