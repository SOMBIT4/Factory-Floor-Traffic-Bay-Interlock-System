'use client';

import { FilterXIcon } from 'lucide-react';

import { DIRECTION_LABELS, MODE_LABELS } from '@/components/console/status-labels';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/primitives';
import {
  DIRECTIONS,
  OPERATING_MODES,
  type Direction,
  type HistoryFilters,
  type OperatingMode,
} from '@/lib/api/schemas';
import { AUDIT_TYPES, CATEGORY_LABELS, groupedAuditTypes } from '@/lib/audit-events';

/* Filters <-> URL search params, so a filtered history survives a reload and can be shared. */

const URL_KEYS = {
  event_type: 'type',
  direction: 'direction',
  mode: 'mode',
  from: 'from',
  to: 'to',
} as const;

export function filtersFromParams(params: URLSearchParams): HistoryFilters {
  const filters: HistoryFilters = {};
  const type = params.get(URL_KEYS.event_type);
  if (type) filters.event_type = type;
  const direction = params.get(URL_KEYS.direction);
  if (direction && (DIRECTIONS as readonly string[]).includes(direction)) {
    filters.direction = direction as Direction;
  }
  const mode = params.get(URL_KEYS.mode);
  if (mode && (OPERATING_MODES as readonly string[]).includes(mode)) {
    filters.mode = mode as OperatingMode;
  }
  for (const key of ['from', 'to'] as const) {
    const value = params.get(URL_KEYS[key]);
    if (value && !Number.isNaN(Date.parse(value))) filters[key] = new Date(value).toISOString();
  }
  return filters;
}

export function paramsFromFilters(filters: HistoryFilters): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(URL_KEYS) as (keyof HistoryFilters)[]) {
    const value = filters[key];
    if (value) params.set(URL_KEYS[key], value);
  }
  return params.toString();
}

/** ISO instant <-> value of a `datetime-local` input (the browser's local time). */
function toLocalInput(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}
function fromLocalInput(value: string): string | undefined {
  return value ? new Date(value).toISOString() : undefined;
}

const selectClass =
  'h-9 w-full rounded-md border border-zinc-300 bg-white px-2 text-sm text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none';

export function HistoryFiltersBar({
  filters,
  onChange,
}: {
  filters: HistoryFilters;
  onChange: (filters: HistoryFilters) => void;
}) {
  const set = <K extends keyof HistoryFilters>(key: K, value: HistoryFilters[K] | undefined) => {
    const next = { ...filters };
    if (value) next[key] = value;
    else delete next[key];
    onChange(next);
  };
  const active = Object.keys(filters).length > 0;

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1fr))_repeat(2,minmax(0,1.3fr))_auto] lg:items-end">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="filter-type">Event type</Label>
        <select
          id="filter-type"
          className={selectClass}
          value={filters.event_type ?? ''}
          onChange={(event) => {
            set('event_type', event.target.value || undefined);
          }}
        >
          <option value="">All event types</option>
          {groupedAuditTypes().map(({ category, types }) => (
            <optgroup key={category} label={CATEGORY_LABELS[category]}>
              {types.map((type) => (
                <option key={type} value={type}>
                  {AUDIT_TYPES[type]?.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="filter-direction">Direction</Label>
        <select
          id="filter-direction"
          className={selectClass}
          value={filters.direction ?? ''}
          onChange={(event) => {
            set('direction', (event.target.value || undefined) as Direction | undefined);
          }}
        >
          <option value="">All</option>
          {DIRECTIONS.map((direction) => (
            <option key={direction} value={direction}>
              {DIRECTION_LABELS[direction]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="filter-mode">Mode</Label>
        <select
          id="filter-mode"
          className={selectClass}
          value={filters.mode ?? ''}
          onChange={(event) => {
            set('mode', (event.target.value || undefined) as OperatingMode | undefined);
          }}
        >
          <option value="">All</option>
          {OPERATING_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {MODE_LABELS[mode].label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="filter-from">From</Label>
        <input
          id="filter-from"
          type="datetime-local"
          className={selectClass}
          value={toLocalInput(filters.from)}
          onChange={(event) => {
            set('from', fromLocalInput(event.target.value));
          }}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="filter-to">To</Label>
        <input
          id="filter-to"
          type="datetime-local"
          className={selectClass}
          value={toLocalInput(filters.to)}
          onChange={(event) => {
            set('to', fromLocalInput(event.target.value));
          }}
        />
      </div>
      <Button
        variant="ghost"
        disabled={!active}
        onClick={() => {
          onChange({});
        }}
      >
        <FilterXIcon aria-hidden="true" />
        Clear filters
      </Button>
    </div>
  );
}
