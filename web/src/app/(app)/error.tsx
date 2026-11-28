'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { signOut } from '@/app/auth/actions';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ContentStage } from '@/components/layout/content-stage';
import { Button } from '@/components/ui/button';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[app-error-boundary]', error);
  }, [error]);

  return (
    <ContentStage className="max-w-3xl py-8">
      <ErrorPanel
        message={sanitizeErrorMessage(error, 'This view could not be loaded.')}
        onRetry={reset}
        actions={
          <>
            <Button asChild variant="ghost" size="sm">
              <Link href="/">Back to dashboard</Link>
            </Button>
            <form action={signOut}>
              <Button type="submit" variant="ghost" size="sm" className="text-muted-foreground">
                <LogOut className="h-3.5 w-3.5" aria-hidden />
                Sign out
              </Button>
            </form>
          </>
        }
      />
    </ContentStage>
  );
}
