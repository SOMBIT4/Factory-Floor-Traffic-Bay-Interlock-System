import type { BadgeTone } from '@/components/ui/primitives';
import type {
  ControllerStatus,
  ObservedAspect,
  OperatingMode,
  SyncStatus,
} from '@/lib/api/schemas';

/** Text plus tone for every status, so meaning never depends on colour alone. */
interface StatusLabel {
  label: string;
  tone: BadgeTone;
  hint: string;
}

export const MODE_LABELS: Record<OperatingMode, StatusLabel> = {
  AUTOMATIC: { label: 'Automatic', tone: 'ok', hint: 'Scheduler decides from queues' },
  MANUAL: { label: 'Manual', tone: 'info', hint: 'Operator override active' },
  EMERGENCY: { label: 'Emergency', tone: 'warn', hint: 'Serving an emergency vehicle' },
  DEGRADED: { label: 'Degraded', tone: 'danger', hint: 'Fault: fail-safe, operator reset needed' },
};

export const CONTROLLER_LABELS: Record<ControllerStatus, StatusLabel> = {
  ONLINE: { label: 'Online', tone: 'ok', hint: 'Controller is answering' },
  OFFLINE: { label: 'Offline', tone: 'danger', hint: 'Controller unreachable' },
  UNKNOWN: { label: 'Unknown', tone: 'warn', hint: 'Waiting for the controller to answer' },
};

export const SYNC_LABELS: Record<SyncStatus, StatusLabel> = {
  IN_SYNC: { label: 'In sync', tone: 'ok', hint: 'Signals confirmed as commanded' },
  AWAITING_CONFIRMATION: {
    label: 'Awaiting confirmation',
    tone: 'info',
    hint: 'A command was sent and is not yet acknowledged',
  },
  DIVERGED: { label: 'Diverged', tone: 'danger', hint: 'Signals differ from the command' },
  UNKNOWN: { label: 'Unknown', tone: 'warn', hint: 'Actual signals not confirmed' },
};

export const ASPECT_LABELS: Record<ObservedAspect, string> = {
  ALL_RED: 'All red',
  NS_GREEN: 'North–South green',
  NS_YELLOW: 'North–South yellow',
  EW_GREEN: 'East–West green',
  EW_YELLOW: 'East–West yellow',
  UNKNOWN: 'Unknown',
};
