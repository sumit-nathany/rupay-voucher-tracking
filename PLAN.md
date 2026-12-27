# RuPay Voucher Tracker — Architecture Summary

Slim architecture reference. Product scope: [REQUIREMENTS.md](REQUIREMENTS.md). Live schema source of truth: [`web/src/db/schema.ts`](web/src/db/schema.ts). Rationale index (`RH#N`): [docs/review-history.md](docs/review-history.md).

> Full pre-build v8.0 narrative, original v1 DDL, and Excel seeding notes live in git history (`git log --oneline -- PLAN.md`).

## Deployment topology

| Component | Platform | Region |
|---|---|---|
| Next.js 15 app + Server Actions | Vercel (auto-deploy on `main`) | `bom1` (Mumbai) |
| Postgres + Auth | Supabase (pooler `:6543`, `prepare: false`) | `ap-south-1` (Mumbai) |
| Ordering worker | Google Cloud Run Job + Cloud Scheduler | `asia-south1` (Mumbai) |
| Source | GitHub (private) | — |

Dual DB environments (prod `kdtkvzbkppdqjjqzinbi` vs preprod `vxqexizifbzknsscicck`): see [docs/environments-and-deployment.md](docs/environments-and-deployment.md).

## Stack

- **Web:** Next.js 15 App Router, React 19, TypeScript, Tailwind v4, shadcn/ui, Drizzle ORM (`postgres-js`), Vitest + PGlite.
- **Worker:** Node + esbuild (`worker/build.mjs`), Playwright stealth, external ReCaptcha Solver Cloud Run service.
- **Auth:** Supabase Auth, invite-only (public self-signup disabled); middleware validates session, `getCtx()` resolves workspace membership per request.

## Key architectural decisions

- **Non-public schema (`app`):** `schemaFilter: ["app"]` in `web/drizzle.config.ts`. Prevents Supabase PostgREST (reachable via public anon key) from seeing any app table.
- **App-layer tenant isolation + composite FKs:** RLS does not protect pooled app connections; isolation relies on session-derived `workspace_id` query scoping, composite FKs `(workspace_id, id)` on per-workspace tables, and per-action tenant-isolation tests (reads included).
- **`Ctx` pattern:** `web/src/domain/` contains pure functions taking `Ctx { userId, workspaceId, role, db, today }` (`Asia/Kolkata`). No `@/db`, session, or env imports.
- **Catalog versioning:** `benefits` (stable identity) + `benefit_catalog_versions` (`effective_from`/`effective_to`). Frequency change forks a new identity. See [REQUIREMENTS.md §4](REQUIREMENTS.md#4-catalog--versioning).
- **Period generation & withdrawal sweep:** idempotent, runs on every period view in one DB transaction (`web/src/domain/`). `effective_from <= today` and `period_end >= card.tracking_from`. Stateless sweep toggles `Not Ordered` ↔ `Withdrawn` for `period_end >= today`; leaves `Lapsed` (`period_end < today`) alone.
- **Encryption:** AES-256-GCM (`web/src/lib/crypto.ts`) binding ciphertext to row ID as associated data.
- **Portal ordering automation:** portal credentials encrypted in DB; worker shares `web/src/db/schema.ts` and `web/src/domain/`. See [docs/automated-rupay-ordering-architecture.md](docs/automated-rupay-ordering-architecture.md) and [docs/worker-hosting-runbook.md](docs/worker-hosting-runbook.md).
- **Reminders:** implemented (`computeDueReminders`, `reminder_log` dedupe, Telegram/email channels, in-app attention bell; WhatsApp gated behind `CHANNELS_ENABLED`).

## Current status

- **Built:** core tracker (dashboard, benefits, wallet, cards, holders, accounts, overrides, admin catalog + card-type requests), reminders & attention centre, pagination/filters/bulk actions, automated ordering worker + Cloud Run deploy workflow, CI migration guard (`.github/workflows/migration-guard.yml`).
- **Planned / deferred:** voucher-delivery email ingestion, WhatsApp Meta template approval, zero-knowledge encryption, public launch groundwork (privacy/deletion/rate limiting, scaling). See [docs/README.md](docs/README.md).

## Open items

- **Inactive card / card-type stale `Not Ordered` instances:** currently skipped by generation and left as `Not Ordered` by the sweep (`RH#4`). Revisit if confusing.
- **Missing-expiry nudge:** candidate 4th reminder type for `Coupon Received` instances with no expiry date.
- **Worker scheduler state:** verify current status in [docs/worker-scheduler-not-deployed.md](docs/worker-scheduler-not-deployed.md).
