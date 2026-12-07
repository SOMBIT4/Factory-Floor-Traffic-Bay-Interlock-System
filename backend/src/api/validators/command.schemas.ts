import { z } from 'zod';

import { GOAL_ASPECTS } from '../../domain/junction/aspects.js';
import { DIRECTIONS, OPERATING_MODES } from '../../domain/junction/junction.js';

const CommandId = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,64}$/, 'must be 1-64 characters of A-Z a-z 0-9 . _ : -')
  .meta({ description: 'Unique id of this command; resending it is idempotent' });
const OperatorId = z
  .string()
  .regex(/^[A-Za-z0-9._:@-]{1,64}$/, 'must be 1-64 characters')
  .meta({ description: 'Who issued the command (audit only; no authentication, ED-021)' });
const Reason = z.string().trim().min(1).max(500).optional();

export const ManualGreenRequestSchema = z
  .strictObject({
    command_id: CommandId,
    type: z.literal('MANUAL_GREEN_REQUEST'),
    direction: z.enum(DIRECTIONS).meta({ description: 'Its axis (NS or EW) is held green' }),
    duration_seconds: z
      .number()
      .int()
      .min(10)
      .max(900)
      .default(120)
      .meta({ description: 'How long the override lasts (10-900 s, default 120)' }),
    operator_id: OperatorId,
    reason: Reason,
  })
  .meta({ id: 'ManualGreenRequest' });

export const ReturnToAutomaticSchema = z
  .strictObject({
    command_id: CommandId,
    type: z.literal('RETURN_TO_AUTOMATIC'),
    operator_id: OperatorId,
    reason: Reason,
  })
  .meta({
    id: 'ReturnToAutomatic',
    description:
      'MANUAL -> AUTOMATIC; AUTOMATIC -> no change; EMERGENCY -> cancels a suspended manual ' +
      'override; DEGRADED -> fault reset (needs controller ONLINE, ALL_RED confirmed, nothing pending)',
  });

export const OperatorCommandRequestSchema = z
  .discriminatedUnion('type', [ManualGreenRequestSchema, ReturnToAutomaticSchema])
  .meta({
    id: 'OperatorCommandRequest',
    example: {
      command_id: 'op-0001',
      type: 'MANUAL_GREEN_REQUEST',
      direction: 'NORTH',
      duration_seconds: 120,
      operator_id: 'operator-1',
      reason: 'Crane lift on the north corridor',
    },
  });

export type OperatorCommandRequest = z.infer<typeof OperatorCommandRequestSchema>;

export const OperatorCommandResponseSchema = z
  .object({
    command_id: z.string(),
    junction_id: z.string(),
    type: z.enum(['MANUAL_GREEN_REQUEST', 'RETURN_TO_AUTOMATIC']),
    outcome: z
      .enum(['APPLIED', 'REFRESHED', 'NO_CHANGE', 'FAULT_RESET', 'OVERRIDE_CANCELLED'])
      .meta({ description: 'What the command achieved' }),
    mode: z.enum(OPERATING_MODES),
    goal: z.enum(GOAL_ASPECTS),
    manual_expires_at: z.iso.datetime({ offset: true }).nullable(),
    duplicate: z.boolean().meta({ description: 'true when this command_id was already processed' }),
  })
  .meta({ id: 'OperatorCommandResponse' });

export type OperatorCommandResponse = z.infer<typeof OperatorCommandResponseSchema>;
