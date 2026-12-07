'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';

let browserQueryClient: QueryClient | undefined;

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Polling keeps data fresh; avoid refetch storms on every window focus.
        refetchOnWindowFocus: false,
        // Polling pauses while the tab is hidden (TanStack default, stated for clarity).
        refetchIntervalInBackground: false,
      },
    },
  });
}

/** One client per server render, one shared client in the browser (Next.js guide). */
function getQueryClient() {
  if (typeof window === 'undefined') return makeQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={getQueryClient()}>
      {/* Animations follow the operating system's "reduce motion" setting. */}
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </QueryClientProvider>
  );
}
