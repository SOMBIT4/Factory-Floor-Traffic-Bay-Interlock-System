import { describe, expect, it } from 'vitest';

import { formatDuration } from '@/lib/server-clock';

describe('formatDuration', () => {
  it.each([
    [-500, '0 s'],
    [0, '0 s'],
    [4_999, '4 s'],
    [60_000, '1 min 0 s'],
    [75_400, '1 min 15 s'],
    [3_660_000, '1 h 1 min'],
  ])('%i ms -> %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});
