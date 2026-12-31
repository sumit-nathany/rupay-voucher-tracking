import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { benefitInstances, cardTables, catalogTables, tenantTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { createBenefit } from './catalog-admin';
import { executeFrequencyChange } from './catalog-frequency';
let db: Ctx['db']; let close: () => Promise<void>; let ctx: Ctx; let typeId: string; let otherTypeId: string; let workspaceIds: string[]; let holderIds: string[];
beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const ws = await db.insert(tenantTables.workspaces).values([{ name: 'A' }, { name: 'B' }]).returning();
  workspaceIds = ws.map(w => w.id); ctx = { userId: randomUUID(), workspaceId: ws[0].id, role: 'member', today: '2026-07-10', db };
  await db.insert(tenantTables.systemAdmins).values({ userId: ctx.userId });
  const types = await db.insert(catalogTables.bankCardTypes).values([{ displayName: 'Type A' }, { displayName: 'Type B' }]).returning(); [typeId, otherTypeId] = types.map(t => t.id);
  holderIds = (await db.insert(cardTables.cardHolders).values(ws.map(w => ({ workspaceId: w.id, name: 'Holder' }))).returning()).map(h => h.id);
});
afterAll(() => close());
async function setup() {
  const { benefitId } = await createBenefit(ctx, { bankCardTypeId: typeId, benefitType: 'Voucher', exactBenefit: 'Example', instanceCount: 1, frequency: 'Quarterly', effectiveFrom: '2026-01-01' });
  const cs = await db.insert(cardTables.cards).values([...workspaceIds.map((workspaceId, i) => ({ workspaceId, holderId: holderIds[i], bankCardTypeId: typeId, displayName: 'Card', trackingFrom: '2026-01-01' })), { workspaceId: workspaceIds[0], holderId: holderIds[0], bankCardTypeId: otherTypeId, displayName: 'Other', trackingFrom: '2026-01-01' }]).returning();
  return { benefitId, cs };
}
async function add(benefitId: string, card: { id: string; workspaceId: string; bankCardTypeId: string }, periodStart: string, periodEnd: string, orderStatus: 'Not Ordered' | 'Ordered but Coupon not received' = 'Not Ordered', archived = false) {
  const [row] = await db.insert(benefitInstances).values({ workspaceId: card.workspaceId, cardId: card.id, bankCardTypeId: card.bankCardTypeId, benefitId, periodStart, periodEnd, periodLabel: periodStart, orderDeadline: periodEnd, orderStatus, archived }).returning(); return row;
}
for (const mode of ['regenerate_current', 'regenerate_all_future'] as const) {
  it(`archives only eligible instances across workspaces for ${mode}`, async () => {
    const { benefitId, cs } = await setup();
    const a = await add(benefitId, cs[0], '2026-07-01', '2026-09-30'); const b = await add(benefitId, cs[1], '2026-07-01', '2026-09-30');
    const future = await add(benefitId, cs[0], '2026-10-01', '2026-12-31'); const past = await add(benefitId, cs[0], '2026-04-01', '2026-06-30');
    const ordered = await add(benefitId, cs[1], '2026-10-01', '2026-12-31', 'Ordered but Coupon not received'); const already = await add(benefitId, cs[1], '2026-04-01', '2026-06-30', 'Not Ordered', true);
    const { benefitId: otherBenefit } = await createBenefit(ctx, { bankCardTypeId: typeId, benefitType: 'Voucher', exactBenefit: 'Other', instanceCount: 1, frequency: 'Quarterly', effectiveFrom: '2026-01-01' });
    const other = await add(otherBenefit, cs[0], '2026-07-01', '2026-09-30');
    const result = await executeFrequencyChange(ctx, { benefitId, newFrequency: 'Monthly', effectiveFrom: '2026-08-01', instanceHandling: mode });
    const rows = await db.select().from(benefitInstances).where(eq(benefitInstances.benefitId, benefitId)); const byId = new Map(rows.map(r => [r.id, r]));
    expect(result.archived).toBe(mode === 'regenerate_current' ? 2 : 3);
    for (const item of [a, b, ...(mode === 'regenerate_all_future' ? [future] : [])]) { expect(byId.get(item.id)).toMatchObject({ archived: true, archivedBy: ctx.userId, archiveReason: `frequency_${mode}:2026-08-01` }); expect(byId.get(item.id)?.archivedAt).toBeTruthy(); }
    for (const item of [past, ordered, ...(mode === 'regenerate_current' ? [future] : [])]) expect(byId.get(item.id)?.archived).toBe(false);
    expect(byId.get(already.id)?.archived).toBe(true);
    const [untouched] = await db.select().from(benefitInstances).where(eq(benefitInstances.id, other.id)); expect(untouched.archived).toBe(false);
  });
}
it('surfaces a dropped connection without partially applying an archive batch', async () => {
  const { benefitId, cs } = await setup(); const a = await add(benefitId, cs[0], '2026-07-01', '2026-09-30'); const b = await add(benefitId, cs[1], '2026-07-01', '2026-09-30');
  const client = (db as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client; const original = client.query;
  client.query = function (...args: unknown[]) { if (typeof args[0] === 'string' && /^update "app"\."benefit_instances"/i.test(args[0])) return Promise.reject(new Error('connection dropped')); return original.apply(this, args); };
  try { await expect(executeFrequencyChange(ctx, { benefitId, newFrequency: 'Monthly', effectiveFrom: '2026-08-01', instanceHandling: 'regenerate_current' })).rejects.toThrow(); } finally { client.query = original; }
  const rows = await db.select().from(benefitInstances).where(eq(benefitInstances.benefitId, benefitId)); expect(rows.filter(r => [a.id, b.id].includes(r.id)).every(r => !r.archived)).toBe(true);
  const [old] = await db.select().from(catalogTables.benefitCatalogVersions).where(eq(catalogTables.benefitCatalogVersions.benefitId, benefitId)); expect(old.effectiveTo).toBe('2026-07-31');
});
it('uses the selected cards but respects an instance status changed before the archive', async () => {
  const { benefitId, cs } = await setup();
  const selected = await add(benefitId, cs[0], '2026-07-01', '2026-09-30');
  const client = (db as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client; const original = client.query;
  let addedId = ''; let injected = false;
  client.query = async function (...args: unknown[]) {
    if (!injected && typeof args[0] === 'string' && /^update "app"\."benefit_instances"/i.test(args[0])) {
      injected = true;
      await db.update(benefitInstances).set({ orderStatus: 'Ordered but Coupon not received' }).where(eq(benefitInstances.id, selected.id));
      const [card] = await db.insert(cardTables.cards).values({ workspaceId: workspaceIds[0], holderId: holderIds[0], bankCardTypeId: typeId, displayName: 'Late', trackingFrom: '2026-01-01' }).returning();
      addedId = (await add(benefitId, card, '2026-07-01', '2026-09-30')).id;
    }
    return original.apply(this, args);
  };
  try { await executeFrequencyChange(ctx, { benefitId, newFrequency: 'Monthly', effectiveFrom: '2026-08-01', instanceHandling: 'regenerate_current' }); } finally { client.query = original; }
  expect(injected).toBe(true);
  const [selectedAfter] = await db.select().from(benefitInstances).where(eq(benefitInstances.id, selected.id));
  const [addedAfter] = await db.select().from(benefitInstances).where(eq(benefitInstances.id, addedId));
  expect(selectedAfter).toMatchObject({ archived: false, orderStatus: 'Ordered but Coupon not received' });
  expect(addedAfter.archived).toBe(false);
});
it('bounds updates for large catalogs and leaves only completed batches after a failure', async () => {
  const { benefitId } = await setup();
  const many = await db.insert(cardTables.cards).values(Array.from({ length: 501 }, (_, i) => ({ workspaceId: workspaceIds[0], holderId: holderIds[0], bankCardTypeId: typeId, displayName: `Bulk ${i}`, trackingFrom: '2026-01-01' }))).returning();
  await db.insert(benefitInstances).values(many.map(c => ({ workspaceId: c.workspaceId, cardId: c.id, bankCardTypeId: c.bankCardTypeId, benefitId, periodStart: '2026-07-01', periodEnd: '2026-09-30', periodLabel: '2026-Q3', orderDeadline: '2026-09-30' })));
  const client = (db as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client; const original = client.query; let updates = 0;
  client.query = function (...args: unknown[]) {
    if (typeof args[0] === 'string' && /^update "app"\."benefit_instances"/i.test(args[0]) && ++updates === 2) return Promise.reject(new Error('connection dropped'));
    return original.apply(this, args);
  };
  try { await expect(executeFrequencyChange(ctx, { benefitId, newFrequency: 'Monthly', effectiveFrom: '2026-08-01', instanceHandling: 'regenerate_current' })).rejects.toThrow(); } finally { client.query = original; }
  const rows = await db.select().from(benefitInstances).where(eq(benefitInstances.benefitId, benefitId));
  const archived = rows.filter(r => r.archived).length;
  expect(updates).toBe(2); expect(archived).toBeGreaterThan(0); expect(archived).toBeLessThan(501);
});
