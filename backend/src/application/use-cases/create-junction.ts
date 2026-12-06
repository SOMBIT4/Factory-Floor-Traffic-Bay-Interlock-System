import {
  DEFAULT_TIMING,
  INITIAL_JUNCTION_STATE,
  JUNCTION_ID_PATTERN,
  validateTiming,
  type JunctionTiming,
} from '../../domain/junction/junction.js';
import { InvalidJunctionConfigurationError, type InvalidField } from '../errors.js';
import type { JunctionRecord, JunctionRepository } from '../ports/junction-repository.js';

export interface CreateJunctionCommand {
  readonly id: string;
  readonly name: string;
  readonly timing?: Partial<JunctionTiming> | undefined;
}

export interface RequestContext {
  /** Who initiated the change, recorded in the audit log (no authentication: ED-021). */
  readonly actor: string;
  readonly requestId?: string | undefined;
}

export const JUNCTION_CREATED = 'JUNCTION_CREATED';

/**
 * Creates a junction in its fail-safe initial state (ED-006) and audits it in the same
 * transaction. Used by both the HTTP API and the seed, so both produce identical records.
 */
export class CreateJunction {
  constructor(private readonly junctions: JunctionRepository) {}

  async execute(command: CreateJunctionCommand, context: RequestContext): Promise<JunctionRecord> {
    const timing: JunctionTiming = { ...DEFAULT_TIMING, ...command.timing };
    const name = command.name.trim();

    const invalid: InvalidField[] = validateTiming(timing).map((violation) => ({
      path: `timing.${violation.field}`,
      message: violation.message,
    }));
    if (!JUNCTION_ID_PATTERN.test(command.id)) {
      invalid.push({ path: 'id', message: `must match ${JUNCTION_ID_PATTERN.source}` });
    }
    if (name.length === 0 || name.length > 100) {
      invalid.push({ path: 'name', message: 'must be 1 to 100 characters' });
    }
    if (invalid.length > 0) {
      throw new InvalidJunctionConfigurationError(invalid);
    }

    return this.junctions.create(
      { id: command.id, name, timing, initialState: INITIAL_JUNCTION_STATE },
      {
        eventType: JUNCTION_CREATED,
        actor: context.actor,
        mode: INITIAL_JUNCTION_STATE.mode,
        details: { name, timing, initial_state: INITIAL_JUNCTION_STATE },
        ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
      },
    );
  }
}
