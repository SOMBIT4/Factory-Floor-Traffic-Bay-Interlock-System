'use client';

import { ChevronRightIcon } from 'lucide-react';
import { motion } from 'motion/react';
import { Fragment, useState } from 'react';

import { DIRECTION_LABELS, MODE_LABELS } from '@/components/console/status-labels';
import { Badge } from '@/components/ui/primitives';
import type { HistoryEntry } from '@/lib/api/schemas';
import { auditType, CATEGORY_STYLE, summarize } from '@/lib/audit-events';
import { formatDuration } from '@/lib/server-clock';
import { cn } from '@/lib/utils';

/** Newest first. A row expands to show the full recorded details and request id. */
export function HistoryTable({ entries, now }: { entries: HistoryEntry[]; now: number }) {
  const [open, setOpen] = useState<Set<string>>(new Set());

  function toggle(id: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[46rem] text-sm">
        <caption className="sr-only">Audit history, newest first</caption>
        <thead>
          <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
            <th scope="col" className="w-40 py-2 pr-3 font-medium">
              Time
            </th>
            <th scope="col" className="w-52 py-2 pr-3 font-medium">
              Event
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              What happened
            </th>
            <th scope="col" className="w-24 py-2 pr-3 font-medium">
              Direction
            </th>
            <th scope="col" className="w-28 py-2 pr-3 font-medium">
              Mode
            </th>
            <th scope="col" className="w-36 py-2 font-medium">
              Actor
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const type = auditType(entry.event_type);
            const expanded = open.has(entry.id);
            const age = now - Date.parse(entry.occurred_at);
            return (
              <Fragment key={entry.id}>
                <motion.tr
                  initial={{ opacity: 0, backgroundColor: 'rgba(224, 242, 254, 0.8)' }}
                  animate={{ opacity: 1, backgroundColor: 'rgba(255, 255, 255, 0)' }}
                  transition={{ duration: 0.6 }}
                  className={cn(
                    'border-b border-zinc-100 align-top hover:bg-zinc-50/70',
                    expanded && 'bg-zinc-50/70',
                  )}
                >
                  <td className="py-2 pr-3 whitespace-nowrap text-zinc-700 tabular-nums">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`${expanded ? 'Hide' : 'Show'} details of ${type.label} at ${new Date(entry.occurred_at).toLocaleTimeString()}`}
                      onClick={() => {
                        toggle(entry.id);
                      }}
                      className="flex items-start gap-1 rounded text-left focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
                    >
                      <motion.span
                        animate={{ rotate: expanded ? 90 : 0 }}
                        transition={{ duration: 0.15 }}
                        className="mt-0.5 inline-flex"
                      >
                        <ChevronRightIcon aria-hidden="true" className="size-3.5 text-zinc-400" />
                      </motion.span>
                      <span>
                        {new Date(entry.occurred_at).toLocaleTimeString()}
                        <span className="block text-xs text-zinc-500">
                          {age < 3_600_000
                            ? `${formatDuration(age)} ago`
                            : new Date(entry.occurred_at).toLocaleDateString()}
                        </span>
                      </span>
                    </button>
                  </td>
                  <td className="py-2 pr-3">
                    <span
                      className={cn(
                        'inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
                        CATEGORY_STYLE[type.category],
                      )}
                    >
                      {type.label}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-zinc-800">{summarize(entry)}</td>
                  <td className="py-2 pr-3 text-zinc-700">
                    {entry.direction ? DIRECTION_LABELS[entry.direction] : '—'}
                  </td>
                  <td className="py-2 pr-3">
                    {entry.mode ? (
                      <Badge tone={MODE_LABELS[entry.mode].tone}>
                        {MODE_LABELS[entry.mode].label}
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-2 font-mono text-xs break-all text-zinc-600">{entry.actor}</td>
                </motion.tr>
                {expanded && (
                  <tr className="border-b border-zinc-100 bg-zinc-50/70">
                    <td colSpan={6} className="px-3 pb-3">
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <dl className="grid gap-x-6 gap-y-1 pt-1 text-xs text-zinc-600 sm:grid-cols-3">
                          <div>
                            <dt className="inline font-medium">Entry </dt>
                            <dd className="inline font-mono">#{entry.id}</dd>
                          </div>
                          <div>
                            <dt className="inline font-medium">Recorded </dt>
                            <dd className="inline font-mono">{entry.occurred_at}</dd>
                          </div>
                          <div>
                            <dt className="inline font-medium">Request </dt>
                            <dd className="inline font-mono break-all">
                              {entry.request_id ?? '— (background work)'}
                            </dd>
                          </div>
                        </dl>
                        <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-zinc-200 bg-white p-3 font-mono text-xs text-zinc-800">
                          {JSON.stringify(entry.details, null, 2)}
                        </pre>
                      </motion.div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
