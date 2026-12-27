# RuPay Voucher Tracker

Multi-tenant web app (Next.js 15, Drizzle, Supabase Postgres, Tailwind v4) for tracking RuPay card benefits across banks, cards, and family members — replacing an Excel tracker.

## Quick start

```bash
cd web && npm install && npm run dev
```

For automated ordering worker work:

```bash
cd worker && npm install && npm run typecheck && npm test
```

## Documentation

- **[AGENTS.md](AGENTS.md)** — Agent rules, boundaries, commands, and progressive-disclosure router.
- **[REQUIREMENTS.md](REQUIREMENTS.md)** — Authoritative product scope and domain rules.
- **[PLAN.md](PLAN.md)** — Slim architecture summary and key decisions.
- **[docs/README.md](docs/README.md)** — Index of all specs, runbooks, references, and future designs.
