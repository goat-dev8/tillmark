// Usage: node capture/shots.mjs [baseUrl] — desktop 1280x800 + mobile 390x844 stills.
import { chromium } from 'playwright';
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const out = 'screenshots';
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const sections = [
  ['hero', 0], ['strip', 700], ['story', 1500], ['threat', 3400], ['stage', 4600], ['proof', 5800], ['receipt', 6800], ['cta', 999999],
];
for (const [name, vp] of [['desktop', { width: 1280, height: 800 }], ['mobile', { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport: vp, isMobile: name === 'mobile', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${BASE}/?nolenis`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  for (const [sec, y] of sections) {
    const H = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    await page.evaluate((yy) => scrollTo(0, Math.min(yy, document.documentElement.scrollHeight)), y === 999999 ? 1e9 : y);
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/${name}-${sec}.png` });
    void H;
  }
  await page.screenshot({ path: `${out}/${name}-full.png`, fullPage: true });
  console.log(name, 'errors:', JSON.stringify(errs));
  await ctx.close();
}
await b.close();
console.log('done');
