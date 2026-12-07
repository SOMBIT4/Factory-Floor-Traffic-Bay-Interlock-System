import { Suspense } from 'react';

import { ConsoleLoading, ConsoleShell } from '@/components/console/console-shell';

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Audit history of one junction. Filters live in the search params (read in a client component
 * with useSearchParams), so this boundary renders on the client with the real URL.
 */
export default function JunctionHistoryPage({
  params,
}: PageProps<'/junctions/[junctionId]/history'>) {
  return (
    <Suspense fallback={<ConsoleLoading />}>
      {params.then(({ junctionId }) => (
        <ConsoleShell selectedId={decodeParam(junctionId)} view="history" />
      ))}
    </Suspense>
  );
}
