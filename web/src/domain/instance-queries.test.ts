import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import {
  benefitInstances,
  cardTables,
  catalogTables,
  portalAccounts,
  workspaces,
} from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { ValidationError } from './workspace-data';
import {
  getDashboardExpiringSoon,
  getDashboardLifetime,
  getAttentionBucketCounts,
  getDashboardPeriodSummary,
  getDashboardRedeemedValues,
  getDashboardSummary,
  listBenefitFilterOptions,
  listCategoryFilterOptions,
  listInstanceFilterOptions,
  listInstances,
  listInstancesPage,
  listMerchantFilterOptions,
} from './instance-queries';

const { benefitValueOverrides, cardBenefitOverrides, cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;

let db: Ctx['db'];
let close: () => Promise<void>;
let A: Ctx;
let B: Ctx;
let typeId: string;
let alpha: { benefitId: string; versionId: string };
let beta: { benefitId: string; versionId: string };
let holderA1: string, holderA2: string, holderB: string;
let cardA1: string, cardA2: string, cardB: string;
let overrideId: string;
let n = 0;

const Q3 = { kind: 'quarter', year: 2026, quarter: 3 } as const;

async function mkVersion(name: string, value: string | null, frequency = 'Quarterly') {
  const [b] = await db.insert(benefits).values({ bankCardTypeId: typeId }).returning();
  const [v] = await db.insert(benefitCatalogVersions).values({
    benefitId: b.id, benefitType: 'Voucher', benefitProvider: `${name}-prov`, exactBenefit: name,
    frequency, defaultCashValue: value, effectiveFrom: '2026-01-01',
  }).returning();
  return { benefitId: b.id, versionId: v.id };
}

type Ins = {
  ws: Ctx; card: string; ben: { benefitId: string; versionId: string };
  start: string; end: string; label: string; status?: string;
  cash?: string | null; sold?: string | null; expiry?: string | null; code?: string | null;
  bookingId?: string | null;
};
async function mk(i: Ins) {
  n += 1;
  const [r] = await db.insert(benefitInstances).values({
    workspaceId: i.ws.workspaceId, cardId: i.card, bankCardTypeId: typeId,
    benefitId: i.ben.benefitId, generatedFromVersion: i.ben.versionId,
    periodStart: i.start, periodEnd: i.end, periodLabel: i.label, orderDeadline: i.end,
    orderStatus: i.status ?? 'Not Ordered', cashValue: i.cash ?? null, soldFor: i.sold ?? null,
    expiryDate: i.expiry ?? null, codeEncrypted: i.code ?? null, instanceNumber: n,
    rupayBookingId: i.bookingId ?? null,
  }).returning();
  return r.id;
}

const q3 = { start: '2026-07-01', end: '2026-09-30', label: '2026-Q3' };
const h2 = { start: '2026-07-01', end: '2026-12-31', label: '2026-H2' };
const yr = { start: '2026-01-01', end: '2026-12-31', label: '2026' };
const q2 = { start: '2026-04-01', end: '2026-06-30', label: '2026-Q2' };

let idQ3Alpha: string, idQ3Beta: string, idH2: string, idYear: string, idQ2: string;
let idSkipped: string, idWithdrawn: string, idOverride: string, idB: string;
let idExpiring: string, idSold: string, idRedeemed: string, idExpired: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'A' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'B' }).returning();
  const mkCtx = (w: string): Ctx => ({ userId: randomUUID(), workspaceId: w, role: 'admin', db, today: '2026-07-10' });
  A = mkCtx(wa.id); B = mkCtx(wb.id);
  const [t] = await db.insert(bankCardTypes).values({ displayName: 'PNB Select' }).returning();
  typeId = t.id;
  alpha = await mkVersion('Alpha Spa', '500.00');
  beta = await mkVersion('Beta Movie', '200.00');
  const annual = await mkVersion('Gaana Annual', null, 'Annual');
  const half = await mkVersion('Half Gym', '1000.00', '6 months');

  const mkHolder = async (w: string, name: string) =>
    (await db.insert(cardHolders).values({ workspaceId: w, name }).returning())[0].id;
  holderA1 = await mkHolder(wa.id, 'Asha');
  holderA2 = await mkHolder(wa.id, 'Bhavin');
  holderB = await mkHolder(wb.id, 'Zed');
  const mkCard = async (w: string, h: string, name: string, last: string) =>
    (await db.insert(cards).values({
      workspaceId: w, holderId: h, bankCardTypeId: typeId, displayName: name,
      lastDigits: last, trackingFrom: '2026-01-01',
    }).returning())[0].id;
  cardA1 = await mkCard(wa.id, holderA1, 'PNB 7825', '7825');
  cardA2 = await mkCard(wa.id, holderA2, 'PNB 1111', '1111');
  cardB = await mkCard(wb.id, holderB, 'PNB 9999', '9999');

  // Workspace A, viewed (Q3 2026) set. Inserted out of order on purpose.
  idYear = await mk({ ws: A, card: cardA1, ben: annual, ...yr });
  idH2 = await mk({ ws: A, card: cardA1, ben: half, ...h2 });
  idQ3Beta = await mk({ ws: A, card: cardA1, ben: beta, ...q3, bookingId: 'RUPAY-BOOK-1234' });
  idQ3Alpha = await mk({ ws: A, card: cardA1, ben: alpha, ...q3, code: 'ENCRYPTED-BLOB-XYZ' });
  idQ2 = await mk({ ws: A, card: cardA1, ben: alpha, ...q2 }); // outside the view, lapsed
  idSkipped = await mk({ ws: A, card: cardA2, ben: alpha, ...q3, status: 'Skipped' });
  idWithdrawn = await mk({ ws: A, card: cardA2, ben: beta, ...q3, status: 'Withdrawn' });
  idRedeemed = await mk({ ws: A, card: cardA2, ben: half, ...h2, status: 'Coupon Redeemed', cash: '450.00' });
  await mk({ ws: A, card: cardA2, ben: beta, ...h2, status: 'Ordered but Coupon not received' });
  idExpiring = await mk({ ws: A, card: cardA1, ben: beta, ...yr, status: 'Coupon Received', expiry: '2026-08-01' });
  idSold = await mk({ ws: A, card: cardA1, ben: alpha, ...yr, status: 'Coupon Received', expiry: '2026-07-20', sold: '300.00' });
  await mk({ ws: A, card: cardA1, ben: alpha, ...yr, status: 'Coupon Received', expiry: '2026-09-15' }); // beyond 30d
  idExpired = await mk({ ws: A, card: cardA1, ben: alpha, ...yr, status: 'Coupon Received', expiry: '2026-07-01' }); // already expired

  // Override-sourced instance (card-level add).
  const [o] = await db.insert(cardBenefitOverrides).values({
    workspaceId: wa.id, cardId: cardA1, bankCardTypeId: typeId, kind: 'add', benefitType: 'Extra',
    benefitProvider: 'Zomato', exactBenefit: 'Aardvark Dinner', frequency: 'Quarterly',
    instanceCount: 1, defaultCashValue: '100.00',
  }).returning();
  overrideId = o.id;
  n += 1;
  idOverride = (await db.insert(benefitInstances).values({
    workspaceId: wa.id, cardId: cardA1, bankCardTypeId: typeId, overrideId,
    periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end,
    instanceNumber: n,
  }).returning())[0].id;

  // Workspace B has instances in the very same period.
  idB = await mk({ ws: B, card: cardB, ben: alpha, ...q3, code: 'B-SECRET-BLOB' });
  await mk({ ws: B, card: cardB, ben: beta, ...yr, status: 'Coupon Received', expiry: '2026-07-15' });
});
afterAll(() => close());

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('listInstances', () => {
  it('returns only the viewed period set and joins display fields', async () => {
    const rows = await listInstances(A, { view: Q3 });
    expect(ids(rows)).not.toContain(idQ2);
    expect(ids(rows)).toContain(idQ3Alpha);
    expect(ids(rows)).toContain(idH2);
    expect(ids(rows)).toContain(idYear);
    const r = rows.find((x) => x.id === idQ3Alpha)!;
    expect(r).toMatchObject({
      benefitName: 'Alpha Spa', benefitProvider: 'Alpha Spa-prov', benefitType: 'Voucher',
      frequency: 'Quarterly', source: 'catalog', periodLabel: '2026-Q3',
      periodStart: '2026-07-01', periodEnd: '2026-09-30',
      cardName: 'PNB 7825', cardLastDigits: '7825', cardTypeName: 'PNB Select',
      holderName: 'Asha', defaultCashValue: 500, cashValue: null, value: 500, status: 'Not Ordered',
    });
  });

  it('a different view excludes the Q3-only rows and includes Q2', async () => {
    const rows = await listInstances(A, { view: { kind: 'quarter', year: 2026, quarter: 2 } });
    expect(ids(rows)).toContain(idQ2);
    expect(ids(rows)).toContain(idYear);
    expect(ids(rows)).not.toContain(idQ3Alpha);
  });

  it('scope lifetime lists across all periods with status and lapsed filters', async () => {
    const later: Ctx = { ...A, today: '2026-10-05' };
    const q3Only = await listInstances(later, { view: Q3 });
    expect(ids(q3Only)).not.toContain(idQ2);
    const allRedeemed = await listInstances(later, { view: Q3, scope: 'lifetime', status: 'Coupon Redeemed' });
    expect(ids(allRedeemed)).toContain(idRedeemed);
    const missed = await listInstances(later, {
      view: Q3,
      scope: 'lifetime',
      status: 'Not Ordered',
      lapsed: '1',
    });
    expect(ids(missed)).toContain(idQ2);
    expect(ids(missed)).toContain(idQ3Alpha);
  });

  it('sorts by period_end asc, then benefit name; includes Skipped and Withdrawn', async () => {
    const rows = await listInstances(A, { view: Q3, cardId: cardA1 });
    const keys = rows.map((r) => [r.periodEnd, r.benefitName.toLowerCase()]);
    const sorted = [...keys].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    expect(keys).toEqual(sorted);
    const all = await listInstances(A, { view: Q3 });
    expect(all.find((r) => r.id === idSkipped)!.status).toBe('Skipped');
    expect(all.find((r) => r.id === idWithdrawn)!.status).toBe('Withdrawn');
    // Q3 end rows precede H2 end, which precede year end.
    expect(all[0].periodEnd).toBe('2026-09-30');
    expect(all[all.length - 1].periodEnd).toBe('2026-12-31');
  });

  it('override-sourced rows use override terms', async () => {
    const r = (await listInstances(A, { view: Q3 })).find((x) => x.id === idOverride)!;
    expect(r).toMatchObject({
      source: 'override', benefitName: 'Aardvark Dinner', benefitProvider: 'Zomato',
      frequency: 'Quarterly', defaultCashValue: 100, value: 100,
    });
  });

  it('instance cash_value overrides the default in value; null default counts as 0', async () => {
    const rows = await listInstances(A, { view: Q3 });
    expect(rows.find((x) => x.id === idRedeemed)).toMatchObject({ cashValue: 450, defaultCashValue: 1000, value: 450 });
    expect(rows.find((x) => x.id === idYear)).toMatchObject({ defaultCashValue: null, value: 0 });
  });

  it('filters by catalog benefit id and card override id', async () => {
    const alphaRows = await listInstances(A, { view: Q3, benefitId: alpha.benefitId });
    expect(alphaRows.length).toBeGreaterThan(0);
    expect(alphaRows.every((r) => r.benefitName === 'Alpha Spa' || r.benefitProvider === 'Alpha Spa-prov')).toBe(
      true,
    );
    expect(ids(alphaRows)).not.toContain(idQ3Beta);

    const ov = await listInstances(A, { view: Q3, benefitId: overrideId });
    expect(ids(ov)).toEqual([idOverride]);

    expect(await listInstances(A, { view: Q3, benefitId: randomUUID() })).toEqual([]);
  });

  it('filters by category (benefitType)', async () => {
    const extraRows = await listInstances(A, { view: Q3, category: 'Extra' });
    expect(ids(extraRows)).toEqual([idOverride]);

    const voucherRows = await listInstances(A, { view: Q3, category: 'Voucher' });
    expect(voucherRows.length).toBeGreaterThan(0);
    expect(ids(voucherRows)).not.toContain(idOverride);
    expect(voucherRows.every((r) => r.benefitType === 'Voucher')).toBe(true);

    expect(await listInstances(A, { view: Q3, category: 'Nonexistent' })).toEqual([]);
  });

  it('lists distinct category filter options', async () => {
    const opts = await listCategoryFilterOptions(A);
    expect(opts).toEqual([
      { id: 'Extra', label: 'Extra' },
      { id: 'Voucher', label: 'Voucher' },
    ]);

    // Narrowing by card
    const card2Opts = await listCategoryFilterOptions(A, { cardId: cardA2 });
    expect(card2Opts).toEqual([{ id: 'Voucher', label: 'Voucher' }]);
  });

  it('filters by merchant (effective benefitProvider) case-insensitively', async () => {
    const zomatoRows = await listInstances(A, { view: Q3, merchant: 'zomato' });
    expect(ids(zomatoRows)).toEqual([idOverride]);

    const alphaRows = await listInstances(A, { view: Q3, merchant: 'Alpha Spa-prov' });
    expect(alphaRows.length).toBeGreaterThan(0);
    expect(alphaRows.every((r) => r.benefitProvider === 'Alpha Spa-prov')).toBe(true);
    expect(ids(alphaRows)).not.toContain(idQ3Beta);

    expect(await listInstances(A, { view: Q3, merchant: 'Nonexistent' })).toEqual([]);
  });

  it('lists distinct merchant filter options', async () => {
    const opts = await listMerchantFilterOptions(A);
    expect(opts.map((o) => o.id)).toContain('Alpha Spa-prov');
    expect(opts.map((o) => o.id)).toContain('Zomato');

    // Narrowing by card excludes override on cardA1
    const card2Opts = await listMerchantFilterOptions(A, { cardId: cardA2 });
    expect(card2Opts.map((o) => o.id)).not.toContain('Zomato');
    expect(card2Opts.map((o) => o.id)).toContain('Alpha Spa-prov');
  });

  it('supports multi-select array filters for holders, cards, statuses, categories, and merchants', async () => {
    const byHolders = await listInstances(A, { view: Q3, holderIds: [holderA1, holderA2] });
    expect(byHolders.some((r) => r.holderId === holderA1)).toBe(true);
    expect(byHolders.some((r) => r.holderId === holderA2)).toBe(true);

    const byStatuses = await listInstances(A, { view: Q3, statuses: ['Skipped', 'Withdrawn'] });
    expect(ids(byStatuses).sort()).toEqual([idSkipped, idWithdrawn].sort());

    const byMerchants = await listInstances(A, { view: Q3, merchants: ['zomato', 'Beta Movie-prov'] });
    expect(ids(byMerchants)).toContain(idOverride);
    expect(ids(byMerchants)).toContain(idQ3Beta);
    expect(ids(byMerchants)).not.toContain(idQ3Alpha);

    const byCategories = await listInstances(A, { view: Q3, categories: ['Extra', 'Voucher'] });
    expect(ids(byCategories)).toContain(idOverride);
    expect(ids(byCategories)).toContain(idQ3Alpha);
  });

  it('filters by holder, card, status and search', async () => {
    const h = await listInstances(A, { view: Q3, holderId: holderA2 });
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((r) => r.holderId === holderA2)).toBe(true);

    const c = await listInstances(A, { view: Q3, cardId: cardA2 });
    expect(c.every((r) => r.cardId === cardA2)).toBe(true);

    const s = await listInstances(A, { view: Q3, status: 'Skipped' });
    expect(ids(s)).toEqual([idSkipped]);

    const srch = await listInstances(A, { view: Q3, search: 'aardvark' });
    expect(ids(srch)).toEqual([idOverride]);
    const byHolder = await listInstances(A, { view: Q3, search: 'bhav' });
    expect(byHolder.every((r) => r.holderName === 'Bhavin')).toBe(true);
    expect(byHolder.length).toBeGreaterThan(0);
    const byBooking = await listInstances(A, { view: Q3, search: 'BOOK-1234' });
    expect(ids(byBooking)).toEqual([idQ3Beta]);

    // LIKE wildcards are literal.
    expect(await listInstances(A, { view: Q3, search: '%' })).toEqual([]);
  });

  it('combined filters AND together', async () => {
    const r = await listInstances(A, { view: Q3, holderId: holderA1, status: 'Not Ordered', search: 'beta' });
    expect(ids(r)).toEqual([idQ3Beta]);
    const byBenefit = await listInstances(A, {
      view: Q3,
      holderId: holderA1,
      benefitId: beta.benefitId,
      status: 'Not Ordered',
    });
    expect(ids(byBenefit)).toEqual([idQ3Beta]);
  });

  it('searches with scope="all" across all periods and ignores active filter constraints', async () => {
    // Current period (Q3) search for "Alpha" only matches instances in Q3 (idQ3Alpha and idSkipped), not idQ2 (in Q2).
    const q3Search = await listInstances(A, { view: Q3, search: 'Alpha' });
    expect(ids(q3Search)).toContain(idQ3Alpha);
    expect(ids(q3Search)).toContain(idSkipped);
    expect(ids(q3Search)).not.toContain(idQ2);

    // Searching across everything (scope='all') returns matches from all periods (including Q2).
    const allSearch = await listInstances(A, { view: Q3, scope: 'all', search: 'Alpha' });
    expect(ids(allSearch)).toContain(idQ2);
    expect(ids(allSearch)).toContain(idQ3Alpha);
    expect(ids(allSearch)).toContain(idSkipped);

    // scope='all' also bypasses active holder and status filter constraints.
    const constrainedSearch = await listInstances(A, {
      view: Q3,
      scope: 'all',
      holderId: holderA1,
      status: 'Not Ordered',
      search: 'Alpha',
    });
    // Even though holderA1 and Not Ordered were specified, scope='all' ignores them:
    expect(ids(constrainedSearch)).toContain(idQ2);
    expect(ids(constrainedSearch)).toContain(idQ3Alpha);
    expect(ids(constrainedSearch)).toContain(idSkipped); // holderA2 and status Skipped

    // Also works with searchScope='all' parameter with a search term (searches across periods and filters)
    const searchScopeAll = await listInstances(A, {
      view: Q3,
      searchScope: 'all',
      holderId: holderA1,
      status: 'Not Ordered',
      search: 'Alpha',
    });
    expect(ids(searchScopeAll)).toContain(idQ2);
    expect(ids(searchScopeAll)).toContain(idQ3Alpha);
    expect(ids(searchScopeAll)).toContain(idSkipped);

    // searchScope='all' WITHOUT a search term does NOT bypass period and filters (has no effect)
    const searchScopeNoSearch = await listInstances(A, { view: Q3, searchScope: 'all' });
    const defaultQ3 = await listInstances(A, { view: Q3 });
    expect(ids(searchScopeNoSearch)).toEqual(ids(defaultQ3));
    expect(ids(searchScopeNoSearch)).not.toContain(idQ2);

    const searchScopeNoSearchFiltered = await listInstances(A, {
      view: Q3,
      searchScope: 'all',
      holderId: holderA1,
      status: 'Not Ordered',
    });
    const defaultQ3Filtered = await listInstances(A, {
      view: Q3,
      holderId: holderA1,
      status: 'Not Ordered',
    });
    expect(ids(searchScopeNoSearchFiltered)).toEqual(ids(defaultQ3Filtered));
    expect(ids(searchScopeNoSearchFiltered)).not.toContain(idSkipped);
    expect(ids(searchScopeNoSearchFiltered)).not.toContain(idQ2);

    // Searching with scope='all' without a search query cleanly returns all instances across periods
    const allNoSearch = await listInstances(A, { view: Q3, scope: 'all' });
    expect(allNoSearch.length).toBeGreaterThan(q3Search.length);
    expect(ids(allNoSearch)).toContain(idQ2);
    expect(ids(allNoSearch)).toContain(idYear);

    // Workspace isolation is still strictly preserved
    expect(ids(allSearch)).not.toContain(idB);
  });

  it('never leaks codeEncrypted; exposes hasCode only', async () => {
    const rows = await listInstances(A, { view: Q3 });
    expect(JSON.stringify(rows)).not.toContain('ENCRYPTED-BLOB-XYZ');
    expect(rows.every((r) => !('codeEncrypted' in r))).toBe(true);
    expect(rows.find((r) => r.id === idQ3Alpha)!.hasCode).toBe(true);
    expect(rows.find((r) => r.id === idQ3Beta)!.hasCode).toBe(false);
    const sum = await getDashboardSummary(A, Q3);
    expect(JSON.stringify(sum)).not.toContain('ENCRYPTED-BLOB-XYZ');
  });

  it('flags lapsed (Not Ordered, period ended) using ctx.today', async () => {
    const rows = await listInstances(A, { view: Q3 });
    expect(rows.every((r) => !r.lapsed)).toBe(true);
    const later: Ctx = { ...A, today: '2026-10-05' };
    const rows2 = await listInstances(later, { view: Q3 });
    expect(rows2.find((r) => r.id === idQ3Alpha)!.lapsed).toBe(true);
    expect(rows2.find((r) => r.id === idRedeemed)!.lapsed).toBe(false);
  });

  it('flags couponExpired (Coupon Received, unsold, expiryDate < ctx.today) using ctx.today', async () => {
    const rows = await listInstances(A, { view: Q3 });
    expect(rows.find((r) => r.id === idExpired)!.couponExpired).toBe(true);
    expect(rows.find((r) => r.id === idExpiring)!.couponExpired).toBe(false);
    expect(rows.find((r) => r.id === idSold)!.couponExpired).toBe(false);
    expect(rows.find((r) => r.id === idRedeemed)!.couponExpired).toBe(false);

    // Boundary: expiryDate === ctx.today is NOT expired.
    const onExpiryDay = await listInstances({ ...A, today: '2026-07-01' }, { view: Q3 });
    expect(onExpiryDay.find((r) => r.id === idExpired)!.couponExpired).toBe(false);

    // Later date: sold coupon with past expiry stays false; unsold past-expiry turns true.
    const laterRows = await listInstances({ ...A, today: '2026-08-05' }, { view: Q3 });
    expect(laterRows.find((r) => r.id === idSold)!.couponExpired).toBe(false);
    expect(laterRows.find((r) => r.id === idExpiring)!.couponExpired).toBe(true);

    // Null expiry (Coupon Received) and Coupon Redeemed with past expiry are both false.
    const idNullExpiry = await mk({ ws: A, card: cardA1, ben: alpha, ...yr, status: 'Coupon Received', expiry: null });
    const idRedeemedPast = await mk({ ws: A, card: cardA1, ben: alpha, ...yr, status: 'Coupon Redeemed', expiry: '2026-07-01' });
    try {
      const checkRows = await listInstances(A, { view: Q3 });
      expect(checkRows.find((r) => r.id === idNullExpiry)!.couponExpired).toBe(false);
      expect(checkRows.find((r) => r.id === idRedeemedPast)!.couponExpired).toBe(false);
    } finally {
      await db.delete(benefitInstances).where(inArray(benefitInstances.id, [idNullExpiry, idRedeemedPast]));
    }
  });

  it('rejects bad input, including a caller-supplied workspaceId', async () => {
    await expect(listInstances(A, { view: Q3, workspaceId: B.workspaceId } as never)).rejects.toThrow(ValidationError);
    await expect(listInstances(A, { view: Q3, holderId: 'nope' })).rejects.toThrow(ValidationError);
    await expect(listInstances(A, { view: { kind: 'quarter', year: 2026, quarter: 5 } as never })).rejects.toThrow(ValidationError);
    await expect(listInstances(A, { view: Q3, status: 'Bogus' as never })).rejects.toThrow(ValidationError);
    await expect(listInstances(A, { view: Q3, benefitId: 'nope' })).rejects.toThrow(ValidationError);
  });
});

describe('workspace isolation', () => {
  it("B's instances never appear in A's reads, and vice versa", async () => {
    const a = await listInstances(A, { view: Q3 });
    expect(ids(a)).not.toContain(idB);
    expect(a.every((r) => r.holderName !== 'Zed')).toBe(true);
    const b = await listInstances(B, { view: Q3 });
    expect(ids(b)).toContain(idB);
    expect(ids(b)).not.toContain(idQ3Alpha);
    expect(JSON.stringify(b)).not.toContain('B-SECRET-BLOB');
  });

  it('forged holderId / cardId from the other workspace returns nothing', async () => {
    expect(await listInstances(A, { view: Q3, holderId: holderB })).toEqual([]);
    expect(await listInstances(A, { view: Q3, cardId: cardB })).toEqual([]);
    expect(await listInstances(A, { view: Q3, holderId: holderB, cardId: cardB })).toEqual([]);
    expect(await listInstances(B, { view: Q3, holderId: holderA1 })).toEqual([]);
    expect(await listInstances(B, { view: Q3, cardId: cardA1 })).toEqual([]);
  });

  it('a forged holder id mixed with an own card id does not widen the result', async () => {
    expect(await listInstances(A, { view: Q3, holderId: holderB, cardId: cardA1 })).toEqual([]);
  });

  it('dashboard summary and expiring list are isolated', async () => {
    const sa = await getDashboardSummary(A, Q3);
    expect(sa.perHolder.map((h) => h.holderName)).toEqual(['Asha', 'Bhavin']);
    expect(sa.expiringSoon.every((r) => r.holderName !== 'Zed')).toBe(true);
    const sb = await getDashboardSummary(B, Q3);
    expect(sb.perHolder.map((h) => h.holderName)).toEqual(['Zed']);
    expect(sb.counts['Not Ordered']).toBe(1);
    expect(ids(sb.expiringSoon)).not.toContain(idExpiring);
    expect(sb.expiringSoon).toHaveLength(1);
  });
});

describe('getDashboardSummary', () => {
  it('counts every status over the viewed set, zero-filled', async () => {
    const s = await getDashboardSummary(A, Q3);
    expect(s.counts).toEqual({
      'Not Ordered': 5, // Alpha Q3, Beta Q3, Aardvark, Half Gym H2, Gaana year
      'Ordered but Coupon not received': 1,
      'Coupon Received': 4,
      'Coupon Redeemed': 1,
      Skipped: 1,
      Withdrawn: 1,
    });
  });

  it('computes value totals per the documented definitions', async () => {
    const s = await getDashboardSummary(A, Q3);
    // Active (non Skipped/Withdrawn): NotOrdered 500+200+100+1000+0; Ordered 200;
    // Received: 200 (beta, expiring) + 500 (sold) + 500 + 500 (alpha x2); Redeemed 450 (cash_value).
    expect(s.totalCount).toBe(11);
    expect(s.totalValue).toBe(1800 + 200 + 1700 + 450);
    expect(s.redeemedValue).toBe(450);
    expect(s.orderedValue).toBe(200 + 1700 + 450);
    // outstanding: not-ordered 1800 + ordered 200 + received excluding sold (200+500+500)
    expect(s.outstandingValue).toBe(1800 + 200 + 1200);
    expect(s.actionValues).toEqual({
      needOrder: 1800,
      needOrderCount: 5,
      awaitingCoupon: 200,
      awaitingCouponCount: 1,
      couponToUse: 700,
      couponToUseCount: 2,
    });
    expect(s.expiredCouponCount).toBe(1);
    expect(s.expiredCouponValue).toBe(500);
    // Q2 Alpha lapsed but outside the Q3 viewed set — counts in lifetime only.
    expect(s.missedOrderLifetime).toBe(500);
    expect(s.missedOrderLifetimeCount).toBe(1);
    expect(s.soldValue).toBe(300);
    expect(s.lapsedCount).toBe(0);
    expect(s.perHolder).toEqual([
      { holderId: holderA1, holderName: 'Asha', total: 9, redeemed: 0 },
      { holderId: holderA2, holderName: 'Bhavin', total: 2, redeemed: 1 },
    ]);
  });

  it('lapsed items are reported separately and stay in outstanding', async () => {
    const s = await getDashboardSummary({ ...A, today: '2026-10-05' }, Q3);
    expect(s.lapsedCount).toBe(3);
    expect(s.lapsedValue).toBe(800);
    // Q3 Not Ordered lapsed (500+200+100); H2/year Not Ordered still in period (1000+0).
    expect(s.actionValues.needOrder).toBe(1000);
    expect(s.actionValues.needOrderCount).toBe(2);
    expect(s.missedOrderLifetime).toBe(1300);
    expect(s.missedOrderLifetimeCount).toBe(4);
  });

  it('reports expiredCouponCount/Value and excludes expired coupons from actionValues.couponToUse', async () => {
    // At 2026-07-01, idExpired (expiry 2026-07-01) is not yet expired (expiryDate === today).
    const onExpiry = await getDashboardSummary({ ...A, today: '2026-07-01' }, Q3);
    expect(onExpiry.expiredCouponCount).toBe(0);
    expect(onExpiry.expiredCouponValue).toBe(0);
    expect(onExpiry.actionValues.couponToUse).toBe(1200);
    expect(onExpiry.actionValues.couponToUseCount).toBe(3);

    // At 2026-07-10, idExpired (500) is expired; idExpiring (200) and 2026-09-15 (500) remain to use.
    const current = await getDashboardSummary(A, Q3);
    expect(current.expiredCouponCount).toBe(1);
    expect(current.expiredCouponValue).toBe(500);
    expect(current.actionValues.couponToUse).toBe(700);
    expect(current.actionValues.couponToUseCount).toBe(2);

    // At 2026-08-05, idExpiring (200) also expires; idSold (2026-07-20, sold) stays excluded from both.
    const later = await getDashboardSummary({ ...A, today: '2026-08-05' }, Q3);
    expect(later.expiredCouponCount).toBe(2);
    expect(later.expiredCouponValue).toBe(700);
    expect(later.actionValues.couponToUse).toBe(500);
    expect(later.actionValues.couponToUseCount).toBe(1);
  });

  it('expiringSoon: Coupon Received, unsold, within 30 days of ctx.today, soonest first', async () => {
    const s = await getDashboardSummary(A, Q3);
    // 2026-07-10 + 30 = 2026-08-09: includes 08-01; excludes sold 07-20, 09-15, and already-expired 07-01.
    expect(ids(s.expiringSoon)).toEqual([idExpiring]);
    expect(s.expiringWithinDays).toBe(30);
    expect(ids(s.expiringSoon)).not.toContain(idSold);
    // Boundary: today+30 inclusive; a later today shifts the window.
    const later = await getDashboardSummary({ ...A, today: '2026-08-16' }, Q3);
    expect(later.expiringSoon.map((r) => r.expiryDate)).toEqual(['2026-09-15']);
  });

  it('is not limited to the viewed period for expiring items', async () => {
    const s = await getDashboardSummary(A, { kind: 'quarter', year: 2025, quarter: 1 });
    expect(ids(s.expiringSoon)).toEqual([idExpiring]);
    expect(s.totalCount).toBe(0);
  });

  it('validates the view', async () => {
    await expect(getDashboardSummary(A, { kind: 'year', year: 1 } as never)).rejects.toThrow(ValidationError);
  });

  it('reports redeemed totals anchored to ctx.today and lifetime, independent of the viewed period', async () => {
    const inQ3 = await getDashboardSummary(A, Q3);
    expect(inQ3.redeemedThisQuarter).toBe(450);
    expect(inQ3.redeemedThisQuarterCount).toBe(1);
    expect(inQ3.redeemedThisYear).toBe(450);
    expect(inQ3.redeemedThisYearCount).toBe(1);
    expect(inQ3.redeemedLifetime).toBe(450);
    expect(inQ3.redeemedLifetimeCount).toBe(1);

    const otherPeriod = await getDashboardSummary(A, { kind: 'quarter', year: 2025, quarter: 1 });
    expect(otherPeriod.redeemedValue).toBe(0);
    expect(otherPeriod.redeemedThisQuarter).toBe(450);
    expect(otherPeriod.redeemedThisQuarterCount).toBe(1);
    expect(otherPeriod.redeemedThisYear).toBe(450);
    expect(otherPeriod.redeemedThisYearCount).toBe(1);
    expect(otherPeriod.redeemedLifetime).toBe(450);
    expect(otherPeriod.redeemedLifetimeCount).toBe(1);
  });
});

describe('discount coupons', () => {
  it('hides discount coupons by default; offerFilter all or discount controls visibility', async () => {
    const discount = await mkVersion('Flat Rs. 250 Discount on Tickets', '250.00');
    await db
      .update(benefitCatalogVersions)
      .set({ benefitProvider: 'BookMyShow', offerKind: 'discount' })
      .where(eq(benefitCatalogVersions.id, discount.versionId));
    const discId = await mk({
      ws: A, card: cardA1, ben: discount, ...q3, status: 'Not Ordered',
    });
    const voucherId = (await listInstances(A, { view: Q3 }))[0]?.id;
    expect(ids(await listInstances(A, { view: Q3 }))).not.toContain(discId);
    const all = await listInstances(A, { view: Q3, offerFilter: 'all' });
    expect(ids(all)).toContain(discId);
    expect(all.find((x) => x.id === discId)!.offerKind).toBe('discount');
    const discOnly = await listInstances(A, { view: Q3, offerFilter: 'discount' });
    expect(ids(discOnly)).toContain(discId);
    expect(discOnly.every((x) => x.offerKind === 'discount')).toBe(true);
    if (voucherId) expect(ids(discOnly)).not.toContain(voucherId);
  });

  it('excludes discount coupons from dashboard action queue totals', async () => {
    const discount = await mkVersion('10% Instant Discount - Yearly', '1500.00', 'Annual');
    await db
      .update(benefitCatalogVersions)
      .set({ benefitProvider: 'MakeMyTrip', offerKind: 'discount' })
      .where(eq(benefitCatalogVersions.id, discount.versionId));
    await mk({
      ws: A, card: cardA1, ben: discount, ...yr, status: 'Not Ordered',
    });
    const s = await getDashboardSummary(A, Q3);
    expect(s.actionValues.needOrder).toBe(1800);
  });

  it('excludes lapsed discount coupons from missedOrderLifetime totals', async () => {
    const ctx = { ...A, today: '2026-10-05' as const };
    const before = await getDashboardSummary(ctx, Q3);
    const discount = await mkVersion('Flat Rs. 250 Discount on Tickets', '250.00');
    await db
      .update(benefitCatalogVersions)
      .set({ benefitProvider: 'BookMyShow', offerKind: 'discount' })
      .where(eq(benefitCatalogVersions.id, discount.versionId));
    await mk({
      ws: A, card: cardA1, ben: discount, ...q3, status: 'Not Ordered',
    });
    const after = await getDashboardSummary(ctx, Q3);
    expect(after.lapsedCount).toBe(before.lapsedCount + 1);
    expect(after.lapsedValue).toBe(before.lapsedValue + 250);
    expect(after.missedOrderLifetime).toBe(before.missedOrderLifetime);
    expect(after.missedOrderLifetimeCount).toBe(before.missedOrderLifetimeCount);
    expect(before.missedOrderLifetime).toBe(1300);
    expect(before.missedOrderLifetimeCount).toBe(4);
  });

  it('includes discount coupons when searching across everything with scope="all"', async () => {
    const discount = await mkVersion('20% Discount on Flights', '500.00');
    await db
      .update(benefitCatalogVersions)
      .set({ benefitProvider: 'FlightBooking', offerKind: 'discount' })
      .where(eq(benefitCatalogVersions.id, discount.versionId));
    const discId = await mk({
      ws: A, card: cardA1, ben: discount, ...q3, status: 'Not Ordered',
    });

    // Default search excludes discount coupons
    const defaultSearch = await listInstances(A, { view: Q3, search: 'FlightBooking' });
    expect(ids(defaultSearch)).not.toContain(discId);

    // Searching across everything includes discount coupons
    const allSearch = await listInstances(A, { view: Q3, scope: 'all', search: 'FlightBooking' });
    expect(ids(allSearch)).toContain(discId);
  });

  it('applies workspace benefit value override across cards while preserving instance overrides', async () => {
    // Both cardA1 and cardA2 have alpha ("Alpha Benefit", default nominal value = 500)
    const inst1 = await mk({ ws: A, card: cardA1, ben: alpha, ...q3, status: 'Not Ordered' });
    const inst2 = await mk({ ws: A, card: cardA2, ben: alpha, ...q3, status: 'Not Ordered' });

    // 1. Before override: value is catalog default 500
    const beforeRows = await listInstances(A, { view: Q3 });
    const row1Before = beforeRows.find((r) => r.id === inst1)!;
    const row2Before = beforeRows.find((r) => r.id === inst2)!;
    expect(row1Before.value).toBe(500);
    expect(row2Before.value).toBe(500);
    expect(row1Before.defaultCashValue).toBe(500);
    expect(row1Before.customDefaultValue).toBeNull();
    expect(row1Before.catalogDefaultValue).toBe(500);

    // 2. Insert workspace benefit value override for "Alpha Spa" = 350
    const [ov] = await db.insert(benefitValueOverrides).values({
      workspaceId: A.workspaceId,
      benefitName: 'Alpha Spa',
      customValue: '350.00',
    }).returning();

    // 3. After override: both cards' instances evaluate to 350
    const afterRows = await listInstances(A, { view: Q3 });
    const row1After = afterRows.find((r) => r.id === inst1)!;
    const row2After = afterRows.find((r) => r.id === inst2)!;
    expect(row1After.value).toBe(350);
    expect(row1After.defaultCashValue).toBe(350);
    expect(row1After.customDefaultValue).toBe(350);
    expect(row1After.catalogDefaultValue).toBe(500);
    expect(row2After.value).toBe(350);

    // 4. Tenant isolation: Workspace B is not affected by Workspace A's override
    const [instB] = await Promise.all([
      mk({ ws: B, card: cardB, ben: alpha, ...q3, status: 'Not Ordered' }),
    ]);
    const rowsB = await listInstances(B, { view: Q3 });
    const rowB = rowsB.find((r) => r.id === instB)!;
    expect(rowB.value).toBe(500);
    expect(rowB.customDefaultValue).toBeNull();

    // 5. Instance-specific cashValue override takes precedence over workspace valuation override
    await db.update(benefitInstances).set({ cashValue: '200.00' }).where(eq(benefitInstances.id, inst1));
    const instanceOverrideRows = await listInstances(A, { view: Q3 });
    const row1InstOverride = instanceOverrideRows.find((r) => r.id === inst1)!;
    expect(row1InstOverride.cashValue).toBe(200);
    expect(row1InstOverride.defaultCashValue).toBe(350);
    expect(row1InstOverride.value).toBe(200);

    // Clean up
    await db.delete(benefitValueOverrides).where(eq(benefitValueOverrides.id, ov.id));
  });

  it('includes portalAccountId and portalAccountLabel on listed instances', async () => {
    const [acc] = await db.insert(portalAccounts).values({
      workspaceId: A.workspaceId,
      label: 'test-rupay@example.com',
      credentialsEncrypted: 'enc',
      status: 'connected',
    }).returning();

    await db.update(benefitInstances).set({ portalAccountId: acc.id }).where(eq(benefitInstances.id, idQ3Beta));

    const rows = await listInstances(A, { view: Q3 });
    const row = rows.find((r) => r.id === idQ3Beta);
    expect(row).toBeDefined();
    expect(row?.portalAccountId).toBe(acc.id);
    expect(row?.portalAccountLabel).toBe('test-rupay@example.com');
  });

  it('filters instances by portalAccountId in view and lifetime scope', async () => {
    const [acc1] = await db.insert(portalAccounts).values({
      workspaceId: A.workspaceId,
      label: 'acc1@example.com',
      credentialsEncrypted: 'enc',
      status: 'connected',
    }).returning();

    const [acc2] = await db.insert(portalAccounts).values({
      workspaceId: A.workspaceId,
      label: 'acc2@example.com',
      credentialsEncrypted: 'enc',
      status: 'connected',
    }).returning();

    // Assign instances to acc1 and acc2
    await db.update(benefitInstances).set({ portalAccountId: acc1.id }).where(eq(benefitInstances.id, idQ3Beta));
    await db.update(benefitInstances).set({ portalAccountId: acc1.id }).where(eq(benefitInstances.id, idQ2));
    await db.update(benefitInstances).set({ portalAccountId: acc2.id }).where(eq(benefitInstances.id, idQ3Alpha));

    // 1. Filter by acc1 in standard Q3 view: returns only idQ3Beta (idQ2 is in Q2)
    const acc1Q3 = await listInstances(A, { view: Q3, portalAccountId: acc1.id });
    expect(acc1Q3.map((x) => x.id)).toEqual([idQ3Beta]);
    expect(acc1Q3[0].portalAccountId).toBe(acc1.id);
    expect(acc1Q3[0].portalAccountLabel).toBe('acc1@example.com');

    // 2. Filter by acc1 with scope: 'lifetime': returns both idQ3Beta and idQ2
    const acc1Lifetime = await listInstances(A, { view: Q3, portalAccountId: acc1.id, scope: 'lifetime' });
    const acc1LifetimeIds = acc1Lifetime.map((x) => x.id);
    expect(acc1LifetimeIds).toContain(idQ3Beta);
    expect(acc1LifetimeIds).toContain(idQ2);
    expect(acc1LifetimeIds).not.toContain(idQ3Alpha);

    // 3. Filter by acc2 in Q3 view: returns only idQ3Alpha
    const acc2Q3 = await listInstances(A, { view: Q3, portalAccountId: acc2.id });
    expect(acc2Q3.map((x) => x.id)).toEqual([idQ3Alpha]);

    // 4. Non-matching UUID returns empty
    const nonExistent = await listInstances(A, { view: Q3, portalAccountId: randomUUID() });
    expect(nonExistent).toEqual([]);

    // 5. Invalid UUID format throws ValidationError
    await expect(listInstances(A, { view: Q3, portalAccountId: 'not-a-uuid' })).rejects.toThrow(ValidationError);

    // 6. Tenant isolation: Workspace B querying with acc1 returns empty
    const acc1InB = await listInstances(B, { view: Q3, portalAccountId: acc1.id });
    expect(acc1InB).toEqual([]);
  });

  describe('granular dashboard queries (incremental streaming)', () => {
    it('getDashboardPeriodSummary computes period counts, actionValues, and detects empty desk', async () => {
      const periodA = await getDashboardPeriodSummary(A, Q3);
      expect(periodA.totalCount).toBeGreaterThan(0);
      expect(periodA.isDeskEmpty).toBe(false);
      expect(periodA.counts['Coupon Redeemed']).toBeGreaterThanOrEqual(1);

      // Empty workspace has isDeskEmpty === true
      const emptyCtx: Ctx = { ...A, workspaceId: randomUUID() };
      await db.insert(workspaces).values({ id: emptyCtx.workspaceId, name: 'Empty WS' });
      const emptyPeriod = await getDashboardPeriodSummary(emptyCtx, Q3);
      expect(emptyPeriod.totalCount).toBe(0);
      expect(emptyPeriod.isDeskEmpty).toBe(true);
    });

    it('getDashboardRedeemedValues reports quarter and year redeemed metrics', async () => {
      const redeemed = await getDashboardRedeemedValues(A);
      expect(redeemed.redeemedThisQuarter).toBeDefined();
      expect(redeemed.redeemedThisQuarterCount).toBeDefined();
      expect(redeemed.redeemedThisYear).toBeDefined();
      expect(redeemed.redeemedThisYearCount).toBeDefined();
    });

    it('getDashboardExpiringSoon returns vouchers expiring within EXPIRING_DAYS', async () => {
      const expiring = await getDashboardExpiringSoon(A);
      expect(expiring.expiringWithinDays).toBe(30);
      expect(Array.isArray(expiring.expiringSoon)).toBe(true);
      expect(expiring.expiringSoon.length).toBeGreaterThan(0);
    });

    it('getDashboardLifetime returns lifetime redeemed and missed ordering totals', async () => {
      const lifetime = await getDashboardLifetime(A);
      expect(lifetime.redeemedLifetime).toBeGreaterThan(0);
      expect(lifetime.redeemedLifetimeCount).toBeGreaterThan(0);
      expect(lifetime.missedOrderLifetime).toBeDefined();
      expect(lifetime.missedOrderLifetimeCount).toBeDefined();
    });
  });

  describe('SQL offerFilter parity and server-side pagination', () => {
    it('matches resolveOfferKind in SQL across voucher, discount, cab, and golf rules', async () => {
      const [all, vouchers, discounts] = await Promise.all([
        listInstances(A, { view: Q3, offerFilter: 'all' }),
        listInstances(A, { view: Q3, offerFilter: 'voucher' }),
        listInstances(A, { view: Q3, offerFilter: 'discount' }),
      ]);

      const expectedVouchers = all.filter((it) => it.offerKind !== 'discount').map((it) => it.id);
      const expectedDiscounts = all.filter((it) => it.offerKind === 'discount').map((it) => it.id);
      expect(vouchers.map((it) => it.id)).toEqual(expectedVouchers);
      expect(discounts.map((it) => it.id)).toEqual(expectedDiscounts);
    });

    it('paginates deterministically with total count, enforces limits, and isolates tenants', async () => {
      const full = await listInstances(A, { view: Q3, scope: 'lifetime', offerFilter: 'all' });
      expect(full.length).toBeGreaterThanOrEqual(3);

      const page1 = await listInstancesPage(A, {
        view: Q3,
        scope: 'lifetime',
        offerFilter: 'all',
        limit: 2,
        offset: 0,
      });
      const page2 = await listInstancesPage(A, {
        view: Q3,
        scope: 'lifetime',
        offerFilter: 'all',
        limit: 2,
        offset: 2,
      });

      expect(page1.total).toBe(full.length);
      expect(page2.total).toBe(full.length);
      expect(page1.items.map((x) => x.id)).toEqual(full.slice(0, 2).map((x) => x.id));
      expect(page2.items.map((x) => x.id)).toEqual(full.slice(2, 4).map((x) => x.id));

      await expect(listInstances(A, { view: Q3, limit: 201 })).rejects.toThrow(ValidationError);

      // Tenant isolation under pagination
      const isolated = await listInstancesPage(B, {
        view: Q3,
        holderId: holderA1,
        limit: 10,
        offset: 0,
      });
      expect(isolated.items).toEqual([]);
      expect(isolated.total).toBe(0);
    });

    it('computes mutually exclusive Needs attention buckets and counts', async () => {
      const counts = await getAttentionBucketCounts(A);
      expect(counts.total).toBe(
        counts.order_now + counts.expiring_soon + counts.awaiting_coupon + counts.lapsed,
      );

      const [allAtt, orderNow, expSoon, awaiting, lapsed] = await Promise.all([
        listInstances(A, { view: Q3, attentionBucket: 'all' }),
        listInstances(A, { view: Q3, attentionBucket: 'order_now' }),
        listInstances(A, { view: Q3, attentionBucket: 'expiring_soon' }),
        listInstances(A, { view: Q3, attentionBucket: 'awaiting_coupon' }),
        listInstances(A, { view: Q3, attentionBucket: 'lapsed' }),
      ]);

      expect(orderNow.length).toBe(counts.order_now);
      expect(expSoon.length).toBe(counts.expiring_soon);
      expect(awaiting.length).toBe(counts.awaiting_coupon);
      expect(lapsed.length).toBe(counts.lapsed);

      const bucketSets = [orderNow, expSoon, awaiting, lapsed].map((arr) => new Set(arr.map((x) => x.id)));
      const totalUnique = new Set(bucketSets.flatMap((s) => [...s])).size;
      expect(totalUnique).toBe(counts.total);
      expect(allAtt).toHaveLength(counts.total);

      // Every bucket has valid status invariants
      expect(orderNow.every((x) => x.status === 'Not Ordered' && !x.lapsed)).toBe(true);
      expect(expSoon.every((x) => x.status === 'Coupon Received' && x.soldFor == null && x.expiryDate != null)).toBe(true);
      expect(awaiting.every((x) => x.status === 'Ordered but Coupon not received' && x.orderDate != null)).toBe(true);
      expect(lapsed.every((x) => x.status === 'Not Ordered' && x.lapsed)).toBe(true);
    });

    it('preserves SQL/JS parity for offer_kind=NULL, cab/golf overrides, chosen options, and override NULL provider', async () => {
      const wsId = randomUUID();
      await db.insert(workspaces).values({ id: wsId, name: 'Parity WS' });
      const ctx: Ctx = { userId: randomUUID(), workspaceId: wsId, role: 'admin', db, today: '2026-07-10' };
      const [h] = await db.insert(cardHolders).values({ workspaceId: wsId, name: 'Parity Holder' }).returning();
      const [c] = await db
        .insert(cards)
        .values({ workspaceId: wsId, holderId: h.id, bankCardTypeId: typeId, displayName: 'Parity Card', lastDigits: '4242', trackingFrom: '2026-01-01' })
        .returning();

      const mkCat = async (type: string, provider: string | null, name: string, offerKind: 'voucher' | 'discount', value = '200.00') => {
        const [b] = await db.insert(benefits).values({ bankCardTypeId: typeId }).returning();
        const [v] = await db
          .insert(benefitCatalogVersions)
          .values({
            benefitId: b.id,
            benefitType: type,
            benefitProvider: provider,
            exactBenefit: name,
            frequency: 'Quarterly',
            defaultCashValue: value,
            offerKind,
            effectiveFrom: '2026-01-01',
          })
          .returning();
        return { benefitId: b.id, versionId: v.id };
      };

      const catalogVoucher = await mkCat('Shopping', 'Myntra', 'Myntra Gift Card', 'voucher', '300.00');
      const catalogDiscount = await mkCat('Movies', 'BookMyShow', 'Movie Offer', 'discount', '250.00');
      const cabStoredDiscount = await mkCat('Cab', 'Uber', 'Uber Ride Voucher', 'discount', '100.00');
      const golfStoredVoucher = await mkCat('Golf', 'Truztee Golf', 'Golf Lesson', 'voucher', '1000.00');
      const pickOneParent = await mkCat('Shopping', 'Generic', 'Pick One Reward', 'voucher', '400.00');
      const [optDiscount] = await db
        .insert(catalogTables.benefitOptions)
        .values({
          versionId: pickOneParent.versionId,
          provider: 'MakeMyTrip',
          offerName: 'MMT Flight Offer',
          cashValue: '600.00',
        })
        .returning();

      const [ovNullProv] = await db
        .insert(cardBenefitOverrides)
        .values({
          workspaceId: wsId,
          cardId: c.id,
          bankCardTypeId: typeId,
          kind: 'add',
          benefitType: 'Wellness',
          benefitProvider: null,
          exactBenefit: 'Spa Voucher 500',
          frequency: 'Quarterly',
          instanceCount: 1,
          defaultCashValue: '500.00',
          offerKind: 'voucher',
        })
        .returning();

      const [ovNullDiscount] = await db
        .insert(cardBenefitOverrides)
        .values({
          workspaceId: wsId,
          cardId: c.id,
          bankCardTypeId: typeId,
          kind: 'add',
          benefitType: 'Travel',
          benefitProvider: 'EaseMyTrip',
          exactBenefit: '15% Instant Discount on Flights',
          frequency: 'Quarterly',
          instanceCount: 1,
          defaultCashValue: '500.00',
          offerKind: 'discount',
        })
        .returning();

      await db.insert(benefitInstances).values([
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: catalogVoucher.benefitId, generatedFromVersion: catalogVoucher.versionId, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Not Ordered', instanceNumber: 1 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: catalogDiscount.benefitId, generatedFromVersion: catalogDiscount.versionId, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Not Ordered', instanceNumber: 2 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, overrideId: ovNullDiscount.id, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Not Ordered', instanceNumber: 3 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: cabStoredDiscount.benefitId, generatedFromVersion: cabStoredDiscount.versionId, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Ordered but Coupon not received', orderDate: '2026-07-01', instanceNumber: 4 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: golfStoredVoucher.benefitId, generatedFromVersion: golfStoredVoucher.versionId, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Not Ordered', instanceNumber: 5 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: pickOneParent.benefitId, generatedFromVersion: pickOneParent.versionId, chosenOptionId: optDiscount.id, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Not Ordered', instanceNumber: 6 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, overrideId: ovNullProv.id, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Coupon Received', expiryDate: '2026-07-15', instanceNumber: 7 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: catalogVoucher.benefitId, generatedFromVersion: catalogVoucher.versionId, periodStart: q2.start, periodEnd: q2.end, periodLabel: q2.label, orderDeadline: q2.end, orderStatus: 'Not Ordered', portalRefusal: 'benefit_unavailable', instanceNumber: 8 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: catalogVoucher.benefitId, generatedFromVersion: catalogVoucher.versionId, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Coupon Received', soldFor: '250.00', expiryDate: '2026-07-01', instanceNumber: 9 },
        { workspaceId: wsId, cardId: c.id, bankCardTypeId: typeId, benefitId: catalogVoucher.benefitId, generatedFromVersion: catalogVoucher.versionId, periodStart: q3.start, periodEnd: q3.end, periodLabel: q3.label, orderDeadline: q3.end, orderStatus: 'Coupon Received', expiryDate: '2026-07-05', instanceNumber: 10 },
      ]);

      const [all, vouchers, discounts] = await Promise.all([
        listInstances(ctx, { view: Q3, scope: 'lifetime', offerFilter: 'all' }),
        listInstances(ctx, { view: Q3, scope: 'lifetime', offerFilter: 'voucher' }),
        listInstances(ctx, { view: Q3, scope: 'lifetime', offerFilter: 'discount' }),
      ]);

      const expectedVoucherIds = all.filter((x) => x.offerKind !== 'discount').map((x) => x.id);
      const expectedDiscountIds = all.filter((x) => x.offerKind === 'discount').map((x) => x.id);
      expect(vouchers.map((x) => x.id)).toEqual(expectedVoucherIds);
      expect(discounts.map((x) => x.id)).toEqual(expectedDiscountIds);
      expect(vouchers.some((x) => x.benefitName === 'Myntra Gift Card')).toBe(true);
      expect(vouchers.some((x) => x.benefitName === 'Spa Voucher 500')).toBe(true);
      expect(vouchers.some((x) => x.benefitName === 'Uber Ride Voucher')).toBe(true);
      expect(discounts.some((x) => x.benefitName === 'Movie Offer')).toBe(true);
      expect(discounts.some((x) => x.benefitName === 'Golf Lesson')).toBe(true);
      // Pick-one parent stores offerKind='voucher'; both SQL and JS honor stored kind unless cab/golf.
      expect(vouchers.some((x) => x.benefitName === 'MMT Flight Offer')).toBe(true);

      // Attention counts must strictly match bucket lists, including offer_kind=NULL vouchers.
      const attCounts = await getAttentionBucketCounts(ctx);
      const [attOrder, attExp, attAwait, attLapsed] = await Promise.all([
        listInstances(ctx, { view: Q3, attentionBucket: 'order_now' }),
        listInstances(ctx, { view: Q3, attentionBucket: 'expiring_soon' }),
        listInstances(ctx, { view: Q3, attentionBucket: 'awaiting_coupon' }),
        listInstances(ctx, { view: Q3, attentionBucket: 'lapsed' }),
      ]);
      expect(attCounts.order_now).toBe(attOrder.length);
      expect(attCounts.expiring_soon).toBe(attExp.length);
      expect(attCounts.awaiting_coupon).toBe(attAwait.length);
      expect(attCounts.lapsed).toBe(attLapsed.length);
      expect(attCounts.total).toBe(attOrder.length + attExp.length + attAwait.length + attLapsed.length);

      // Dashboard SQL aggregation must match JS computation over listInstances(offerFilter: 'all').
      const q3Items = await listInstances(ctx, { view: Q3, offerFilter: 'all' });
      const summary = await getDashboardPeriodSummary(ctx, Q3);
      expect(summary.isDeskEmpty).toBe(false);
      expect(summary.totalCount).toBe(q3Items.filter((x) => x.status !== 'Skipped' && x.status !== 'Withdrawn').length);
      expect(summary.soldValue).toBe(250);
      expect(summary.expiredCouponCount).toBe(1);
      expect(summary.actionValues.needOrderCount).toBe(
        q3Items.filter((x) => x.offerKind !== 'discount' && x.status === 'Not Ordered' && !x.lapsed && !x.portalRefusal).length,
      );

      // Empty period with existing card has isDeskEmpty === false.
      const emptyPeriod = await getDashboardPeriodSummary(ctx, { kind: 'quarter', year: 2024, quarter: 1 });
      expect(emptyPeriod.totalCount).toBe(0);
      expect(emptyPeriod.isDeskEmpty).toBe(false);

      // listInstancesPage handles offset >= total, empty page 1, and special LIKE chars.
      const pastEnd = await listInstancesPage(ctx, { view: Q3, scope: 'lifetime', offerFilter: 'all', limit: 5, offset: 50 });
      expect(pastEnd.items).toEqual([]);
      expect(pastEnd.total).toBe(all.length);

      const noMatch = await listInstancesPage(ctx, { view: Q3, search: '100%_literal\\match', limit: 10, offset: 0 });
      expect(noMatch.items).toEqual([]);
      expect(noMatch.total).toBe(0);
    });

    it('listInstanceFilterOptions matches individual filter option queries and isolates tenants', async () => {
      const [combined, cats, merchs, bens] = await Promise.all([
        listInstanceFilterOptions(A),
        listCategoryFilterOptions(A),
        listMerchantFilterOptions(A),
        listBenefitFilterOptions(A),
      ]);
      expect(combined.categories).toEqual(cats);
      expect(combined.merchants).toEqual(merchs);
      expect(combined.benefits).toEqual(bens);

      // Narrowed by card
      const [cardCombined, cardCats, cardMerchs, cardBens] = await Promise.all([
        listInstanceFilterOptions(A, { cardId: cardA2 }),
        listCategoryFilterOptions(A, { cardId: cardA2 }),
        listMerchantFilterOptions(A, { cardId: cardA2 }),
        listBenefitFilterOptions(A, { cardId: cardA2 }),
      ]);
      expect(cardCombined.categories).toEqual(cardCats);
      expect(cardCombined.merchants).toEqual(cardMerchs);
      expect(cardCombined.benefits).toEqual(cardBens);

      // Narrowed by holder
      const [holderCombined, holderCats, holderMerchs, holderBens] = await Promise.all([
        listInstanceFilterOptions(A, { holderId: holderA2 }),
        listCategoryFilterOptions(A, { holderId: holderA2 }),
        listMerchantFilterOptions(A, { holderId: holderA2 }),
        listBenefitFilterOptions(A, { holderId: holderA2 }),
      ]);
      expect(holderCombined.categories).toEqual(holderCats);
      expect(holderCombined.merchants).toEqual(holderMerchs);
      expect(holderCombined.benefits).toEqual(holderBens);

      // Cross-tenant forged card/holder returns empty options
      const cross = await listInstanceFilterOptions(A, { cardId: cardB });
      expect(cross).toEqual({ categories: [], merchants: [], benefits: [] });
    });

    it('paginates instances once with case-variant valuations and preserves refusal timestamps', async () => {
      const input = { view: Q3, scope: 'lifetime', offerFilter: 'all', benefitId: alpha.benefitId } as const;
      const { total } = await listInstancesPage(A, input);
      const refusedAt = new Date('2026-07-03T06:30:00Z');
      const overrides = await db.insert(benefitValueOverrides).values([
        { workspaceId: A.workspaceId, benefitName: 'Alpha Spa', customValue: '350.00', updatedAt: new Date('2026-07-01T00:00:00Z') },
        { workspaceId: A.workspaceId, benefitName: 'alpha spa', customValue: '375.00', updatedAt: new Date('2026-07-02T00:00:00Z') },
      ]).returning({ id: benefitValueOverrides.id });
      try {
        await db.update(benefitInstances).set({
          portalRefusal: 'benefit_unavailable',
          portalRefusalSource: 'rupay_portal',
          portalRefusalAt: refusedAt,
        }).where(eq(benefitInstances.id, idQ3Alpha));
        const full = await listInstances(A, input);
        expect(full).toHaveLength(total);
        expect(full.find((row) => row.id === idQ3Alpha)).toMatchObject({
          customDefaultValue: 375,
          portalRefusalAt: refusedAt,
        });
        for (const [offset, row] of full.entries()) {
          const page = await listInstancesPage(A, { ...input, limit: 1, offset });
          expect(page.total).toBe(total);
          expect(page.items).toEqual([row]);
        }
        const pastEnd = await listInstancesPage(A, { ...input, limit: 1, offset: total });
        expect(pastEnd).toMatchObject({ total, items: [] });
      } finally {
        await db.delete(benefitValueOverrides).where(inArray(benefitValueOverrides.id, overrides.map(({ id }) => id)));
        await db.update(benefitInstances).set({
          portalRefusal: null,
          portalRefusalSource: null,
          portalRefusalAt: null,
        }).where(eq(benefitInstances.id, idQ3Alpha));
      }
    });
  });
});


