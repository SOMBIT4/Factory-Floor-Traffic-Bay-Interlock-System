import { Suspense } from 'react';

import { ConsoleLoading, ConsoleShell } from '@/components/console/console-shell';

/** Route params arrive percent-encoded; a malformed escape is shown as typed (then "not found"). */
function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The selected junction lives in the URL, so a reload keeps it. With Cache Components, route
 * params are runtime data and must be read inside a Suspense boundary.
 */
export default function JunctionPage({ params }: PageProps<'/junctions/[junctionId]'>) {
  return (
    <Suspense fallback={<ConsoleLoading />}>
      {params.then(({ junctionId }) => (
        <ConsoleShell selectedId={decodeParam(junctionId)} />
      ))}
    </Suspense>
  );
}
