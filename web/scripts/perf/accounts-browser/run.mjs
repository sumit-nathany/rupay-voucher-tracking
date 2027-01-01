// Run from web/: node scripts/perf/accounts-browser/run.mjs
// Requires worker dependencies and a Playwright-installed Chromium, or CHROME_PATH.
// Synthetic React mount/commit only; server actions and dynamic mapping dialog are mocked.
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '../../..');
const workerRequire = createRequire(path.join(web, '../worker/package.json'));
const { chromium } = workerRequire('playwright');
const temporary = await mkdtemp(path.join(os.tmpdir(), 'accounts-sheet-bench-'));
const sheetPath = path.join(web, 'src/components/accounts/account-detail-sheet.tsx');
const optimized = 'open ? localMappings.filter((m) => m.portalAccountId === account.id) : []';
const original = 'localMappings.filter((m) => m.portalAccountId === account.id)';
let browser;
try {
  for (const variant of ['before', 'after']) {
    await build({
      entryPoints: [path.join(here, 'fixture.jsx')], outfile: path.join(temporary, `${variant}.js`), bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      alias: {
        '@': path.join(web, 'src'), react: path.join(web, 'node_modules/react'), 'react-dom': path.join(web, 'node_modules/react-dom'),
        'next/dynamic': path.join(here, 'mock-dynamic.jsx'), 'next/navigation': path.join(here, 'mock-nav.js'), 'next/link': path.join(here, 'mock-link.jsx'),
        '@/actions/automation': path.join(here, 'mock-actions.js'), '@/components/inbound/account-forwarding-card': path.join(here, 'mock-forward.js'),
      },
      plugins: [{ name: 'baseline', setup(build) { build.onLoad({ filter: /account-detail-sheet\.tsx$/ }, async (args) => {
        let contents = await readFile(args.path, 'utf8');
        if (!contents.includes(optimized)) throw new Error('Expected optimized expression not found; update benchmark.');
        if (variant === 'before') contents = contents.replace(optimized, original);
        return { contents, loader: 'tsx', resolveDir: path.dirname(sheetPath) };
      }); } }],
      logLevel: 'warning',
    });
  }
  await writeFile(path.join(temporary, 'index.html'), `<html><body><div id="root"></div><script>document.write('<script src="'+(new URL(location.href).searchParams.get('variant')||'after')+'.js"><\\/script>')</script></body></html>`);
  const options = { headless: true };
  if (process.env.CHROME_PATH) options.executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(options);
  const index = pathToFileURL(path.join(temporary, 'index.html')).href;
  for (const rate of [1, 4]) for (const count of [100, 1000]) for (const variant of ['before', 'after']) {
    const times = [];
    for (let i = 0; i < 7; i++) {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        await page.goto(`${index}?count=${count}&maps=10&variant=${variant}`);
        await page.waitForFunction(() => window.renderDuration !== undefined);
        times.push(await page.evaluate(() => window.renderDuration));
      } finally { await context.close(); }
    }
    times.splice(0, 2); times.sort((a, b) => a - b);
    console.log(JSON.stringify({ rate, count, mappings: count * 10, variant, runsMs: times, medianMs: times[2] }));
  }
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.on('dialog', (dialog) => dialog.accept());
    page.on('pageerror', (err) => { console.error(err); process.exitCode = 1; });
    await page.goto(`${index}?count=2&maps=2&variant=after`);
    const open = () => page.getByRole('button', { name: 'View details for Account 0' }).click();
    const close = () => page.getByRole('button', { name: 'Close', exact: true }).first().click();
    await open();
    await page.getByText('Card 0-0', { exact: true }).waitFor();
    await page.getByText('Card 0-1', { exact: true }).waitFor();
    if (await page.getByText('Card 1-0', { exact: true }).count()) throw new Error('Other account mapping visible');
    await page.evaluate(() => { window.rejectAction = true; });
    await page.getByTitle('Remove mapping').first().click();
    await page.getByText('Connection dropped', { exact: true }).waitFor();
    await page.getByText('Card 0-0', { exact: true }).waitFor();
    await page.getByTitle('Remove mapping').first().click();
    await page.getByText('Card 0-0', { exact: true }).waitFor({ state: 'detached' });
    await close(); await open();
    await page.getByText('Card 0-1', { exact: true }).waitFor();
    if (await page.getByText('Card 0-0', { exact: true }).count()) throw new Error('Removed mapping returned');
    await page.evaluate(() => window.refreshMappings());
    await page.getByText('Refreshed card', { exact: true }).waitFor();
    if (await page.getByText('Card 0-1', { exact: true }).count()) throw new Error('Stale mapping after refresh');
    await page.getByRole('button', { name: 'Map Card' }).click();
    // Mock dialog is outside the real sheet's focus trap: invoke its success callback.
    await page.getByText('Mock add mapping', { exact: true }).evaluate((element) => element.click());
    await page.getByText('Card', { exact: true }).waitFor();
    await close(); await open();
    await page.getByText('Card', { exact: true }).waitFor();
    console.log('PASS open, failed/successful unmap, reopen, prop refresh, mapping callback, reopen');
  } finally { await context.close(); }
} finally {
  await browser?.close();
  await rm(temporary, { recursive: true, force: true });
}
