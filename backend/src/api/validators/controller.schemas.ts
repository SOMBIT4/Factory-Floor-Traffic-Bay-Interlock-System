import { z } from 'zod';

import { SIGNAL_ASPECTS, SIGNAL_COLOURS } from '../../domain/junction/junction.js';
import {
  SIMULATED_RESPONSES,
  SIMULATOR_MODES,
} from '../../application/ports/controller-simulator.js';
import { JunctionIdSchema } from './junction.schemas.js';

const IsoTimestamp = z.iso.datetime({ offset: true });
const Colour = z.enum(SIGNAL_COLOURS);

export const ControllerAckRequestSchema = z
  .strictObject({
    junction_id: JunctionIdSchema,
    command_id: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{1,64}$/, 'must be a command id issued by the backend')
      .optional()
      .meta({ description: 'Required for ACK and NACK; omitted for ONLINE / OFFLINE' }),
    status: z.enum(['ACK', 'NACK', 'OFFLINE', 'ONLINE']).meta({
      description:
        'ACK = executed (ED-015); NACK = rejected; OFFLINE / ONLINE = controller connectivity',
    }),
    reported_signals: z
      .strictObject({ NORTH: Colour, SOUTH: Colour, EAST: Colour, WEST: Colour })
      .optional()
      .meta({
        description: 'What the controller shows now; validated, a mismatch or conflict is a fault',
      }),
    delay_ms: z
      .number()
      .int()
      .min(0)
      .max(60_000)
      .optional()
      .meta({ description: 'Apply this feedback later (simulates network delay, CTL-005)' }),
    reason: z.string().max(500).optional(),
  })
  .refine(
    (body) =>
      body.status === 'ONLINE' || body.status === 'OFFLINE' || body.command_id !== undefined,
    { path: ['command_id'], error: 'is required for ACK and NACK' },
  )
  .meta({
    id: 'ControllerAckRequest',
    example: {
      junction_id: 'JUNCTION_A',
      command_id: '6f1c2a9e-3b0d-4f4e-9b77-0c2d1e5f8a10',
      status: 'ACK',
      reported_signals: { NORTH: 'RED', SOUTH: 'RED', EAST: 'RED', WEST: 'RED' },
    },
  });

export const ControllerAckResponseSchema = z
  .object({
    junction_id: z.string(),
    command_id: z.string().nullable(),
    status: z.enum(['ACK', 'NACK', 'OFFLINE', 'ONLINE']),
    result: z.enum(['APPLIED', 'DUPLICATE', 'IGNORED_LATE', 'IGNORED_STALE', 'SCHEDULED']).meta({
      description:
        'IGNORED_LATE: after the acknowledgement timeout; IGNORED_STALE: command superseded. ' +
        'Both are audited and never change state.',
    }),
    apply_at: IsoTimestamp.optional().meta({ description: 'Only for SCHEDULED (delay_ms)' }),
  })
  .meta({ id: 'ControllerAckResponse' });

export type ControllerAckResponse = z.infer<typeof ControllerAckResponseSchema>;

export const SimulatorParamsSchema = z.object({ junctionId: JunctionIdSchema });

export const SimulatorUpdateSchema = z
  .strictObject({
    mode: z.enum(SIMULATOR_MODES).optional().meta({
      description: 'AUTO_ACK answers every command; MANUAL_ACK waits for POST /api/controller/ack',
    }),
    latency_ms: z.number().int().min(0).max(10_000).optional(),
    online: z.boolean().optional().meta({
      description: 'false reports OFFLINE (junction goes DEGRADED); true reports ONLINE',
    }),
    next_response: z
      .enum(SIMULATED_RESPONSES)
      .nullable()
      .optional()
      .meta({
        description:
          'One-shot failure injection for the next command: NACK, NO_RESPONSE (forces a timeout) ' +
          'or MISREPORT (reports the wrong signals)',
      }),
  })
  .meta({ id: 'SimulatorUpdate', example: { mode: 'MANUAL_ACK' } });

export const SimulatorStateSchema = z
  .object({
    junction_id: z.string(),
    mode: z.enum(SIMULATOR_MODES),
    latency_ms: z.number().int(),
    online: z.boolean(),
    next_response: z.enum(SIMULATED_RESPONSES).nullable(),
    displayed_aspect: z.enum(SIGNAL_ASPECTS).nullable().meta({
      description: "Aspect the simulated lights show after the simulator's own last answer",
    }),
    recent_commands: z.array(
      z.object({
        command_id: z.string(),
        target: z.enum(SIGNAL_ASPECTS),
        received_at: IsoTimestamp,
        response: z.string(),
      }),
    ),
  })
  .meta({ id: 'SimulatorState' });

export type SimulatorState = z.infer<typeof SimulatorStateSchema>;
