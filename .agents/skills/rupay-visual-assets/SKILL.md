---
name: rupay-visual-assets
description: >-
  Downloads, optimizes, and wires RuPay Select card-face artwork, benefit
  category icons, and merchant/provider logos into the web app. Use when the
  user asks to refresh, add, or scrape card images, merchant logos, category
  icons, or emojis from the RuPay Select portal.
---

# RuPay Visual Assets

Downloads real RuPay Select images locally into `web/public/`, optimizes them
for web delivery, and maps them cleanly in `web/src/lib/visuals.ts` with emoji
fallbacks so nothing hotlinks the RuPay portal.

## Hard rules

- **Never commit, log, or save** `jwt` cookies, `sessionid` headers, card digits
  (`startdigits`, `enddigits`, `cardhashid`), phone numbers, or emails.
- **Never attempt to solve or bypass Google reCAPTCHA.** For logged-in category
  and merchant logos, ask the user for a `POST` cURL (or temporary `jwt`,
  `sessionid`, and `userid`) from an active browser session. An `OPTIONS`
  preflight cURL will not contain the required auth headers or body.
- **No database schema changes.** Assets live under `web/public/` and are
  matched by name/regex in `web/src/lib/visuals.ts`.

## Asset locations

| Asset type | Folder | Target max size | Used by |
|---|---|---|---|
| Card-face artwork | `web/public/cards/` | `640px` longest edge | `getCardArtwork()` in `web/src/lib/visuals.ts` |
| Category icons | `web/public/categories/` | `192px` longest edge | `getCategoryVisual()` in `web/src/lib/visuals.ts` |
| Merchant/provider logos | `web/public/merchants/` | `192px` longest edge | `getMerchantVisual()` in `web/src/lib/visuals.ts` |
| Bank logos (existing) | `web/public/logos/` | SVG/PNG | `getBankVisual()` in `web/src/lib/visuals.ts` |

## Workflow

### 1. Download public card-face artwork (no login needed)

```bash
node .agents/skills/rupay-visual-assets/scripts/download-rupay-assets.mjs --cards
```

- Calls `Public/getCardNames` for Select Debit (`cardtype: 41`) and Select Credit (`cardtype: 42`).
- Skips generic placeholders (`SELECTCARDFACIA`, `/card.png`, `default.jpg/png`).
- Prints a JSON manifest with `{ portalCardId, cardName, variant, file, orientation }`.
- Resizes downloaded images to max `640px` on macOS using `sips` (pass `--no-resize` to skip).

### 2. Download category icons & merchant logos (temporary session required)

Ask the user for a logged-in **`POST`** cURL from DevTools → Network (such as `Select/getUserCards`), then pass the values via environment variables (do not write them to disk):

```bash
RUPAY_JWT='<jwt>' \
RUPAY_SESSION_ID='<sessionid>' \
RUPAY_USER_ID='<userid>' \
node .agents/skills/rupay-visual-assets/scripts/download-rupay-assets.mjs --logos
```

- Uses `cardnameid` and `CardBinId` from `Select/getUserCards` (never logs card digits).
- Iterates `Select/getCardServices` (`slogo`) and `Select/getUserDealsNew` (`splogo`).
- Downloads unique, non-placeholder images into `web/public/categories/` and `web/public/merchants/`.
- Automatically trims excess white/transparent padding (and isolated 1–3px outer portal hairline borders) before resizing to max `192px` using `sharp` (falls back to `sips` if `sharp` is unavailable; pass `--no-resize` to skip).
- Prints JSON manifests for categories and merchants.

*(Optional: pass `--all` to run both `--cards` and `--logos` together, or `--trim-only` to re-trim existing logos in `web/public/merchants/` and `web/public/categories/` without logging into RuPay.)*

### 3. Wire new assets into the app

1. Update `web/src/lib/visuals.ts`:
   - Add new cards to `CARD_ARTWORK_BY_NAME` with the correct `orientation` (`landscape` fills the card face; `portrait` sits cleanly inside the bank gradient frame).
   - Add new categories to `CATEGORY_RULES` with `image: '/categories/<file>'` and a matching `emoji`.
   - Add new merchants to `MERCHANT_RULES` with `image: '/merchants/<file>'` and a matching `emoji`.
2. Reuse `VisualTile` (`web/src/components/ui/visual-tile.tsx`) when rendering category/merchant icons so logos sit on crisp light/dark-mode-safe white tiles and automatically fall back to emojis if an image is missing or fails to load.
3. Update `web/src/lib/visuals.test.ts` with assertions for any new mappings.

### 4. Verify and ship

From `web/`:

```bash
npm test -- src/lib/visuals.test.ts && npm run lint && npm run build
```

Then check `git status`, stage **only** the asset folders and modified source files (never `.env*` or credential files), commit with a conventional message like `feat(ui): refresh RuPay card and merchant visual assets`, and push to `main`.
