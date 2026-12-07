'use client';

import { CheckCircle2Icon, CircleSlashIcon, TriangleAlertIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';

import { refusalLabel } from '@/components/console/status-labels';
import { isApiError } from '@/lib/api/client';
import { cn } from '@/lib/utils';

/* Shared building blocks of the control panels. */

export interface Feedback {
  tone: 'ok' | 'refused' | 'error';
  text: string;
  detail?: string;
}

/** Turns a failed request into operator feedback: a 409 is a refusal, not a malfunction. */
export function feedbackFromError(error: unknown): Feedback {
  if (isApiError(error)) {
    if (error.kind === 'http' && error.status === 409) {
      return {
        tone: 'refused',
        text: refusalLabel(error.code, error.message),
        detail: error.code,
      };
    }
    return {
      tone: 'error',
      text: error.message,
      detail: error.requestId ? `${error.code} · request ${error.requestId}` : error.code,
    };
  }
  return { tone: 'error', text: error instanceof Error ? error.message : 'Request failed' };
}

/** How long a result stays visible: long enough to read, short enough never to go stale. */
export const FEEDBACK_VISIBLE_MS = { ok: 6_000, refused: 12_000, error: 12_000 } as const;

/** Feedback state plus a helper that runs an action and records its result. */
export function useFeedback() {
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => {
      setFeedback(null);
    }, FEEDBACK_VISIBLE_MS[feedback.tone]);
    return () => {
      clearTimeout(timer);
    };
  }, [feedback]);

  async function run<T>(action: () => Promise<T>, describe: (result: T) => Feedback) {
    try {
      const result = await action();
      setFeedback(describe(result));
      return result;
    } catch (error) {
      setFeedback(feedbackFromError(error));
      return undefined;
    }
  }
  return { feedback, setFeedback, run };
}

const TONE_STYLE: Record<Feedback['tone'], string> = {
  ok: 'border-emerald-200 bg-emerald-50/70 text-emerald-900',
  refused: 'border-amber-200 bg-amber-50/80 text-amber-950',
  error: 'border-red-200 bg-red-50/80 text-red-900',
};

const TONE_ICON: Record<Feedback['tone'], ReactNode> = {
  ok: <CheckCircle2Icon aria-hidden="true" />,
  refused: <CircleSlashIcon aria-hidden="true" />,
  error: <TriangleAlertIcon aria-hidden="true" />,
};

export function ActionResult({ feedback }: { feedback: Feedback | null }) {
  return (
    <div aria-live="polite" className="min-h-0">
      <AnimatePresence mode="wait" initial={false}>
        {feedback && (
          <motion.div
            key={`${feedback.tone}:${feedback.text}:${feedback.detail ?? ''}`}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2 }}
            role="status"
            className={cn(
              'flex items-start gap-2 rounded-md border px-3 py-2 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0',
              TONE_STYLE[feedback.tone],
            )}
          >
            {TONE_ICON[feedback.tone]}
            <div className="min-w-0">
              <p>{feedback.text}</p>
              {feedback.detail && (
                <p className="mt-0.5 font-mono text-xs break-all opacity-75">{feedback.detail}</p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** A row of toggle buttons (one choice), keyboard accessible. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-zinc-500">{label}</span>
      <div className="inline-flex flex-wrap gap-1 rounded-lg border border-zinc-200 bg-zinc-50 p-1">
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => {
                onChange(option.value);
              }}
              className={cn(
                'relative rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none disabled:opacity-50',
                active ? 'text-zinc-900' : 'text-zinc-600 hover:text-zinc-900',
              )}
            >
              {active && (
                <motion.span
                  layoutId={`segment-${label}`}
                  className="absolute inset-0 rounded-md border border-zinc-200 bg-white shadow-sm"
                  transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                />
              )}
              <span className="relative">{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-t border-zinc-100 pt-4 first:border-0 first:pt-0">
      <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">{title}</h3>
      {children}
    </div>
  );
}
