import type { ControllerFeedback } from '../../application/control/junction-control-service.js';
import type { AppLogger } from '../../application/ports/app-logger.js';
import type { Clock } from '../../application/ports/clock.js';
import type {
  ControllerSimulator,
  ReceivedCommand,
  SimulatorSettings,
  SimulatorView,
} from '../../application/ports/controller-simulator.js';
import type { Scheduler } from '../../application/ports/scheduler.js';
import type {
  OutgoingCommand,
  SignalController,
} from '../../application/ports/signal-controller.js';
import { signalsForAspect, type SignalAspect } from '../../domain/junction/junction.js';

const DEFAULT_SETTINGS: SimulatorSettings = {
  mode: 'AUTO_ACK',
  latencyMs: 250,
  online: true,
  nextResponse: null,
};
const RECENT_LIMIT = 20;

interface JunctionSimulation {
  settings: SimulatorSettings;
  displayedAspect: SignalAspect | null;
  recent: ReceivedCommand[];
}

/**
 * Simulated PLC signal controller (ARC-004, ED-015), one per junction, held in memory.
 * AUTO_ACK executes each command after `latencyMs` and answers ACK with the signals it now
 * shows. MANUAL_ACK leaves commands unanswered so an operator can ACK/NACK them through
 * `POST /api/controller/ack` (or let them time out). `nextResponse` injects one failure.
 * Its answers go through exactly the same feedback use case as the HTTP endpoint.
 */
export class SimulatedSignalController implements SignalController, ControllerSimulator {
  private readonly junctions = new Map<string, JunctionSimulation>();
  private feedback: (feedback: ControllerFeedback) => Promise<unknown> = () => Promise.resolve();

  constructor(
    private readonly scheduler: Scheduler,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  setFeedbackHandler(handler: (feedback: ControllerFeedback) => Promise<unknown>): void {
    this.feedback = handler;
  }

  send(command: OutgoingCommand): Promise<void> {
    const sim = this.simulation(command.junctionId);
    const { settings } = sim;

    let response: ReceivedCommand['response'];
    if (!settings.online) {
      response = 'NOT_RECEIVED_OFFLINE';
    } else if (settings.nextResponse) {
      response = settings.nextResponse;
      sim.settings = { ...settings, nextResponse: null };
    } else {
      response = settings.mode === 'MANUAL_ACK' ? 'AWAITING_MANUAL_ACK' : 'ACK';
    }

    sim.recent = [
      {
        commandId: command.commandId,
        target: command.target,
        receivedAt: this.clock.now(),
        response,
      },
      ...sim.recent,
    ].slice(0, RECENT_LIMIT);

    if (response === 'ACK' || response === 'NACK' || response === 'MISREPORT') {
      this.scheduler.runAfter(settings.latencyMs, async () => {
        const shown = response === 'MISREPORT' ? misreport(command.target) : command.target;
        if (response !== 'NACK') sim.displayedAspect = shown;
        await this.feedback({
          junctionId: command.junctionId,
          commandId: command.commandId,
          status: response === 'NACK' ? 'NACK' : 'ACK',
          ...(response === 'NACK'
            ? { reason: 'simulated rejection' }
            : { reportedSignals: signalsForAspect(shown) }),
        });
      });
    }
    return Promise.resolve();
  }

  /** After a restart: the simulated lights show the last persisted actual aspect (ED-018). */
  restore(junctionId: string, displayedAspect: SignalAspect | null): void {
    this.simulation(junctionId).displayedAspect = displayedAspect;
  }

  view(junctionId: string): SimulatorView {
    const sim = this.simulation(junctionId);
    return {
      settings: sim.settings,
      displayedAspect: sim.displayedAspect,
      recentCommands: sim.recent,
    };
  }

  /** Updates settings; switching `online` reports OFFLINE/ONLINE through the feedback path. */
  async configure(junctionId: string, patch: Partial<SimulatorSettings>): Promise<SimulatorView> {
    const sim = this.simulation(junctionId);
    const wasOnline = sim.settings.online;
    sim.settings = { ...sim.settings, ...patch };
    if (patch.online !== undefined && patch.online !== wasOnline) {
      try {
        await this.feedback({ junctionId, status: patch.online ? 'ONLINE' : 'OFFLINE' });
      } catch (error) {
        this.logger.error({ err: error, junctionId }, 'simulator status report failed');
        throw error;
      }
    }
    return this.view(junctionId);
  }

  private simulation(junctionId: string): JunctionSimulation {
    let sim = this.junctions.get(junctionId);
    if (!sim) {
      sim = { settings: DEFAULT_SETTINGS, displayedAspect: null, recent: [] };
      this.junctions.set(junctionId, sim);
    }
    return sim;
  }
}

/** A plausible but wrong report: what a faulty controller might claim (SAF-008 test). */
function misreport(target: SignalAspect): SignalAspect {
  return target === 'ALL_RED' ? 'NS_GREEN' : 'ALL_RED';
}
