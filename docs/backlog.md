# Product Backlog — RuPay Voucher Tracker

Living queue of small, agent-pickable improvements. Product scope: [REQUIREMENTS.md](../REQUIREMENTS.md). Repo rules: [AGENTS.md](../AGENTS.md).

## Template for new items

```markdown
### <ID> — <Short title>
- **Priority / Effort:** P0|P1|P2|P3 · S|M|L
- **Problem:** 1–2 lines.
- **Acceptance criteria:**
  - [ ] ...
- **Files to touch:** ...
- **Migrations:** None | Additive only (describe).
```

## Open items

*(Queue is currently empty. Previous v1 items `A-01`–`D-12` are complete; full specs live in git history.)*

## Done (completed v1 queue)

- **Area A (Reminders):** `A-01` engine, `A-02` Telegram digest, `A-03` email digest, `A-04` WhatsApp adapter (gated on template approval), `A-05` `/profile` prefs UI, `A-06` in-app attention bell.
- **Area B (Work queue):** `B-01` active filter chips, `B-02` search-scope filter clarity, `B-03` bulk status actions, `B-04` server-side pagination, `B-05` attention saved views, `B-06` SQL `offerKind`/`lapsed` filtering.
- **Area C (Resilience, onboarding, safety):** `C-01` error boundaries & retryable `ErrorPanel`, `C-02` guarded server fetches, `C-03` surfaced client action errors, `C-04` curation status badges, `C-05` card-type request flow, `C-06` redundant `add`-override detection, `C-07` onboarding wizard, `C-08` shared worker attempt-reservation flow, `C-09` unified `Asia/Kolkata` today, `C-10` pre-push & CI migration guard.
- **Area D (A11y, search, polish):** `D-01` table semantics, `D-02` accessible row names & focus restore, `D-03` filter labels & live counts, `D-04` `EmptyState` `role="status"`, `D-05`/`D-06` search/filter across pages & catalog, `D-07` mobile scroll/width, `D-08` dead chrome removed, `D-09` log redaction, `D-10` empty states, `D-11` filter-option load warnings, `D-12` uncurated catalog warnings.
