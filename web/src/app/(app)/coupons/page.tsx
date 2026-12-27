import { unstable_rethrow } from 'next/navigation';
import { listUnusedCouponsAction } from '@/actions/wallet';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { WalletClient, type WalletCouponItem } from '@/components/wallet/wallet-client';

export const dynamic = 'force-dynamic';

export default async function CouponsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const resolvedParams = await searchParams;
  const rawTab = Array.isArray(resolvedParams.tab) ? resolvedParams.tab[0] : resolvedParams.tab;
  const initialTab: 'active' | 'expired' = rawTab === 'expired' ? 'expired' : 'active';

  let items: WalletCouponItem[] | undefined;
  let errorMessage: string | null = null;

  try {
    const rawItems = await listUnusedCouponsAction();
    items = rawItems.map(
      ({
        id,
        merchant,
        benefitName,
        benefitType,
        value,
        expiryDate,
        daysUntilExpiry,
        couponExpired,
        hasCode,
      }) => ({
        id,
        merchant,
        benefitName,
        benefitType,
        value,
        expiryDate,
        daysUntilExpiry,
        couponExpired,
        hasCode,
      }),
    );
  } catch (e) {
    unstable_rethrow(e);
    console.error('[coupons] failed to load unused coupons:', e);
    errorMessage = e instanceof Error ? e.message : String(e);
  }

  return (
    <ContentStage className="max-w-4xl">
      <PageHeader
        eyebrow="Quick redeem"
        title="Coupons"
        description="All unused coupons across every benefit period, grouped by active vs past expiry date."
        className="mb-4 sm:mb-6"
      />
      {errorMessage ? (
        <ErrorPanel message={errorMessage} />
      ) : (
        <WalletClient initialItems={items ?? []} initialTab={initialTab} />
      )}
    </ContentStage>
  );
}
