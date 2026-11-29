import { test, expect } from '@playwright/test';

// Regression tests for the six nightly-QA defects fixed 29 Nov 2026
// (report ~/workspace/qorechain-friend/nightly-qa-2026-11-29.md).
// Same canned-RPC mock as e2e.spec.ts: the sandbox proxy blocks the live
// Diana RPC, so eth_blockNumber answers a fixed block (0x493e00 = 4,800,000
// + — a 7-digit block, the worst case for the ledger row).

test.beforeEach(async ({ page }) => {
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { method?: string; id?: number };
    let result = '0x';
    if (body.method === 'eth_chainId') result = '0x2648';
    else if (body.method === 'eth_blockNumber') result = '0x493e00';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result }) });
  });
});

test('T-1 mobile 390: ledger rows stay inside the receipt paper', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const m = await page.evaluate(() => {
    const paper = document.querySelector('.tm-receipt-paper')!.getBoundingClientRect();
    const rows = [...document.querySelectorAll('.tm-ledger > div')].map((d) => d.getBoundingClientRect());
    return { paperRight: paper.right, maxRowRight: Math.max(...rows.map((r) => r.right)), docSW: document.documentElement.scrollWidth };
  });
  expect(m.maxRowRight).toBeLessThanOrEqual(m.paperRight + 1);
  expect(m.docSW).toBe(390);
});

test('T-3 mobile 390: REVERTED stamp never covers the tampered title', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.locator('.tm-receipt__tampered').scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const overlap = await page.evaluate(() => {
    const t = document.querySelector('.tm-receipt__title--bad')!.getBoundingClientRect();
    const s = document.querySelector('.tm-receipt__stamp')!.getBoundingClientRect();
    const ox = Math.max(0, Math.min(t.right, s.right) - Math.max(t.left, s.left));
    const oy = Math.max(0, Math.min(t.bottom, s.bottom) - Math.max(t.top, s.top));
    return ox * oy;
  });
  expect(overlap).toBe(0);
});

test('T-2 desktop: pay/demo caption clears the receipt card shadow', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  // The receipt mounts after the demo invoice is parsed from the URL;
  // wait for it (and the caption) instead of measuring a half-built page.
  await page.locator('.tm-receipt').first().waitFor({ state: 'attached' });
  await page.locator('.tm-pay__demo-note').first().waitFor({ state: 'attached' });
  await page.locator('.tm-pay__demo-note').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const m = await page.evaluate(() => {
    const art = document.querySelector('.tm-receipt')!.getBoundingClientRect();
    const note = document.querySelector('.tm-pay__demo-note')!;
    const range = document.createRange();
    range.selectNodeContents(note.firstChild!);
    const lr = range.getBoundingClientRect();
    return { clearance: lr.top - art.bottom - 6 };
  });
  expect(m.clearance).toBeGreaterThan(0);
});

test('T-6 desktop: hero sig fragment fits on one line', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await page.locator('.tm-hero-stage').scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const lines = await page.evaluate(() => {
    const el = document.querySelector('.tm-hero-sig')!;
    const range = document.createRange();
    range.setStart(el.firstChild!, 0);
    range.setEnd(el.firstChild!, el.firstChild!.textContent!.length);
    const tops = [...range.getClientRects()].map((r) => Math.round(r.top));
    return { distinctTops: new Set(tops).size, sw: el.scrollWidth, cw: el.clientWidth };
  });
  expect(lines.distinctTops).toBe(1);
  expect(lines.sw).toBeLessThanOrEqual(lines.cw);
});

test('T-5 desktop: /check is filled with real verification content', async ({ page }) => {
  await page.goto('/check?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'How verification works' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Receipts on chain right now' })).toBeVisible();
  await expect(page.locator('.tm-list a')).toHaveCount(4);
  const h = await page.evaluate(() => Math.round(document.querySelector('.tm-page')!.getBoundingClientRect().height));
  expect(h).toBeGreaterThan(800);
});

test('T-4: /judges step 0:30 matches what /pay/demo actually shows', async ({ page }) => {
  await page.goto('/judges?nolenis', { waitUntil: 'networkidle' });
  const step = await page.evaluate(() =>
    [...document.querySelectorAll('.tm-steps li')].map((li) => li.textContent).find((t) => t!.includes('0:30')),
  );
  expect(step).toContain('Key/Value rows');
  expect(step).toContain('raw canonical message');
});
