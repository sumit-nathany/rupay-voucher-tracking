# Docs Index

Quick map of `docs/` so agents only read what is relevant and authoritative.

## Active / Operational

| File | Purpose |
|---|---|
| [environments-and-deployment.md](environments-and-deployment.md) | Dual DB topology (prod vs preprod), migration guard, deployment steps. |
| [worker-hosting-runbook.md](worker-hosting-runbook.md) | Operating and deploying the Cloud Run ordering worker via `worker/infra/`. |
| [automated-rupay-ordering-architecture.md](automated-rupay-ordering-architecture.md) | Current architecture and portal discoveries for automated ordering. |
| [captcha-solving-backends.md](captcha-solving-backends.md) | External ReCaptcha Solver service contract used by `worker/`. |
| [ui-ux-guidelines.md](ui-ux-guidelines.md) | Shared visual, responsive, and interaction guidelines for web UI work. |
| [backlog.md](backlog.md) | Living queue of small, agent-pickable tasks (currently empty; v1 `A-01`–`D-12` done). |

## Reference

| File | Purpose |
|---|---|
| [review-history.md](review-history.md) | `RH#N` rationale index behind subtle catalog/generation/isolation rules. |
| [slop-audit-follow-up.md](slop-audit-follow-up.md) | Remaining cleanup candidates, context and review risks. |
| [rupay-portal-api.md](rupay-portal-api.md) | Observed RuPay Select portal API endpoints and payloads (unofficial, Oct 2026). |
| [woohoo-wallet-api.md](woohoo-wallet-api.md) | Observed Woohoo wallet GraphQL & OTP login endpoints (unofficial, Dec 2026). |
| [whatsapp-templates.md](whatsapp-templates.md) | Meta utility template spec for `A-04` (gated on approval). |

## Planned / Future (not yet implemented)

| File | Purpose |
|---|---|
| [voucher-email-ingestion-requirements.md](voucher-email-ingestion-requirements.md) | Proposed requirements for inbound voucher email ingestion. |
| [voucher-email-ingestion-implementation-plan.md](voucher-email-ingestion-implementation-plan.md) | Proposed implementation plan for email ingestion. |
| [zero-knowledge-encryption.md](zero-knowledge-encryption.md) | Design for user-held encryption keys (pre-public-launch). |
| [scalability-and-10k-architecture-blueprint.md](scalability-and-10k-architecture-blueprint.md) | Public launch strategy & target architecture for ~10K users. |

## Historical / Reference tools

| File | Purpose |
|---|---|
| [REVIEW_PROMPT.md](REVIEW_PROMPT.md) | Reusable external spec-review prompt harness. |

*(Pre-build ordering proposals and the 2026-10-23 scheduler snapshot were pruned; retrieve from git history if needed.)*
