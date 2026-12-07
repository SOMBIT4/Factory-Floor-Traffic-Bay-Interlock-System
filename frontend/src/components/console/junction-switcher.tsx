'use client';

import { usePathname, useRouter } from 'next/navigation';

import type { JunctionSummary } from '@/lib/api/schemas';

/** Native select: keyboard and screen-reader friendly out of the box. */
export function JunctionSwitcher({
  junctions,
  selectedId,
  disabled = false,
  loading = false,
}: {
  junctions: JunctionSummary[];
  selectedId?: string;
  disabled?: boolean;
  /** The list has not arrived yet: say so instead of "No junctions yet". */
  loading?: boolean;
}) {
  const router = useRouter();
  // Stay on the same view (live or history) when switching junctions.
  const onHistory = usePathname().endsWith('/history');
  const known = junctions.some((junction) => junction.junction_id === selectedId);

  return (
    <label className="flex items-center gap-2 text-sm text-zinc-700">
      <span className="font-medium">Junction</span>
      <select
        className="h-9 min-w-48 rounded-md border border-zinc-300 bg-white px-2 text-sm text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none disabled:opacity-50"
        value={known ? selectedId : ''}
        disabled={disabled || junctions.length === 0}
        onChange={(event) => {
          router.push(
            `/junctions/${encodeURIComponent(event.target.value)}${onHistory ? '/history' : ''}`,
          );
        }}
      >
        {!known && (
          <option value="" disabled>
            {loading
              ? 'Loading junctions…'
              : junctions.length === 0
                ? 'No junctions yet'
                : 'Select a junction'}
          </option>
        )}
        {junctions.map((junction) => (
          <option key={junction.junction_id} value={junction.junction_id}>
            {junction.junction_id} — {junction.name}
          </option>
        ))}
      </select>
    </label>
  );
}
