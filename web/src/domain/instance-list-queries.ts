import { and, count, eq, ilike, inArray, isNull, ne, not, or, sql, type SQL } from 'drizzle-orm';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { benefitInstances, cardTables, catalogTables, portalAccounts } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { benefitOptionLabel } from './benefit-label';
import { parse } from './workspace-errors';
import {
  addDaysIso,
  filterSchema,
  periodClause,
  query,
  uuid,
  type AttentionBucket,
  type AttentionBucketCounts,
  type BenefitFilterOption,
  type CategoryFilterOption,
  type InstanceListItem,
  type InstanceListPage,
  type ListInstancesInput,
  type MerchantFilterOption,
} from './instance-query-shared';

const { cardBenefitOverrides, cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefitOptions } = catalogTables;

/** Escape LIKE wildcards so user search text is matched literally. */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * SQL expression matching `InstanceListItem.benefitProvider` (merchant) resolution:
 * override -> chosen option (when pick-one option is set) -> catalog version.
 */
function sqlEffectiveMerchantExpr(): SQL {
  return sql`case
    when ${benefitInstances.overrideId} is not null then ${cardBenefitOverrides.benefitProvider}
    when ${benefitOptions.offerName} is not null then ${benefitOptions.provider}
    else ${benefitCatalogVersions.benefitProvider}
  end`;
}

/**
 * SQL predicate reproducing `resolveOfferKind(...) === 'discount'` so `offerFilter`
 * and paginated `count(*)` queries match `InstanceListItem.offerKind` exactly.
 */
function sqlOfferIsDiscountExpr(): SQL {
  const effType = sql`coalesce(${cardBenefitOverrides.benefitType}, ${benefitCatalogVersions.benefitType}, '')`;
  const effProvider = sql`coalesce(case when ${benefitInstances.overrideId} is null then ${benefitOptions.provider} end, ${cardBenefitOverrides.benefitProvider}, ${benefitCatalogVersions.benefitProvider}, '')`;
  const effName = sql`coalesce(case when ${benefitInstances.overrideId} is null then ${benefitOptions.offerName} end, ${cardBenefitOverrides.exactBenefit}, ${benefitCatalogVersions.exactBenefit}, '')`;
  const hay = sql`lower(${effProvider} || ' ' || ${effName} || ' ' || ${effType})`;
  const stored = sql`case when ${benefitInstances.overrideId} is not null then ${cardBenefitOverrides.offerKind} else ${benefitCatalogVersions.offerKind} end`;
  const isCab = sql`(strpos(${hay}, 'cab') > 0 or strpos(${hay}, 'uber') > 0 or strpos(${hay}, 'ola') > 0)`;
  const isGolf = sql`strpos(${hay}, 'golf') > 0`;
  const isInferredDiscount = sql`(
    strpos(${hay}, 'bookmyshow') > 0
    or strpos(${hay}, 'makemytrip') > 0
    or strpos(${hay}, 'mmt') > 0
    or strpos(${hay}, 'taxspanner') > 0
    or strpos(${hay}, 'tax spanner') > 0
    or ${hay} ~ '\\y[0-9]+%\\s*instant\\s*discount\\y'
    or ${hay} ~ '\\yflat\\s+rs\\.?\\s*[0-9]+[^a-z]{0,12}discount\\y'
  )`;

  return sql`(not ${isCab} and (${isGolf} or ${stored} = 'discount' or (${stored} is null and ${isInferredDiscount})))`;
}

function buildFilteredCountQueryJoins<T extends PgSelect>(qb: T, workspaceId: string) {
  return qb
    .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, workspaceId)))
    .innerJoin(cardHolders, and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, workspaceId)))
    .innerJoin(bankCardTypes, eq(bankCardTypes.id, benefitInstances.bankCardTypeId))
    .leftJoin(
      portalAccounts,
      and(eq(portalAccounts.id, benefitInstances.portalAccountId), eq(portalAccounts.workspaceId, workspaceId)),
    )
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(benefitOptions, eq(benefitOptions.id, benefitInstances.chosenOptionId))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, workspaceId),
      ),
    );
}

async function countFilteredInstances(ctx: Ctx, where: SQL | undefined): Promise<number> {
  const [row] = await buildFilteredCountQueryJoins(
    ctx.db.select({ n: count() }).from(benefitInstances).$dynamic(),
    ctx.workspaceId,
  ).where(and(eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false), where));
  return Number(row?.n ?? 0);
}

function attentionConditions(todayStr: string) {
  const plus14 = addDaysIso(todayStr, 14);
  const minus7 = addDaysIso(todayStr, -7);

  // Strict mutually exclusive predicates (each row matches at most one bucket).
  const orderNow = and(
    eq(benefitInstances.orderStatus, 'Not Ordered'),
    sql`${benefitInstances.periodStart} <= ${todayStr}`,
    sql`${benefitInstances.periodEnd} >= ${todayStr}`,
  )!;
  const expiringSoon = and(
    eq(benefitInstances.orderStatus, 'Coupon Received'),
    isNull(benefitInstances.soldFor),
    sql`${benefitInstances.expiryDate} is not null and ${benefitInstances.expiryDate} >= ${todayStr} and ${benefitInstances.expiryDate} <= ${plus14}`,
  )!;
  const awaitingCoupon = and(
    eq(benefitInstances.orderStatus, 'Ordered but Coupon not received'),
    sql`${benefitInstances.orderDate} is not null and ${benefitInstances.orderDate} <= ${minus7}`,
  )!;
  const lapsed = and(
    eq(benefitInstances.orderStatus, 'Not Ordered'),
    sql`${benefitInstances.periodEnd} < ${todayStr}`,
  )!;

  return { orderNow, expiringSoon, awaitingCoupon, lapsed };
}

function attentionBucketClause(bucket: AttentionBucket, todayStr: string): SQL {
  const c = attentionConditions(todayStr);
  switch (bucket) {
    case 'order_now':
      return c.orderNow;
    case 'expiring_soon':
      return c.expiringSoon;
    case 'awaiting_coupon':
      return c.awaitingCoupon;
    case 'lapsed':
      return c.lapsed;
    case 'all':
      return or(c.orderNow, c.expiringSoon, c.awaitingCoupon, c.lapsed)!;
  }
}

/** Merge legacy single-value filter input with multi-select array input. */
function mergeFilterValues<T>(single: T | undefined, multi: T[] | undefined): T[] {
  const out: T[] = [];
  if (single !== undefined) out.push(single);
  if (multi) {
    for (const v of multi) out.push(v);
  }
  return out;
}

function buildListWhere(ctx: Ctx, f: z.output<typeof filterSchema>): SQL | undefined {
  const isAll = f.scope === 'all' || (f.searchScope === 'all' && Boolean(f.search));
  const conds: SQL[] = [];
  if (!isAll && f.scope !== 'lifetime' && !f.attentionBucket) {
    conds.push(periodClause(f.view, ctx.today));
  }
  const portalAccountIds = mergeFilterValues(f.portalAccountId, f.portalAccountIds);
  if (portalAccountIds.length === 1) {
    conds.push(eq(benefitInstances.portalAccountId, portalAccountIds[0]));
  } else if (portalAccountIds.length > 1) {
    conds.push(inArray(benefitInstances.portalAccountId, portalAccountIds));
  }
  if (!isAll) {
    const holderIds = mergeFilterValues(f.holderId, f.holderIds);
    if (holderIds.length === 1) {
      conds.push(eq(cards.holderId, holderIds[0]));
    } else if (holderIds.length > 1) {
      conds.push(inArray(cards.holderId, holderIds));
    }

    const cardIds = mergeFilterValues(f.cardId, f.cardIds);
    if (cardIds.length === 1) {
      conds.push(eq(benefitInstances.cardId, cardIds[0]));
    } else if (cardIds.length > 1) {
      conds.push(inArray(benefitInstances.cardId, cardIds));
    }

    if (f.benefitId) {
      conds.push(
        or(eq(benefitInstances.benefitId, f.benefitId), eq(benefitInstances.overrideId, f.benefitId))!,
      );
    }

    const categories = mergeFilterValues(f.category, f.categories).filter(Boolean);
    if (categories.length === 1) {
      conds.push(
        or(
          ilike(benefitCatalogVersions.benefitType, categories[0]),
          ilike(cardBenefitOverrides.benefitType, categories[0]),
        )!,
      );
    } else if (categories.length > 1) {
      const catConds = categories.map((c) =>
        or(ilike(benefitCatalogVersions.benefitType, c), ilike(cardBenefitOverrides.benefitType, c))!,
      );
      conds.push(or(...catConds)!);
    }

    const merchants = mergeFilterValues(f.merchant, f.merchants).filter(Boolean);
    if (merchants.length === 1) {
      conds.push(sql`lower(trim(coalesce(${sqlEffectiveMerchantExpr()}, ''))) = lower(trim(${merchants[0]}))`);
    } else if (merchants.length > 1) {
      const merchExpr = sql`lower(trim(coalesce(${sqlEffectiveMerchantExpr()}, '')))`;
      conds.push(or(...merchants.map((m) => sql`${merchExpr} = lower(trim(${m}))`))!);
    }

    const statuses = mergeFilterValues(f.status, f.statuses);
    if (f.attentionBucket) {
      conds.push(attentionBucketClause(f.attentionBucket, ctx.today));
    } else if (statuses.length === 1) {
      conds.push(eq(benefitInstances.orderStatus, statuses[0]));
    } else if (statuses.length > 1) {
      conds.push(inArray(benefitInstances.orderStatus, statuses));
    }
    if (!f.attentionBucket) {
      if (f.lapsed === '1') {
        conds.push(
          and(eq(benefitInstances.orderStatus, 'Not Ordered'), sql`${benefitInstances.periodEnd} < ${ctx.today}`)!,
        );
      } else if (f.lapsed === '0') {
        conds.push(
          or(ne(benefitInstances.orderStatus, 'Not Ordered'), sql`${benefitInstances.periodEnd} >= ${ctx.today}`)!,
        );
      }
    }
    const offerFilter = f.offerFilter ?? 'voucher';
    const isDiscount = sqlOfferIsDiscountExpr();
    if (offerFilter === 'voucher') conds.push(not(isDiscount));
    else if (offerFilter === 'discount') conds.push(isDiscount);
  }
  if (f.search) {
    const p = `%${likeEscape(f.search)}%`;
    conds.push(
      or(
        ilike(benefitCatalogVersions.exactBenefit, p),
        ilike(benefitCatalogVersions.benefitProvider, p),
        ilike(benefitCatalogVersions.benefitType, p),
        ilike(benefitOptions.provider, p),
        ilike(benefitOptions.offerName, p),
        ilike(cardBenefitOverrides.exactBenefit, p),
        ilike(cardBenefitOverrides.benefitProvider, p),
        ilike(cardBenefitOverrides.benefitType, p),
        ilike(cards.displayName, p),
        ilike(cards.lastDigits, p),
        ilike(cardHolders.name, p),
        ilike(bankCardTypes.displayName, p),
        ilike(benefitInstances.rupayBookingId, p),
        ilike(benefitInstances.comments, p),
      )!,
    );
  }
  return conds.length ? and(...conds) : undefined;
}

/**
 * Instances for the viewed period set (quarter view => the quarter, its months,
 * its half and its year, matching ensureInstances), joined with benefit, card
 * and holder display data. Sorted by period_end asc, then benefit name. All
 * statuses are returned, including Skipped and Withdrawn, unless `status` filters.
 * A holderId/cardId from another workspace simply matches nothing.
 */
export async function listInstances(ctx: Ctx, input: ListInstancesInput): Promise<InstanceListItem[]> {
  const f = parse(filterSchema, input);
  const where = buildListWhere(ctx, f);
  return query(ctx, where, { limit: f.limit, offset: f.offset });
}

/**
 * Paginated variant of `listInstances` returning total matching count from SQL.
 * Defaults to `limit = 50` (max `200`), `offset = 0`.
 */
export async function listInstancesPage(ctx: Ctx, input: ListInstancesInput): Promise<InstanceListPage> {
  const f = parse(filterSchema, input);
  const limit = f.limit ?? 50;
  const offset = f.offset ?? 0;
  const where = buildListWhere(ctx, f);
  const [items, total] = await Promise.all([
    query(ctx, where, { limit, offset }),
    countFilteredInstances(ctx, where),
  ]);
  return { items, total, limit, offset };
}

/**
 * Computes mutually exclusive "Needs attention" bucket counts for the workspace
 * using `ctx.today` (Asia/Kolkata), excluding discount offers by default so
 * badge numbers match the attention saved views one-to-one.
 */
export async function getAttentionBucketCounts(ctx: Ctx): Promise<AttentionBucketCounts> {
  const c = attentionConditions(ctx.today);
  const isDiscount = sqlOfferIsDiscountExpr();
  const [row] = await ctx.db
    .select({
      order_now: sql<number>`count(*) filter (where ${c.orderNow})::int`,
      expiring_soon: sql<number>`count(*) filter (where ${c.expiringSoon})::int`,
      awaiting_coupon: sql<number>`count(*) filter (where ${c.awaitingCoupon})::int`,
      lapsed: sql<number>`count(*) filter (where ${c.lapsed})::int`,
    })
    .from(benefitInstances)
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(
      benefitOptions,
      eq(benefitOptions.id, benefitInstances.chosenOptionId),
    )
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        not(isDiscount),
      ),
    );

  const counts = {
    order_now: Number(row?.order_now ?? 0),
    expiring_soon: Number(row?.expiring_soon ?? 0),
    awaiting_coupon: Number(row?.awaiting_coupon ?? 0),
    lapsed: Number(row?.lapsed ?? 0),
  };
  return {
    total: counts.order_now + counts.expiring_soon + counts.awaiting_coupon + counts.lapsed,
    ...counts,
  };
}

/**
 * Distinct catalog benefits and card-level adds that appear on workspace instances.
 * Optional holder/card narrow which instances are considered (for filter dropdowns).
 */
const benefitOptsSchema = z.strictObject({
  holderId: uuid.optional(),
  holderIds: z.array(uuid).max(50).optional(),
  cardId: uuid.optional(),
  cardIds: z.array(uuid).max(50).optional(),
});

export async function listBenefitFilterOptions(
  ctx: Ctx,
  input?: { holderId?: string; holderIds?: string[]; cardId?: string; cardIds?: string[] },
): Promise<BenefitFilterOption[]> {
  const f = parse(benefitOptsSchema, input ?? {});
  const holderIds = mergeFilterValues(f.holderId, f.holderIds);
  const cardIds = mergeFilterValues(f.cardId, f.cardIds);

  const conds: SQL[] = [eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false)];
  if (holderIds.length === 1) conds.push(eq(cards.holderId, holderIds[0]));
  else if (holderIds.length > 1) conds.push(inArray(cards.holderId, holderIds));
  if (cardIds.length === 1) conds.push(eq(benefitInstances.cardId, cardIds[0]));
  else if (cardIds.length > 1) conds.push(inArray(benefitInstances.cardId, cardIds));

  const rows = await ctx.db
    .selectDistinct({
      benefitId: benefitInstances.benefitId,
      overrideId: benefitInstances.overrideId,
      vType: benefitCatalogVersions.benefitType,
      vProvider: benefitCatalogVersions.benefitProvider,
      vName: benefitCatalogVersions.exactBenefit,
      oType: cardBenefitOverrides.benefitType,
      oProvider: cardBenefitOverrides.benefitProvider,
      oName: cardBenefitOverrides.exactBenefit,
    })
    .from(benefitInstances)
    .innerJoin(
      cards,
      and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)),
    )
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(and(...conds));

  const byId = new Map<string, BenefitFilterOption>();
  for (const r of rows) {
    const fromOverride = r.overrideId != null;
    const id = (fromOverride ? r.overrideId : r.benefitId) as string | null;
    if (!id || byId.has(id)) continue;
    byId.set(
      id,
      {
        id,
        label: benefitOptionLabel(
          fromOverride ? r.oType : r.vType,
          fromOverride ? r.oProvider : r.vProvider,
          fromOverride ? r.oName : r.vName,
        ),
      },
    );
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

/**
 * Distinct categories (benefitType) that appear on workspace instances.
 * Optional holder/card narrow which instances are considered (for filter dropdowns).
 */
export async function listCategoryFilterOptions(
  ctx: Ctx,
  input?: { holderId?: string; holderIds?: string[]; cardId?: string; cardIds?: string[] },
): Promise<CategoryFilterOption[]> {
  const f = parse(benefitOptsSchema, input ?? {});
  const holderIds = mergeFilterValues(f.holderId, f.holderIds);
  const cardIds = mergeFilterValues(f.cardId, f.cardIds);

  const conds: SQL[] = [eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false)];
  if (cardIds.length === 1) conds.push(eq(benefitInstances.cardId, cardIds[0]));
  else if (cardIds.length > 1) conds.push(inArray(benefitInstances.cardId, cardIds));

  let qb = ctx.db
    .selectDistinct({
      vType: benefitCatalogVersions.benefitType,
      oType: cardBenefitOverrides.benefitType,
    })
    .from(benefitInstances)
    .$dynamic();

  if (holderIds.length > 0) {
    if (holderIds.length === 1) conds.push(eq(cards.holderId, holderIds[0]));
    else conds.push(inArray(cards.holderId, holderIds));
    qb = qb.innerJoin(
      cards,
      and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)),
    );
  }

  const rows = await qb
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(and(...conds));

  const categories = new Set<string>();
  for (const r of rows) {
    const cat = (r.oType ?? r.vType)?.trim();
    if (cat) categories.add(cat);
  }
  return [...categories]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map((c) => ({ id: c, label: c }));
}

/**
 * Distinct merchants (effective benefitProvider) that appear on workspace instances.
 * Optional holder/card narrow which instances are considered (for filter dropdowns).
 */
export async function listMerchantFilterOptions(
  ctx: Ctx,
  input?: { holderId?: string; holderIds?: string[]; cardId?: string; cardIds?: string[] },
): Promise<MerchantFilterOption[]> {
  const f = parse(benefitOptsSchema, input ?? {});
  const holderIds = mergeFilterValues(f.holderId, f.holderIds);
  const cardIds = mergeFilterValues(f.cardId, f.cardIds);

  const conds: SQL[] = [eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false)];
  if (cardIds.length === 1) conds.push(eq(benefitInstances.cardId, cardIds[0]));
  else if (cardIds.length > 1) conds.push(inArray(benefitInstances.cardId, cardIds));

  let qb = ctx.db
    .selectDistinct({
      overrideId: benefitInstances.overrideId,
      vProvider: benefitCatalogVersions.benefitProvider,
      oProvider: cardBenefitOverrides.benefitProvider,
      cProvider: benefitOptions.provider,
      cName: benefitOptions.offerName,
    })
    .from(benefitInstances)
    .$dynamic();

  if (holderIds.length > 0) {
    if (holderIds.length === 1) conds.push(eq(cards.holderId, holderIds[0]));
    else conds.push(inArray(cards.holderId, holderIds));
    qb = qb.innerJoin(
      cards,
      and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)),
    );
  }

  const rows = await qb
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(benefitOptions, eq(benefitOptions.id, benefitInstances.chosenOptionId))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(and(...conds));

  const byKey = new Map<string, string>();
  for (const r of rows) {
    const fromOverride = r.overrideId != null;
    const chosen = !fromOverride && r.cName != null;
    const merchant = (chosen ? r.cProvider : fromOverride ? r.oProvider : r.vProvider)?.trim();
    if (!merchant) continue;
    const key = merchant.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, merchant);
  }
  return [...byKey.values()]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map((m) => ({ id: m, label: m }));
}
