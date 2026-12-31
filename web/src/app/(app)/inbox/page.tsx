import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import {
  getWorkspaceInboundMailboxAction,
  listInboundReviewItemsAction,
} from '@/actions/inbound-email';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { AccountForwardingCard } from '@/components/inbound/account-forwarding-card';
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
      <ContentStage className="max-w-5xl space-y-6 [.nav-unpinned_&]:max-w-6xl [.nav-unpinned_&]:2xl:max-w-[1536px]">
        <PageHeader
          eyebrow="Inbound Email"
          title="Email Review Queue"
          description="Review forwarded RuPay order confirmations and voucher emails that need confirmation before updating a card benefit."
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link href="/accounts">Per-Account Forwarding</Link>
            </Button>
          }
        />
        <ErrorPanel
          message={sanitizeErrorMessage(err, 'Could not load inbound email review queue.')}
        />
      </ContentStage>
    );
  }

  return (
    <ContentStage className="max-w-5xl space-y-6 [.nav-unpinned_&]:max-w-6xl [.nav-unpinned_&]:2xl:max-w-[1536px]">
      <PageHeader
        eyebrow="Inbound Email"
        title="Email Review Queue"
        description="Review forwarded RuPay order confirmations and voucher emails that need confirmation before updating a card benefit."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/accounts">Per-Account Forwarding</Link>
          </Button>
        }
      />

      <AccountForwardingCard
        portalAccountId={null}
        accountLabel="All accounts in this workspace"
        initialMailbox={workspaceMailbox}
      />

      {items.length === 0 ? (
        <EmptyState
          title="Inbox is clear"
          description="All forwarded order confirmations and voucher emails are caught up. Forward RuPay emails to your workspace address above (or a per-account address on Accounts)."
        />
      ) : (
        <ReviewQueue items={items} />
      )}
    </ContentStage>
  );
}
