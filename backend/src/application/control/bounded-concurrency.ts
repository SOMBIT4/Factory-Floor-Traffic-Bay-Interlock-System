/**
 * Runs `task` for every item with at most `limit` tasks in flight. Background work (startup
 * ticks, the maintenance sweep) must never take every pooled database connection, or live
 * requests and controller acknowledgements would starve and time out.
 */
export async function forEachWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
