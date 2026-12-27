# RuPay Voucher Tracker — Requirements

Authoritative on **what** the product must do (wins over `PLAN.md` on scope). Implementation details: [PLAN.md](PLAN.md). Rationale markers `RH#N`: [docs/review-history.md](docs/review-history.md).

## 1. Core concept

RuPay Benefits program tracker across banks, cards, and family/friends under one login (replacing an Excel tracker).

Two distinct stages/actions (avoid ambiguous "redeem"):
1. **Order** the benefit on the RuPay Benefits portal → produces a coupon code (often days later).
2. **Use** (or sell) the coupon code at the merchant before its own expiry (30 days–1 year, independent of period end).

| Dimension | Benefit | Coupon |
|---|---|---|
| Time window | `period_start`–`period_end` / `order_deadline` | `expiry_date` (independent of period) |
| Core question | "Did I order in time?" | "Can I spend/sell before expiry?" |
| Derived missed/expired state | `Lapsed` (`Not Ordered` & `period_end < today`) | `Coupon Expired` (`Coupon Received`, unsold & `expiry_date < today`) |
| Primary view | Benefits (`/benefits`) | Coupons (`/coupons`) |

RuPay limits ordering to **1 benefit per portal account per 24h**, so users track multiple holders' cards under one workspace.

## 2. Scope

**Built / in scope:**
- RuPay Benefits program only (not a general rewards tracker or bulk voucher trading; only per-instance `sold_for` is tracked).
- Multi-tenant architecture (`workspace` boundary), **invite-only** via Supabase admin-invite-by-email (public self-signup disabled).
- Shared global reference catalog `(bank, card_type) → benefits`, admin-managed at `/admin/catalog` with user-submitted missing card-type requests.
- Per-card `add` / `suppress` overrides (simple on/off, persists indefinitely); redundant `add` overrides surfaced when catalog catches up.
- Quarter-aware instance tracking with carry-forward for half-yearly/annual benefits, server-side pagination/filtering, bulk status updates, and "Needs attention" saved views.
- Mobile-friendly **Coupons** (`/coupons`, with `/wallet` redirecting): unused (`Coupon Received`, unsold) coupons with category/merchant chips & search across two tabs — `Active` (ready to spend, including due-today & no-expiry) and `Expired` (`expiry_date < today`, with inline **Fix expiry** so inaccurate dates can be corrected and moved back to `Active`); shows merchant, value, masked code with on-demand **Reveal** → **Copy**, and one-tap **Mark as used** (with undo).
- **Reminders & attention centre:** expiry, order-lapse, stale-order reminders; Telegram/email channels + `/profile` prefs + in-app attention bell.
- Optional portal ordering automation (see [docs/automated-rupay-ordering-architecture.md](docs/automated-rupay-ordering-architecture.md)).

**Deferred / out of scope:**
- Voucher-delivery email ingestion ([docs/voucher-email-ingestion-requirements.md](docs/voucher-email-ingestion-requirements.md)).
- WhatsApp digest delivery (code exists; gated behind `CHANNELS_ENABLED` / Meta utility template approval).
- Public self-signup, privacy notice, account-deletion flow, and rate limiting.
- Multi-user logins per family, 24h-limit sequencing suggestions, spreadsheet-style primary UI, historical Excel personal-history import.

## 3. Actors & tenancy

- **Workspace** = tenant boundary (one user's holders, cards, benefit instances). Requires confirmed Supabase login email + `workspace_members` row keyed on Supabase user ID (not email).
- **Holder** = free-form label (`Papa`, `Mummy`, `Sumit`, etc.) within a workspace — not a separate login. Optional holder email is contact metadata only.
- **Portal account** = separate from holders/cards (many-to-many with cards); holds encrypted portal credentials for optional automation.

## 4. Catalog & versioning

- **Curation status** on `bank_card_types`: `uncurated` | `curated` | `no_benefits` (so 0 benefits is never ambiguous).
- **Benefit identity vs. version:** each benefit has a stable identity across effective-dated versions (`effective_from`, `effective_to`; `NULL` = open-ended). Instances reference the stable identity, never a frozen version copy.
  - **In-place correction** (typo, always-wrong detail) edits the existing version → visible immediately, including on existing instances.
  - **Real change** closes old version and opens a new one → takes effect next period.
  - **Frequency change** (e.g. Quarterly → Monthly) retires the old identity and creates a **new benefit identity**.
  - **`instance_count` decrease** leaves existing extra current-period instances intact; lower count applies going forward.
- **Version selection per period:** earliest version overlapping the period (`effective_from` at `max(period_start, version.effective_from)`), picking up mid-period additions. Only generate once `effective_from <= today` (`RH#3`).
- **"Active" rule (used everywhere):** `effective_from <= D AND (effective_to IS NULL OR effective_to >= D)`. Future `effective_from` is not active today.
- **Stateless dropped-benefit sweep** (runs in the **same transaction** as instance generation): for every instance with `period_end >= today` and status `Not Ordered` | `Withdrawn`:
  - Catalog-sourced is eligible iff its benefit has an active version today AND no active `suppress` override for that card.
  - Override-sourced is eligible iff its `add` override is active.
  - Eligible → `Not Ordered`; ineligible → `Withdrawn`.
  - Past periods (`period_end < today`) still `Not Ordered` stay **Lapsed** (never touched). Ordered/received/redeemed instances are never touched.

## 5. Entitlement periods & generation

Calendar-based (not FY or card anniversary):

| Frequency | Periods/yr | Example |
|---|---|---|
| Quarterly | 4 | `2026-Q3` |
| Half-yearly (`6 months`) | 2 | `2026-H1` |
| Annual | 1 | `2026` |
| Monthly | 12 | `2026-07` |

- Generation is **automatic on every period view** (no manual "Open Quarter" button) and idempotent.
- Viewing a quarter expands to that quarter + elapsed months in it + containing half-year + year.
- Bounded by `period_end >= card.tracking_from`; never generates future unstarted periods or periods ended before tracking started.

## 6. Workflow & fields

- **Lifecycle:** `Not Ordered` → `Ordered but Coupon not received` → `Coupon Received` → `Coupon Redeemed` (forward and backward transitions allowed).
- **Derived missed/expired flags** (computed from existing columns — no new stored `order_status`):
  - **`Lapsed`:** `Not Ordered` with `period_end < today`.
  - **`Coupon Expired`:** `Coupon Received` with `sold_for IS NULL` and `expiry_date < today`.
- **`Skipped`** (app-only, reversible): excluded from attention lists.
- **`Sold`:** modeled as `Coupon Redeemed` with `sold_for` set (not a separate status). Any instance with `sold_for` set is excluded from attention/expiry lists even if still `Coupon Received`.
- **`Withdrawn`** (system-driven, not user-settable): excluded from attention lists; auto-reverts to `Not Ordered` if eligible again.
- **Portal refusal** (separate columns, leaves status as `Not Ordered`): `benefit_unavailable` | `card_limit_reached` | `already_ordered`, source (`rupay_portal` | `bank`), portal wording, timestamp. Excludes instance from auto-ordering until dismissed or next period.
- **Instance fields:** cash value, `sold_for`, order date, expiry date, booking ID, comments, AES-256-GCM encrypted voucher code (masked by default; revealed only on explicit action).

## 7. Must-answer questions

1. What can I order right now, this quarter?
2. Which received coupons are expiring soon and need to be used?
3. What hasn't been ordered yet for this period?
4. Show me everything for a given holder or card.

## 8. Security non-negotiables

- Voucher codes encrypted at rest; never in logs, errors, or default UI.
- Confirmed login email required before workspace provisioning/access. Future inbound email receivers must verify provider signatures, use revocable opaque per-account addresses, and never log raw mail/secrets.
- Server-side data access only; strict workspace isolation; source Excel workbook never committed or uploaded.

## 9. Open questions

- **In-place edit vs. new version guidance:** curation rule-of-thumb remains a human judgment call.
- **Public signup trigger:** revisit invite-only gate once shared catalog coverage is sufficient and legal/privacy/deletion work is done.
