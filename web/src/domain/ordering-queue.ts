import { eq, and, gte, asc, inArray, isNull, isNotNull, ne, sql } from 'drizzle-orm';
import { NotFoundError, type Ctx } from '@/lib/context';
import * as schema from '@/db/schema';
import { resolveOfferKind } from '@/domain/benefit-offer-kind';
import { decryptPaymentDetails, isValidPaymentDetails } from '@/lib/card-payment-details';

export interface AccountSuggestion {
  accountId: string;
  accountLabel: string;
  isMapped: boolean;
  isEligible: boolean;
  isRecommended: boolean;
  status:
    | 'ready'
    | 'paused'
    | 'cooldown'
    | 'conflict'
    | 'available_to_map'
    | 'missing_details'
    | 'needs_attention';
  reason: string;
  cooldownUntil?: string | null;
  isChosen?: boolean;
}

export interface QueueItemView {
  id: string;
  instanceId: string;
  cardId: string;
  cardName: string;
  cardLast4: string;
  holderName: string;
  cardAutomationEnabled?: boolean;
  bankCardTypeId?: string | null;
  periodLabel?: string | null;
  portalAccountId: string | null;
  portalAccountLabel: string | null;
  chosenPortalAccountId?: string | null;
  portalAccounts: Array<{ id: string; label: string }>;
  suggestedAccounts: AccountSuggestion[];
  benefitType: string;
  exactBenefit: string;
  benefitProvider: string | null;
  orderDeadline: string;
  daysRemaining: number;
  cashValue: number;
  position: number;
  enabled: boolean;
  chosenOptionId: string | null;
  chosenOptionName: string | null;
  availableOptions: Array<{ id: string; provider: string; offerName: string; cashValue: number | null }>;
}

export interface QueueFilter {
  cardId?: string;
  portalAccountId?: string;
  category?: string;
}

export type QueueSortStrategy = 'nearest_expiring' | 'highest_value';

const INSERT_CHUNK_SIZE = 400;
const DELETE_CHUNK_SIZE = 5000;

type DbOrTx = Pick<Ctx['db'], 'insert' | 'delete'>;

async function upsertQueueItemsChunked(
  dbOrTx: DbOrTx,
  rows: Array<typeof schema.orderingQueueItems.$inferInsert>,
  updatedAt: Date,
): Promise<void> {
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + INSERT_CHUNK_SIZE);
    await dbOrTx
      .insert(schema.orderingQueueItems)
      .values(chunk)
      .onConflictDoUpdate({
        target: [schema.orderingQueueItems.workspaceId, schema.orderingQueueItems.instanceId],
        set: {
          position: sql`excluded.position`,
          updatedAt,
        },
      });
  }
}

async function deleteStaleQueueItemsChunked(
  dbOrTx: DbOrTx,
  workspaceId: string,
  staleIds: string[],
): Promise<void> {
  if (staleIds.length === 0) return;
  for (let i = 0; i < staleIds.length; i += DELETE_CHUNK_SIZE) {
    const chunk = staleIds.slice(i, i + DELETE_CHUNK_SIZE);
    const staleArrayLiteral = toUuidArrayLiteral(chunk);
    await dbOrTx
      .delete(schema.orderingQueueItems)
      .where(
        and(
          eq(schema.orderingQueueItems.workspaceId, workspaceId),
          sql`${schema.orderingQueueItems.instanceId} = ANY(${staleArrayLiteral}::uuid[])`,
        ),
      );
  }
}

function toUuidArrayLiteral(ids: string[]): string {
  return `{${ids.join(',')}}`;
}

function computeDaysRemaining(deadline: string, today: string): number {
  const dDead = new Date(`${deadline}T00:00:00Z`).getTime();
  const dToday = new Date(`${today}T00:00:00Z`).getTime();
  return Math.ceil((dDead - dToday) / (24 * 60 * 60 * 1000));
}

/**
 * Lists pending voucher benefits in the Order Queue.
 *
 * Rules:
 * 1. Shows 'Not Ordered' benefit instances where order deadline >= today.
 * 2. Scoped by cardId or portalAccountId if filter is provided.
 * 3. Strictly EXCLUDES discounts (BookMyShow, MakeMyTrip, Cleartrip, TaxSpanner, Golf, etc.).
 *    Cab services (Uber, Ola, etc.) are gift vouchers and ARE included.
 */
/**
 * Fetches raw eligible voucher candidates for the workspace before position assignment.
 */
async function fetchRawQueueCandidates(
  ctx: Ctx,
  filter?: QueueFilter,
): Promise<Array<{ item: QueueItemView; hasStoredPosition: boolean }>> {
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  // 1-4. Concurrently fetch cards, accounts, mappings, and consumed attempts (reduces serial query latency)
  const [
    activeCards,
    allWorkspaceAccounts,
    rawMappings,
    consumedAttempts,
    directRedemptions,
    recentAttempts,
  ] = await Promise.all([
    ctx.db
      .select({
        id: schema.cards.id,
        displayName: schema.cards.displayName,
        lastDigits: schema.cards.lastDigits,
        holderId: schema.cards.holderId,
      })
      .from(schema.cards)
      .where(
        and(
          eq(schema.cards.workspaceId, ctx.workspaceId),
          eq(schema.cards.active, true),
        ),
      ),
    ctx.db
      .select({
        id: schema.portalAccounts.id,
        label: schema.portalAccounts.label,
        status: schema.portalAccounts.status,
        automationEnabled: schema.portalAccounts.automationEnabled,
        cooldownUntil: schema.portalAccounts.cooldownUntil,
      })
      .from(schema.portalAccounts)
      .where(
        and(
          eq(schema.portalAccounts.workspaceId, ctx.workspaceId),
          eq(schema.portalAccounts.active, true),
        ),
      ),
    ctx.db
      .select({
        id: schema.portalCardMappings.id,
        cardId: schema.portalCardMappings.cardId,
        portalAccountId: schema.portalCardMappings.portalAccountId,
        portalAccountLabel: schema.portalAccounts.label,
        portalAccountStatus: schema.portalAccounts.status,
        mappingPaymentDetailsEncrypted: schema.portalCardMappings.paymentDetailsEncrypted,
        cardPaymentDetailsEncrypted: schema.cards.paymentDetailsEncrypted,
      })
      .from(schema.portalCardMappings)
      .innerJoin(
        schema.portalAccounts,
        eq(schema.portalCardMappings.portalAccountId, schema.portalAccounts.id),
      )
      .innerJoin(
        schema.cards,
        eq(schema.portalCardMappings.cardId, schema.cards.id),
      )
      .where(
        and(
          eq(schema.portalCardMappings.workspaceId, ctx.workspaceId),
          eq(schema.portalCardMappings.active, true),
          eq(schema.portalAccounts.active, true),
        ),
      ),
    ctx.db
      .select({
        portalAccountId: schema.portalOrderAttempts.portalAccountId,
        bankCardTypeId: schema.benefitInstances.bankCardTypeId,
        benefitId: schema.benefitInstances.benefitId,
        overrideId: schema.benefitInstances.overrideId,
        periodStart: schema.benefitInstances.periodStart,
      })
      .from(schema.portalOrderAttempts)
      .innerJoin(
        schema.benefitInstances,
        eq(schema.portalOrderAttempts.instanceId, schema.benefitInstances.id),
      )
      .where(
        and(
          eq(schema.portalOrderAttempts.workspaceId, ctx.workspaceId),
          inArray(schema.portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
          gte(schema.benefitInstances.periodEnd, ctx.today),
        ),
      ),
    ctx.db
      .select({
        portalAccountId: schema.benefitInstances.portalAccountId,
        bankCardTypeId: schema.benefitInstances.bankCardTypeId,
        benefitId: schema.benefitInstances.benefitId,
        overrideId: schema.benefitInstances.overrideId,
        periodStart: schema.benefitInstances.periodStart,
      })
      .from(schema.benefitInstances)
      .where(
        and(
          eq(schema.benefitInstances.workspaceId, ctx.workspaceId),
          isNotNull(schema.benefitInstances.portalAccountId),
          ne(schema.benefitInstances.orderStatus, 'Not Ordered'),
          eq(schema.benefitInstances.archived, false),
          gte(schema.benefitInstances.periodEnd, ctx.today),
        ),
      ),
    ctx.db
      .select({ portalAccountId: schema.portalOrderAttempts.portalAccountId })
      .from(schema.portalOrderAttempts)
      .where(
        and(
          eq(schema.portalOrderAttempts.workspaceId, ctx.workspaceId),
          gte(schema.portalOrderAttempts.submissionStartedAt, twentyFourHoursAgo),
          inArray(schema.portalOrderAttempts.state, ['confirmed', 'uncertain', 'resolved_no_order']),
        ),
      ),
  ]);

  if (activeCards.length === 0) return [];

  const cardToAccountsMap = new Map<string, Array<{ id: string; label: string }>>();
  const accountToCardIdsMap = new Map<string, Set<string>>();
  const validPaymentMappingIds = new Set<string>();
  const cardValidPaymentCache = new Map<string, boolean>();
  const mappingsByCard = new Map<string, Map<string, (typeof rawMappings)[number]>>();
  for (const m of rawMappings) {
    let byAcc = mappingsByCard.get(m.cardId);
    if (!byAcc) {
      byAcc = new Map();
      mappingsByCard.set(m.cardId, byAcc);
    }
    byAcc.set(m.portalAccountId, m);

    let hasValid = cardValidPaymentCache.get(m.cardId);
    if (hasValid === undefined) {
      hasValid = false;
      if (m.cardPaymentDetailsEncrypted) {
        try {
          const dec = decryptPaymentDetails(m.cardPaymentDetailsEncrypted, m.cardId);
          if (isValidPaymentDetails(dec)) hasValid = true;
        } catch {}
      }
      cardValidPaymentCache.set(m.cardId, hasValid);
    }
    if (!hasValid && m.mappingPaymentDetailsEncrypted) {
      try {
        const dec = decryptPaymentDetails(m.mappingPaymentDetailsEncrypted, m.id);
        if (isValidPaymentDetails(dec)) hasValid = true;
      } catch {}
    }
    if (!hasValid) continue;
    validPaymentMappingIds.add(m.id);

    if (m.portalAccountStatus !== 'connected') continue;

    const list = cardToAccountsMap.get(m.cardId) || [];
    list.push({ id: m.portalAccountId, label: m.portalAccountLabel });
    cardToAccountsMap.set(m.cardId, list);

    const cardSet = accountToCardIdsMap.get(m.portalAccountId) || new Set<string>();
    cardSet.add(m.cardId);
    accountToCardIdsMap.set(m.portalAccountId, cardSet);
  }

  const accountConsumedSet = new Set<string>();
  for (const r of consumedAttempts) {
    accountConsumedSet.add(`${r.portalAccountId}:${r.bankCardTypeId}:${r.benefitId || r.overrideId}:${r.periodStart}`);
  }
  for (const r of directRedemptions) {
    if (r.portalAccountId) {
      accountConsumedSet.add(`${r.portalAccountId}:${r.bankCardTypeId}:${r.benefitId || r.overrideId}:${r.periodStart}`);
    }
  }

  const accountsIn24hCooldown = new Set(recentAttempts.map((r) => r.portalAccountId));

  // 5. Determine target card IDs based on filter
  let targetCardIds = activeCards.map((c) => c.id);

  if (filter?.portalAccountId) {
    const cardSet = accountToCardIdsMap.get(filter.portalAccountId);
    if (!cardSet || cardSet.size === 0) return [];
    targetCardIds = targetCardIds.filter((cid) => cardSet.has(cid));
  } else if (filter?.cardId) {
    targetCardIds = targetCardIds.filter((cid) => cid === filter.cardId);
  }

  if (targetCardIds.length === 0) return [];

  // 6. Fetch pending benefit instances for target cards
  const instances = await ctx.db
    .select({
      id: schema.benefitInstances.id,
      cardId: schema.benefitInstances.cardId,
      bankCardTypeId: schema.benefitInstances.bankCardTypeId,
      benefitId: schema.benefitInstances.benefitId,
      overrideId: schema.benefitInstances.overrideId,
      periodStart: schema.benefitInstances.periodStart,
      periodLabel: schema.benefitInstances.periodLabel,
      orderDeadline: schema.benefitInstances.orderDeadline,
      cashValue: schema.benefitInstances.cashValue,
      chosenOptionId: schema.benefitInstances.chosenOptionId,
      cardDisplayName: schema.cards.displayName,
      cardLastDigits: schema.cards.lastDigits,
      cardAutomationEnabled: schema.cards.automationEnabled,
      holderName: schema.cardHolders.name,
      // Catalog version metadata
      catBenefitType: schema.benefitCatalogVersions.benefitType,
      catExactBenefit: schema.benefitCatalogVersions.exactBenefit,
      catBenefitProvider: schema.benefitCatalogVersions.benefitProvider,
      catOfferKind: schema.benefitCatalogVersions.offerKind,
      catVersionId: schema.benefitCatalogVersions.id,
      // Override metadata
      ovBenefitType: schema.cardBenefitOverrides.benefitType,
      ovExactBenefit: schema.cardBenefitOverrides.exactBenefit,
      ovBenefitProvider: schema.cardBenefitOverrides.benefitProvider,
      ovOfferKind: schema.cardBenefitOverrides.offerKind,
      // Stored queue item details
      queueItemId: schema.orderingQueueItems.id,
      queuePosition: schema.orderingQueueItems.position,
      queueEnabled: schema.orderingQueueItems.enabled,
      queueChosenOptionId: schema.orderingQueueItems.chosenOptionId,
      queuePortalAccountId: schema.orderingQueueItems.portalAccountId,
    })
    .from(schema.benefitInstances)
    .innerJoin(schema.cards, eq(schema.benefitInstances.cardId, schema.cards.id))
    .innerJoin(schema.cardHolders, eq(schema.cards.holderId, schema.cardHolders.id))
    .leftJoin(
      schema.benefitCatalogVersions,
      eq(schema.benefitInstances.generatedFromVersion, schema.benefitCatalogVersions.id),
    )
    .leftJoin(
      schema.cardBenefitOverrides,
      eq(schema.benefitInstances.overrideId, schema.cardBenefitOverrides.id),
    )
    .leftJoin(
      schema.orderingQueueItems,
      and(
        eq(schema.benefitInstances.workspaceId, schema.orderingQueueItems.workspaceId),
        eq(schema.benefitInstances.id, schema.orderingQueueItems.instanceId),
      ),
    )
    .where(
      and(
        eq(schema.benefitInstances.workspaceId, ctx.workspaceId),
        inArray(schema.benefitInstances.cardId, targetCardIds),
        eq(schema.benefitInstances.orderStatus, 'Not Ordered'),
        // A portal refusal removes the instance from the queue — see
        // REQUIREMENTS.md §6 and RH#16.
        isNull(schema.benefitInstances.portalRefusal),
        gte(schema.benefitInstances.orderDeadline, ctx.today),
        isNull(schema.benefitInstances.soldFor),
        eq(schema.benefitInstances.archived, false),
      ),
    );

  if (instances.length === 0) return [];

  // 7. Collect version IDs to fetch options for pick-one benefits
  const versionIds = Array.from(
    new Set(instances.map((i) => i.catVersionId).filter((v): v is string => Boolean(v))),
  );

  const optionsMap = new Map<
    string,
    Array<{ id: string; provider: string; offerName: string; cashValue: number | null }>
  >();

  if (versionIds.length > 0) {
    const rawOptions = await ctx.db
      .select({
        id: schema.benefitOptions.id,
        versionId: schema.benefitOptions.versionId,
        provider: schema.benefitOptions.provider,
        offerName: schema.benefitOptions.offerName,
        cashValue: schema.benefitOptions.cashValue,
      })
      .from(schema.benefitOptions)
      .where(inArray(schema.benefitOptions.versionId, versionIds))
      .orderBy(asc(schema.benefitOptions.sortOrder));

    for (const opt of rawOptions) {
      const list = optionsMap.get(opt.versionId) || [];
      list.push({
        id: opt.id,
        provider: opt.provider,
        offerName: opt.offerName,
        cashValue: opt.cashValue ? parseFloat(opt.cashValue) : null,
      });
      optionsMap.set(opt.versionId, list);
    }
  }

  // 6. Filter strictly for vouchers (exclude discounts) and format candidates
  const candidates: Array<{
    item: QueueItemView;
    hasStoredPosition: boolean;
  }> = [];

  const nowMs = Date.now();
  const accountMetaList = allWorkspaceAccounts.map((acc) => {
    const cooldownDate = acc.cooldownUntil ? new Date(acc.cooldownUntil) : null;
    const cooldownIso = cooldownDate ? cooldownDate.toISOString() : null;
    const isInCooldown =
      Boolean(cooldownDate && cooldownDate.getTime() > nowMs) ||
      accountsIn24hCooldown.has(acc.id);
    const isConnected = acc.status === 'connected';
    const statusLabel = acc.status.replace(/_/g, ' ');
    return { acc, isConnected, isInCooldown, cooldownIso, statusLabel };
  });
  const accountById = new Map(allWorkspaceAccounts.map((a) => [a.id, a]));
  const statusOrder: Record<AccountSuggestion['status'], number> = {
    ready: 1,
    cooldown: 2,
    available_to_map: 3,
    conflict: 4,
    missing_details: 5,
    paused: 6,
    needs_attention: 7,
  };

  for (const row of instances) {
    const benefitType = row.catBenefitType || row.ovBenefitType || 'Benefit';
    const exactBenefit = row.catExactBenefit || row.ovExactBenefit || '';
    const benefitProvider = row.catBenefitProvider || row.ovBenefitProvider || null;
    const storedOfferKind = (row.catOfferKind || row.ovOfferKind) as
      | 'voucher'
      | 'discount'
      | null;

    const offerKind = resolveOfferKind(storedOfferKind, benefitType, benefitProvider, exactBenefit);
    if (offerKind === 'discount') {
      // Exclude BookMyShow, MakeMyTrip, Cleartrip, TaxSpanner, Golf, etc.
      continue;
    }

    const mappedAccounts = cardToAccountsMap.get(row.cardId) || [];
    const availableOpts = (row.catVersionId ? optionsMap.get(row.catVersionId) : []) || [];
    const chosenOptId = row.queueChosenOptionId || row.chosenOptionId || (availableOpts.length === 1 ? availableOpts[0].id : null);
    const chosenOptName = availableOpts.find((o) => o.id === chosenOptId)?.offerName ?? null;
    const cashVal = row.cashValue ? parseFloat(row.cashValue) : 0;
    const daysRemaining = computeDaysRemaining(row.orderDeadline, ctx.today);

    // Compute RuPay account suggestions for this benefit instance
    const cardMappingByAccount = mappingsByCard.get(row.cardId);

    const suggestedAccounts: AccountSuggestion[] = accountMetaList.map(
      ({ acc, isConnected, isInCooldown, cooldownIso, statusLabel }) => {
        const mapping = cardMappingByAccount?.get(acc.id);
        const isMapped = Boolean(mapping);
        const hasValidPayment = mapping ? validPaymentMappingIds.has(mapping.id) : false;

        const entitlementKey = `${acc.id}:${row.bankCardTypeId}:${row.benefitId || row.overrideId}:${row.periodStart}`;
        const hasConflict = accountConsumedSet.has(entitlementKey);

        let status: AccountSuggestion['status'];
        let reason: string;
        let isEligible = false;

        if (isMapped) {
          if (!acc.automationEnabled) {
            status = 'paused';
            reason = 'Account paused from automation';
          } else if (!hasValidPayment) {
            status = 'missing_details';
            reason = 'Card lacks payment details';
          } else if (!isConnected) {
            status = 'needs_attention';
            reason = statusLabel;
          } else if (hasConflict) {
            status = 'conflict';
            reason = `Already redeemed for ${row.cardDisplayName} type in ${row.periodLabel || 'this period'}`;
          } else if (isInCooldown) {
            status = 'cooldown';
            reason = 'Account in 24h rate limit cooldown';
            isEligible = true;
          } else {
            status = 'ready';
            reason = 'Ready to order';
            isEligible = true;
          }
        } else {
          if (hasConflict) {
            status = 'conflict';
            reason = `Already redeemed in ${row.periodLabel || 'this period'} (not mapped)`;
          } else if (isConnected) {
            status = 'available_to_map';
            reason = 'Can redeem if card is mapped to this account';
          } else {
            status = 'needs_attention';
            reason = `Account ${statusLabel}`;
          }
        }

        return {
          accountId: acc.id,
          accountLabel: acc.label,
          isMapped,
          isEligible,
          isRecommended: false,
          status,
          reason,
          cooldownUntil: cooldownIso,
        };
      },
    );

    suggestedAccounts.sort((a, b) => {
      const orderA = statusOrder[a.status] ?? 99;
      const orderB = statusOrder[b.status] ?? 99;
      if (orderA !== orderB) return orderA - orderB;
      return a.accountLabel.localeCompare(b.accountLabel);
    });

    const firstEligible =
      suggestedAccounts.find((a) => a.isEligible && a.status === 'ready') ??
      suggestedAccounts.find((a) => a.isEligible);
    if (firstEligible) {
      firstEligible.isRecommended = true;
    }

    // Check if user explicitly chose a portalAccountId for this queue item
    // Only honor the explicit selection if the account is still connected;
    // otherwise fall through to the auto-selected eligible account.
    const explicitQueueAccount = row.queuePortalAccountId
      ? accountById.get(row.queuePortalAccountId) ?? null
      : null;
    const effectiveExplicitAccount =
      explicitQueueAccount && explicitQueueAccount.status === 'connected'
        ? explicitQueueAccount
        : null;

    suggestedAccounts.forEach((acc) => {
      acc.isChosen = Boolean(
        effectiveExplicitAccount && acc.accountId === row.queuePortalAccountId
      );
    });

    // If filter specified a portalAccountId, ensure that account is picked as primary
    const matchedAccount = filter?.portalAccountId
      ? mappedAccounts.find((a) => a.id === filter.portalAccountId)
      : null;
    const recommendedMappedAccount = firstEligible?.isMapped
      ? mappedAccounts.find((a) => a.id === firstEligible.accountId)
      : null;
    const primaryAccount = effectiveExplicitAccount ?? matchedAccount ?? recommendedMappedAccount ?? mappedAccounts[0];

    candidates.push({
      hasStoredPosition: row.queuePosition !== null && row.queuePosition !== undefined,
      item: {
        id: row.queueItemId || row.id,
        instanceId: row.id,
        cardId: row.cardId,
        cardName: row.cardDisplayName,
        cardLast4: row.cardLastDigits,
        cardAutomationEnabled: row.cardAutomationEnabled ?? true,
        holderName: row.holderName,
        bankCardTypeId: row.bankCardTypeId,
        periodLabel: row.periodLabel,
        portalAccountId: (effectiveExplicitAccount ? row.queuePortalAccountId : null) ?? primaryAccount?.id ?? null,
        portalAccountLabel: (effectiveExplicitAccount ?? primaryAccount)?.label ?? null,
        chosenPortalAccountId: effectiveExplicitAccount ? row.queuePortalAccountId : null,
        portalAccounts: mappedAccounts,
        suggestedAccounts,
        benefitType,
        exactBenefit,
        benefitProvider,
        orderDeadline: row.orderDeadline,
        daysRemaining,
        cashValue: cashVal,
        position: row.queuePosition ?? 0,
        enabled: row.queueEnabled ?? true,
        chosenOptionId: chosenOptId,
        chosenOptionName: chosenOptName,
        availableOptions: availableOpts,
      },
    });
  }

  return candidates;
}

/**
 * Automatically synchronizes the workspace's Global Ordering Queue:
 * 1. Discovers all eligible pending voucher instances matching criteria.
 * 2. Cleans up stale entries from ordering_queue_items (e.g. ordered/expired).
 * 3. Preserves user-assigned positions for existing items.
 * 4. Appends newly discovered eligible instances sequentially using default smart sort
 *    (Nearest Expiring First, then Highest Value First).
 * 5. Automatically writes all items and positions to ordering_queue_items so that the
 *    database is always 100% up to date without requiring manual clicks.
 */
export async function syncGlobalOrderingQueue(ctx: Ctx): Promise<QueueItemView[]> {
  const candidates = await fetchRawQueueCandidates(ctx);

  // 1. Check existing queue rows (1 query, 1 param) and delete only when stale rows exist
  const existingQueueRows = await ctx.db
    .select({ instanceId: schema.orderingQueueItems.instanceId })
    .from(schema.orderingQueueItems)
    .where(eq(schema.orderingQueueItems.workspaceId, ctx.workspaceId));

  if (candidates.length === 0) {
    if (existingQueueRows.length > 0) {
      // Clean up any remaining queue items in workspace since no instances are eligible
      await ctx.db
        .delete(schema.orderingQueueItems)
        .where(eq(schema.orderingQueueItems.workspaceId, ctx.workspaceId));
    }
    return [];
  }

  const validInstanceIdSet = new Set(candidates.map((c) => c.item.instanceId));
  const staleInstanceIds = existingQueueRows
    .map((r) => r.instanceId)
    .filter((id) => !validInstanceIdSet.has(id));

  // 2. Separate into existing items (with user-defined / stored position) and new items
  const existing = candidates.filter((c) => c.hasStoredPosition);
  const newItems = candidates.filter((c) => !c.hasStoredPosition);

  // Sort new items by default smart criteria: Nearest Expiring First, then Highest Value First
  newItems.sort((a, b) => {
    if (a.item.orderDeadline !== b.item.orderDeadline) {
      return a.item.orderDeadline.localeCompare(b.item.orderDeadline);
    }
    if (a.item.cashValue !== b.item.cashValue) {
      return b.item.cashValue - a.item.cashValue;
    }
    return a.item.instanceId.localeCompare(b.item.instanceId);
  });

  let allOrdered: Array<{ item: QueueItemView; hasStoredPosition: boolean }>;

  if (existing.length === 0) {
    // Initial run: all items sorted by default smart criteria
    allOrdered = newItems;
  } else {
    // Preserve existing items' relative order
    existing.sort((a, b) => a.item.position - b.item.position);
    // Append new items at the end
    allOrdered = [...existing, ...newItems];
  }

  // 3. Assign sequential positions 1..N and persist changed rows atomically
  const now = new Date();
  const result: QueueItemView[] = [];
  const toUpsert: Array<typeof schema.orderingQueueItems.$inferInsert> = [];

  for (let idx = 0; idx < allOrdered.length; idx++) {
    const c = allOrdered[idx];
    const newPos = idx + 1;
    const posChanged = c.item.position !== newPos || !c.hasStoredPosition;

    c.item.position = newPos;

    if (posChanged) {
      toUpsert.push({
        workspaceId: ctx.workspaceId,
        instanceId: c.item.instanceId,
        position: newPos,
        enabled: c.item.enabled,
        chosenOptionId: c.item.chosenOptionId,
        portalAccountId: c.item.chosenPortalAccountId ?? null,
        updatedAt: now,
      });
    }

    result.push(c.item);
  }

  if (staleInstanceIds.length > 0 || toUpsert.length > 0) {
    await ctx.db.transaction(async (tx) => {
      await deleteStaleQueueItemsChunked(tx, ctx.workspaceId, staleInstanceIds);
      await upsertQueueItemsChunked(tx, toUpsert, now);
    });
  }

  return result;
}

/**
 * Lists pending voucher benefits in the Order Queue.
 * Automatically synchronizes with the database so positions are persisted and up to date.
 */
export async function listOrderingQueue(
  ctx: Ctx,
  filter?: QueueFilter,
): Promise<QueueItemView[]> {
  const all = await syncGlobalOrderingQueue(ctx);

  if (!filter || (!filter.cardId && !filter.portalAccountId && !filter.category)) {
    return all;
  }

  return all.filter((i) => {
    if (filter.cardId && i.cardId !== filter.cardId) return false;
    if (filter.portalAccountId) {
      const matches =
        i.portalAccountId === filter.portalAccountId ||
        i.portalAccounts.some((a) => a.id === filter.portalAccountId);
      if (!matches) return false;
    }
    if (filter.category) {
      if ((i.benefitType || '').toLowerCase() !== filter.category.toLowerCase()) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Populates and sorts the Order Queue dynamically with an explicit strategy.
 *
 * Strategies:
 * - 'nearest_expiring' (Default): order_deadline ASC, then cash_value DESC
 * - 'highest_value': cash_value DESC, then order_deadline ASC
 */
export async function populateAndSortQueue(
  ctx: Ctx,
  strategy: QueueSortStrategy = 'nearest_expiring',
  filter?: QueueFilter,
): Promise<QueueItemView[]> {
  // Always sort the full global queue so global positions 1..N remain contiguous and valid
  const all = await listOrderingQueue(ctx);
  if (all.length === 0) return [];

  all.sort((a, b) => {
    if (strategy === 'nearest_expiring') {
      if (a.orderDeadline !== b.orderDeadline) {
        return a.orderDeadline.localeCompare(b.orderDeadline);
      }
      if (a.cashValue !== b.cashValue) {
        return b.cashValue - a.cashValue;
      }
    } else {
      if (a.cashValue !== b.cashValue) {
        return b.cashValue - a.cashValue;
      }
      if (a.orderDeadline !== b.orderDeadline) {
        return a.orderDeadline.localeCompare(b.orderDeadline);
      }
    }
    return a.instanceId.localeCompare(b.instanceId);
  });

  const now = new Date();
  const upsertRows = all.map((item, idx) => {
    const newPos = idx + 1;
    item.position = newPos;
    return {
      workspaceId: ctx.workspaceId,
      instanceId: item.instanceId,
      position: newPos,
      enabled: item.enabled,
      chosenOptionId: item.chosenOptionId,
      portalAccountId: item.chosenPortalAccountId ?? null,
      updatedAt: now,
    };
  });

  await ctx.db.transaction(async (tx) => {
    await upsertQueueItemsChunked(tx, upsertRows, now);
  });

  if (!filter || (!filter.cardId && !filter.portalAccountId && !filter.category)) {
    return all;
  }

  return all.filter((i) => {
    if (filter.cardId && i.cardId !== filter.cardId) return false;
    if (filter.portalAccountId) {
      const matches =
        i.portalAccountId === filter.portalAccountId ||
        i.portalAccounts.some((a) => a.id === filter.portalAccountId);
      if (!matches) return false;
    }
    if (filter.category) {
      if ((i.benefitType || '').toLowerCase() !== filter.category.toLowerCase()) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Updates an item in the Order Queue (enable/disable, choose option, or update position).
 */
export async function updateQueueItem(
  ctx: Ctx,
  input: {
    instanceId: string;
    enabled?: boolean;
    chosenOptionId?: string | null;
    portalAccountId?: string | null;
    position?: number;
  },
): Promise<void> {
  if (input.portalAccountId) {
    const [acc] = await ctx.db
      .select({ id: schema.portalAccounts.id })
      .from(schema.portalAccounts)
      .where(
        and(
          eq(schema.portalAccounts.workspaceId, ctx.workspaceId),
          eq(schema.portalAccounts.id, input.portalAccountId),
        ),
      );
    if (!acc) {
      throw new NotFoundError(`Portal account not found or not in workspace.`);
    }
  }

  let defaultOptionId: string | null = input.chosenOptionId ?? null;
  if (input.chosenOptionId === undefined) {
    const [inst] = await ctx.db
      .select({ chosenOptionId: schema.benefitInstances.chosenOptionId })
      .from(schema.benefitInstances)
      .where(
        and(
          eq(schema.benefitInstances.workspaceId, ctx.workspaceId),
          eq(schema.benefitInstances.id, input.instanceId),
        ),
      );
    if (inst?.chosenOptionId) {
      defaultOptionId = inst.chosenOptionId;
    }
  }

  await ctx.db
    .insert(schema.orderingQueueItems)
    .values({
      workspaceId: ctx.workspaceId,
      instanceId: input.instanceId,
      position: input.position ?? 0,
      enabled: input.enabled ?? true,
      chosenOptionId: defaultOptionId,
      portalAccountId: input.portalAccountId ?? null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [schema.orderingQueueItems.workspaceId, schema.orderingQueueItems.instanceId],
      set: {
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.chosenOptionId !== undefined ? { chosenOptionId: input.chosenOptionId } : {}),
        ...(input.portalAccountId !== undefined ? { portalAccountId: input.portalAccountId } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
        updatedAt: new Date(),
      },
    });

  // Also sync chosenOptionId to benefit_instances so instance record stays consistent
  if (input.chosenOptionId !== undefined) {
    await ctx.db
      .update(schema.benefitInstances)
      .set({ chosenOptionId: input.chosenOptionId, updatedAt: new Date() })
      .where(
        and(
          eq(schema.benefitInstances.workspaceId, ctx.workspaceId),
          eq(schema.benefitInstances.id, input.instanceId),
        ),
      );
  }
}

/**
 * Reorders a list of instance IDs in explicit order.
 */
export async function reorderQueue(
  ctx: Ctx,
  orderedInstanceIds: string[],
): Promise<void> {
  if (orderedInstanceIds.length === 0) return;

  const uniqueIds = Array.from(new Set(orderedInstanceIds));
  const instRows = await ctx.db
    .select({
      id: schema.benefitInstances.id,
      chosenOptionId: schema.benefitInstances.chosenOptionId,
    })
    .from(schema.benefitInstances)
    .where(
      and(
        eq(schema.benefitInstances.workspaceId, ctx.workspaceId),
        inArray(schema.benefitInstances.id, uniqueIds),
      ),
    );
  const optionByInst = new Map(instRows.map((r) => [r.id, r.chosenOptionId]));
  const now = new Date();

  const values = orderedInstanceIds.map((instId, idx) => ({
    workspaceId: ctx.workspaceId,
    instanceId: instId,
    position: idx + 1,
    enabled: true,
    chosenOptionId: optionByInst.get(instId) ?? null,
    portalAccountId: null,
    updatedAt: now,
  }));

  await ctx.db.transaction(async (tx) => {
    await upsertQueueItemsChunked(tx, values, now);
  });
}

/**
 * Moves an item up or down in the Order Queue.
 */
export async function moveQueueItem(
  ctx: Ctx,
  instanceId: string,
  direction: 'up' | 'down',
  currentInstanceIds?: string[],
): Promise<QueueItemView[]> {
  const ids = currentInstanceIds ?? (await listOrderingQueue(ctx)).map((i) => i.instanceId);
  const index = ids.indexOf(instanceId);
  if (index === -1) return listOrderingQueue(ctx);

  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= ids.length) return listOrderingQueue(ctx);

  const nextIds = [...ids];
  const temp = nextIds[index];
  nextIds[index] = nextIds[targetIndex];
  nextIds[targetIndex] = temp;

  await reorderQueue(ctx, nextIds);
  return listOrderingQueue(ctx);
}

/**
 * Moves an item directly to the top (Position #1) in the Global Order Queue.
 */
export async function moveQueueItemToTop(
  ctx: Ctx,
  instanceId: string,
): Promise<QueueItemView[]> {
  const all = await listOrderingQueue(ctx);
  const target = all.find((i) => i.instanceId === instanceId);
  if (!target || target.position === 1) return all;

  const others = all.filter((i) => i.instanceId !== instanceId);
  const reordered = [target, ...others];
  await reorderQueue(
    ctx,
    reordered.map((i) => i.instanceId),
  );
  return listOrderingQueue(ctx);
}
