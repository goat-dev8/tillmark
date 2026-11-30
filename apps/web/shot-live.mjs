// Tile screenshots of the LIVE Vercel site — no wallet, no transaction, read-only.
// Uses the VM's existing Chrome-for-Testing instance over CDP (port 9226),
// because Playwright's bundled Chromium cannot tunnel through this VM's
// egress proxy. Opens a FRESH tab per shot, screenshots, closes the tab;
// existing tabs/sessions are never touched.
// Run: node apps/web/shot-live.mjs — writes docs/screenshots/tile-*.png
// (1440x900 viewports, no fullPage; the pay tile is cropped to the receipt
// element). Then convert each PNG to WebP under 180 KB and delete the PNGs:
//   python3 -c "from PIL import Image; [Image.open(f'docs/screenshots/{n}.png').save(f'docs/screenshots/{n}.webp','WebP',quality=82,method=6) for n in ['tile-hero','tile-pay','tile-check','tile-judges','tile-app']"
// and update the README table to the new .webp paths.
// Live gates (logged per shot, LIVE_OK / LIVE_FAIL):
//   hero:    "live from Diana RPC" + a current Diana block number.
//   pay:     below-the-fold strip reads paid() live for demo-004 (unpaid),
//            and the receipt itself shows Status Unpaid, 0.01 QOR.
//   check:   demo digest paid-state read live from the chain
//            (demo-004 is unpaid -> "Unpaid on chain.").
//   judges:  demo-004 fixture + deployed contract address on the page.
//   app:     merchant page loads with a live Diana block read.
// NOTE (30 Nov 2026): the live /app at capture was still the pre-tabs build
// (sidebar layout, no tab bar) — the app tile shows it as live. If the tabbed
// rebuild has since deployed, re-capture and the tile will show the tabs.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = new URL('../../docs/screenshots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const BASE = 'https://tillmark.vercel.app';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9226');
const context = browser.contexts()[0];
let failures = 0;
let liveBlock = null;

async function newPage() {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  return page;
}
async function goto(page, path) {
  for (let a = 0; a < 3; a++) {
    try { await page.goto(BASE + path, { waitUntil: 'load', timeout: 60000 }); return true; }
    catch (e) { console.log('  goto retry', path, a); await page.waitForTimeout(4000); }
  }
  return false;
}
function gate(name, ok, detail) {
  console.log(`${ok ? 'LIVE_OK ' : 'LIVE_FAIL'} ${name} ${detail || ''}`);
  if (!ok) failures++;
}

// 1. hero — landing viewport top
{
  const page = await newPage();
  await goto(page, '/');
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  const p = await page.evaluate(() => {
    const t = document.body.textContent || '';
    const m = t.match(/Latest Diana block\s*\n?\s*([\d,]+)/);
    return { liveRpc: t.includes('live from Diana RPC'), block: m ? m[1] : null, sig4627: t.includes('4,627') };
  });
  liveBlock = p.block;
  gate('tile-hero landing live RPC', p.liveRpc && !!p.block, JSON.stringify(p));
  await page.screenshot({ path: OUT + 'tile-hero.png', fullPage: false });
  await page.close();
}

// 2. pay — demo-004 receipt article, tight element crop
{
  const page = await newPage();
  await goto(page, '/pay/demo');
  await page.waitForSelector('article', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(7000);
  const p = await page.evaluate(() => {
    const t = document.body.textContent || '';
    const art = document.querySelector('article');
    const at = art ? art.textContent.replace(/\s+/g, ' ') : '';
    return {
      paidFalse: t.includes('paid() is false'),
      digest: (t.match(/0xfe6da5[0-9a-f…]+/i) || [null])[0],
      statusUnpaid: at.includes('StatusUnpaid'),
      amount: at.includes('0.01 QOR'),
      order: (at.match(/Order0x[0-9a-f…]+/i) || [null])[0],
    };
  });
  gate('tile-pay demo-004 unpaid live', p.paidFalse && p.statusUnpaid && p.amount, JSON.stringify(p));
  await page.locator('article').first().screenshot({ path: OUT + 'tile-pay.png' });
  await page.close();
}

// 3. check — receipts-on-chain list, scrolled into view
{
  const page = await newPage();
  await goto(page, '/check');
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(7000);
  await page.evaluate(() => {
    const h2 = [...document.querySelectorAll('h2')].find(e => e.textContent.includes('Receipts on chain'));
    if (h2) { h2.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70); }
  });
  await page.waitForTimeout(2500);
  const p = await page.evaluate(() => {
    const t = document.body.textContent || '';
    return { has2df: t.includes('2df33274'), pays2: t.includes('2 pays'), refusals18: t.includes('18 refusals') };
  });
  console.log('  check receipts list state:', JSON.stringify(p), '(demo-003 tx 0x2df33274 absent from the list is a known gap, recorded in the README)');
  await page.screenshot({ path: OUT + 'tile-check.png', fullPage: false });
  // live gate: demo digest resolves
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1500);
  await page.click('button:has-text("Try the demo invoice digest")').catch(() => {});
  await page.waitForTimeout(6000);
  const after = await page.evaluate(() => {
    const t = document.body.textContent || '';
    return { unpaid: t.includes('Unpaid on chain.'), paid: t.includes('Paid on chain'), stillReading: t.includes('Reading paid()') };
  });
  gate('tile-check demo digest live read', (after.unpaid || after.paid) && !after.stillReading, JSON.stringify(after));
  await page.close();
}

// 4. judges — sixty-second steps, chain facts on the page
{
  const page = await newPage();
  await goto(page, '/judges');
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  const p = await page.evaluate(() => {
    const t = document.body.textContent || '';
    return { demo004: t.includes('demo-004'), contract: t.includes('0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e'), h1: t.includes('verify in sixty seconds') };
  });
  gate('tile-judges chain facts', p.demo004 && p.contract && p.h1, JSON.stringify(p));
  await page.screenshot({ path: OUT + 'tile-judges.png', fullPage: false });
  await page.close();
}

// 5. app — merchant page, live Diana block read
{
  const page = await newPage();
  await goto(page, '/app');
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  const p = await page.evaluate(() => {
    const t = document.body.textContent || '';
    return { h1: t.includes('Merchant'), liveRpc: t.includes('live from Diana RPC') };
  });
  gate('tile-app live', p.h1 && p.liveRpc, JSON.stringify(p));
  await page.screenshot({ path: OUT + 'tile-app.png', fullPage: false });
  await page.close();
}

await browser.close();
console.log('liveBlock at capture:', liveBlock);
if (failures) { console.error(`LIVE GATES FAILED: ${failures}`); process.exit(1); }
console.log('ALL TILE GATES PASSED');
