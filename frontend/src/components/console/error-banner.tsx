import { AlertTriangleIcon, WifiOffIcon } from 'lucide-react';

import { Alert } from '@/components/ui/primitives';
import { isApiError } from '@/lib/api/client';

/** Explains a failed request in operator terms; shows the request id for log correlation. */
export function ErrorBanner({ error, title }: { error: unknown; title?: string }) {
  const unreachable = isApiError(error) && error.kind === 'unreachable';
  const message = error instanceof Error ? error.message : 'Something went wrong.';

  return (
    <Alert tone={unreachable ? 'warn' : 'danger'}>
      {unreachable ? <WifiOffIcon aria-hidden="true" /> : <AlertTriangleIcon aria-hidden="true" />}
      <div className="min-w-0">
        <p className="font-semibold">
          {title ?? (unreachable ? 'Backend unreachable' : 'Request failed')}
        </p>
        <p className="mt-0.5 break-words">{message}</p>
        {unreachable && <p className="mt-0.5 text-xs opacity-80">Retrying automatically.</p>}
        {isApiError(error) && error.kind !== 'unreachable' && (
          <p className="mt-1 font-mono text-xs opacity-80">
            {error.code}
            {error.requestId ? ` · request ${error.requestId}` : ''}
          </p>
        )}
      </div>
    </Alert>
  );
}
