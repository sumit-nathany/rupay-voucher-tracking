import { unstable_rethrow } from 'next/navigation';
import { listBankCardTypes, listCardVariants, listCards } from '@/actions/cards';
import { listHolders } from '@/actions/holders';
import { listPortalAccountsAction, listPortalCardMappingsAction } from '@/actions/automation';
import { CardDetailSheet } from '@/components/cards/card-detail-sheet';
import { CardFormSheet } from '@/components/cards/card-form';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ContentStage } from '@/components/layout/content-stage';
import { EmptyState } from '@/components/layout/empty-state';
import { PageHeader } from '@/components/layout/page-header';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export const dynamic = 'force-dynamic';

export default async function CardsPage() {
  let portalDataError: string | null = null;
  let cards: Awaited<ReturnType<typeof listCards>> = [];
  let holders: Awaited<ReturnType<typeof listHolders>> = [];
  let types: Awaited<ReturnType<typeof listBankCardTypes>> = [];
  let variants: Awaited<ReturnType<typeof listCardVariants>> = [];
  let accounts: Awaited<ReturnType<typeof listPortalAccountsAction>> = [];
  let mappings: Awaited<ReturnType<typeof listPortalCardMappingsAction>> = [];

  try {
    [cards, holders, types, variants, accounts, mappings] = await Promise.all([
      listCards(),
      listHolders(),
      listBankCardTypes(),
      listCardVariants(),
      listPortalAccountsAction().catch((err) => {
        console.error('[cards] portal accounts failed:', err);
        portalDataError = 'Portal account links could not be loaded.';
        return [];
      }),
      listPortalCardMappingsAction().catch((err) => {
        console.error('[cards] portal mappings failed:', err);
        portalDataError = 'Portal account links could not be loaded.';
        return [];
      }),
    ]);
  } catch (err) {
    unstable_rethrow(err);
    console.error('[cards] page load failed:', err);
    return (
      <ContentStage className="max-w-3xl [.nav-unpinned_&]:max-w-4xl">
        <PageHeader
          eyebrow="Portfolio"
          title="Cards"
          description="Physical cards linked to catalog types and holders — benefits flow from here."
        />
        <ErrorPanel message={sanitizeErrorMessage(err, 'Could not load cards.')} />
      </ContentStage>
    );
  }

  const typeById = new Map(types.map((t) => [t.id, t]));
  const holderById = new Map(holders.map((h) => [h.id, h]));
  const variantById = new Map(variants.map((v) => [v.id, v]));

  const typeOptions = types.map((t) => ({
    id: t.id,
    displayName: t.displayName,
    variantId: t.variantId,
    active: t.active !== false,
    curationStatus: t.curationStatus,
  }));
  const holderOptions = holders.map((h) => ({ id: h.id, name: h.name }));

  const accountOptions = accounts.map((a) => ({
    id: a.id,
    label: a.label,
    phoneNumber: a.phoneNumber,
    active: a.active,
    status: a.status,
  }));

  const mappingsByCard = new Map<string, Array<{ id: string; portalAccountId: string; cardId: string }>>();
  for (const m of mappings) {
    let list = mappingsByCard.get(m.cardId);
    if (!list) {
      list = [];
      mappingsByCard.set(m.cardId, list);
    }
    list.push({ id: m.id, portalAccountId: m.portalAccountId, cardId: m.cardId });
  }

  return (
    <ContentStage className="max-w-3xl [.nav-unpinned_&]:max-w-4xl">
      <PageHeader
        eyebrow="Portfolio"
        title="Cards"
        description="Physical cards linked to catalog types and holders — benefits flow from here."
        actions={<CardFormSheet holders={holderOptions} types={typeOptions} variants={variants} />}
      />

      {portalDataError && (
        <p role="alert" className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {portalDataError}
        </p>
      )}

      {cards.length === 0 ? (
        <EmptyState
          title="No cards yet"
          description="Add a RuPay card to start tracking perks, vouchers, and order deadlines automatically."
          action={<CardFormSheet holders={holderOptions} types={typeOptions} variants={variants} />}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {cards.map((c) => {
            const t = typeById.get(c.bankCardTypeId);
            const holder = holderById.get(c.holderId);
            const v = t?.variantId ? variantById.get(t.variantId) : undefined;
            return (
              <li key={c.id}>
                <CardDetailSheet
                  card={{
                    id: c.id,
                    holderId: c.holderId,
                    bankCardTypeId: c.bankCardTypeId,
                    displayName: c.displayName,
                    lastDigits: c.lastDigits,
                    trackingFrom: c.trackingFrom,
                    active: c.active ?? true,
                    automationEnabled: c.automationEnabled ?? true,
                    inactiveFrom: c.inactiveFrom,
                    paymentSummary: c.paymentSummary,
                    paymentDetailsCorrupted: c.paymentDetailsCorrupted,
                  }}
                  holder={holder ? { id: holder.id, name: holder.name } : undefined}
                  bankCardType={
                    t
                      ? {
                          id: t.id,
                          displayName: t.displayName,
                          variantId: t.variantId,
                          active: t.active !== false,
                          curationStatus: t.curationStatus,
                        }
                      : undefined
                  }
                  variant={v ? { id: v.id, name: v.name } : undefined}
                  holders={holderOptions}
                  accounts={accountOptions}
                  mappings={mappingsByCard.get(c.id) ?? []}
                />
              </li>
            );
          })}
        </ul>
      )}
    </ContentStage>
  );
}
