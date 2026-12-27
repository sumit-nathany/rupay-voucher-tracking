import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDb } from '@/test/db';
import { benefitInstances, bankCardTypes, cardHolders, cards, catalogTables, workspaces } from '@/db/tables';
import type { Ctx, Database } from '@/lib/context';
import { invalidateWorkspaceCache } from '@/lib/workspace-cache';

let testDb: Database;
let closeDb: () => Promise<void>;
let workspaceA: string;
let currentCtx: Ctx;

vi.mock('@/lib/session', () => ({
  getCtx: vi.fn(() => Promise.resolve(currentCtx)),
  getCtxAndUser: vi.fn(() => Promise.resolve({ ctx: currentCtx, user: { id: currentCtx.userId } })),
  isSystemAdmin: vi.fn(() => Promise.resolve(false)),
}));

import {
  loadAttentionCountsAction,
  isWorkspaceDeskEmptyAction,
  listInstanceFilterOptionsAction,
  loadBenefitsPageAction,
  loadDashboardPeriodAction,
} from './instance-queries';
import { chooseOptionAction } from './instances';

describe('Instance Queries Server Actions (Caching & Cooldowns)', () => {
  beforeAll(async () => {
    const res = await createTestDb();
    testDb = res.db;
    closeDb = res.close;

    const [wa] = await testDb.insert(workspaces).values({ name: 'Alpha Workspace' }).returning();
    workspaceA = wa.id;

    currentCtx = {
      userId: '11111111-1111-4111-8111-111111111111',
      workspaceId: workspaceA,
      role: 'admin',
      db: testDb,
      today: '2026-08-15',
    };
  });

  afterAll(async () => {
    await closeDb();
  });

  it('isWorkspaceDeskEmptyAction detects empty vs populated desk and uses cache', async () => {
    invalidateWorkspaceCache(testDb, workspaceA);

    // Initial check: no cards in workspaceA
    const empty1 = await isWorkspaceDeskEmptyAction();
    expect(empty1).toBe(true);

    // Insert a holder and card
    const [holder] = await testDb
      .insert(cardHolders)
      .values({ workspaceId: workspaceA, name: 'Alice' })
      .returning();
    const [cardType] = await testDb
      .insert(bankCardTypes)
      .values({ displayName: 'HDFC Bank Select Card', active: true })
      .returning();
    await testDb
      .insert(cards)
      .values({
        workspaceId: workspaceA,
        holderId: holder.id,
        bankCardTypeId: cardType.id,
        displayName: 'Alice Card',
        lastDigits: '1234',
        trackingFrom: '2026-01-01',
      });

    // Invalidate desk empty cache
    invalidateWorkspaceCache(testDb, workspaceA);

    const empty2 = await isWorkspaceDeskEmptyAction();
    expect(empty2).toBe(false);

    // Cached call returns false immediately
    const empty3 = await isWorkspaceDeskEmptyAction();
    expect(empty3).toBe(false);
  });

  it('loadAttentionCountsAction returns counts and caches on the database', async () => {
    invalidateWorkspaceCache(testDb, workspaceA);

    const counts = await loadAttentionCountsAction();
    expect(counts).toHaveProperty('total');
    expect(counts).toHaveProperty('order_now');
    expect(counts).toHaveProperty('expiring_soon');
    expect(counts).toHaveProperty('awaiting_coupon');
    expect(counts).toHaveProperty('lapsed');
    expect(typeof counts.total).toBe('number');
  });

  it('loadBenefitsPageAction skips ensureInstances on pagination (offset > 0)', async () => {
    invalidateWorkspaceCache(testDb, workspaceA);

    const view = { kind: 'quarter' as const, year: 2026, quarter: 3 as const };

    // Page 1 (offset = 0) ensures instances
    const page1 = await loadBenefitsPageAction({
      view,
      limit: 10,
      offset: 0,
    });
    expect(page1).toHaveProperty('items');
    expect(page1).toHaveProperty('total');

    // Page 2 (offset = 10) completes cleanly
    const page2 = await loadBenefitsPageAction({
      view,
      limit: 10,
      offset: 10,
    });
    expect(page2).toHaveProperty('items');
    expect(page2.limit).toBe(10);
  });

  it('loadDashboardPeriodAction respects cooldown and summarizes', async () => {
    invalidateWorkspaceCache(testDb, workspaceA);

    const view = { kind: 'quarter' as const, year: 2026, quarter: 3 as const };

    const summary1 = await loadDashboardPeriodAction(view);
    expect(summary1).toHaveProperty('counts');
    expect(summary1).toHaveProperty('actionValues');
    expect(summary1.isDeskEmpty).toBe(false);

    // Immediate second call should use cooldown
    const summary2 = await loadDashboardPeriodAction(view);
    expect(summary2.counts).toEqual(summary1.counts);
  });

  it('isolates cached filter options by workspace and refreshes them when the offer changes', async () => {
    const ctxA = currentCtx;
    const [workspaceB] = await testDb.insert(workspaces).values({ name: 'Beta Workspace' }).returning();
    const [type] = await testDb.insert(bankCardTypes).values({ displayName: 'Pick One Card' }).returning();
    const [holder] = await testDb.insert(cardHolders).values({ workspaceId: workspaceA, name: 'Offer Holder' }).returning();
    const [card] = await testDb.insert(cards).values({
      workspaceId: workspaceA, holderId: holder.id, bankCardTypeId: type.id,
      displayName: 'Offer Card', trackingFrom: '2026-01-01',
    }).returning();
    const [benefit] = await testDb.insert(catalogTables.benefits).values({ bankCardTypeId: type.id }).returning();
    const [version] = await testDb.insert(catalogTables.benefitCatalogVersions).values({
      benefitId: benefit.id, benefitType: 'Shopping', benefitProvider: 'Catalog Merchant',
      exactBenefit: 'Pick One Reward', frequency: 'Quarterly', effectiveFrom: '2026-01-01',
    }).returning();
    const [offer] = await testDb.insert(catalogTables.benefitOptions).values({
      versionId: version.id, provider: 'Offer Merchant', offerName: 'Offer Reward',
    }).returning();
    const [instance] = await testDb.insert(benefitInstances).values({
      workspaceId: workspaceA, cardId: card.id, bankCardTypeId: type.id,
      benefitId: benefit.id, generatedFromVersion: version.id,
      periodStart: '2026-07-01', periodEnd: '2026-09-30', periodLabel: '2026-Q3',
      orderDeadline: '2026-09-30', instanceNumber: 1,
    }).returning();

    const filter = { holderId: holder.id, cardId: card.id };
    const original = await listInstanceFilterOptionsAction(filter);
    expect(original.merchants.map(({ id }) => id)).toEqual(['Catalog Merchant']);
    expect(await listInstanceFilterOptionsAction(filter)).toBe(original);
    try {
      currentCtx = { ...ctxA, workspaceId: workspaceB.id };
      expect(await listInstanceFilterOptionsAction(filter)).toEqual({ categories: [], merchants: [], benefits: [] });
      await expect(chooseOptionAction({ instanceId: instance.id, optionId: offer.id })).rejects.toThrow();
    } finally {
      currentCtx = ctxA;
    }

    await chooseOptionAction({ instanceId: instance.id, optionId: offer.id });
    const chosen = await listInstanceFilterOptionsAction(filter);
    expect(chosen.merchants.map(({ id }) => id)).toEqual(['Offer Merchant']);

    await chooseOptionAction({ instanceId: instance.id, optionId: null });
    expect(await listInstanceFilterOptionsAction(filter)).toEqual(original);
  });
});
