import { describe, expect, it } from 'vitest';

import { forEachWithConcurrency } from '../../../src/application/control/bounded-concurrency.js';

describe('forEachWithConcurrency', () => {
  it('processes every item with at most `limit` tasks in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const done: number[] = [];

    await forEachWithConcurrency(
      Array.from({ length: 25 }, (_, i) => i),
      3,
      async (item) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        done.push(item);
        inFlight -= 1;
      },
    );

    expect(peak).toBe(3);
    expect([...done].sort((a, b) => a - b)).toEqual(Array.from({ length: 25 }, (_, i) => i));
  });

  it('handles fewer items than the limit and an empty list', async () => {
    const seen: string[] = [];
    await forEachWithConcurrency(['a'], 5, (item) => {
      seen.push(item);
      return Promise.resolve();
    });
    await forEachWithConcurrency([], 5, () => Promise.reject(new Error('never called')));

    expect(seen).toEqual(['a']);
  });
});
