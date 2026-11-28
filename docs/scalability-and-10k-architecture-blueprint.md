# RuPay Voucher Tracker — 10,000 User Scalability & Architecture Blueprint

## Executive Summary

To scale the RuPay Benefit Tracker from a family/private portfolio tracker to a public commercial multi-tenant SaaS serving **10,000 active users**, the platform must support:
- **10,000 Workspaces / Tenants**
- **~30,000 RuPay Cards** (avg. 3 cards/user)
- **~150,000 Active Benefit Entitlements per Quarter** (~600,000 annual `benefit_instances`)
- **~10,000 Connected RuPay Portal Accounts**
- **Peak traffic bursts on the 1st of every calendar quarter** (Jan 1, Apr 1, Jul 1, Oct 1) when entitlement periods unlock.

While the existing domain design is clean (strict `Ctx` pattern, workspace isolation, composite foreign keys, Asia/Kolkata date anchoring), scaling to 10k users encounters **four physical bottlenecks** in the current single-tenant / small-scale implementation:

1. **Synchronous Write Transactions on Read Paths (`ensureInstances`)**: Read routes (`/` and `/benefits`) open write transactions on every page load to run instance generation.
2. **Monolithic Single-Worker Playwright Automation**: An hourly Cloud Run Job running sequentially cannot process more than ~40 accounts/hour before timing out. Processing 2,000 daily eligible accounts would take 40+ hours on a single thread.
3. **Regulatory / PCI-DSS Compliance (Storing CVV & Card Numbers)**: RBI regulations and PCI-DSS Level 1/2 prohibit storing un-tokenized CVVs for external customers on server databases.
4. **Monolithic Notification Sweep & Provider Rate Limits**: Looping over 10k workspaces in a single Node process exceeds Telegram's 30 req/sec and Resend's 10 req/sec limits.

This blueprint outlines the target architecture, database optimization, caching strategy, worker fan-out model, and the high-leverage **Chrome Extension alternative** that bypasses bot bans and PCI-DSS liability entirely.

---

## 1. High-Level Target Architecture (10k Users)

```mermaid
flowchart TD
    subgraph ClientLayer ["Clients & Access"]
        WebUser["Web App Users (Desktop/Mobile)"]
        ExtUser["Users with Chrome Extension"]
        TelegramUser["Telegram Webhook / Bot"]
    end

    subgraph EdgeLayer ["Edge & CDN (Vercel Bom1)"]
        EdgeMW["Edge Middleware (Session & Routing)"]
        NextServer["Next.js 15 Serverless App (SSR / RSC)"]
        ActionLayer["Server Actions (Ctx-Guarded Writes)"]
    end

    subgraph CacheAndQueue ["Shared Caching & Async Queuing"]
        RedisCluster["Upstash Redis / Valkey (Catalog Cache, Session Warmth, Rate Limiters)"]
        CloudTasks["Distributed Queue (Cloud Tasks / BullMQ / SQS)"]
    end

    subgraph DatabaseLayer ["Data Tier (Supabase Postgres Mumbai)"]
        Pooler["PgBouncer Transaction Pooler (Port 6543)"]
        PrimaryDB[("PostgreSQL Primary DB (Read/Write)")]
        ReadReplica[("Read Replica (Reporting / Lifetime Queries)")]
    end

    subgraph WorkerFleet ["Distributed Automation Fleet"]
        TaskWorker1["Worker Node 1 (Playwright + Residential Proxy)"]
        TaskWorker2["Worker Node 2 (Playwright + Residential Proxy)"]
        TaskWorkerN["Worker Node N (Auto-scaled 1..30 Instances)"]
    end

    subgraph ThirdParty ["External APIs & Gateways"]
        RuPayPortal["RuPay Benefits Portal (truztee.com)"]
        CaptchaSolver["ReCaptcha Solver Service"]
        NotificationProviders["Telegram Bot / Resend / Meta WhatsApp"]
    end

    WebUser --> EdgeMW
    EdgeMW --> NextServer
    NextServer --> RedisCluster
    NextServer --> Pooler
    ActionLayer --> CloudTasks
    ActionLayer --> Pooler

    Pooler --> PrimaryDB
    PrimaryDB -.-> ReadReplica

    CloudTasks --> WorkerFleet
    WorkerFleet --> CaptchaSolver
    WorkerFleet --> RuPayPortal
    WorkerFleet --> NotificationProviders

    ExtUser -. Local Automation Direct .-> RuPayPortal
    TelegramUser --> NextServer
```

---

## 2. The Four Critical Bottlenecks & Solutions

### Bottleneck 1: `ensureInstances` Write Transactions on Read Paths

- **Current Behavior:** Every request to `/` or `/benefits` calls `loadDashboardPeriodAction` or `loadBenefitsPageAction`, which unconditionally runs `await ensureInstances(ctx, view)` inside `ctx.db.transaction(async (tx) => { ... })`.
- **Why it breaks at 10k users:**
  - 10,000 users refreshing their dashboard generates tens of thousands of database write transactions per minute.
  - Write transactions consume PostgreSQL Transaction IDs (TXIDs), take row locks, and saturate the connection pooler.
  - 99.9% of page views do not insert any new rows because the quarterly instances already exist.
- **Target Solution:**
  1. **Decouple generation from page reads:** Instance generation should only be triggered:
     - On card addition / card type edit (`addCardAction`, `updateCardAction`).
     - On catalog version updates (`admin/catalog`).
     - Via a quarterly automated batch cron run on the 1st of every month/quarter at 00:01 IST.
  2. **Fast Read-Only Gate:** If a fallback check is kept on page load, wrap it in a lightweight read check (`hasInstancesForPeriod(workspaceId, period)`) or a Redis set check before ever opening a PostgreSQL transaction.

---

### Bottleneck 2: Playwright Worker Serial Execution & IP Blocking

- **Current Behavior:** `worker/src/batch.ts` runs a single `for (const account of accounts)` loop inside one Cloud Run container instance with `max-instances=1`.
- **Throughput Math:**
  - 1 account order attempt = **60 to 90 seconds** (portal navigation, CAPTCHA solve, card form fill, 3DS OTP wait, receipt capture).
  - 1 container instance can process at most **40 to 50 accounts per hour**.
  - With 10,000 users and ~2,000 daily eligible benefit instances, sequential processing would require **35 to 50 hours of continuous runtime**.
- **The Portal Bot Wall:**
  - RuPay / Truztee’s portal utilizes WAF and bot mitigation. Hundreds of concurrent requests from Google Cloud Run IPs (`asia-south1`) will result in subnet-level IP blocking or Cloudflare Turnstile CAPTCHA escalations.
- **Target Solution:**
  1. **Task-Based Distributed Queue:** Instead of a single monolithic sweep, the worker splits candidate accounts into discrete Cloud Tasks or BullMQ jobs.
  2. **Concurrency-Throttled Worker Pools:** Run 10 to 30 small worker instances in parallel, capped by domain concurrency limits.
  3. **Rotating Residential Proxies:** Route headless browser requests through residential proxy pools (e.g. Bright Data, Oxylabs) located in India so IP addresses mirror domestic consumer traffic.
  4. **User-Configured Ordering Windows:** Let users specify active ordering hours (e.g., "7:00 PM – 9:00 PM") so OTP prompts arrive while the user is awake and attentive.

---

### Bottleneck 3: Legal & Regulatory Liability (RBI / PCI-DSS)

- **Current Behavior:** Server database stores AES-256-GCM encrypted card numbers, CVVs, expiry dates, and portal passwords in `app.cards.payment_details_encrypted` and `app.portal_accounts.credentials_encrypted`.
- **Regulatory Reality for Commercial SaaS:**
  - **Reserve Bank of India (RBI) Card-on-File (CoF) Guidelines:** In India, merchants and technology aggregators are **strictly prohibited** from storing customer card CVV numbers and raw card numbers on server disks, even if encrypted. Only licensed payment aggregators/networks can tokenize cards.
  - **PCI-DSS Level 1 / Level 2:** Storing 10,000 users' raw card numbers and CVVs subjects the backend infrastructure to severe compliance overhead, annual audits, and substantial financial liability in the event of a breach.
- **The Winning Architectural Pivot: The Client-Side Companion (Chrome Extension)**
  Instead of hosting raw user card details on cloud servers:
  1. **Local Vault:** Card details and portal credentials remain encrypted **locally on the user's device** (Chrome Extension `chrome.storage.local` with user passphrase encryption).
  2. **Central Tracker + Local Executor:** The web app manages the benefit schedule, entitlement tracking, reminder logs, and priority rules. When a benefit is ready to order:
     - The user clicks "Order via Extension" (or the extension runs in the background while the user's laptop is open).
     - The extension opens the RuPay portal in the user's active browser, fills details from local storage, and captures the booking reference back to the web API.
  3. **Benefits:**
     - **Zero server-side PCI liability** (backend never sees CVV or card PAN).
     - **Zero Cloud Run server compute & CAPTCHA costs** ($0 solver bills).
     - **Zero portal IP bans** (traffic originates from genuine residential user browsers).
     - **Seamless OTP handling** (user enters OTP directly on their own screen).

---

### Bottleneck 4: Notification Sweep & Provider Rate Limits

- **Current Behavior:** `dispatchDueRemindersForAllWorkspaces` iterates through workspaces in a single sequential function call.
- **Rate Limit Constraints:**
  - **Telegram Bot API:** Capped at **30 messages/second** globally per bot token.
  - **Resend / SES:** Account sending limits (e.g., 10 to 50 emails/second).
  - **Meta WhatsApp Business API:** Requires pre-approved utility templates (`rupay_benefit_reminder_digest`) and per-message tier pricing; sending bursts without staggering triggers spam rate limits.
- **Target Solution:**
  1. **Partitioned Hourly Sweeps:** Partition workspaces by `digest_hour_ist` (already in schema!) so reminders are distributed evenly across morning hours (7 AM, 8 AM, 9 AM, 10 AM, 11 AM) rather than in a single mass burst.
  2. **Token-Bucket Dispatch Workers:** Reminders are pushed to a Redis BullMQ / Cloud Tasks queue with rate-limited worker consumers adhering to Telegram (25/sec) and Email (10/sec) ceilings.

---

## 3. Database Caching & Performance Matrix

| Data Asset | Access Pattern | Cache Strategy | Invalidation Trigger |
|---|---|---|---|
| **Shared Catalog** (`bank_card_types`, `benefits`, `benefit_catalog_versions`, `benefit_options`) | 95% reads, <0.1% writes | Redis / In-Memory `unstable_cache` with tag `'catalog'` (TTL: 24h) | Revalidated on `/admin/catalog` mutations |
| **Workspace Membership & System Admin** (`workspace_members`, `system_admins`) | Checked on every request | Redis key `session:{userId}` (TTL: 5m) | User signout, role change |
| **Workspace Attention Counts** (`getAttentionBucketCounts`) | Checked on every page view in layout | Fast lean query (already optimized in `756cb99`) + Redis key `attention:{workspaceId}` (TTL: 60s) | Status update, bulk update, order creation |
| **Benefit Instances List** (`listInstancesPage`) | Heavy paginated query | Query caching with cursor pagination; table partitioning on `period_end` or `workspace_id` | Instance status update |

---

## 4. Scalability Implementation Roadmap

### Phase 1: High-Impact Infrastructure Optimizations (Next Sprint)
- [ ] **Decouple `ensureInstances` from reads:** Move instance generation to `addCardAction`, `updateCardAction`, and a scheduled 1st-of-month Cloud Run sweep.
- [ ] **Catalog In-Memory Caching:** Wrap catalog lookups in Next.js `unstable_cache(..., ['catalog'])` to eliminate database reads for static bank/card lists.
- [ ] **Connection Pool Sizing:** Configure PgBouncer pool sizing and verify client timeout thresholds on Supabase Mumbai pooler.

### Phase 2: Asynchronous Distributed Worker Fleet
- [ ] **Task Sharding:** Refactor `worker/src/batch.ts` into a dispatcher that enqueues discrete ordering jobs into Google Cloud Tasks.
- [ ] **Proxy Integration:** Add residential proxy rotation support to Playwright browser context initialization in `worker/src/browser-runner.ts`.
- [ ] **Batch Reminder Queue:** Partition reminder dispatches into background queue tasks with token-bucket rate limiters for Telegram and Resend.

### Phase 3: Commercial SaaS & Zero-Liability Expansion
- [ ] **Self-Service Onboarding & Stripe/LemonSqueezy Billing:** Implement tier-based subscription limits (e.g. Free: up to 2 cards; Pro: unlimited cards & multi-member family support).
- [ ] **Chrome Extension Companion:** Build Manifest V3 extension for local, zero-knowledge portal checkout and card autofill, removing all PCI-DSS liabilities from the cloud backend.
- [ ] **Table Partitioning:** Partition `benefit_instances` by calendar year / quarter when data volume exceeds 1,000,000 rows.
