import { activeAxisOf, yellowFor } from '../junction/aspects.js';
import type { SignalAspect } from '../junction/junction.js';
import { possiblyActiveAxes, type JunctionControlState } from './junction-control-state.js';

/**
 * The next single step on the safe path from the confirmed actual aspect toward the goal,
 * or null when nothing needs to be commanded. The planner only proposes; the safety
 * kernel decides whether (and when) the step may be issued.
 *
 *   X_GREEN  -> X_YELLOW            (leaving green always goes through yellow)
 *   X_YELLOW -> ALL_RED             (yellow never returns to green)
 *   ALL_RED  -> goal green
 *   UNKNOWN  -> yellow of a possibly-active axis, otherwise ALL_RED (fail-safe descent)
 */
export function nextStep(state: JunctionControlState): SignalAspect | null {
  if (state.pendingCommand) return null;

  const actual = state.actualAspect;
  const goal = state.goal.aspect;

  if (actual === 'UNKNOWN') {
    const axes = possiblyActiveAxes(state);
    const [axis] = axes;
    return axes.length === 1 && axis !== undefined ? yellowFor(axis) : 'ALL_RED';
  }
  if (actual === goal) return null;

  const axis = activeAxisOf(actual);
  if (actual === 'NS_GREEN' || actual === 'EW_GREEN') {
    return axis ? yellowFor(axis) : null;
  }
  if (actual === 'NS_YELLOW' || actual === 'EW_YELLOW') {
    return 'ALL_RED';
  }
  // actual is ALL_RED and the goal is a green
  return goal;
}
