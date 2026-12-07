'use client';

import { useHealth } from '@/lib/api/hooks';
import { cn } from '@/lib/utils';

type HealthState = 'checking' | 'ok' | 'database-down' | 'unreachable';

const STATES: Record<HealthState, { label: string; dot: string }> = {
  checking: { label: 'Checking backend…', dot: 'bg-zinc-400' },
  ok: { label: 'Backend OK', dot: 'bg-emerald-500' },
  'database-down': { label: 'Database down', dot: 'bg-red-500' },
  unreachable: { label: 'Backend unreachable', dot: 'bg-amber-500' },
};

export function HealthIndicator() {
  const { data, error, isPending } = useHealth();

  const state: HealthState = error
    ? 'unreachable'
    : isPending
      ? 'checking'
      : data.status === 'ok'
        ? 'ok'
        : 'database-down';
  const { label, dot } = STATES[state];

  return (
    <p role="status" className="flex items-center gap-2 text-sm text-zinc-700">
      <span aria-hidden="true" className={cn('size-2.5 rounded-full', dot)} />
      {label}
    </p>
  );
}
