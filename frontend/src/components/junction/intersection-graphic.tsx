'use client';

import { AnimatePresence, motion } from 'motion/react';

import { COLOUR_LABELS, DIRECTION_LABELS } from '@/components/console/status-labels';
import type { Direction, JunctionSnapshot, SignalColour } from '@/lib/api/schemas';

/*
 * Top-down crossroads, 420 x 420 units. Right-hand traffic: vehicles from the NORTH queue in the
 * west half of the northern road, and so on. Each approach has a three-lamp signal head:
 * the lamps show the colour the controller CONFIRMED (actual); the small marker beside the head
 * shows the colour that was COMMANDED (desired). An unconfirmed state is drawn as unknown,
 * never as red or green.
 */

const SIZE = 420;
const ROAD_FROM = 162;
const ROAD_TO = 258;
const MID = 210;
const MAX_CHIPS = 8;

const LAMP_COLOURS: Record<Exclude<SignalColour, 'UNKNOWN'>, string> = {
  RED: 'var(--signal-red)',
  YELLOW: 'var(--signal-yellow)',
  GREEN: 'var(--signal-green)',
};
const LAMP_ORDER = ['RED', 'YELLOW', 'GREEN'] as const;

interface ApproachGeometry {
  /** Top-left of the signal housing (22 x 62). */
  head: { x: number; y: number };
  /** Where the commanded-colour marker sits. */
  marker: { x: number; y: number };
  /** Vehicle chip i (0 = at the stop line). */
  chip: (index: number) => { x: number; y: number; width: number; height: number };
  stopLine: { x1: number; y1: number; x2: number; y2: number };
  label: { x: number; y: number; anchor: 'start' | 'middle' | 'end' };
  /** Offset of the emergency line from the label (above near the bottom edge or the road). */
  emergencyDy: number;
  /** Direction vehicles enter from, for the chip entrance animation. */
  enter: { x: number; y: number };
}

const GEOMETRY: Record<Direction, ApproachGeometry> = {
  NORTH: {
    head: { x: 128, y: 88 },
    marker: { x: 139, y: 162 },
    chip: (i) => ({ x: MID - 39, y: ROAD_FROM - 18 - i * 16, width: 26, height: 12 }),
    stopLine: { x1: ROAD_FROM, y1: ROAD_FROM - 4, x2: MID, y2: ROAD_FROM - 4 },
    label: { x: ROAD_FROM - 8, y: 18, anchor: 'end' },
    emergencyDy: 14,
    enter: { x: 0, y: -12 },
  },
  SOUTH: {
    head: { x: 270, y: 270 },
    marker: { x: 281, y: 262 },
    chip: (i) => ({ x: MID + 13, y: ROAD_TO + 6 + i * 16, width: 26, height: 12 }),
    stopLine: { x1: MID, y1: ROAD_TO + 4, x2: ROAD_TO, y2: ROAD_TO + 4 },
    label: { x: ROAD_TO + 8, y: SIZE - 10, anchor: 'start' },
    emergencyDy: -14,
    enter: { x: 0, y: 12 },
  },
  EAST: {
    head: { x: 270, y: 88 },
    marker: { x: 281, y: 162 },
    chip: (i) => ({ x: ROAD_TO + 6 + i * 16, y: MID - 39, width: 12, height: 26 }),
    stopLine: { x1: ROAD_TO + 4, y1: ROAD_FROM, x2: ROAD_TO + 4, y2: MID },
    label: { x: SIZE - 10, y: ROAD_FROM - 8, anchor: 'end' },
    emergencyDy: -14,
    enter: { x: 12, y: 0 },
  },
  WEST: {
    head: { x: 128, y: 270 },
    marker: { x: 139, y: 262 },
    chip: (i) => ({ x: ROAD_FROM - 18 - i * 16, y: MID + 13, width: 12, height: 26 }),
    stopLine: { x1: ROAD_FROM - 4, y1: MID, x2: ROAD_FROM - 4, y2: ROAD_TO },
    label: { x: 10, y: ROAD_TO + 20, anchor: 'start' },
    emergencyDy: 14,
    enter: { x: -12, y: 0 },
  },
};

const DIRECTIONS: Direction[] = ['NORTH', 'EAST', 'SOUTH', 'WEST'];

export function IntersectionGraphic({ snapshot }: { snapshot: JunctionSnapshot }) {
  const awaiting = snapshot.pending_command !== null;
  const degraded = snapshot.mode === 'DEGRADED';

  const description = DIRECTIONS.map((direction) => {
    const actual = COLOUR_LABELS[snapshot.actual.signals[direction]];
    const desired = COLOUR_LABELS[snapshot.desired.signals[direction]];
    const queue = snapshot.queues[direction].count;
    return `${DIRECTION_LABELS[direction]}: confirmed ${actual}, commanded ${desired}, ${String(queue)} waiting`;
  }).join('. ');

  return (
    <svg
      viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`}
      role="img"
      aria-label={`Intersection ${snapshot.junction_id}. ${description}.`}
      className="h-auto w-full select-none"
    >
      <defs>
        <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--floor-start)" />
          <stop offset="100%" stopColor="var(--floor-end)" />
        </linearGradient>
        <filter id="lamp-glow" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
        <pattern
          id="hatch"
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            stroke="var(--signal-yellow)"
            strokeWidth="2"
            strokeOpacity="0.35"
          />
        </pattern>
      </defs>

      {/* Factory floor and roads */}
      <rect width={SIZE} height={SIZE} rx="14" fill="url(#floor)" />
      <rect x={ROAD_FROM} y="0" width={ROAD_TO - ROAD_FROM} height={SIZE} fill="var(--asphalt)" />
      <rect x="0" y={ROAD_FROM} width={SIZE} height={ROAD_TO - ROAD_FROM} fill="var(--asphalt)" />
      <rect
        x={ROAD_FROM}
        y={ROAD_FROM}
        width={ROAD_TO - ROAD_FROM}
        height={ROAD_TO - ROAD_FROM}
        fill="var(--asphalt-edge)"
      />
      {degraded && (
        <rect
          x={ROAD_FROM}
          y={ROAD_FROM}
          width={ROAD_TO - ROAD_FROM}
          height={ROAD_TO - ROAD_FROM}
          fill="url(#hatch)"
        />
      )}

      {/* Lane centre lines (dashed), stopping at the junction box */}
      <g stroke="var(--lane-mark)" strokeWidth="2" strokeDasharray="10 9" strokeOpacity="0.55">
        <line x1={MID} y1="0" x2={MID} y2={ROAD_FROM} />
        <line x1={MID} y1={ROAD_TO} x2={MID} y2={SIZE} />
        <line x1="0" y1={MID} x2={ROAD_FROM} y2={MID} />
        <line x1={ROAD_TO} y1={MID} x2={SIZE} y2={MID} />
      </g>

      {/* A command waiting for the controller's confirmation: a slowly moving outline. */}
      <AnimatePresence>
        {awaiting && (
          <motion.rect
            key="awaiting"
            x={ROAD_FROM + 3}
            y={ROAD_FROM + 3}
            width={ROAD_TO - ROAD_FROM - 6}
            height={ROAD_TO - ROAD_FROM - 6}
            rx="4"
            fill="none"
            stroke="var(--lane-mark)"
            strokeWidth="2"
            strokeDasharray="6 6"
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.9, strokeDashoffset: [0, -24] }}
            exit={{ opacity: 0 }}
            transition={{
              opacity: { duration: 0.25 },
              strokeDashoffset: { duration: 1.2, repeat: Infinity, ease: 'linear' },
            }}
          />
        )}
      </AnimatePresence>

      {DIRECTIONS.map((direction) => (
        <Approach key={direction} direction={direction} snapshot={snapshot} />
      ))}
    </svg>
  );
}

function Approach({ direction, snapshot }: { direction: Direction; snapshot: JunctionSnapshot }) {
  const geometry = GEOMETRY[direction];
  const queue = snapshot.queues[direction];
  const actual = snapshot.actual.signals[direction];
  const desired = snapshot.desired.signals[direction];
  const visible = Math.min(queue.count, MAX_CHIPS);
  const { stopLine, label } = geometry;

  return (
    <g>
      <line {...stopLine} stroke="var(--lane-mark)" strokeWidth="3" />

      {/* Waiting vehicles; emergency vehicles (which preempt) are drawn first. */}
      <AnimatePresence initial={false}>
        {Array.from({ length: visible }, (_, index) => {
          const chip = geometry.chip(index);
          const emergency = index < queue.emergency_count;
          return (
            <motion.rect
              key={index}
              {...chip}
              rx="3"
              fill={emergency ? '#ffffff' : '#e7ebf0'}
              stroke={emergency ? 'var(--signal-red)' : '#9aa5b3'}
              strokeWidth={emergency ? 2 : 1}
              initial={{ opacity: 0, x: geometry.enter.x, y: geometry.enter.y }}
              animate={{ opacity: 1, x: 0, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
            />
          );
        })}
      </AnimatePresence>

      <text
        x={label.x}
        y={label.y}
        textAnchor={label.anchor}
        className="fill-zinc-700 text-[12px] font-semibold"
      >
        {DIRECTION_LABELS[direction]} · {queue.count}
      </text>
      <AnimatePresence>
        {queue.emergency_count > 0 && (
          <motion.text
            key="emergency"
            x={label.x}
            y={label.y + geometry.emergencyDy}
            textAnchor={label.anchor}
            className="text-[11px] font-semibold"
            fill="var(--signal-red)"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {queue.emergency_count} emergency
          </motion.text>
        )}
      </AnimatePresence>

      <SignalHead x={geometry.head.x} y={geometry.head.y} actual={actual} />
      <CommandedMarker
        x={geometry.marker.x}
        y={geometry.marker.y}
        desired={desired}
        actual={actual}
      />
    </g>
  );
}

function SignalHead({ x, y, actual }: { x: number; y: number; actual: SignalColour }) {
  const unknown = actual === 'UNKNOWN';
  return (
    <g>
      <rect
        x={x}
        y={y}
        width="22"
        height="62"
        rx="6"
        fill="var(--signal-housing)"
        stroke={unknown ? 'var(--signal-unknown)' : 'none'}
        strokeWidth="1.5"
        strokeDasharray={unknown ? '3 3' : undefined}
      />
      {LAMP_ORDER.map((colour, index) => {
        const lit = actual === colour;
        const cx = x + 11;
        const cy = y + 11 + index * 20;
        return (
          <g key={colour}>
            <motion.circle
              cx={cx}
              cy={cy}
              r="10"
              fill={LAMP_COLOURS[colour]}
              filter="url(#lamp-glow)"
              initial={false}
              animate={{ opacity: lit ? 0.55 : 0 }}
              transition={{ duration: 0.35 }}
            />
            <motion.circle
              cx={cx}
              cy={cy}
              r="7"
              initial={false}
              animate={{
                fill: lit ? LAMP_COLOURS[colour] : 'var(--signal-off)',
                opacity: unknown ? 0.45 : 1,
              }}
              transition={{ duration: 0.35 }}
            />
          </g>
        );
      })}
      <AnimatePresence>
        {unknown && (
          <motion.text
            key="unknown"
            x={x + 11}
            y={y + 36}
            textAnchor="middle"
            className="fill-white text-[15px] font-bold"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0.55, 1, 0.55] }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.6, repeat: Infinity }}
          >
            ?
          </motion.text>
        )}
      </AnimatePresence>
    </g>
  );
}

/** Small marker for the COMMANDED colour; outlined in blue-grey while it differs from actual. */
function CommandedMarker({
  x,
  y,
  desired,
  actual,
}: {
  x: number;
  y: number;
  desired: SignalColour;
  actual: SignalColour;
}) {
  const differs = desired !== actual;
  const fill = desired === 'UNKNOWN' ? 'var(--signal-unknown)' : LAMP_COLOURS[desired];
  return (
    <g>
      <motion.circle
        cx={x}
        cy={y}
        r="5"
        initial={false}
        animate={{ fill }}
        transition={{ duration: 0.35 }}
        stroke="#ffffff"
        strokeWidth="1.5"
      />
      <AnimatePresence>
        {differs && (
          <motion.circle
            key="differs"
            cx={x}
            cy={y}
            r="9"
            fill="none"
            stroke="#5b6b80"
            strokeWidth="1.5"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.25 }}
            style={{ transformOrigin: `${String(x)}px ${String(y)}px` }}
          />
        )}
      </AnimatePresence>
    </g>
  );
}
