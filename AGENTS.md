# AGENTS.md

Multi-tenant RuPay card benefit tracker (Indian card network). Shared catalog of `(bank, card_type) → benefits`; generates per-period instances (quarterly/half-yearly/annual/monthly) and tracks the two-stage **Benefit → Coupon** lifecycle (order → coupon received → used/sold, with derived `Lapsed` and `Coupon Expired` states) using AES-256-GCM encrypted voucher codes.

## Boundaries

- **Always:**
  - Read the relevant sub-guide before editing: [web/AGENTS.md](web/AGENTS.md) for `web/`, [worker/AGENTS.md](worker/AGENTS.md) for `worker/`, [REQUIREMENTS.md](REQUIREMENTS.md) for product rules, [docs/README.md](docs/README.md) for feature docs/runbooks.
  - Enforce all business logic, constraints, and state transitions in `web/src/domain/` and `web/src/actions/` (UI checks are UX only).
  - Run relevant verification checks before finishing (`npm test`, `npm run lint`, `npm run build` in `web/`; `npm run typecheck`, `npm test`, `npm run build` in `worker/`).
  - Auto-commit and push backward-compatible, non-schema, zero-data-loss changes to `main` after checks pass; stage only files you changed.
- **Ask first:**
  - Schema changes/migrations touching production, destructive DB operations, or deleting user data.
  - Product scope changes, new external paid services, or opening public signup.
  - Changes affecting auth, encryption keys, or CI/deployment credentials.
- **Never:**
  - Commit `.env*`, `*.xlsx` (live card codes/PINs), voucher codes, booking IDs, OTPs, or PINs.
  - Log voucher codes, booking IDs, OTPs, phone numbers, or chat IDs; mask voucher codes in UI unless explicitly revealed.
  - Let the browser query Postgres directly, take `workspaceId` from caller input, weaken composite FKs, or put app tables in `public`.
  - Expose encryption keys as `NEXT_PUBLIC_*` or deploy manually via `npx vercel --prod` (push to `main` deploys Vercel `bom1`).

## Communication

- **Default to business logic, high-level architecture, and functional flows** — not implementation internals. The owner works at the product and architecture level, not line-by-line code.
- **Do not mention code files, functions, methods, classes, variables, or low-level DOM/API details** (e.g., `llm-gateway-agent.ts`, `collectAll(...)`, `getBoundingClientRect()`) in responses, status updates, or summaries **unless explicitly asked** for code-level details.
- Explain **what** changed or went wrong, **why** it matters, **which component or flow** is affected (e.g., "ordering worker — Juspay payment screen detection"), and **what happens next** in plain language.

## Repo map

| Path | Role |
|---|---|
| `web/` | Next.js 15 App Router app (`src/domain/`, `src/actions/`, `src/app/(app)/`, `src/lib/`, `src/db/schema.ts`, `scripts/`). |
| `worker/` | Standalone Node ordering worker; imports `../web/src/db/schema.ts` and `../web/src/domain/`. Cloud Run Job via `worker/src/batch.ts`. |
| `web/drizzle/` | SQL migrations (`_journal.json`). Replayed automatically by PGlite in tests. |
| `catalog-lists/` | Reference lists for curating the shared catalog. |
| `docs/` | Feature specs, runbooks, rationale index (`RH#N`), backlog. See [docs/README.md](docs/README.md). |

## Commands

```bash
./scripts/verify.sh [web|worker|all]   # run full verification loop

# web/
npm run dev | build | test | lint
npm run db:generate            # after editing web/src/db/schema.ts
npm run db:migrate:preprod     # apply migrations to preprod
npm run db:migrate:prod        # apply migrations to prod (verify ref kdtkvzbkppdqjjqzinbi)

# worker/
npm run dev | typecheck | test | build | start
```

## Core invariants

- **`Ctx` pattern:** Domain functions take `Ctx { userId, workspaceId, role, db, today }` first (`web/src/lib/context.ts`). Never import `@/db` or read session/env in `web/src/domain/`. `today` is `YYYY-MM-DD` in `Asia/Kolkata`.
- **Tenancy & lockdown:** App-layer isolation (`workspace_id` from session + composite FKs `(workspace_id, id)`). All tables live in Postgres schema `app`, never `public` (blocks PostgREST anon access).
- **DB environments:** Prod ref `kdtkvzbkppdqjjqzinbi` (default workspace `c55818d7-7fcd-49a6-a270-cb908a9a0840`); Preprod ref `vxqexizifbzknsscicck` (default workspace `5c0f1e32-9179-47c7-8623-145ebd4fa6f8`). Never assume `web/.env.local` points to prod.
- **Connection:** Always Supabase transaction pooler `:6543` with `prepare: false` (`web/src/db/index.ts`).
- **Crypto:** AES-256-GCM (`web/src/lib/crypto.ts`) with instance ID as associated data; decrypt only in explicit reveal action.
- **Conventions:** Conventional commits (`feat(scope): ...`, `fix(scope): ...`, `docs: ...`). Branches `feat/...` or `fix/...` off `main`.
- **Spec pointers:** Product scope → [REQUIREMENTS.md](REQUIREMENTS.md) (wins over `PLAN.md`). Architecture summary → [PLAN.md](PLAN.md). Rationale `RH#N` → [docs/review-history.md](docs/review-history.md). Work queue → [docs/backlog.md](docs/backlog.md).
