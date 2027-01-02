import { unstable_rethrow } from 'next/navigation';
import { listBankCardTypes, listCardVariants, listCards } from '@/actions/cards';
import { listWorkspaceCatalogRequestsAction } from '@/actions/catalog-requests';
import { listHolders } from '@/actions/holders';
import { listPortalCardMappingsAction } from '@/actions/automation';
import { listRedundantOverridesAction } from '@/actions/overrides';
import { Badge } from '@/components/ui/badge';
import { CardDetailSheet } from '@/components/cards/card-detail-sheet';
import { CardAccountProvider } from '@/components/cards/card-account-provider';
import { CardFormSheet } from '@/components/cards/card-form';
import { CARD_GROUP_OPTIONS, groupCards, parseCardGroupBy } from '@/components/cards/card-grouping';
import { CatalogRequestSheet } from '@/components/cards/catalog-request-sheet';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ContentStage } from '@/components/layout/content-stage';
import { EmptyState } from '@/components/layout/empty-state';
import { ListSearchBar } from '@/components/layout/list-search-bar';
import { PageHeader } from '@/components/layout/page-header';
import { listCardPortalAccountOptions } from '@/domain/automation-accounts';
import { sanitizeErrorMessage } from '@/lib/safe-error';
import { getCtx } from '@/lib/session';

export const dynamic = 'force-dynamic';

type Raw = string | string[] | undefined;
const first = (v: Raw) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function CardsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, Raw>>;
}) {
  const sp = searchParams ? await searchParams : {};
  const q = first(sp.q)?.trim().toLowerCase() ?? '';
  const statusFilter = first(sp.status) ?? 'all';
  const groupBy = parseCardGroupBy(first(sp.group));

  let portalDataError: string | null = null;
  let cards: Awaited<ReturnType<typeof listCards>> = [];
  let holders: Awaited<ReturnType<typeof listHolders>> = [];
  let types: Awaited<ReturnType<typeof listBankCardTypes>> = [];
  let variants: Awaited<ReturnType<typeof listCardVariants>> = [];
  let accountOptions: Awaited<ReturnType<typeof listCardPortalAccountOptions>> = [];
  let mappings: Awaited<ReturnType<typeof listPortalCardMappingsAction>> = [];
  let catalogRequests: Awaited<ReturnType<typeof listWorkspaceCatalogRequestsAction>> = [];
  let redundantOverrides: Awaited<ReturnType<typeof listRedundantOverridesAction>> = [];

  try {
    [cards, holders, types, variants, accountOptions, mappings, catalogRequests, redundantOverrides] = await Promise.all([
      listCards(),
      listHolders(),
      listBankCardTypes(),
      listCardVariants(),
      getCtx().then(listCardPortalAccountOptions).catch((err) => {
        console.error('[cards] portal accounts failed:', err);
        portalDataError = 'Portal account links could not be loaded.';
        return [];
      }),
      listPortalCardMappingsAction().catch((err) => {
        console.error('[cards] portal mappings failed:', err);
        portalDataError = 'Portal account links could not be loaded.';
        return [];
      }),
      listWorkspaceCatalogRequestsAction().catch((err) => {
        console.error('[cards] catalog requests failed:', err);
        return [];
      }),
      listRedundantOverridesAction().catch((err) => {
        console.error('[cards] redundant overrides failed:', err);
        return [];
      }),
    ]);
  } catch (err) {
    unstable_rethrow(err);
    console.error('[cards] page load failed:', err);
    return (
      <ContentStage className="max-w-3xl">
        <PageHeader title="Cards" />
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

  const mappingsByCard = new Map<string, Array<{ id: string; portalAccountId: string; cardId: string }>>();
  for (const m of mappings) {
    let list = mappingsByCard.get(m.cardId);
    if (!list) {
      list = [];
      mappingsByCard.set(m.cardId, list);
    }
    list.push({ id: m.id, portalAccountId: m.portalAccountId, cardId: m.cardId });
  }

  const redundantByCard = new Map<string, typeof redundantOverrides>();
  for (const r of redundantOverrides) {
    const list = redundantByCard.get(r.cardId) ?? [];
    list.push(r);
    redundantByCard.set(r.cardId, list);
  }

  const visibleCards = cards.filter((c) => {
    const isActive = c.active ?? true;
    const t = typeById.get(c.bankCardTypeId);
    if (statusFilter === 'active' && !isActive) return false;
    if (statusFilter === 'inactive' && isActive) return false;
    if (statusFilter === 'unverified' && t?.curationStatus !== 'uncurated') return false;
    if (!q) return true;
    const h = holderById.get(c.holderId);
    const hay = [c.displayName, c.lastDigits ?? '', h?.name ?? '', t?.displayName ?? '']
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  const cardGroups = groupCards(
    visibleCards.map((c) => {
      const t = typeById.get(c.bankCardTypeId);
      const h = holderById.get(c.holderId);
      const v = t?.variantId ? variantById.get(t.variantId) : undefined;
      return {
        card: c,
        bankCardType: t,
        holder: h,
        variant: v,
        displayName: c.displayName,
        active: c.active ?? true,
        holderName: h?.name ?? null,
        bankCardTypeName: t?.displayName ?? null,
        variantName: v?.name ?? null,
      };
    }),
    groupBy,
  );

  return (
    <ContentStage className="max-w-6xl">
      <PageHeader
        title="Cards"
        eyebrow="Card register"
        description="Manage the cards you track and the holders they belong to."
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CatalogRequestSheet />
            <CardFormSheet holders={holderOptions} types={typeOptions} variants={variants} />
          </div>
        }
      />

      {portalDataError && (
        <p role="alert" className="mb-4 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning dark:text-warning">
          {portalDataError}
        </p>
      )}

      {cards.length > 0 && (
        <ListSearchBar
          placeholder="Search cards by name, bank, holder, or last 4 digits…"
          statusLabel="Card filter"
          statusOptions={[
            { value: 'all', label: 'All cards' },
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
            { value: 'unverified', label: 'Unverified' },
          ]}
          secondaryLabel="Group cards by"
          secondaryParam="group"
          secondaryDefaultValue="none"
          secondaryOptions={[...CARD_GROUP_OPTIONS]}
        />
      )}

      {cards.length === 0 ? (
        <EmptyState
          title="No cards yet"
          description="Add a RuPay card to start tracking perks, vouchers, and order deadlines automatically."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <CardFormSheet holders={holderOptions} types={typeOptions} variants={variants} />
              <CatalogRequestSheet />
            </div>
          }
        />
      ) : visibleCards.length === 0 ? (
        <EmptyState
          title="No cards match your filter"
          description="Try clearing your search or switching the card status filter."
        />
      ) : (
        <CardAccountProvider accounts={accountOptions}>
          <div className="space-y-8">
            {cardGroups.map((group) => (
              <section key={group.key} className="space-y-3.5">
                {groupBy !== 'none' && (
                  <div className="flex items-center gap-2.5 border-b border-border/60 pb-2">
                    <h2 className="font-display text-lg font-medium tracking-tight text-foreground sm:text-xl">
                      {group.label}
                    </h2>
                    <Badge variant="secondary" className="tabular-nums font-normal text-[11px]">
                      {group.items.length} {group.items.length === 1 ? 'card' : 'cards'}
                    </Badge>
                  </div>
                )}
                <ul className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {group.items.map(({ card: c, bankCardType: t, holder, variant: v }) => (
                    <li key={c.id} className="min-w-0">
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
                        redundantOverrides={redundantByCard.get(c.id)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </CardAccountProvider>
      )}

      {catalogRequests.length > 0 && (
        <section className="mt-8 space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4">
          <h2 className="text-sm font-semibold text-foreground">Your missing-card requests</h2>
          <ul className="space-y-2">
            {catalogRequests.map((req) => (
              <li
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-3 py-2 text-xs"
              >
                <div className="min-w-0 break-words">
                  <span className="font-medium text-foreground">
                    {req.bankName} — {req.cardName}
                  </span>
                  {req.lastFour && <span className="ml-1.5 font-mono text-muted-foreground">•••• {req.lastFour}</span>}
                </div>
                <Badge
                  variant={
                    req.status === 'approved' ? 'success' : req.status === 'rejected' ? 'secondary' : 'warning'
                  }
                >
                  {req.status === 'approved' ? 'Approved' : req.status === 'rejected' ? 'Rejected' : 'Pending review'}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </ContentStage>
  );
}
