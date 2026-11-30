// Before/after screenshot helper for Tillmark /app tabs work.
// Usage: node shoot-tabs.mjs <prefix> [tab-hash]
// Uses Playwright's bundled Chromium (not the shared CDP rig).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [prefix, tabHash = ''] = process.argv.slice(2);
const out = '/home/hatch/workspace/qorechain-friend/dashboard-tabs/tillmark';
mkdirSync(out, { recursive: true });
const base = 'http://127.0.0.1:4173';

const browser = await chromium.launch();
for (const [name, w, h] of [['1920', 1920, 1080], ['390', 390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${base}/app?nolenis${tabHash}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  // Overflow scan: any element wider than the viewport.
  const overflow = await page.evaluate(() => {
    const bad = [];
    const vw = document.documentElement.clientWidth;
    document.querySelectorAll('body *').forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && (b.right > vw + 1 || b.left < -1)) bad.push(`${el.tagName}.${String(el.className).slice(0, 60)} right=${Math.round(b.right)}`);
    });
    return { docOverflow: document.documentElement.scrollWidth - vw, bad: bad.slice(0, 10) };
  });
  await page.screenshot({ path: `${out}/${prefix}-app-${name}.png` });
  // Mobile header height (for sticky tab offset) + scrolled sticky check.
  if (w === 390) {
    const top = await page.locator('.tm-app__top').boundingBox();
    console.log(`${prefix} mobile header:`, JSON.stringify(top));
    await page.evaluate(() => window.scrollTo(0, 1200));
    await page.waitForTimeout(400);
    const tabs = await page.locator('.tm-dash-tabs').boundingBox().catch(() => null);
    const topAfter = await page.locator('.tm-app__top').boundingBox();
    console.log(`${prefix} scrolled: dash-tabs=`, JSON.stringify(tabs), ' header=', JSON.stringify(topAfter));
    await page.screenshot({ path: `${out}/${prefix}-app-390-scrolled.png` });
  } else {
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(400);
    const tabs = await page.locator('.tm-dash-tabs').boundingBox().catch(() => null);
    console.log(`${prefix} scrolled 1920: dash-tabs=`, JSON.stringify(tabs));
    await page.screenshot({ path: `${out}/${prefix}-app-1920-scrolled.png` });
  }
  console.log(`${prefix} ${name}: errors=${JSON.stringify(errors)} overflow=${JSON.stringify(overflow)}`);
  await page.close();
}
await browser.close();
console.log('done', prefix);
