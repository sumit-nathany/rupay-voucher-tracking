import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDb } from '@/test/db';
import { benefitInstances, cardTables, catalogTables, reminderTables, workspaces } from '@/db/tables';
import type { Database } from '@/lib/context';
import { dispatchDueRemindersForAllWorkspaces } from './reminders';

let db: Database;
let close: () => Promise<void>;
let ids: string[];

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [type] = await db.insert(catalogTables.bankCardTypes).values({ displayName: 'Sweep test' }).returning();
  const [benefit] = await db.insert(catalogTables.benefits).values({ bankCardTypeId: type.id }).returning();
  const [version] = await db.insert(catalogTables.benefitCatalogVersions).values({ benefitId: benefit.id, benefitType: 'Shopping', exactBenefit: 'Voucher', frequency: 'Quarterly', effectiveFrom: '2026-01-01' }).returning();
  ids = [];
  for (let i = 0; i < 4; i++) {
    const [ws] = await db.insert(workspaces).values({ name: `Sweep ${i}` }).returning();
    ids.push(ws.id);
    const [holder] = await db.insert(cardTables.cardHolders).values({ workspaceId: ws.id, name: 'Holder' }).returning();
    const [card] = await db.insert(cardTables.cards).values({ workspaceId: ws.id, holderId: holder.id, bankCardTypeId: type.id, displayName: 'Card', lastDigits: '1111' }).returning();
    await db.insert(benefitInstances).values({ workspaceId: ws.id, cardId: card.id, bankCardTypeId: type.id, benefitId: benefit.id, generatedFromVersion: version.id, instanceNumber: 1, periodStart: '2026-04-01', periodEnd: '2026-06-30', periodLabel: '2026-Q2', orderStatus: 'Not Ordered', orderDeadline: '2026-07-01' });
  }
  await db.insert(reminderTables.workspaceNotificationSettings).values([
    { workspaceId: ids[0], muted: true },
    { workspaceId: ids[1], digestHourIst: 20 },
    { workspaceId: ids[2], digestHourIst: 7 },
  ]);
});
afterAll(() => close());

describe('multi-workspace reminder sweep', () => {
  it('honours muted, custom hours, and missing-row defaults without crossing tenants', async () => {
    const first = await dispatchDueRemindersForAllWorkspaces(db, {}, '2026-06-24', new Date('2026-06-24T02:30:00Z'));
    expect(first).toEqual({ workspacesChecked: 4, totalRemindersSent: 1 });
    let logs = await db.select().from(reminderTables.reminderLog);
    expect(logs.map((r) => r.workspaceId)).toEqual([ids[2]]);
    const second = await dispatchDueRemindersForAllWorkspaces(db, {}, '2026-06-24', new Date('2026-06-24T04:30:00Z'));
    expect(second).toEqual({ workspacesChecked: 4, totalRemindersSent: 1 });
    logs = await db.select().from(reminderTables.reminderLog);
    expect(logs.map((r) => r.workspaceId).sort()).toEqual([ids[2], ids[3]].sort());
  });

  it('continues to the next eligible workspace when one settings lookup loses its connection', async () => {
    let selects = 0;
    const flakyDb = new Proxy(db, { get(target, prop, receiver) {
      if (prop !== 'select') return Reflect.get(target, prop, receiver);
      return (...args: Parameters<Database['select']>) => {
        selects++;
        if (selects === 2) throw new Error('simulated connection dropped');
        return target.select(...args);
      };
    } });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await dispatchDueRemindersForAllWorkspaces(flakyDb, {}, '2026-06-24', new Date('2026-06-24T04:30:00Z'));
      expect(result.workspacesChecked).toBe(4);
      expect(error).toHaveBeenCalledOnce();
      expect(selects).toBeGreaterThan(2);
    } finally { error.mockRestore(); }
  });
});
