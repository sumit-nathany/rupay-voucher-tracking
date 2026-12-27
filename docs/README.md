# Docs Index

Quick map of `docs/` so agents only read what is relevant and authoritative.

## Active / Operational

| File | Purpose |
|---|---|
| [environments-and-deployment.md](environments-and-deployment.md) | Dual DB topology (prod vs preprod), migration guard, deployment steps. |
| [worker-hosting-runbook.md](worker-hosting-runbook.md) | Operating and deploying the Cloud Run ordering worker via `worker/infra/`. |
| [automated-rupay-ordering-architecture.md](automated-rupay-ordering-architecture.md) | Current architecture and portal discoveries for automated ordering. |
| [captcha-solving-backends.md](captcha-solving-backends.md) | External ReCaptcha Solver service contract used by `worker/`. |
| [backlog.md](backlog.md) | Living queue of small, agent-pickable tasks (currently empty; v1 `A-01`–`D-12` done). |

## Reference

| File | Purpose |
|---|---|
| [review-history.md](review-history.md) | `RH#N` rationale index behind subtle catalog/generation/isolation rules. |
| [rupay-portal-api.md](rupay-portal-api.md) | Observed RuPay Select portal API endpoints and payloads (unofficial, Oct 2026). |
| [whatsapp-templates.md](whatsapp-templates.md) | Meta utility template spec for `A-04` (gated on approval). |

## Planned / Future (not yet implemented)

| File | Purpose |
|---|---|
| [voucher-email-ingestion-requirements.md](voucher-email-ingestion-requirements.md) | Proposed requirements for inbound voucher email ingestion. |
| [voucher-email-ingestion-implementation-plan.md](voucher-email-ingestion-implementation-plan.md) | Proposed implementation plan for email ingestion. |
| [zero-knowledge-encryption.md](zero-knowledge-encryption.md) | Design for user-held encryption keys (pre-public-launch). |
| [scaling-and-public-launch-strategy.md](scaling-and-public-launch-strategy.md) | Roadmap for moving from invite-only to public SaaS. |
| [scalability-and-10k-architecture-blueprint.md](scalability-and-10k-architecture-blueprint.md) | Target architecture for ~10K users. |

## Historical / Reconciled / Point-in-time

| File | Purpose |
|---|---|
| [automated-rupay-ordering-requirements.md](automated-rupay-ordering-requirements.md) | Original pre-build ordering requirements (ordering is now merged on `main`). |
| [automated-rupay-ordering-implementation-plan.md](automated-rupay-ordering-implementation-plan.md) | Original pre-build ordering plan (36 KB; check code for live behavior). |
| [worker-scheduler-not-deployed.md](worker-scheduler-not-deployed.md) | Point-in-time note (2026-10-23) on Cloud Scheduler status. |
| [REVIEW_PROMPT.md](REVIEW_PROMPT.md) | Reusable external spec-review prompt harness. |
