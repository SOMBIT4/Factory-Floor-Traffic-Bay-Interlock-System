import { z } from 'zod';

import { DIRECTIONS, OPERATING_MODES } from '../../domain/junction/junction.js';

export const HISTORY_DEFAULT_LIMIT = 50;
export const HISTORY_MAX_LIMIT = 200;

const EVENT_TYPE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
const IsoTimestamp = z.iso.datetime({ offset: true });

export const HistoryQuerySchema = z
  .strictObject({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(HISTORY_MAX_LIMIT)
      .default(HISTORY_DEFAULT_LIMIT)
      .meta({ description: `Entries per page (1-${String(HISTORY_MAX_LIMIT)})` }),
    cursor: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/, 'must be a next_cursor value from a previous page')
      .optional()
      .meta({ description: 'Opaque cursor from `next_cursor` of the previous page' }),
    event_type: z
      .string()
      .transform((value) => value.split(',').map((type) => type.trim()))
      .pipe(z.array(z.string().regex(EVENT_TYPE_PATTERN, 'invalid event type')).min(1).max(20))
      .optional()
      .meta({
        description: 'Comma-separated audit event types, e.g. VEHICLE_ARRIVED,VEHICLE_CLEARED',
      }),
    direction: z.enum(DIRECTIONS).optional(),
    mode: z.enum(OPERATING_MODES).optional(),
    from: IsoTimestamp.optional().meta({ description: 'Inclusive lower bound (ISO 8601)' }),
    to: IsoTimestamp.optional().meta({ description: 'Exclusive upper bound (ISO 8601)' }),
  })
  .refine((query) => !query.from || !query.to || Date.parse(query.from) < Date.parse(query.to), {
    path: ['to'],
    error: 'must be later than from',
  });

export const HistoryEntrySchema = z
  .object({
    id: z.string().meta({ description: 'Monotonic audit id (string: may exceed 2^53)' }),
    event_type: z.string().meta({ example: 'VEHICLE_ARRIVED' }),
    actor: z.string().meta({ example: 'telemetry' }),
    direction: z.enum(DIRECTIONS).nullable(),
    mode: z.enum(OPERATING_MODES).nullable(),
    details: z.record(z.string(), z.unknown()).meta({ description: 'Why it happened' }),
    request_id: z.string().nullable(),
    occurred_at: IsoTimestamp,
  })
  .meta({ id: 'HistoryEntry' });

export const HistoryResponseSchema = z
  .object({
    junction_id: z.string(),
    entries: z.array(HistoryEntrySchema),
    next_cursor: z.string().nullable().meta({ description: 'null on the last page' }),
  })
  .meta({ id: 'HistoryResponse' });

export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;
