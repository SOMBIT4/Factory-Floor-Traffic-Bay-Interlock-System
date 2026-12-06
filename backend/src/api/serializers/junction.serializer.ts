import type { JunctionRecord } from '../../application/ports/junction-repository.js';
import { DIRECTIONS, signalsForAspect } from '../../domain/junction/junction.js';
import type { JunctionSnapshot, JunctionSummary } from '../validators/junction.schemas.js';

export function toJunctionSnapshot(junction: JunctionRecord, serverTime: Date): JunctionSnapshot {
  const { state, timing } = junction;
  return {
    junction_id: junction.id,
    name: junction.name,
    config: {
      yellow_ms: timing.yellowMs,
      all_red_ms: timing.allRedMs,
      min_green_ms: timing.minGreenMs,
      max_green_ms: timing.maxGreenMs,
    },
    mode: state.mode,
    desired: {
      aspect: state.desiredAspect,
      signals: signalsForAspect(state.desiredAspect),
      since: state.desiredSince.toISOString(),
    },
    actual: {
      aspect: state.actualAspect,
      signals: signalsForAspect(state.actualAspect),
      since: state.actualSince?.toISOString() ?? null,
    },
    goal: {
      aspect: state.goal.aspect,
      source: state.goal.source,
      since: state.goal.since.toISOString(),
    },
    pending_command: state.pendingCommand
      ? {
          command_id: state.pendingCommand.commandId,
          target: state.pendingCommand.target,
          issued_at: state.pendingCommand.issuedAt.toISOString(),
          ack_deadline: state.pendingCommand.ackDeadline.toISOString(),
        }
      : null,
    controller_status: state.controllerStatus,
    sync_status: state.syncStatus,
    queues: toQueues(junction),
    fault_reason: state.faultReason,
    revision: state.revision,
    created_at: junction.createdAt.toISOString(),
    updated_at: latest(junction.updatedAt, state.updatedAt).toISOString(),
    server_time: serverTime.toISOString(),
  };
}

export function toJunctionSummary(junction: JunctionRecord): JunctionSummary {
  const { state } = junction;
  return {
    junction_id: junction.id,
    name: junction.name,
    mode: state.mode,
    desired_aspect: state.desiredAspect,
    actual_aspect: state.actualAspect,
    controller_status: state.controllerStatus,
    sync_status: state.syncStatus,
    queued_vehicles: DIRECTIONS.reduce(
      (sum, direction) => sum + junction.queues[direction].count,
      0,
    ),
    updated_at: latest(junction.updatedAt, state.updatedAt).toISOString(),
  };
}

function toQueues(junction: JunctionRecord): JunctionSnapshot['queues'] {
  const queue = (direction: (typeof DIRECTIONS)[number]) => {
    const { count, emergencyCount, oldestArrivalAt } = junction.queues[direction];
    return {
      count,
      emergency_count: emergencyCount,
      oldest_arrival_at: oldestArrivalAt?.toISOString() ?? null,
    };
  };
  return { NORTH: queue('NORTH'), SOUTH: queue('SOUTH'), EAST: queue('EAST'), WEST: queue('WEST') };
}

function latest(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}
