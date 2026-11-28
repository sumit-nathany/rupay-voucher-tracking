'use client';

import { useEffect } from 'react';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[global-error]', error);
  }, [error]);

  const message = sanitizeErrorMessage(error, 'The application hit an unexpected error.');

  return (
    <html lang="en">
      <body className="min-h-dvh bg-neutral-50 font-sans text-neutral-900 antialiased flex items-center justify-center p-6">
        <div
          role="alert"
          className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm space-y-4"
        >
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-red-700">Something went wrong</h1>
            <p className="text-sm text-neutral-600">{message}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-900 hover:bg-neutral-50"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className="inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100"
            >
              Reload home
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
