// Inlined at build time by Next.js; shown here so the configured API target is verifiable.
const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'not configured';

export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section
        aria-labelledby="console-title"
        className="w-full max-w-xl rounded-lg border border-zinc-300 bg-white p-8 shadow-sm"
      >
        <p className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">
          Operator Console
        </p>
        <h1 id="console-title" className="mt-2 text-2xl font-semibold text-zinc-900">
          Factory Floor Traffic &amp; Bay Interlock System
        </h1>

        <div
          role="status"
          className="mt-6 flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 p-4"
        >
          <span
            aria-hidden="true"
            className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500"
          />
          <div>
            <p className="font-medium text-amber-900">Initialization in progress</p>
            <p className="mt-1 text-sm text-amber-800">
              The project environment is set up. Live junction monitoring and operator controls are
              not available yet.
            </p>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-zinc-500">Backend API</dt>
          <dd className="font-mono text-zinc-800">{apiBaseUrl}</dd>
        </dl>
      </section>
    </main>
  );
}
