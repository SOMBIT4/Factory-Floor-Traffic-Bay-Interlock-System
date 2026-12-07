'use client';

import { AmbulanceIcon, HandIcon, OctagonAlertIcon, WifiOffIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';

import { AXIS_LABELS, faultLabel } from '@/components/console/status-labels';
import type { JunctionSnapshot } from '@/lib/api/schemas';
import { formatDuration } from '@/lib/server-clock';
import { cn } from '@/lib/utils';

type Tone = 'danger' | 'warn' | 'info';

const TONES: Record<Tone, string> = {
  danger: 'border-red-200 bg-gradient-to-r from-red-50 to-white text-red-900',
  warn: 'border-amber-200 bg-gradient-to-r from-amber-50 to-white text-amber-950',
  info: 'border-sky-200 bg-gradient-to-r from-sky-50 to-white text-sky-950',
};

interface BannerSpec {
  key: string;
  tone: Tone;
  icon: ReactNode;
  title: string;
  body: string;
}

/** The situations an operator must notice first, in priority order. */
export function bannersFor(snapshot: JunctionSnapshot, serverNow: number): BannerSpec[] {
  const banners: BannerSpec[] = [];
  const { emergency, manual_override: manual } = snapshot;

  if (snapshot.mode === 'DEGRADED') {
    banners.push({
      key: 'degraded',
      tone: 'danger',
      icon: <OctagonAlertIcon aria-hidden="true" />,
      title: `Fail-safe: ${faultLabel(snapshot.fault_reason)}`,
      body: 'Signals are being brought to all-red through yellow. No green is allowed until an operator resets the fault with the controller online and all-red confirmed.',
    });
  }
  if (snapshot.controller_status === 'OFFLINE') {
    banners.push({
      key: 'offline',
      tone: 'danger',
      icon: <WifiOffIcon aria-hidden="true" />,
      title: 'Controller offline',
      body: 'No commands can be sent. The actual signal state is unknown until it reconnects.',
    });
  }
  if (emergency.active && emergency.axis) {
    const vehicles = `${String(emergency.count)} emergency vehicle${emergency.count === 1 ? '' : 's'}`;
    banners.push({
      key: 'emergency',
      tone: 'warn',
      icon: <AmbulanceIcon aria-hidden="true" />,
      title:
        snapshot.mode === 'DEGRADED'
          ? `Emergency waiting on ${AXIS_LABELS[emergency.axis]} — held by the fault`
          : `Emergency preemption: ${AXIS_LABELS[emergency.axis]}`,
      body:
        snapshot.mode === 'DEGRADED'
          ? `${vehicles} waiting. It will be served first once the fault is reset.`
          : `${vehicles} waiting. Minimum green is skipped; yellow and all-red clearance never are.`,
    });
  }
  if (manual) {
    const left = formatDuration(Date.parse(manual.expires_at) - serverNow);
    banners.push({
      key: 'manual',
      tone: 'info',
      icon: <HandIcon aria-hidden="true" />,
      title: `Manual override: ${AXIS_LABELS[manual.axis]} green${manual.suspended ? ' (suspended by emergency)' : ''}`,
      body: `Requested by ${manual.operator_id}; expires in ${left}.`,
    });
  }
  return banners;
}

export function JunctionBanners({ banners }: { banners: BannerSpec[] }) {
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <AnimatePresence initial={false}>
        {banners.map((banner) => (
          <motion.div
            key={banner.key}
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            role="status"
            className={cn(
              'flex items-start gap-3 rounded-lg border px-4 py-3 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0',
              TONES[banner.tone],
            )}
          >
            {banner.icon}
            <div>
              <p className="font-semibold">{banner.title}</p>
              <p className="mt-0.5 opacity-90">{banner.body}</p>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
