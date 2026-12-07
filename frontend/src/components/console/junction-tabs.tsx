'use client';

import { ActivityIcon, HistoryIcon } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';

import { cn } from '@/lib/utils';

export type JunctionView = 'live' | 'history';

const TABS = [
  { view: 'live', label: 'Live view', icon: ActivityIcon, suffix: '' },
  { view: 'history', label: 'Audit history', icon: HistoryIcon, suffix: '/history' },
] as const;

/** Live view | Audit history for the selected junction (the junction stays in the URL). */
export function JunctionTabs({ junctionId, view }: { junctionId: string; view: JunctionView }) {
  return (
    <nav aria-label="Junction views" className="border-b border-zinc-200">
      <ul className="flex gap-1">
        {TABS.map((tab) => {
          const active = tab.view === view;
          const Icon = tab.icon;
          return (
            <li key={tab.view}>
              <Link
                href={`/junctions/${encodeURIComponent(junctionId)}${tab.suffix}`}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex items-center gap-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none',
                  active ? 'text-zinc-900' : 'text-zinc-500 hover:text-zinc-800',
                )}
              >
                <Icon aria-hidden="true" className="size-4" />
                {tab.label}
                {active && (
                  <motion.span
                    layoutId="junction-tab-underline"
                    className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-zinc-900"
                    transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                  />
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
