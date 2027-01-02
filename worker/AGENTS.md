# worker/AGENTS.md

Scoped rules for the automated RuPay ordering worker (`worker/`). Global rules, boundaries & communication style (no code files/functions unless asked): [../AGENTS.md](../AGENTS.md).

## Shared code & build

- Imports `../web/src/db/schema.ts` and `../web/src/domain/` via relative paths (not a separate package).
- Bundled with esbuild (`build.mjs`); Cloud Run Job entry point is `src/batch.ts`.
- Run from `worker/`:
  ```bash
  npm run typecheck   # tsc --noEmit
  npm test            # vitest run
  npm run build       # esbuild bundle
  ```

## RuPay portal invariants

- **20-minute cooldown:** `POST /api/Select/addUserTransaction` creates an order (`RUPS-*`) in `Initiated` state and locks the benefit + account for **20 min**. If 3DS OTP fails/times out/aborts, Truztee drops or marks it `Failure` after 20 min and unlocks the benefit. **Never** assume an abandoned attempt burnt the benefit; wait 20 min before retrying.
- **Entitlement scoping is `(portal_account, card_type, period)`:** The portal limits redemptions per `(portal_account, bank_card_type, period)`, NOT per physical card. Multiple cards of the same type require separate portal accounts to redeem the same benefit in one period.

## Environment & ops

- Required env vars: `WORKER_DATABASE_URL` (or `DATABASE_URL`), `PORTAL_CREDENTIAL_ENCRYPTION_KEY`, `CAPTCHA_SERVICE_URL` (external ReCaptcha Solver Cloud Run service — worker never solves CAPTCHAs itself), `RECAPTCHA_SOLVER_KEY`, `GEMINI_API_KEY`, `HEADLESS`, `USE_BROWSER_RUNNER`.
- Portal credentials live encrypted in Postgres and are decrypted per account at runtime (no file-based sessions).
- Deployment & ops: [../docs/worker-hosting-runbook.md](../docs/worker-hosting-runbook.md) and `.github/workflows/worker-deploy.yml`.
- **GCP project boundary:** Deploy the worker to `rupay-order-worker-prod` — **never** into `rupay-solver-prod` (reserved exclusively for the external ReCaptcha Solver service).
- Logs: `npm run logs` / `npm run logs:tail`. Never log OTPs, phone numbers, voucher codes, or booking IDs.
