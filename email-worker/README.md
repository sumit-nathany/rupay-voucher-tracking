# RuPay Inbound Email Worker

Standalone Cloudflare Email Worker (`rupay-inbound-email-worker`) that receives inbound voucher delivery emails via Cloudflare Email Routing and forwards signed raw payloads to `WEBHOOK_URL` (`https://cardperks.in/api/webhooks/email-inbound`).

## Setup & Deployment

1. **Enable Subaddressing in Cloudflare Email Routing**
   - In the Cloudflare dashboard for `cardperks.in`, go to **Email** -> **Email Routing** -> **Settings**.
   - Enable **Subaddressing** so `+token` addresses (for example `vouchers+<opaque-token>@in.cardperks.in`) route through the base literal address.

2. **Install dependencies locally**
   ```bash
   cd email-worker
   npm install
   ```

3. **Authenticate Wrangler**
   ```bash
   npx wrangler login
   ```

4. **Configure the shared webhook secret**
   ```bash
   npx wrangler secret put INBOUND_EMAIL_WEBHOOK_SECRET
   ```
   Use the exact same HMAC secret configured on the web app (`INBOUND_EMAIL_WEBHOOK_SECRET`). Never store this secret in `wrangler.toml`.

5. **Deploy the Worker**
   ```bash
   npx wrangler deploy
   ```

6. **Add ONE literal Email Routing rule**
   - In Cloudflare Dashboard -> **Email** -> **Email Routing** -> **Routing rules**, create a single custom address rule:
     - **Custom address:** `vouchers@in.cardperks.in`
     - **Action:** **Send to a Worker** -> `rupay-inbound-email-worker`
   - With Subaddressing enabled, this single literal rule handles all per-account `vouchers+<token>@in.cardperks.in` addresses without creating per-account routing rules or exposing a catch-all.

## Verification

```bash
npm run typecheck
npm test
```

## Configuration (`wrangler.toml`)

- `WEBHOOK_URL`: Target webhook endpoint (`https://cardperks.in/api/webhooks/email-inbound`).
- `MAX_EMAIL_BYTES`: Hard raw-email size limit in bytes (`2097152` = 2 MiB). Messages exceeding this limit are rejected with `Message too large`.
- `INBOUND_EMAIL_WEBHOOK_SECRET`: Wrangler secret used to sign `${timestamp}.${bodyJson}` with HMAC-SHA256 (`X-Inbound-Signature: sha256=<hex>`, `X-Inbound-Timestamp: <unix-seconds>`).
