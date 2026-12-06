import type { SignalAspect } from '../../domain/junction/junction.js';

export const SIMULATOR_MODES = ['AUTO_ACK', 'MANUAL_ACK'] as const;
export type SimulatorMode = (typeof SIMULATOR_MODES)[number];

/** One-shot failure injection for the next command (CTL-010). */
export const SIMULATED_RESPONSES = ['ACK', 'NACK', 'NO_RESPONSE', 'MISREPORT'] as const;
export type SimulatedResponse = (typeof SIMULATED_RESPONSES)[number];

export interface SimulatorSettings {
  readonly mode: SimulatorMode;
  readonly latencyMs: number;
  readonly online: boolean;
  readonly nextResponse: SimulatedResponse | null;
}

export interface ReceivedCommand {
  readonly commandId: string;
  readonly target: SignalAspect;
  readonly receivedAt: Date;
  readonly response: SimulatedResponse | 'AWAITING_MANUAL_ACK' | 'NOT_RECEIVED_OFFLINE';
}

export interface SimulatorView {
  readonly settings: SimulatorSettings;
  /** Aspect the simulated lights show after the simulator's own last response. */
  readonly displayedAspect: SignalAspect | null;
  readonly recentCommands: readonly ReceivedCommand[];
}

/** Operator controls of the simulated controller (ED-015; `/api/controller/simulator/:id`). */
export interface ControllerSimulator {
  view(junctionId: string): SimulatorView;
  configure(junctionId: string, patch: Partial<SimulatorSettings>): Promise<SimulatorView>;
}
