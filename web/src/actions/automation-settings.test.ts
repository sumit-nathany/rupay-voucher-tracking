import type { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import { automationTables, workspaces } from '@/db/tables';
import type { Ctx, Database } from '@/lib/context';
import { createTestDb } from '@/test/db';
import { getAutomationDashboardAction } from './automation-settings';

let currentCtx: Ctx;

vi.mock('@/lib/session', () => ({
  getCtx: () => Promise.resolve(currentCtx),
}));

it('skips unused dashboard rules while preserving workspace-scoped dashboard data', async () => {
  const { db, close } = await createTestDb();
  try {
    const { automationSettings, orderingRules, portalAccounts } = automationTables;
    const [workspace, otherWorkspace] = await db.insert(workspaces).values([
      { name: 'Workspace A' },
      { name: 'Workspace B' },
    ]).returning();
    await db.insert(automationSettings).values({ workspaceId: workspace.id, enabled: false });
    const [account, otherAccount] = await db.insert(portalAccounts).values([
      { workspaceId: workspace.id, label: 'Account A', credentialsEncrypted: 'fixture' },
      { workspaceId: otherWorkspace.id, label: 'Account B', credentialsEncrypted: 'fixture' },
    ]).returning();
    await db.insert(orderingRules).values({
      workspaceId: otherWorkspace.id,
      portalAccountId: otherAccount.id,
      name: 'Other workspace rule',
    });
    currentCtx = { db, workspaceId: workspace.id, userId: 'fixture', role: 'admin', today: '2026-10-15' };
    const query = vi.spyOn((db as Database & { $client: PGlite }).$client, 'query');

    async function measure(options?: Parameters<typeof getAutomationDashboardAction>[0]) {
      query.mockClear();
      const result = await getAutomationDashboardAction(options);
      return { result, statements: query.mock.calls.length };
    }

    const empty = await measure();
    const emptySlim = await measure({ includeRules: false });
    expect(empty.result.accounts.map(({ id }) => id)).toEqual([account.id]);
    expect(empty.result.rules).toEqual([]);
    expect(emptySlim.result).toEqual(empty.result);
    expect(empty.statements - emptySlim.statements).toBe(1);

    const [rule] = await db.insert(orderingRules).values({
      workspaceId: workspace.id,
      portalAccountId: account.id,
      name: 'Local rule',
    }).returning();
    const populated = await measure();
    const populatedSlim = await measure({ includeRules: false });
    expect(populated.result.rules.map(({ id }) => id)).toEqual([rule.id]);
    expect(populatedSlim.result).toEqual({ ...populated.result, rules: [] });
    expect(populated.statements - populatedSlim.statements).toBe(4);
  } finally {
    await close();
  }
});
