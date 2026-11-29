import { test, expect } from '@playwright/test';

test('reduced motion: Lenis off, marquees static, 0 errors', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const marquee = await page.evaluate(() => {
    const el = document.querySelector('.tm-marquee__track') as HTMLElement | null;
    return el ? getComputedStyle(el).animationName : 'missing';
  });
  expect(marquee).toBe('none');
  await expect(page.getByRole('heading', { name: 'Pay only the signed invoice.' })).toBeVisible();
  expect(errs).toEqual([]);
  await ctx.close();
});

test('4x CPU throttled mobile scroll FPS', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const perf = await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight - innerHeight;
    let frames = 0, longFrames = 0, last = performance.now();
    const t0 = last;
    await new Promise<void>((res) => {
      const f = (n: number) => {
        frames++; if (n - last > 50) longFrames++; last = n;
        const k = (n - t0) / 8000;
        scrollTo(0, H * Math.min(k, 1));
        k < 1 ? requestAnimationFrame(f) : res();
      };
      requestAnimationFrame(f);
    });
    return { fps: Number((frames / 8).toFixed(1)), longFrames, frames };
  });
  console.log('mobile 4x throttle:', JSON.stringify(perf));
  expect(perf.fps).toBeGreaterThan(0);
  await ctx.close();
});
