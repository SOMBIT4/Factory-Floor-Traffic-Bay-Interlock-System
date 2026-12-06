import { JunctionNotFoundError } from '../errors.js';
import type { AuditRecord, AuditRepository, HistoryQuery } from '../ports/audit-repository.js';
import type { JunctionRepository } from '../ports/junction-repository.js';

export interface HistoryPage {
  readonly entries: AuditRecord[];
  /** Pass as `beforeId` to fetch the next (older) page; null when there are no more entries. */
  readonly nextBeforeId: bigint | null;
}

/** Audit history of one junction with keyset pagination and filters (AUD-001, AUD-002, AUD-005). */
export class GetJunctionHistory {
  constructor(
    private readonly junctions: JunctionRepository,
    private readonly audit: AuditRepository,
  ) {}

  async execute(query: HistoryQuery): Promise<HistoryPage> {
    if (!(await this.junctions.exists(query.junctionId))) {
      throw new JunctionNotFoundError(query.junctionId);
    }
    // One extra row tells us whether another page exists without a COUNT query.
    const rows = await this.audit.findHistory({ ...query, limit: query.limit + 1 });
    const entries = rows.slice(0, query.limit);
    const last = entries.at(-1);
    return {
      entries,
      nextBeforeId: rows.length > query.limit && last ? last.id : null,
    };
  }
}
