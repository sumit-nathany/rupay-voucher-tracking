#!/usr/bin/env node
/**
 * Download and optimize RuPay Select visual assets locally into `web/public/`.
 *
 * Modes:
 *   --cards        Download public card-face artwork (no login needed)
 *   --logos        Download category icons & merchant logos (needs env vars)
 *   --all          Run both --cards and --logos
 *   --trim-only    Trim whitespace from existing logos in web/public/{merchants,categories}
 *   --no-resize    Skip automatic trimming/resizing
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
import { createRequire } from 'node:module';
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
const doTrimOnly = args.has('--trim-only');
const shouldResize = !args.has('--no-resize');

if (!doCards && !doLogos && !doTrimOnly) {
  console.error('Usage: download-rupay-assets.mjs [--cards] [--logos] [--all] [--trim-only] [--no-resize]');
  process.exit(1);
}

let sharpModule = null;
let sharpChecked = false;
function getSharp() {
  if (sharpChecked) return sharpModule;
  sharpChecked = true;
  try {
    const req = createRequire(import.meta.url);
    sharpModule = req(path.join(repoRoot, 'web', 'node_modules', 'sharp'));
  } catch {
    sharpModule = null;
  }
  return sharpModule;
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

function isRasterLogo(filePath) {
  return /\.(png|jpe?g|webp)$/i.test(filePath);
}

/**
 * Find content bounds along one axis, ignoring empty background rows/cols and
 * dropping isolated 1–3px border hairlines near the outer edges that are
 * separated from the main artwork by whitespace.
 */
function findTrimRange(counts, total) {
  const gapThreshold = Math.max(6, Math.round(total * 0.03));
  const hairlineMaxThickness = 3;
  const edgeZone = 4;

  // Group contiguous non-empty indices into runs.
  const runs = [];
  let start = -1;
  for (let i = 0; i < total; i++) {
    if (counts[i] > 0) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      runs.push([start, i - 1]);
      start = -1;
    }
  }
  if (start !== -1) runs.push([start, total - 1]);
  if (runs.length === 0) return null;

  // Drop isolated outer hairline runs (e.g., 1px gray box borders from portals).
  while (runs.length > 1) {
    const first = runs[0];
    const next = runs[1];
    const thickness = first[1] - first[0] + 1;
    const gap = next[0] - first[1] - 1;
    if (first[0] <= edgeZone && thickness <= hairlineMaxThickness && gap >= gapThreshold) {
      runs.shift();
    } else {
      break;
    }
  }
  while (runs.length > 1) {
    const last = runs[runs.length - 1];
    const prev = runs[runs.length - 2];
    const thickness = last[1] - last[0] + 1;
    const gap = last[0] - prev[1] - 1;
    if (last[1] >= total - 1 - edgeZone && thickness <= hairlineMaxThickness && gap >= gapThreshold) {
      runs.pop();
    } else {
      break;
    }
  }

  return [runs[0][0], runs[runs.length - 1][1]];
}

async function trimAndOptimizeLogo(filePath, maxDim) {
  if (!shouldResize || !isRasterLogo(filePath)) return null;
  const sharp = getSharp();
  if (!sharp) {
    resizeWithSips(filePath, maxDim);
    return null;
  }

  const origBuf = fs.readFileSync(filePath);
  const { data, info } = await sharp(origBuf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  if (width < 4 || height < 4) return null;

  // Inspect corners to determine if background is transparent or a solid light/uniform color.
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ].map(([x, y]) => {
    const idx = (y * width + x) * channels;
    return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
  });

  const transparentCorners = corners.filter((c) => c[3] < 24).length;
  const useAlphaBg = transparentCorners >= 3;

  let bgR = 255;
  let bgG = 255;
  let bgB = 255;
  let canTrim = useAlphaBg;

  if (!useAlphaBg) {
    // Only trim solid backgrounds when at least 3 corners match closely.
    let bestGroup = null;
    for (const c of corners) {
      if (c[3] < 200) continue;
      const matches = corners.filter(
        (o) =>
          o[3] >= 200 &&
          Math.abs(o[0] - c[0]) <= 24 &&
          Math.abs(o[1] - c[1]) <= 24 &&
          Math.abs(o[2] - c[2]) <= 24,
      );
      if (!bestGroup || matches.length > bestGroup.length) bestGroup = matches;
    }
    if (bestGroup && bestGroup.length >= 3) {
      bgR = Math.round(bestGroup.reduce((s, c) => s + c[0], 0) / bestGroup.length);
      bgG = Math.round(bestGroup.reduce((s, c) => s + c[1], 0) / bestGroup.length);
      bgB = Math.round(bestGroup.reduce((s, c) => s + c[2], 0) / bestGroup.length);
      // Only auto-trim near-white / very light backgrounds or transparent backgrounds so
      // colored full-bleed square app icons (like Hotstar) stay untouched.
      canTrim = bgR >= 225 && bgG >= 225 && bgB >= 225;
    }
  }

  const colorTol = 20;
  const isBgPixel = (x, y) => {
    const idx = (y * width + x) * channels;
    const a = data[idx + 3];
    return useAlphaBg
      ? a < 20 || (data[idx] >= 235 && data[idx + 1] >= 235 && data[idx + 2] >= 235)
      : a < 20 ||
          (Math.abs(data[idx] - bgR) <= colorTol &&
            Math.abs(data[idx + 1] - bgG) <= colorTol &&
            Math.abs(data[idx + 2] - bgB) <= colorTol);
  };

  let left = 0;
  let right = width - 1;
  let top = 0;
  let bottom = height - 1;

  if (canTrim) {
    // Two passes: trimming top/bottom first removes horizontal hairlines whose
    // endpoints would otherwise keep extra left/right whitespace (and vice versa).
    for (let pass = 0; pass < 2; pass++) {
      const rowCounts = new Int32Array(bottom - top + 1);
      for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) {
          if (!isBgPixel(x, y)) rowCounts[y - top]++;
        }
      }
      const yRange = findTrimRange(rowCounts, rowCounts.length);
      if (yRange) {
        const nextTop = top + yRange[0];
        const nextBottom = top + yRange[1];
        top = nextTop;
        bottom = nextBottom;
      }

      const colCounts = new Int32Array(right - left + 1);
      for (let x = left; x <= right; x++) {
        for (let y = top; y <= bottom; y++) {
          if (!isBgPixel(x, y)) colCounts[x - left]++;
        }
      }
      const xRange = findTrimRange(colCounts, colCounts.length);
      if (xRange) {
        const nextLeft = left + xRange[0];
        const nextRight = left + xRange[1];
        left = nextLeft;
        right = nextRight;
      }
    }
  }

  // Add a tiny balanced safety margin (2px) so anti-aliased edges stay crisp.
  const margin = 2;
  left = Math.max(0, left - margin);
  top = Math.max(0, top - margin);
  right = Math.min(width - 1, right + margin);
  bottom = Math.min(height - 1, bottom + margin);

  const cropW = right - left + 1;
  const cropH = bottom - top + 1;
  const areaSavedPct = (1 - (cropW * cropH) / (width * height)) * 100;
  const needsResize = cropW > maxDim || cropH > maxDim;

  if (areaSavedPct < 3 && !needsResize) {
    return { skipped: true, orig: `${width}x${height}`, next: `${width}x${height}`, savedPct: 0 };
  }

  let pipeline = sharp(origBuf).extract({ left, top, width: cropW, height: cropH });
  if (needsResize) {
    pipeline = pipeline.resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true });
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') {
    pipeline = pipeline.png({ compressionLevel: 9 });
  } else if (ext === '.jpg' || ext === '.jpeg') {
    pipeline = pipeline.jpeg({ quality: 92, mozjpeg: true });
  } else if (ext === '.webp') {
    pipeline = pipeline.webp({ quality: 90 });
  }

  const out = await pipeline.toBuffer({ resolveWithObject: true });
  fs.writeFileSync(filePath, out.data);
  return {
    skipped: false,
    orig: `${width}x${height}`,
    next: `${out.info.width}x${out.info.height}`,
    savedPct: Math.round(areaSavedPct),
  };
}

async function downloadImage(url, dir, baseName, maxDim, { trimLogo = false } = {}) {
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
  if (trimLogo) {
    await trimAndOptimizeLogo(fullPath, maxDim);
  } else {
    resizeWithSips(fullPath, maxDim);
  }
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
    const saved = await downloadImage(url, catDir, slugify(name), 192, { trimLogo: true });
    if (saved) catManifest[name] = `/categories/${saved.fileName}`;
  }

  const merManifest = {};
  for (const [name, url] of merchants) {
    const saved = await downloadImage(url, merDir, slugify(name), 192, { trimLogo: true });
    if (saved) merManifest[name] = `/merchants/${saved.fileName}`;
  }

  console.log('\n=== CATEGORY MANIFEST ===');
  console.log(JSON.stringify(catManifest, null, 2));
  console.log('\n=== MERCHANT MANIFEST ===');
  console.log(JSON.stringify(merManifest, null, 2));
}

async function trimExistingLogos() {
  const sharp = getSharp();
  if (!sharp) {
    console.error('Error: sharp is required for --trim-only (expected at web/node_modules/sharp).');
    process.exit(1);
  }
  const dirs = [
    path.join(publicDir, 'merchants'),
    path.join(publicDir, 'categories'),
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const relDir = path.relative(repoRoot, dir);
    console.log(`\n=== TRIMMING ${relDir} ===`);
    for (const file of fs.readdirSync(dir).sort()) {
      const fp = path.join(dir, file);
      if (!isRasterLogo(fp)) continue;
      const result = await trimAndOptimizeLogo(fp, 192);
      if (!result) continue;
      const tag = result.skipped ? 'kept' : `trimmed ${result.savedPct}%`;
      console.log(`  ${file.padEnd(36)} ${result.orig.padEnd(8)} -> ${result.next.padEnd(8)} (${tag})`);
    }
  }
}

async function main() {
  if (doTrimOnly) await trimExistingLogos();
  if (doCards) await fetchCards();
  if (doLogos) await fetchLogos();
}

main().catch((err) => {
  console.error('Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
