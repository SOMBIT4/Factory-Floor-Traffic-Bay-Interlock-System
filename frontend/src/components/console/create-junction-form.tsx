'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useState, type ReactNode } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { z } from 'zod';

import { ErrorBanner } from '@/components/console/error-banner';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/primitives';
import { isApiError } from '@/lib/api/client';
import {
  JUNCTION_ID_PATTERN,
  TIMING_LIMITS_MS,
  type CreateJunctionRequest,
  type TimingField,
} from '@/lib/api/schemas';

/** Form field (seconds) -> request field (milliseconds). */
const TIMING_FIELDS = {
  yellow_s: 'yellow_ms',
  all_red_s: 'all_red_ms',
  min_green_s: 'min_green_ms',
  max_green_s: 'max_green_ms',
} as const satisfies Record<string, TimingField>;
type TimingFormField = keyof typeof TIMING_FIELDS;

function secondsField(field: TimingField) {
  const min = TIMING_LIMITS_MS[field].min / 1000;
  const max = TIMING_LIMITS_MS[field].max / 1000;
  return z
    .number({ error: 'Enter a whole number of seconds' })
    .int('Enter a whole number of seconds')
    .min(min, `Must be at least ${String(min)} s`)
    .max(max, `Must be at most ${String(max)} s`);
}

/** Same rules as the backend; the backend still validates and remains the authority. */
export const CreateJunctionFormSchema = z
  .object({
    junction_id: z
      .string()
      .regex(JUNCTION_ID_PATTERN, '2–32 characters: capital letters, digits, "_" or "-"'),
    name: z.string().trim().min(1, 'Enter a name').max(100, 'At most 100 characters'),
    yellow_s: secondsField('yellow_ms'),
    all_red_s: secondsField('all_red_ms'),
    min_green_s: secondsField('min_green_ms'),
    max_green_s: secondsField('max_green_ms'),
  })
  .refine((values) => values.max_green_s >= values.min_green_s, {
    path: ['max_green_s'],
    message: 'Must be at least the minimum green',
  });
export type CreateJunctionFormValues = z.infer<typeof CreateJunctionFormSchema>;

export const DEFAULT_FORM_VALUES: CreateJunctionFormValues = {
  junction_id: '',
  name: '',
  yellow_s: TIMING_LIMITS_MS.yellow_ms.default / 1000,
  all_red_s: TIMING_LIMITS_MS.all_red_ms.default / 1000,
  min_green_s: TIMING_LIMITS_MS.min_green_ms.default / 1000,
  max_green_s: TIMING_LIMITS_MS.max_green_ms.default / 1000,
};

export function toCreateJunctionRequest(values: CreateJunctionFormValues): CreateJunctionRequest {
  return {
    junction_id: values.junction_id,
    name: values.name.trim(),
    config: {
      yellow_ms: values.yellow_s * 1000,
      all_red_ms: values.all_red_s * 1000,
      min_green_ms: values.min_green_s * 1000,
      max_green_ms: values.max_green_s * 1000,
    },
  };
}

/** Maps a backend detail path (e.g. `config.yellow_ms`) to the form field showing it. */
function formFieldFor(path: string): FieldPath<CreateJunctionFormValues> | undefined {
  if (path === 'junction_id' || path === 'name') return path;
  const entry = Object.entries(TIMING_FIELDS).find(([, request]) => path === `config.${request}`);
  return entry ? (entry[0] as TimingFormField) : undefined;
}

const TIMING_INPUTS: { field: TimingFormField; label: string; help: string }[] = [
  { field: 'yellow_s', label: 'Yellow (s)', help: 'Safety minimum 5 s' },
  { field: 'all_red_s', label: 'All-red (s)', help: 'Safety minimum 2 s' },
  { field: 'min_green_s', label: 'Minimum green (s)', help: 'Before switching axes' },
  { field: 'max_green_s', label: 'Maximum green (s)', help: 'While the other axis waits' },
];

export function CreateJunctionForm({
  onSubmit,
}: {
  /** Sends the request; resolves with the created id or rejects with an ApiError. */
  onSubmit: (request: CreateJunctionRequest) => Promise<unknown>;
}) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateJunctionFormValues>({
    resolver: zodResolver(CreateJunctionFormSchema),
    defaultValues: DEFAULT_FORM_VALUES,
  });

  // A server error that could not be attached to a field is shown as a banner.
  const [serverError, setServerError] = useState<unknown>();

  const submit = handleSubmit(async (values) => {
    setServerError(undefined);
    try {
      await onSubmit(toCreateJunctionRequest(values));
    } catch (error) {
      if (isApiError(error) && error.code === 'JUNCTION_ALREADY_EXISTS') {
        setError('junction_id', { message: 'A junction with this id already exists' });
        return;
      }
      let mapped = false;
      if (isApiError(error)) {
        for (const detail of error.details) {
          const field = formFieldFor(detail.path);
          if (field) {
            setError(field, { message: detail.message });
            mapped = true;
          }
        }
      }
      if (!mapped) setServerError(error);
    }
  });

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="mt-4 flex flex-col gap-4">
      {serverError !== undefined && (
        <ErrorBanner error={serverError} title="Could not create junction" />
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Junction id" id="junction_id" error={errors.junction_id?.message}>
          <Input
            id="junction_id"
            placeholder="JUNCTION_D"
            autoComplete="off"
            aria-invalid={errors.junction_id ? true : undefined}
            aria-describedby={errors.junction_id ? 'junction_id-error' : undefined}
            {...register('junction_id')}
          />
        </Field>
        <Field label="Name" id="name" error={errors.name?.message}>
          <Input
            id="name"
            placeholder="Junction D – Dispatch"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? 'name-error' : undefined}
            {...register('name')}
          />
        </Field>
      </div>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-zinc-900">Signal timing</legend>
        {TIMING_INPUTS.map(({ field, label, help }) => (
          <Field key={field} label={label} id={field} error={errors[field]?.message} help={help}>
            <Input
              id={field}
              type="number"
              inputMode="numeric"
              step={1}
              aria-invalid={errors[field] ? true : undefined}
              aria-describedby={errors[field] ? `${field}-error` : `${field}-help`}
              {...register(field, { valueAsNumber: true })}
            />
          </Field>
        ))}
      </fieldset>

      <div className="flex justify-end gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating…' : 'Create junction'}
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  id,
  error,
  help,
  children,
}: {
  label: string;
  id: string;
  error?: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-red-700">
          {error}
        </p>
      ) : (
        help && (
          <p id={`${id}-help`} className="text-xs text-zinc-500">
            {help}
          </p>
        )
      )}
    </div>
  );
}
