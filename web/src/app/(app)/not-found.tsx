import Link from 'next/link';
import { ContentStage } from '@/components/layout/content-stage';
import { EmptyState } from '@/components/layout/empty-state';
import { Button } from '@/components/ui/button';

export default function AppNotFound() {
  return (
    <ContentStage className="max-w-2xl py-10">
      <EmptyState
        title="Page not found"
        description="That page doesn't exist, may have been deleted, or you don't have access to it."
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button asChild size="sm">
              <Link href="/">Go to dashboard</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/benefits">Open work queue</Link>
            </Button>
          </div>
        }
      />
    </ContentStage>
  );
}
