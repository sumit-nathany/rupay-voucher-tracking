import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export function ErrorPanel({
  message,
  onRetry,
  actions,
}: {
  message: string;
  onRetry?: () => void;
  actions?: React.ReactNode;
}) {
  const safeMessage = sanitizeErrorMessage(message);
  return (
    <Card role="alert" className="border-destructive/40">
      <CardContent className="p-4 sm:p-6">
        <p className="font-medium text-destructive">Something went wrong</p>
        <p className="mt-1 text-sm text-muted-foreground">{safeMessage}</p>
        {onRetry || actions ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {onRetry && (
              <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                Try again
              </Button>
            )}
            {actions}
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">Reload the page to try again.</p>
        )}
      </CardContent>
    </Card>
  );
}

export { PageSkeleton } from './dashboard-skeletons';
