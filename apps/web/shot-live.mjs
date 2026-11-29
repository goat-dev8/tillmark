// Screenshots of the LIVE Vercel site — no wallet, no transaction, read-only.
// Uses the VM's existing Chrome-for-Testing instance over CDP (port 9226),
// because Playwright's bundled Chromium cannot tunnel through this VM's
// egress proxy. Opens a FRESH tab, screenshots, closes the tab; existing
// tabs/sessions are never touched.
// Run: node apps/web/shot-live.mjs — writes docs/screenshots/*.png
// Live gates (logged per shot, LIVE_OK / LIVE_FAIL):
//   landing: "live from Diana RPC" + a current Diana block number.
//   pay:     below-the-fold strip reads paid() live for demo-003 (unpaid).
//   check:   demo digest paid-state read live from the chain.
//   judges:  static chain facts (no live gate beyond load).
import { chromium } from 'playwright';

const OUT = new URL('../../docs/screenshots/', import.meta.url).pathname;
const BASE = 'https://tillmark.vercel.app';
const shots = [
  { name: 'landing-desktop', url: BASE + '/', w: 1920, h: 1080, fullPage: false },
  { name: 'landing-mobile', url: BASE + '/', w: 390, h: 844, fullPage: false },
  { name: 'pay-desktop', url: BASE + '/pay/demo', w: 1920, h: 1080, fullPage: false },
  { name: 'pay-mobile', url: BASE + '/pay/demo', w: 390, h: 844, fullPage: false },
  { name: 'judges-desktop', url: BASE + '/judges', w: 1920, h: 1080, fullPage: false },
  { name: 'check-desktop', url: BASE + '/check', w: 1920, h: 1080, fullPage: false },
];

const browser = await chromium.connectOverCDP('http://127.0.0.1:9226');
const context = browser.contexts()[0];
let failures = 0;
for (const s of shots) {
  const page = await context.newPage();
  await page.setViewportSize({ width: s.w, height: s.h });
  await page.goto(s.url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  const probe = await page.evaluate(() => {
    // textContent, NOT innerText: below-the-fold sections use
    // content-visibility, so innerText omits their not-yet-rendered text
    // and a live read looks absent when it is present.
    const text = document.body.textContent || '';
    const blockMatch = text.match(/Latest Diana block\s*\n?\s*([\d,]+)/);
    return {
      liveRpc: text.includes('live from Diana RPC'),
      block: blockMatch ? blockMatch[1] : null,
      paidStrip: text.includes('paid() is false') ? 'false-live'
        : text.includes('paid() is true') ? 'true-live'
        : text.includes('Reading paid()') ? 'reading'
        : text.includes('On-chain verification unavailable') ? 'unavailable' : 'absent',
      rpcUnreachable: text.includes('RPC unreachable right now'),
    };
  });
  let gate = 'LIVE_OK';
  if (s.name.startsWith('landing') && (!probe.liveRpc || !probe.block)) gate = 'LIVE_FAIL';
  if (s.name.startsWith('pay') && probe.paidStrip !== 'false-live' && probe.paidStrip !== 'true-live') gate = 'LIVE_FAIL';
  if (gate === 'LIVE_FAIL') failures++;
  await page.screenshot({ path: OUT + s.name + '.png', fullPage: s.fullPage });
  console.log('saved', s.name, '| title:', await page.title(), '|', gate, JSON.stringify(probe));
  if (s.name === 'check-desktop') {
    // Default /check view has no live read visible (same framing as the old
    // shot). Verify the live read separately: submit the demo digest and
    // require paid() to resolve (demo-003 is unpaid -> "Unpaid on chain.").
    await page.click('button:has-text("Try the demo invoice digest")').catch(() => {});
    await page.waitForTimeout(6000);
    const after = await page.evaluate(() => {
      const text = document.body.textContent || '';
      return {
        unpaid: text.includes('Unpaid on chain.'),
        paid: text.includes('Paid on chain — paid() is true'),
        stillReading: text.includes('Reading paid() from the chain…'),
      };
    });
    const checkGate = (after.unpaid || after.paid) && !after.stillReading ? 'LIVE_OK' : 'LIVE_FAIL';
    if (checkGate === 'LIVE_FAIL') failures++;
    console.log('  check live-read (demo digest):', checkGate, JSON.stringify(after));
  }
  await page.close();
}
await browser.close();
if (failures) { console.error(`LIVE GATES FAILED: ${failures}`); process.exit(1); }
console.log('ALL LIVE GATES PASSED');
