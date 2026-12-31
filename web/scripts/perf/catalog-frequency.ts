// Isolated PGlite benchmark; run: npx tsx scripts/perf/catalog-frequency.ts 1100 10 3
// Arguments: number of cards, injected milliseconds per non-transaction query, iterations.
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { createTestDb } from '@/test/db';
import { cardTables, catalogTables, tenantTables, benefitInstances } from '@/db/tables';
import { createBenefit } from '@/domain/catalog-admin';
import { executeFrequencyChange } from '@/domain/catalog-frequency';
import type { Ctx } from '@/lib/context';

async function main() {
  const [size, delayMs, iterations] = process.argv.slice(2).map(Number);
  if (!Number.isInteger(size) || size < 1 || !Number.isFinite(delayMs) || delayMs < 0 || !Number.isInteger(iterations) || iterations < 1) throw new Error('Provide positive card count, nonnegative delay, positive iterations');
  const { db, close } = await createTestDb();
  try {
    const [w] = await db.insert(tenantTables.workspaces).values({ name: 'benchmark' }).returning();
    const ctx: Ctx = { userId: randomUUID(), workspaceId: w.id, role: 'member', db, today: '2026-07-10' };
    await db.insert(tenantTables.systemAdmins).values({ userId: ctx.userId });
    const [holder] = await db.insert(cardTables.cardHolders).values({ workspaceId: w.id, name: 'benchmark' }).returning();
    const client = (db as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client;
    const original = client.query;
    let tracking = false; let queries = 0;
    client.query = async function (...args: unknown[]) {
      if (tracking) { queries++; if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs)); }
      return original.apply(this, args);
    };
    for (let run = 1; run <= iterations; run++) {
      const [type] = await db.insert(catalogTables.bankCardTypes).values({ displayName: `benchmark ${run}` }).returning();
      const { benefitId } = await createBenefit(ctx, { bankCardTypeId: type.id, benefitType: 'Voucher', exactBenefit: 'benchmark', instanceCount: 1, frequency: 'Quarterly', effectiveFrom: '2026-01-01' });
      const cards = await db.insert(cardTables.cards).values(Array.from({ length: size }, (_, i) => ({ workspaceId: w.id, holderId: holder.id, bankCardTypeId: type.id, displayName: `card ${i}`, trackingFrom: '2026-01-01' }))).returning();
      await db.insert(benefitInstances).values(cards.map(card => ({ workspaceId: w.id, cardId: card.id, bankCardTypeId: type.id, benefitId, periodStart: '2026-07-01', periodEnd: '2026-09-30', periodLabel: '2026-Q3', orderDeadline: '2026-09-30' })));
      queries = 0; tracking = true;
      const start = performance.now();
      const result = await executeFrequencyChange(ctx, { benefitId, newFrequency: 'Monthly', effectiveFrom: '2026-08-01', instanceHandling: 'regenerate_current' });
      const ms = performance.now() - start;
      tracking = false;
      console.log(JSON.stringify({ run, cards: size, delayMs, nonTransactionQueries: queries, ms: Math.round(ms * 100) / 100, archived: result.archived }));
    }
  } finally { await close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
