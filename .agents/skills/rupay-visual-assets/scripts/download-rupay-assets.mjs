#!/usr/bin/env node
/**
 * Download and optimize RuPay Select visual assets locally into `web/public/`.
 *
 * Modes:
 *   --cards      Download public card-face artwork (no login needed)
 *   --logos      Download category icons & merchant logos (needs env vars)
 *   --all        Run both --cards and --logos
 *   --no-resize  Skip automatic sips resizing on macOS
 *
 * Environment variables required for --logos / --all:
 *   RUPAY_JWT         Value of the `jwt` cookie from an active RuPay session
 *   RUPAY_SESSION_ID  Value of the `sessionid` header
 *   RUPAY_USER_ID     Numeric `userid` sent in the POST body
 *
 * Security: never logs tokens, session IDs, card digits, or personal data.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://apirupayselect.truztee.com/api';
const ORIGIN = 'https://rupayselect.truztee.com';
const CARD_TYPES = [41, 42]; // Select Debit, Select Credit

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');
const publicDir = path.join(repoRoot, 'web', 'public');

const args = new Set(process.argv.slice(2));
const doCards = args.has('--cards') || args.has('--all');
const doLogos = args.has('--logos') || args.has('--all');
const shouldResize = !args.has('--no-resize');

if (!doCards && !doLogos) {
  console.error('Usage: download-rupay-assets.mjs [--cards] [--logos] [--all] [--no-resize]');
  process.exit(1);
}

function slugify(input) {
  return (input || 'unknown')
    .toLowerCase()
    .replace(/&amp;/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';
}

function isUsableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('http')) return false;
  if (/default\.(jpg|png)$/i.test(trimmed)) return false;
  return true;
}

function isGenericCardImage(url) {
  if (!isUsableUrl(url)) return true;
  return url.includes('SELECTCARDFACIA') || url.endsWith('/card.png');
}

function resizeWithSips(filePath, maxDim) {
  if (!shouldResize || process.platform !== 'darwin') return;
  try {
    execFileSync('sips', ['-Z', String(maxDim), filePath], { stdio: 'ignore' });
  } catch {
    // Non-fatal: keep original if sips is unavailable.
  }
}

function detectOrientation(filePath) {
  if (process.platform !== 'darwin') return 'unknown';
  try {
    const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], {
      encoding: 'utf8',
    });
    const w = Number(out.match(/pixelWidth:\s*(\d+)/)?.[1] ?? 0);
    const h = Number(out.match(/pixelHeight:\s*(\d+)/)?.[1] ?? 0);
    if (!w || !h) return 'unknown';
    return w >= h ? 'landscape' : 'portrait';
  } catch {
    return 'unknown';
  }
}

async function postJson(endpoint, body, auth) {
  const headers = {
    accept: 'application/json, text/plain, */*',
    'content-type': 'application/json',
    origin: ORIGIN,
    referer: `${ORIGIN}/`,
    'x-requested-with': 'XMLHttpRequest',
  };
  if (auth) {
    headers.cookie = `jwt=${auth.jwt}`;
    headers.sessionid = auth.sessionId;
  }
  const res = await fetch(`${API}/${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`${endpoint} returned HTTP ${res.status}`);
  }
  const env = await res.json();
  return typeof env.payload === 'string' ? JSON.parse(env.payload) : env.payload;
}

async function downloadImage(url, dir, baseName, maxDim) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('image/')) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100) return null;
  let ext = path.extname(new URL(url).pathname).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'].includes(ext)) {
    if (ct.includes('png')) ext = '.png';
    else if (ct.includes('webp')) ext = '.webp';
    else if (ct.includes('svg')) ext = '.svg';
    else ext = '.jpg';
  }
  const fileName = `${baseName}${ext}`;
  const fullPath = path.join(dir, fileName);
  fs.writeFileSync(fullPath, buf);
  resizeWithSips(fullPath, maxDim);
  const size = fs.statSync(fullPath).size;
  return { fileName, fullPath, bytes: size };
}

async function fetchCards() {
  const outDir = path.join(publicDir, 'cards');
  fs.mkdirSync(outDir, { recursive: true });
  const downloadedByUrl = new Map();
  const manifest = [];

  for (const ct of CARD_TYPES) {
    const payload = await postJson('Public/getCardNames', { cardtype: ct });
    const cards = payload?.response || [];
    for (const c of cards) {
      const url = c.CardImagePath;
      if (isGenericCardImage(url)) continue;
      let entry = downloadedByUrl.get(url);
      if (!entry) {
        const saved = await downloadImage(url, outDir, `card-${c.id}`, 640);
        if (!saved) {
          console.error(`WARN: Failed card image for [${c.id}] ${(c.cardname || '').trim()}`);
          continue;
        }
        entry = {
          file: `/cards/${saved.fileName}`,
          orientation: detectOrientation(saved.fullPath),
          bytes: saved.bytes,
        };
        downloadedByUrl.set(url, entry);
      }
      manifest.push({
        portalCardId: c.id,
        cardName: (c.cardname || '').trim(),
        variant: ct,
        file: entry.file,
        orientation: entry.orientation,
      });
    }
  }

  console.log('\n=== CARD ARTWORK MANIFEST ===');
  console.log(JSON.stringify(manifest, null, 2));
}

async function fetchLogos() {
  const jwt = process.env.RUPAY_JWT?.trim();
  const sessionId = process.env.RUPAY_SESSION_ID?.trim();
  const userId = Number(process.env.RUPAY_USER_ID?.trim());

  if (!jwt || !sessionId || !Number.isFinite(userId) || userId <= 0) {
    console.error('Error: RUPAY_JWT, RUPAY_SESSION_ID, and numeric RUPAY_USER_ID are required for --logos.');
    process.exit(1);
  }

  const auth = { jwt, sessionId };
  const catDir = path.join(publicDir, 'categories');
  const merDir = path.join(publicDir, 'merchants');
  fs.mkdirSync(catDir, { recursive: true });
  fs.mkdirSync(merDir, { recursive: true });

  const cardsRes = await postJson('Select/getUserCards', { userid: userId }, auth);
  const cards = cardsRes?.response || [];
  console.log(`Found ${cards.length} registered card(s).`);

  const categories = new Map();
  const merchants = new Map();

  for (const card of cards) {
    const cardtypeid = card.cardnameid;
    const cardbinid = card.CardBinId;
    if (!cardtypeid || !cardbinid) continue;
    const svcRes = await postJson(
      'Select/getCardServices',
      { userid: userId, cardtypeid: Number(cardtypeid), cardbinid: Number(cardbinid) },
      auth,
    );
    const svcs = svcRes?.response || [];
    for (const s of svcs) {
      const catName = (s.servicename || '').trim();
      if (catName && isUsableUrl(s.slogo) && !categories.has(catName)) {
        categories.set(catName, s.slogo.trim());
      }
      if (!s.id) continue;
      const dealsRes = await postJson(
        'Select/getUserDealsNew',
        {
          cardtypeid: String(cardtypeid),
          userid: userId,
          sid: String(s.id),
          cardbinid: String(cardbinid),
        },
        auth,
      );
      const deals = dealsRes?.response || [];
      for (const d of deals) {
        const mName = (d.spname || '').trim();
        if (mName && isUsableUrl(d.splogo) && !merchants.has(mName)) {
          merchants.set(mName, d.splogo.trim());
        }
      }
    }
  }

  const catManifest = {};
  for (const [name, url] of categories) {
    const saved = await downloadImage(url, catDir, slugify(name), 192);
    if (saved) catManifest[name] = `/categories/${saved.fileName}`;
  }

  const merManifest = {};
  for (const [name, url] of merchants) {
    const saved = await downloadImage(url, merDir, slugify(name), 192);
    if (saved) merManifest[name] = `/merchants/${saved.fileName}`;
  }

  console.log('\n=== CATEGORY MANIFEST ===');
  console.log(JSON.stringify(catManifest, null, 2));
  console.log('\n=== MERCHANT MANIFEST ===');
  console.log(JSON.stringify(merManifest, null, 2));
}

async function main() {
  if (doCards) await fetchCards();
  if (doLogos) await fetchLogos();
}

main().catch((err) => {
  console.error('Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
