/**
 * Local script to check expiry dates & remaining balances for all unused
 * vouchers with a 6-digit PIN in your database against Woohoo, and write
 * the results to a CSV file.
 *
 * Read-only against Postgres (never modifies any DB row).
 * Read-only against Woohoo by default: pass `--add-missing` to register
 * eligible cards that are not yet in your Woohoo wallet (note: adding a card
 * binds it to that Woohoo account).
 *
 * Usage (from web/):
 *   WOOHOO_AUTHORIZATION='<bearer-jwt>' \
 *   WOOHOO_AUTH_TOKEN='<x-auth-token>' \
 *   WOOHOO_USER_EMAIL='<+91XXXXXXXXXX>' \
 *   npx tsx scripts/woohoo-fetch-expiry.ts [preprod|prod] [--add-missing] [--out path.csv] [--delay-ms 400] [--workspace <uuid>]
 *
 * Security: never prints or writes auth tokens, plaintext card numbers, or PINs.
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { decryptCode } from '../src/lib/crypto';
import {
  addCardToWoohooWallet,
  fetchAllWoohooBrandCards,
  maskCardNumber,
  parseCodeAndPin,
  type WoohooBrandCard,
} from '../src/lib/woohoo-client';
import { loadEnv, maskDatabaseUrl } from './lib/env';

interface DbVoucherRow {
  id: string;
  holder_name: string;
  card_name: string;
  benefit_name: string;
  period_label: string;
  expiry_date: string | null;
  code_encrypted: string;
}

interface CsvRow {
  instance_id: string;
  holder: string;
  card_name: string;
  benefit_name: string;
  period_label: string;
  masked_number: string;
  existing_expiry_date: string;
  woohoo_expiry_date_ist: string;
  woohoo_remaining_balance: string;
  woohoo_initial_amount: string;
  woohoo_brand: string;
  status:
    | 'matched'
    | 'added'
    | 'add_failed'
    | 'not_in_wallet'
    | 'skipped_no_pin'
    | 'decrypt_failed';
  note: string;
}

const CSV_COLUMNS: Array<keyof CsvRow> = [
  'instance_id',
  'holder',
  'card_name',
  'benefit_name',
  'period_label',
  'masked_number',
  'existing_expiry_date',
  'woohoo_expiry_date_ist',
  'woohoo_remaining_balance',
  'woohoo_initial_amount',
  'woohoo_brand',
  'status',
  'note',
];

function requiredEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return val;
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function parseArgs(argv: string[]) {
  let targetEnv: string | undefined;
  let addMissing = false;
  let outPath = 'woohoo-expiry-report.csv';
  let delayMs = 400;
  let workspaceId: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--add-missing') {
      addMissing = true;
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i]!;
    } else if (arg === '--delay-ms' && argv[i + 1]) {
      delayMs = Math.max(0, Number(argv[++i]) || 0);
    } else if (arg === '--workspace' && argv[i + 1]) {
      workspaceId = argv[++i]!;
    } else if (!arg.startsWith('-') && !targetEnv) {
      targetEnv = arg;
    }
  }

  return { targetEnv, addMissing, outPath, delayMs, workspaceId };
}

function buildWalletIndex(cards: WoohooBrandCard[]): Map<string, WoohooBrandCard> {
  const map = new Map<string, WoohooBrandCard>();
  for (const c of cards) {
    map.set(c.cardNumber.trim(), c);
  }
  return map;
}

function applyCardMatch(row: CsvRow, match: WoohooBrandCard) {
  row.woohoo_expiry_date_ist = match.expiryDateIst ?? '';
  row.woohoo_remaining_balance = match.remainingBalance != null ? String(match.remainingBalance) : '';
  row.woohoo_initial_amount = match.initialAmount != null ? String(match.initialAmount) : '';
  row.woohoo_brand = match.brandName ?? match.brandCode ?? '';
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { env, databaseUrl } = loadEnv(opts.targetEnv);

  const session = {
    authorization: requiredEnv('WOOHOO_AUTHORIZATION'),
    xAuthToken: requiredEnv('WOOHOO_AUTH_TOKEN'),
    xUserEmail: requiredEnv('WOOHOO_USER_EMAIL'),
  };

  console.log(`Environment: ${env} (${maskDatabaseUrl(databaseUrl)})`);
  console.log(`Mode: ${opts.addMissing ? 'READ + ADD MISSING TO WOOHOO' : 'READ-ONLY (no cards added)'}`);

  const sql = postgres(databaseUrl, { prepare: false, max: 1 });
  let dbRows: DbVoucherRow[] = [];

  try {
    dbRows = await sql<DbVoucherRow[]>`
      SELECT
        bi.id,
        ch.name AS holder_name,
        c.display_name AS card_name,
        COALESCE(bo.offer_name, cbo.exact_benefit, bcv.exact_benefit, '') AS benefit_name,
        bi.period_label,
        bi.expiry_date::text AS expiry_date,
        bi.code_encrypted
      FROM app.benefit_instances bi
      JOIN app.cards c
        ON c.id = bi.card_id AND c.workspace_id = bi.workspace_id
      JOIN app.card_holders ch
        ON ch.id = c.holder_id AND ch.workspace_id = bi.workspace_id
      LEFT JOIN app.benefit_catalog_versions bcv
        ON bcv.id = bi.generated_from_version
      LEFT JOIN app.card_benefit_overrides cbo
        ON cbo.id = bi.override_id AND cbo.workspace_id = bi.workspace_id
      LEFT JOIN app.benefit_options bo
        ON bo.id = bi.chosen_option_id
      WHERE bi.archived = false
        AND bi.order_status = 'Coupon Received'
        AND bi.sold_for IS NULL
        AND bi.code_encrypted IS NOT NULL
        ${opts.workspaceId ? sql`AND bi.workspace_id = ${opts.workspaceId}` : sql``}
      ORDER BY bi.expiry_date ASC NULLS LAST, bi.id ASC
    `;
  } finally {
    await sql.end({ timeout: 5 });
  }

  console.log(`Loaded ${dbRows.length} unused voucher(s) with stored codes from DB.`);
  console.log('Fetching active brand cards from Woohoo wallet...');

  let walletCards = await fetchAllWoohooBrandCards(session);
  let walletByNumber = buildWalletIndex(walletCards);
  console.log(`Found ${walletCards.length} active brand card(s) in Woohoo wallet.`);

  const csvRows: CsvRow[] = [];
  const addedIndices: Array<{ rowIndex: number; cardNumber: string }> = [];

  const counts = {
    total_received: dbRows.length,
    with_pin: 0,
    skipped_no_pin: 0,
    decrypt_failed: 0,
    matched: 0,
    added: 0,
    add_failed: 0,
    not_in_wallet: 0,
  };

  for (const r of dbRows) {
    const out: CsvRow = {
      instance_id: r.id,
      holder: r.holder_name,
      card_name: r.card_name,
      benefit_name: r.benefit_name,
      period_label: r.period_label,
      masked_number: '',
      existing_expiry_date: r.expiry_date ?? '',
      woohoo_expiry_date_ist: '',
      woohoo_remaining_balance: '',
      woohoo_initial_amount: '',
      woohoo_brand: '',
      status: 'not_in_wallet',
      note: '',
    };

    let plaintext: string;
    try {
      plaintext = decryptCode(r.code_encrypted, r.id);
    } catch {
      out.status = 'decrypt_failed';
      out.note = 'Failed to decrypt voucher code (check VOUCHER_ENCRYPTION_KEY)';
      counts.decrypt_failed++;
      csvRows.push(out);
      continue;
    }

    const parsed = parseCodeAndPin(plaintext);
    if (!parsed) {
      out.status = 'skipped_no_pin';
      out.note = 'No 4-6 digit numeric PIN (not eligible for Woohoo wallet)';
      counts.skipped_no_pin++;
      csvRows.push(out);
      continue;
    }

    counts.with_pin++;
    out.masked_number = maskCardNumber(parsed.number);

    const existing = walletByNumber.get(parsed.number);
    if (existing) {
      out.status = 'matched';
      applyCardMatch(out, existing);
      counts.matched++;
      csvRows.push(out);
      continue;
    }

    if (!opts.addMissing) {
      out.status = 'not_in_wallet';
      out.note = 'Pass --add-missing to register this card in Woohoo';
      counts.not_in_wallet++;
      csvRows.push(out);
      continue;
    }

    const addResult = await addCardToWoohooWallet(session, parsed.number, parsed.pin);
    if (addResult.ok) {
      out.status = 'added';
      out.note = addResult.message ?? 'Added to Woohoo wallet';
      counts.added++;
      addedIndices.push({ rowIndex: csvRows.length, cardNumber: parsed.number });
    } else {
      out.status = 'add_failed';
      out.note = addResult.message ?? 'Rejected by Woohoo';
      counts.add_failed++;
    }
    csvRows.push(out);

    if (opts.delayMs > 0) await sleep(opts.delayMs);
  }

  if (addedIndices.length > 0) {
    console.log(`Re-fetching Woohoo wallet to read expiry dates for ${addedIndices.length} newly added card(s)...`);
    walletCards = await fetchAllWoohooBrandCards(session);
    walletByNumber = buildWalletIndex(walletCards);
    for (const item of addedIndices) {
      const match = walletByNumber.get(item.cardNumber);
      if (match) {
        applyCardMatch(csvRows[item.rowIndex]!, match);
      }
    }
  }

  const lines = [
    CSV_COLUMNS.join(','),
    ...csvRows.map((row) => CSV_COLUMNS.map((col) => csvEscape(row[col])).join(',')),
  ];

  const resolvedOut = resolve(process.cwd(), opts.outPath);
  writeFileSync(resolvedOut, `${lines.join('\n')}\n`, 'utf8');

  console.log('\nSummary:');
  console.table(counts);
  console.log(`\nWrote ${csvRows.length} row(s) to ${resolvedOut}`);
}

main().catch((err) => {
  console.error('[woohoo-fetch-expiry]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
