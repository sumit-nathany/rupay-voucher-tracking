import { unstable_rethrow } from 'next/navigation';
import { listUnusedCouponsAction } from '@/actions/wallet';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { WalletClient } from '@/components/wallet/wallet-client';

export const dynamic = 'force-dynamic';

export default async function WalletPage() {
  let items;
  let errorMessage: string | null = null;

  try {
    items = await listUnusedCouponsAction();
  } catch (e) {
    unstable_rethrow(e);
    console.error('[wallet] failed to load unused coupons:', e);
    errorMessage = e instanceof Error ? e.message : String(e);
  }

  return (
    <ContentStage className="max-w-4xl">
      <PageHeader
        eyebrow="Quick redeem"
        title="Wallet"
        description="All unused coupons ready to reveal, copy, and mark used at the billing counter."
        className="mb-4 sm:mb-6"
      />
      {errorMessage ? (
        <ErrorPanel message={errorMessage} />
      ) : (
        <WalletClient initialItems={items ?? []} />
      )}
    </ContentStage>
  );
}
