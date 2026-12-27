/**
 * Batch entry point for the ordering worker.
 *
 * This is exactly what the Google Cloud Run Job executes, once per hour.
 * Each execution:
 *
 *   1. installs log redaction,
 *   2. opens the ordering job run record,
 *   3. walks every connected portal account, skipping any whose workspace has
 *      automation paused and any that has no eligible candidate,
 *   4. lets the browser runner place at most one order per eligible account,
 *   5. closes the job run record with aggregate counts and exits.
 *
 * It holds no state between executions: the 24-hour cooldown lives in the
 * database (`app.portal_accounts.cooldown_until`), so a sweep that finds an
 * account still cooling down simply does nothing for it. See
 * docs/automated-rupay-ordering-architecture.md §3 and
 * docs/review-history.md RH#15.
 *
 * Two modes:
 *
 *   - **live** (default): orders through the real browser.
 *   - **plan only** (`USE_BROWSER_RUNNER=false`): evaluates eligibility and
 *     reports what *would* be ordered, without reserving, launching a
 *     browser, or writing an attempt. This is how a deployment is validated
 *     before it is allowed near a live portal.
 *
 * Exit codes: 0 when the run completed (even if individual accounts
 * failed), 1 on a fatal error (database, configuration, or an unhandled
 * exception) so Cloud Run records the execution as failed.
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../../web/src/db/schema';
import type { Database } from '../../web/src/lib/context';
import { today as todayInIST } from '../../web/src/lib/periods';
import { recoverExpiredAttempts } from '../../web/src/domain/automation-worker';
import { syncGlobalOrderingQueue } from '../../web/src/domain/ordering-queue';
import { dispatchDueRemindersForAllWorkspaces } from '../../web/src/domain/reminders';
import { getEmailClient } from '../../web/src/lib/email-client';
import { getTelegramClient } from '../../web/src/lib/telegram-client';
import { getWhatsAppClient } from '../../web/src/lib/whatsapp-client';
import { installLogRedaction } from './lib/redact';
import { isSolverServiceConfigured } from './captcha-service-client';
import { selectCandidateForAccount } from './candidate-selection';

const HEADLESS = process.env.HEADLESS !== 'false';
const PLAN_ONLY = process.env.USE_BROWSER_RUNNER === 'false';

async function main() {
  installLogRedaction();

  const dbUrl = process.env.WORKER_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('[worker] Fatal: WORKER_DATABASE_URL or DATABASE_URL is required');
    process.exit(1);
  }

  if (!process.env.PORTAL_CREDENTIAL_ENCRYPTION_KEY) {
    console.error(
      '[worker] Fatal: PORTAL_CREDENTIAL_ENCRYPTION_KEY is required. Without it, ' +
        'payment details cannot be decrypted and no benefit would ever be eligible. ' +
        'It must be the key for the same environment as the database.',
    );
    process.exit(1);
  }

  // The worker never solves CAPTCHAs itself — it delegates to the external
  // ReCaptcha Solver service. Without it configured, every login challenge
  // would fail, so fail fast with a clear message.
  if (!(await isSolverServiceConfigured())) {
    console.error(
      '[worker] Fatal: CAPTCHA_SERVICE_URL is not set or the solving service is not reachable. ' +
        'The worker delegates all CAPTCHA solving to the external service and cannot solve challenges itself.',
    );
    process.exit(1);
  }
  console.log('[worker] captcha: external solving service configured and reachable');

  const client = postgres(dbUrl, { max: 5 });
  const db = drizzle(client, { schema }) as unknown as Database;

  console.log(`[worker] Batch run starting at ${new Date().toISOString()}`);
  console.log(
    `[worker] Mode: ${PLAN_ONLY ? 'plan only (no orders will be placed)' : 'live (real browser)'}`,
  );

  // 1. Open the job run record.
  const [jobRun] = await db
    .insert(schema.orderingJobRuns)
    .values({
      scheduledFor: new Date(),
      startedAt: new Date(),
      status: 'running',
    })
    .returning();

  let accountsProcessed = 0;
  let ordersConfirmed = 0;
  let ordersFailed = 0;
  let status: 'completed' | 'failed' = 'completed';

  try {
    // 1.5 Recover expired reserved/submitting attempts via shared domain helper.
    const recovered = await recoverExpiredAttempts(db);
    if (recovered.cancelled > 0 || recovered.uncertain > 0) {
      console.log(
        `[worker] Auto-recovered attempts: ${recovered.cancelled} reserved->cancelled, ${recovered.uncertain} submitting->uncertain.`,
      );
    }

    // 2. Every connected portal account, across all workspaces.
    const accounts = await db
      .select({
        id: schema.portalAccounts.id,
        workspaceId: schema.portalAccounts.workspaceId,
        label: schema.portalAccounts.label,
        cooldownUntil: schema.portalAccounts.cooldownUntil,
      })
      .from(schema.portalAccounts)
      .where(eq(schema.portalAccounts.status, 'connected'));

    if (accounts.length === 0) {
      console.log('[worker] No connected portal accounts. Nothing to do.');
    }

    // 3. Workspaces that have automation switched off are skipped entirely.
    const workspaceIds = Array.from(new Set(accounts.map((a) => a.workspaceId)));
    const pausedWorkspaces = new Set<string>();
    if (workspaceIds.length > 0) {
      const settings = await db
        .select({
          workspaceId: schema.automationSettings.workspaceId,
          enabled: schema.automationSettings.enabled,
        })
        .from(schema.automationSettings)
        .where(inArray(schema.automationSettings.workspaceId, workspaceIds));
      for (const s of settings) {
        if (!s.enabled) pausedWorkspaces.add(s.workspaceId);
      }
    }

    const today = todayInIST();

    // 3.5 Sync the global ordering queue once per active workspace before the
    // account loop, then pass `skipSync: true` to per-account selection so
    // multi-account workspaces do not re-sync and re-decrypt on every account.
    for (const wId of workspaceIds) {
      if (pausedWorkspaces.has(wId)) continue;
      try {
        await syncGlobalOrderingQueue({
          userId: 'system',
          workspaceId: wId,
          role: 'admin',
          db,
          today,
        });
      } catch (err) {
        console.warn(
          `[worker] syncGlobalOrderingQueue warning for workspace ${wId}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    for (const account of accounts) {
      if (pausedWorkspaces.has(account.workspaceId)) {
        console.log(
          `[worker] Skipping account "${account.label}": automation is paused for its workspace.`,
        );
        continue;
      }

      try {
        // The candidate lookup honours the account's 24-hour cooldown and the
        // workspace's automation switch, so it is the eligibility check. It
        // uses the same selection the runner uses, so the plan-only preview
        // below is exactly what a live run would do.
        const candidate = await selectCandidateForAccount(db, account, today, {
          skipSync: true,
        });

        if (!candidate) {
          const inCooldown =
            account.cooldownUntil && new Date(account.cooldownUntil) > new Date();
          const reason = inCooldown
            ? `in its 24h cooldown until ${new Date(account.cooldownUntil!).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`
            : 'no eligible candidate (no matching rule, card not mapped, or no valid payment details)';
          console.log(`[worker] Account "${account.label}": ${reason}.`);
          continue;
        }

        if (PLAN_ONLY) {
          const [detail] = await db
            .select({ lastDigits: schema.cards.lastDigits })
            .from(schema.cards)
            .where(eq(schema.cards.id, candidate.cardId));
          console.log(
            `[worker] PLAN: would order instance ${candidate.instanceId} on card ••${detail?.lastDigits ?? '????'} by ${account.label} (deadline ${candidate.orderDeadline}).`,
          );
          continue;
        }

        // 4. Lazy-load the browser runner only when placing a live order so
        // idle, cooldown, and plan-only runs avoid loading playwright-extra,
        // stealth plugins, and LLM modules.
        const { runBrowserTest } = await import('./browser-runner');
        const result = await runBrowserTest({
          portalAccountId: account.id,
          headless: HEADLESS,
          jobRunId: jobRun.id,
          db,
          preselectedCandidate: candidate,
        });

        if (result.attempted) {
          accountsProcessed++;
          if (result.reason && result.reason !== 'ordered') {
            console.log(
              `[worker] Account "${result.accountLabel ?? account.label}" did not complete an order (${result.reason}).`,
            );
          }
        }
      } catch (err) {
        // An account-level failure must not abort the whole sweep.
        ordersFailed++;
        console.error(
          `[worker] Account "${account.label}" failed:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    // 5. Aggregate counts from the attempts this run created.
    if (!PLAN_ONLY) {
      const attempts = await db
        .select({ state: schema.portalOrderAttempts.state })
        .from(schema.portalOrderAttempts)
        .where(eq(schema.portalOrderAttempts.jobRunId, jobRun.id));

      ordersConfirmed = attempts.filter((a) => a.state === 'confirmed').length;
      const failedByAttempt = attempts.filter((a) =>
        ['failed_pre_submit', 'uncertain', 'cancelled'].includes(a.state),
      ).length;
      ordersFailed = Math.max(ordersFailed, failedByAttempt);
    }

    console.log(`[worker] Batch run complete:`, {
      jobRunId: jobRun.id,
      mode: PLAN_ONLY ? 'plan-only' : 'live',
      accountsProcessed,
      ordersConfirmed,
      ordersFailed,
    });

    // 6. Sweep proactive reminder digests across workspaces (skipped in --plan-only).
    if (!PLAN_ONLY) {
      try {
        // Resolve each workspace admin's confirmed Supabase login email via the
        // Supabase Admin API (the worker DB role cannot read schema `auth`).
        const workspaceLoginEmails = new Map<string, string[]>();
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
        const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
        if (supabaseUrl && serviceKey) {
          try {
            const memberRows = await client<{ workspace_id: string; user_id: string }[]>`
              SELECT workspace_id, user_id
              FROM app.workspace_members
              WHERE role = 'admin'
            `;
            const uniqueUserIds = Array.from(new Set(memberRows.map((m) => m.user_id)));
            const emailCache = new Map<string, string | null>();
            const lookups = await Promise.allSettled(
              uniqueUserIds.map(async (userId) => {
                const uRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
                  headers: {
                    apikey: serviceKey,
                    Authorization: `Bearer ${serviceKey}`,
                  },
                  signal: AbortSignal.timeout(5000),
                });
                if (!uRes.ok) return { userId, email: null };
                const u = (await uRes.json()) as {
                  email?: string;
                  email_confirmed_at?: string | null;
                };
                return {
                  userId,
                  email: u.email && u.email_confirmed_at ? u.email.trim() : null,
                };
              }),
            );
            for (const res of lookups) {
              if (res.status === 'fulfilled') {
                emailCache.set(res.value.userId, res.value.email);
              }
            }
            for (const m of memberRows) {
              const email = emailCache.get(m.user_id);
              if (email) {
                const list = workspaceLoginEmails.get(m.workspace_id) ?? [];
                if (!list.includes(email)) list.push(email);
                workspaceLoginEmails.set(m.workspace_id, list);
              }
            }
          } catch (lookupErr) {
            console.warn(
              '[worker] Could not resolve workspace login emails:',
              lookupErr instanceof Error ? lookupErr.message : String(lookupErr),
            );
          }
        } else {
          console.warn(
            '[worker] Skipping email reminders: NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set.',
          );
        }

        const reminderSummary = await dispatchDueRemindersForAllWorkspaces(
          db,
          {
            telegram: getTelegramClient(),
            email: getEmailClient(),
            whatsapp: getWhatsAppClient(),
          },
          todayInIST(),
          new Date(),
          process.env.APP_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL,
          workspaceLoginEmails,
        );
        console.log('[worker] Reminder sweep complete:', reminderSummary);
      } catch (remErr) {
        console.error(
          '[worker] Reminder sweep failed:',
          remErr instanceof Error ? remErr.message : String(remErr),
        );
      }
    }
  } catch (err) {
    status = 'failed';
    console.error(
      '[worker] Fatal error during batch run:',
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    await db
      .update(schema.orderingJobRuns)
      .set({
        status,
        finishedAt: new Date(),
        accountsProcessed,
        ordersConfirmed,
        ordersFailed,
      })
      .where(eq(schema.orderingJobRuns.id, jobRun.id));

    await client.end();
  }

  process.exit(status === 'failed' ? 1 : 0);
}

main().catch((err) => {
  installLogRedaction();
  console.error('[worker] Unhandled fatal error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
