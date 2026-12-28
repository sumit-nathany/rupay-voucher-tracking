/**
 * Synthetic DB latency benchmark. The real sweep runs against a mock DB with
 * muted workspaces, so it makes no network calls or database changes.
 * Run: npx tsx scripts/perf/reminder-sweep.ts [workspace count] [query delay ms]
 */
import type { Database } from '../../src/lib/context';
import { dispatchDueRemindersForAllWorkspaces } from '../../src/domain/reminders';

async function main() {
  const count = Number(process.argv[2] ?? 100);
  const delay = Number(process.argv[3] ?? 10);
  let calls = 0;
  const workspaces = Array.from({ length: count }, (_, i) => ({
    id: `workspace-${i}`, muted: true, digestHourIst: 9,
  }));
  class Query {
    private isWorkspaceList = false;
    from() { return this; }
    leftJoin() { return this; }
    where() { return this; }
    limit() { return this; }
    orderBy() { this.isWorkspaceList = true; return this; }
    then(resolve: (rows: typeof workspaces) => void) {
      calls++;
      setTimeout(() => resolve(this.isWorkspaceList ? workspaces : [{ id: 'settings', muted: true, digestHourIst: 9 }]), delay);
    }
  }
  const db = { select: () => new Query() } as unknown as Database;
  const start = performance.now();
  const result = await dispatchDueRemindersForAllWorkspaces(db, {}, '2026-12-28');
  console.log(JSON.stringify({ count, delay, queries: calls, elapsedMs: +(performance.now() - start).toFixed(1), result }));
}

void main();
