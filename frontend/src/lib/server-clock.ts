'use client';

import { useEffect, useState } from 'react';

/**
 * The backend's "now", estimated as server_time (from the last snapshot) plus the local time
 * elapsed since that snapshot arrived. A wrong PC clock therefore cannot distort countdowns.
 * When `frozen` (data out of date) the value stops at the moment the data was received.
 */
export function useServerNow(serverTime: string, receivedAt: number, frozen: boolean): number {
  const [localNow, setLocalNow] = useState(receivedAt);

  useEffect(() => {
    if (frozen) return;
    const timer = setInterval(() => {
      setLocalNow(Date.now());
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, [frozen]);

  const base = Date.parse(serverTime);
  const elapsed = frozen ? 0 : Math.max(0, localNow - receivedAt);
  return base + elapsed;
}

/** 75_400 -> "1 min 15 s"; 4_200 -> "4 s"; negative -> "0 s". */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${String(seconds)} s`;
  if (minutes < 60) return `${String(minutes)} min ${String(seconds)} s`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
}
