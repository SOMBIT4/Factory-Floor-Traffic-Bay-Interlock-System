import type { SignalAspect } from '../../domain/junction/junction.js';

export interface OutgoingCommand {
  readonly commandId: string;
  readonly junctionId: string;
  readonly target: SignalAspect;
  readonly issuedAt: Date;
  readonly ackDeadline: Date;
}

/**
 * Adapter to the physical (here: simulated) signal controller of a junction (ARC-004).
 * `send` only transmits; the controller answers asynchronously through the feedback path
 * (`POST /api/controller/ack` or the simulator), never through a return value.
 */
export interface SignalController {
  send(command: OutgoingCommand): Promise<void>;
}
