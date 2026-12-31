import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import {
  getWorkspaceInboundMailboxAction,
  listInboundReviewItemsAction,
} from '@/actions/inbound-email';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ForwardingSettingsSheet } from '@/components/inbound/forwarding-settings-sheet';
import { ReviewQueue } from '@/components/inbound/review-queue';
import { ContentStage } from '@/components/layout/content-stage';
import { EmptyState } from '@/components/layout/empty-state';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import type { InboundMailboxView, InboundReviewItemView } from '@/domain/inbound-email';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export const dynamic = 'force-dynamic';

export default async function InboxPage() {
  let items: InboundReviewItemView[] = [];
  let workspaceMailbox: InboundMailboxView | null = null;

  try {
    [items, workspaceMailbox] = await Promise.all([
      listInboundReviewItemsAction(),
      getWorkspaceInboundMailboxAction().catch((err) => {
        console.error('[InboxPage] workspace mailbox', err);
        return null;
      }),
    ]);
  } catch (err) {
    unstable_rethrow(err);
    console.error('[InboxPage]', err);
    return (
      <ContentStage className="space-y-4">
        <PageHeader
          title="Email Inbox"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" asChild className="text-muted-foreground hover:text-foreground">
                <Link href="/accounts">Per-account setup</Link>
              </Button>
            </div>
          }
        />
        <ErrorPanel
          message={sanitizeErrorMessage(err, 'Could not load inbound email review queue.')}
        />
      </ContentStage>
    );
  }

  return (
    <ContentStage className="space-y-4">
      <PageHeader
        title="Email Inbox"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ForwardingSettingsSheet initialMailbox={workspaceMailbox} />
            <Button variant="ghost" size="sm" asChild className="text-muted-foreground hover:text-foreground">
              <Link href="/accounts">Per-account setup</Link>
            </Button>
          </div>
        }
      />

      {items.length === 0 ? (
        <EmptyState
          title="Inbox is clear"
          description="No forwarded order confirmations or voucher emails need review."
          action={<ForwardingSettingsSheet initialMailbox={workspaceMailbox} />}
        />
      ) : (
        <ReviewQueue items={items} />
      )}
    </ContentStage>
  );
}
