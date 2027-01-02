# web/AGENTS.md

Scoped rules for the Next.js 15 app (`web/`). Global rules, boundaries & communication style (no code files/functions unless asked): [../AGENTS.md](../AGENTS.md).

## Verification loop

Run from `web/` after edits:
```bash
npm test          # vitest run (PGlite replays all web/drizzle/ migrations)
npm run lint      # eslint
npm run build     # production compile & typecheck
```

## Database migrations (strict backward compatibility)

Every migration MUST leave the **currently live** app working if new UI code is delayed or rolled back:
- **Additive only:** new tables/indexes/views are safe; new columns MUST be nullable or have a safe `DEFAULT`.
- **Never in one migration:** drop/rename used columns or tables, alter column types incompatibly, remove/rename referenced enum values, or add restrictive constraints (`CHECK`/`UNIQUE`/FK) current code could violate.
- **Expand-and-contract:** add nullable → deploy dual-write/read → backfill → deploy new-only → drop old in a later release.
- **Workflow:** edit `src/db/schema.ts` → `npm run db:generate` → inspect SQL & `drizzle/meta/_journal.json` → `npm test` → `npm run build` → `npm run db:migrate:prod` (**verify ref `kdtkvzbkppdqjjqzinbi`**, never preprod `vxqexizifbzknsscicck`) → push `main`. Vercel does NOT run migrations.
- **Guardrails:** `web/.env.local` is often preprod; use `PROD_DATABASE_URL` / `web/.env.prod` for prod. `.githooks/pre-push` and `.github/workflows/migration-guard.yml` guard migration state.

## Testing

- Tests sit beside source as `*.test.ts`. Use `createTestDb()` (`src/test/db.ts`) — fresh PGlite per file, no `DATABASE_URL` needed.
- Every Server Action (`src/actions/`) requires a **tenant-isolation test** proving workspace A cannot read, write, or reference workspace B's rows by ID (reads and reveal-code included).

## UI & error handling

- Before designing, editing, or reviewing web UI, read and follow [UI and UX guidelines](../docs/ui-ux-guidelines.md).

- **In-place editing & drawer/modal stability:**
  1. Keep one permanent container (e.g. `<form>`); swap read-only value ↔ input in place at uniform row height (`min-h-[44px]`).
  2. Keep primary action buttons (`Edit` ↔ `Save`) permanently mounted; toggle label/style/`onClick` only (unmounting drops focus to `document.body`, breaking Radix focus traps/DismissableLayer).
  3. Preserve `.overflow-y-auto` `scrollTop` across edit/cancel transitions.
  4. Never clear loaded entity state on transient ticks when ID hasn't changed (`if (inst?.id !== instanceId) setInst(null)`).
  5. Use styled native `<select>` inside drawers/dialogs (avoid nested Radix `<Select>` portals).
- **Error visibility:** Never swallow errors silently in Server Components or actions. Log `console.error('[component]', err)` and pass `err instanceof Error ? err.message : String(e)` to `<ErrorPanel message={...} />`.
