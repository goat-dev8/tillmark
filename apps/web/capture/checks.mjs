// Usage: node capture/checks.mjs [baseUrl]
// Reduced-motion check + 4x CPU throttled mobile scroll FPS. Prints JSON.
import { chromium } from 'playwright';
const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const b = await chromium.launch();
async function fulfilRpc(page) {
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    const result = body.method === 'eth_chainId' ? '0x2648' : body.method === 'eth_blockNumber' ? '0x493e00' : '0x';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result }) });
  });
}
const rCtx = await b.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
const rPage = await rCtx.newPage();
await fulfilRpc(rPage);
const errs = [];
rPage.on('pageerror', (e) => errs.push(e.message));
rPage.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await rPage.goto(`${BASE}/?nolenis`, { waitUntil: 'networkidle' });
const lenisOn = await rPage.evaluate(() => document.documentElement.classList.contains('lenis'));
const marquee = await rPage.evaluate(() => { const el = document.querySelector('.tm-marquee__track'); return el ? getComputedStyle(el).animationName : 'missing'; });
console.log(JSON.stringify({ reducedMotion: { lenisOn, marqueeAnimation: marquee, errors: errs } }));
await rCtx.close();
const mCtx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const mPage = await mCtx.newPage();
await fulfilRpc(mPage);
const cdp = await mCtx.newCDPSession(mPage);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await mPage.goto(`${BASE}/?nolenis`, { waitUntil: 'networkidle' });
const perf = await mPage.evaluate(async () => {
  const H = document.documentElement.scrollHeight - innerHeight;
  let frames = 0, longFrames = 0, last = performance.now(); const t0 = last;
  await new Promise((res) => {
    const f = (n) => { frames++; if (n - last > 50) longFrames++; last = n; const k = (n - t0) / 8000; scrollTo(0, H * Math.min(k, 1)); k < 1 ? requestAnimationFrame(f) : res(); };
    requestAnimationFrame(f);
  });
  return { fps: Number((frames / 8).toFixed(1)), longFrames, frames };
});
console.log(JSON.stringify({ mobile4x: perf }));
await b.close();
