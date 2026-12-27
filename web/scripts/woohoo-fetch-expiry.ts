/**
 * Local read-only script to fetch expiry dates & remaining balances for all
 * active brand gift cards in a logged-in Woohoo wallet.
 *
 * Does NOT touch Postgres, does NOT add cards to Woohoo, and never prints
 * auth tokens. Card numbers are masked by default.
 *
 * Usage (from web/):
 *   WOOHOO_AUTHORIZATION='<bearer-jwt>' \
 *   WOOHOO_AUTH_TOKEN='<x-auth-token>' \
 *   WOOHOO_USER_EMAIL='<+91XXXXXXXXXX>' \
 *   npx tsx scripts/woohoo-fetch-expiry.ts
 *
 * Flags:
 *   --json                  Print JSON instead of a table
 *   --include-card-numbers  Show full card numbers locally (use with care)
 */

import { fetchAllWoohooBrandCards, maskCardNumber } from '../src/lib/woohoo-client';

function requiredEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return val;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const asJson = args.has('--json');
  const includeCardNumbers = args.has('--include-card-numbers');

  const session = {
    authorization: requiredEnv('WOOHOO_AUTHORIZATION'),
    xAuthToken: requiredEnv('WOOHOO_AUTH_TOKEN'),
    xUserEmail: requiredEnv('WOOHOO_USER_EMAIL'),
  };

  const cards = await fetchAllWoohooBrandCards(session);

  cards.sort((a, b) => {
    if (!a.expiryDateIst && !b.expiryDateIst) return 0;
    if (!a.expiryDateIst) return 1;
    if (!b.expiryDateIst) return -1;
    return a.expiryDateIst.localeCompare(b.expiryDateIst);
  });

  const rows = cards.map((c) => ({
    brand: c.brandName ?? c.brandCode ?? 'Unknown',
    card: includeCardNumbers ? c.cardNumber : maskCardNumber(c.cardNumber),
    expiryIst: c.expiryDateIst ?? 'Unknown',
    balance: c.remainingBalance,
    initialAmount: c.initialAmount,
    status: c.status ?? c.cardStatus ?? 'Unknown',
  }));

  if (asJson) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }

  if (rows.length === 0) {
    console.log('No active brand gift cards found in Woohoo wallet.');
    return;
  }

  console.log(`Found ${rows.length} active brand gift card(s) (sorted soonest-expiring first):\n`);
  console.table(rows);
}

main().catch((err) => {
  console.error('[woohoo-fetch-expiry]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
