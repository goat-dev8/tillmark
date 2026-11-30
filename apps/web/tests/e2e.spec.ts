import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The demo fixture rotates (demo-001 was paid live 29 Nov 2026), so tests
// read its digest and expiry from the repo fixture instead of hardcoding them.
const DEMO_FIXTURE = JSON.parse(
  readFileSync(new URL('../src/lib/signatureFixture.json', import.meta.url), 'utf8'),
) as { digest: string; expiryBlock: number };

// The sandbox egress proxy blocks Chromium's direct calls to the Diana RPC,
// so tests fulfil them with canned chain answers (chain 9800, a fixed block).
// The app itself calls the live RPC in a real browser; curl verified it
// answers eth_chainId 0x2648 on this machine.
function keyStatusBlob(): string {
  // pqcKeyStatus -> (registered=true, algorithmId=1, 2592-byte pubkey, PoP=true).
  // The pubkey bytes are zeroes here: the page only checks the length.
  const word = (v: bigint) => v.toString(16).padStart(64, '0');
  const head = word(1n) + word(1n) + word(128n) + word(1n);
  const tail = word(2592n) + '00'.repeat(2592);
  return `0x${head}${tail}`;
}

test.beforeEach(async ({ page }) => {
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { method?: string; id?: number; params?: [{ to?: string }] };
    let result = '0x';
    if (body.method === 'eth_chainId') result = '0x2648';
    else if (body.method === 'eth_blockNumber') result = '0x493e00';
    else if (body.method === 'eth_call' && body.params?.[0]?.to === '0x0000000000000000000000000000000000000a02') result = keyStatusBlob();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result }) });
  });
});

test('landing renders: receipt, flow, proof, footer counts', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Pay only the signed invoice.' })).toBeVisible();
  await expect(page.getByTestId('receipt')).toBeVisible();
  await expect(page.getByText('Invoices paid')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'From scan to receipt in four moves.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Receipts, not promises.' })).toBeVisible();
  await expect(page.getByText('Testnet QOR is not money.').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('/app renders merchant dashboard + StartHere', async ({ page }) => {
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('dashboard')).toBeVisible();
  await expect(page.getByTestId('start-here')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Merchant — sign an invoice' })).toBeVisible();
});

test('deep links /pay/demo and /check resolve; DEMO swap needs a real wallet broadcast', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('pay-page')).toBeVisible();
  await expect(page.getByTestId('invoice-receipt')).toBeVisible();
  await expect(page.getByTestId('demo-malware-button')).toBeVisible();
  // The digest line proves the page recomputed the digest from the body.
  await expect(page.getByText(/recomputed from the received body/)).toBeVisible();
  await page.getByTestId('demo-malware-button').click();
  await expect(page.getByTestId('pay-button')).toBeVisible();
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('confirm-approve')).toBeVisible();
  await page.getByTestId('confirm-approve').click();
  // No wallet in the test browser: the real broadcast cannot start, and the
  // page says so instead of simulating a refusal. With a wallet, the swapped
  // payee really broadcasts and really reverts on chain (see docs/DEPLOY.md).
  // Scoped to the pay page: the same message also shows in the sidebar
  // wallet slot, so an unscoped getByText would match two elements.
  await expect(page.getByTestId('pay-page').getByText(/No EVM wallet found in this browser/)).toBeVisible();
  await page.goto('/check?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('check-page')).toBeVisible();
});

test('N-5: a stored failing broadcast still shows its full tx hash on a fresh load', async ({ page }) => {
  // The pass-2 tamper revert (tx 0x37854d82…, block 10,965,631, status 0),
  // stored as this browser's last broadcast for the demo invoice digest.
  // The key MUST use the current fixture digest: the fixture rotates
  // (demo-001 was paid live 29 Nov 2026), and a key seeded under a stale
  // digest is never read back — the page keys broadcasts per invoice.
  await page.addInitScript((digest: string) => {
    localStorage.setItem(
      `tm-last-broadcast-${digest.toLowerCase()}`,
      JSON.stringify({
        txHash: '0x37854d82abf85df00dc6b3a73aa1918bef8e1600f37b692dfb3b3f7031d1b1b3',
        status: 'reverted',
        blockNumber: 10965631,
        revertReason: 'BadMerchantSignature: invoice signature does not match',
        tampered: true,
        at: '2026-11-29T09:00:00.000Z',
      }),
    );
  }, DEMO_FIXTURE.digest);
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  const panel = page.getByTestId('last-broadcast');
  await expect(panel).toBeVisible();
  // Full hash in the page text (not just a short form or an href).
  await expect(panel).toContainText('0x37854d82abf85df00dc6b3a73aa1918bef8e1600f37b692dfb3b3f7031d1b1b3');
  await expect(panel).toContainText('reverted on chain');
  await expect(panel).toContainText('block 10965631');
  await expect(panel.locator('a[href$="/tx/0x37854d82abf85df00dc6b3a73aa1918bef8e1600f37b692dfb3b3f7031d1b1b3"]')).toHaveCount(1);
});

test('/judges renders the 60-second path', async ({ page }) => {
  await page.goto('/judges?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('judges-page')).toBeVisible();
  await expect(page.getByText('Judges — verify in sixty seconds')).toBeVisible();
});

test('no backend configured renders the recorded snapshot cleanly', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByText('Invoices paid')).toBeVisible();
  await expect(page.getByText('Recorded snapshot').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('zero horizontal overflow at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});

test('hero diagram is alive: two frames 1.5s apart differ', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const diagram = page.getByTestId('hero-diagram');
  await diagram.scrollIntoViewIfNeeded();
  await page.waitForTimeout(3000); // entrance animations done; loop must keep moving
  const a = await diagram.screenshot();
  await page.waitForTimeout(1500);
  const b = await diagram.screenshot();
  expect(Buffer.compare(a, b)).not.toBe(0);
  // connector labels are full two-line chips, not clipped stubs
  await expect(page.locator('.tm-hero-flow__label').first()).toContainText('4,627-byte sig');
  await expect(page.locator('.tm-hero-flow__label').nth(1)).toContainText('pqcVerify');
  // Paid card names the recorded block honestly
  await expect(page.getByTestId('hero-node-4')).toContainText('Recorded · 30 Nov 2026');
  await expect(page.getByTestId('hero-node-4')).toContainText('616,730');
});

test('dashboard shows Copy message to sign on first load', async ({ page }) => {
  await page.goto('/app?nolenis#create', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('demo-invoice-panel')).toBeVisible();
  await expect(page.getByTestId('copy-demo-message')).toBeVisible();
  await expect(page.getByTestId('copy-demo-message')).toContainText('Copy message to sign');
});

test('dashboard creates a canonical invoice that opens as a payable QR link', async ({ page }) => {
  await page.goto('/app?nolenis#create', { waitUntil: 'networkidle' });
  // L1: the form no longer prefills the demo merchant — the merchant
  // types their own addresses (or connects a wallet to prefill them).
  await page.getByLabel('Merchant address (your payout account, lowercase)').fill('0x1111111111111111111111111111111111111111');
  await page.getByLabel('Payee address (who gets paid)').fill('0x1111111111111111111111111111111111111111');
  await page.getByRole('button', { name: 'Create invoice body' }).click();
  await expect(page.getByTestId('invoice-created')).toBeVisible();
  await expect(page.getByTestId('invoice-created')).toContainText('keccak256(orderId)');
  // Follow the pay link it just created: it must open the pay page as a
  // QR invoice (digest recomputed, signature missing until signed) — never
  // the legacy refusal the old SHA-256 dashboard produced.
  const href = await page.locator('[data-testid="invoice-created"] .tm-break').first().getAttribute('title');
  expect(href).toMatch(/\/pay\//);
  await page.goto(href!, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('pay-page')).toBeVisible();
  await expect(page.getByTestId('pay-page')).not.toContainText('legacy pay link');
  await expect(page.getByTestId('pay-page')).toContainText('recomputed from the received body');
  await expect(page.getByTestId('pay-page')).toContainText('Not found for this invoice');
  // The receipt shows the keccak256(orderId) hash for ORDER-1042.
  await expect(page.getByTestId('pay-page')).toContainText('0x5218b4');
});

test('/check verifies the real demo digest (keccak256, not SHA-256)', async ({ page }) => {
  await page.goto('/check?nolenis', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Try the demo invoice digest' }).click();
  await expect(page.getByTestId('check-result')).toBeVisible();
  await expect(page.getByTestId('check-result')).toContainText('keccak256 of the canonical message');
  await expect(page.getByTestId('check-result')).toContainText(DEMO_FIXTURE.digest);
});

test('/check verifies demo-003 as paid (digest and payment tx)', async ({ page }) => {
  // T-3: demo-003 was paid live (tx 0x2df33274…, block 10988242). The
  // sandbox RPC stub answers '0x' for eth_call, so this test stubs
  // paid(demo-003 digest) = true itself; the real chain read is verified
  // live from the VM Chrome rig (paid() = true, checked 30 Nov 2026).
  const DEMO_003_DIGEST = '0x8096087d0785eadcbe7ca32e7687b3186e4c6795d40e9240a811f0b5403ce6f6';
  const DEMO_003_TX = '0x2df332747fc085665c61259ea2e9da9aebef040c232972aeeb24d72f1d5b7af9';
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { method?: string; id?: number; params?: [{ data?: string }] };
    const data = body.params?.[0]?.data;
    if (body.method === 'eth_call' && typeof data === 'string' && data.toLowerCase().includes(DEMO_003_DIGEST.slice(2))) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result: `0x${'0'.repeat(63)}1` }) });
      return;
    }
    await route.continue();
  });
  await page.goto('/check?nolenis', { waitUntil: 'networkidle' });
  // Payment-tx path (one click).
  await page.getByRole('button', { name: "try demo-003's payment tx" }).click();
  const result = page.getByTestId('check-result');
  await expect(result).toBeVisible();
  await expect(result).toContainText('demo-003');
  await expect(result).toContainText('10,988,242');
  await expect(result).toContainText('0x2df33274');
  await expect(result).toContainText('Paid on chain');
  // Digest path (paste the digest, verify).
  await page.getByLabel('Transaction hash').fill(DEMO_003_DIGEST);
  await page.getByRole('button', { name: 'Verify hash' }).click();
  await expect(result).toContainText('demo-003');
  await expect(result).toContainText('Paid on chain');
});

test('/check verifies demo-004 as paid (digest and payment tx)', async ({ page }) => {
  // demo-004 was paid live 30 Nov 2026 (tx 0x2c42bb7d…, block 11010821).
  // Same stub shape as the demo-003 test above: the sandbox RPC stub
  // answers '0x' for eth_call, so this test stubs paid(demo-004 digest)
  // = true itself; the real chain read is verified live from the VM
  // Chrome rig (paid() = true, checked 30 Nov 2026).
  const DEMO_004_DIGEST = '0xfe6da5727fd7258a14f316818b28a05a84cda1c0da04b27d0aee8c72f44ab138';
  const DEMO_004_TX = '0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d';
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { method?: string; id?: number; params?: [{ data?: string }] };
    const data = body.params?.[0]?.data;
    if (body.method === 'eth_call' && typeof data === 'string' && data.toLowerCase().includes(DEMO_004_DIGEST.slice(2))) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result: `0x${'0'.repeat(63)}1` }) });
      return;
    }
    await route.continue();
  });
  await page.goto('/check?nolenis', { waitUntil: 'networkidle' });
  // Payment-tx path (one click).
  await page.getByRole('button', { name: "try demo-004's payment tx" }).click();
  const result = page.getByTestId('check-result');
  await expect(result).toBeVisible();
  await expect(result).toContainText('demo-004');
  await expect(result).toContainText('11,010,821');
  await expect(result).toContainText('0x2c42bb7d');
  await expect(result).toContainText('Paid on chain');
  // Digest path (paste the digest, verify).
  await page.getByLabel('Transaction hash').fill(DEMO_004_DIGEST);
  await page.getByRole('button', { name: 'Verify hash' }).click();
  await expect(result).toContainText('demo-004');
  await expect(result).toContainText('Paid on chain');
});

test('payer phones are real device frames with notch + status bar', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const genuine = page.getByTestId('phone-genuine');
  await genuine.scrollIntoViewIfNeeded();
  await expect(genuine.locator('.tm-phone__notch')).toBeVisible();
  await expect(genuine.locator('.tm-phone__status')).toContainText('09:41');
  await expect(genuine.locator('.tm-phone__home')).toBeVisible();
  await expect(page.getByTestId('phone-swapped').locator('.tm-phone__notch')).toBeVisible();
});

test('receipt stats never flash 0: real values on first paint', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const ledger = page.locator('.tm-ledger');
  await expect(ledger).toContainText('Invoices paid');
  // snapshot values (7 paid / 18 refused / 7 signed) render immediately,
  // so the first cell must already read 7 — never 0.
  await expect(ledger.locator('> div').first()).toContainText('7');
});

test('receipt stats are stable: first paint already shows 7 / 18 / 7', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const ledger = page.locator('.tm-ledger');
  const cells = ledger.locator('> div strong');
  // N-2: the ledger sits below the fold, but the live snapshot values
  // must already be there before any scroll — never the stale fallback.
  await expect(cells.nth(0)).toContainText('7');
  await expect(cells.nth(1)).toContainText('18');
  await expect(cells.nth(2)).toContainText('7');
  // no drift after the snapshot fetch resolves and the live refetch runs
  await page.waitForTimeout(4000);
  await expect(cells.nth(0)).toContainText('7');
  await expect(cells.nth(1)).toContainText('18');
  await expect(cells.nth(2)).toContainText('7');
});

test('hero background is clean cream: no generated image, no splatter', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const bg = await page.evaluate(() => {
    const el = document.querySelector('.tm-receipt-scroll')!;
    const cs = getComputedStyle(el);
    return { image: cs.backgroundImage, color: cs.backgroundColor };
  });
  expect(bg.image).not.toContain('url(');
  expect(bg.image).not.toContain('.webp');
  expect(bg.color).toBe('rgb(247, 243, 233)');
});

test('hero node bodies have no dead gap between stacked blocks', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const gaps = await page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const n of [1, 2, 3, 4]) {
      const body = document.querySelector(`[data-testid="hero-node-${n}"] .tm-hero-node__body`)!;
      const kids = [...body.children].map((c) => c.getBoundingClientRect()).sort((a, b) => a.top - b.top);
      let max = 0;
      for (let i = 1; i < kids.length; i++) max = Math.max(max, kids[i].top - kids[i - 1].bottom);
      out[`node${n}`] = max;
    }
    return out;
  });
  for (const [node, gap] of Object.entries(gaps)) expect(gap, node).toBeLessThan(60);
});

test('hero QR is bounded: the qrcode width trap no longer blows it to 316px', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const w = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="hero-node-1"] .tm-qr') as HTMLCanvasElement;
    return c.getBoundingClientRect().width;
  });
  expect(w).toBeLessThanOrEqual(200);
  await expect(page.getByTestId('hero-node-1')).toContainText('0.01 QOR');
  await expect(page.getByTestId('hero-node-4')).toContainText('Pay 0.01 QOR');
});

test('receipt byte field: one caption only, no scatter hole', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const receipt = page.getByTestId('receipt');
  await receipt.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  const probeCount = await page.locator('.tm-bytefield__probe').count();
  expect(probeCount).toBe(1);
  await expect(page.locator('text=hover to inspect a byte')).toHaveCount(1);
  // the canvas is actually painted — no big white hole in the middle
  const painted = await page.evaluate(() => {
    const cv = document.querySelector('.tm-bytefield') as HTMLCanvasElement;
    const ctx = cv.getContext('2d')!;
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let mid = 0, total = 0;
    for (let y = Math.floor(cv.height * 0.35); y < Math.floor(cv.height * 0.65); y++) {
      for (let x = Math.floor(cv.width * 0.35); x < Math.floor(cv.width * 0.65); x++) {
        total++;
        if (d[(y * cv.width + x) * 4 + 3] > 0) mid++;
      }
    }
    return { mid, total };
  });
  expect(painted.mid).toBeGreaterThan(painted.total * 0.05);
});

test('ledger has no green LIVE badge: counts are recorded, block is text', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const ledger = page.locator('.tm-ledger');
  await expect(ledger.locator('.tm-tag--live')).toHaveCount(0);
  await expect(ledger).toContainText('Recorded snapshot');
});

test('app nav: Pay goes to the real pay page, Verify to the verifier', async ({ page }) => {
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: 'Pay' }).first().click();
  await expect(page).toHaveURL(/\/pay\/demo$/);
  await page.getByRole('link', { name: 'Verify' }).first().click();
  await expect(page).toHaveURL(/\/check$/);
});

test('pay/demo: no false "no registered key" claim, raw message visible', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  const pay = page.getByTestId('pay-page');
  await expect(pay).not.toContainText('merchant has no registered PQ key');
  await expect(pay).toContainText('self-pay test invoice');
  const receipt = page.getByTestId('invoice-receipt');
  await expect(receipt.locator('details')).toHaveAttribute('open', '');
  await expect(receipt).toContainText('tillmark-invoice-v1|qorechain-diana|9800');
  await expect(pay).toContainText('Scan to open this invoice');
});

test('dashboard: demo pay link is truncated, block note is spaced text', async ({ page }) => {
  await page.goto('/app?nolenis#create', { waitUntil: 'networkidle' });
  const panel = page.getByTestId('demo-invoice-panel');
  const linkText = await panel.locator('.tm-break').first().textContent();
  expect(linkText!.length).toBeLessThanOrEqual(52);
  // Scoped to the invoice form: the page now also shows wallet helper notes
  // with the same class above the form.
  const note = await page.locator('form[aria-label="Create invoice"] .tm-form__note').first().textContent();
  expect(note).toMatch(/live from Diana RPC|unreachable — using recorded block/);
  await expect(panel).toContainText(`Demo expiry is block ${DEMO_FIXTURE.expiryBlock.toLocaleString('en-US')}`);
});

test('hero art: signature landscape is painted from the real signature, inside a browser frame', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const art = page.getByTestId('signature-landscape');
  await expect(art).toBeVisible();
  await expect(art).toContainText('4,627 signature bytes');
  // The canvas really painted: sample pixels, most rows must carry green ink.
  const painted = await page.evaluate(() => {
    const cv = document.querySelector('.tm-sigart__canvas canvas') as HTMLCanvasElement;
    const ctx = cv.getContext('2d')!;
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let hit = 0, total = 0;
    for (let i = 0; i < d.length; i += 4 * 7) { total++; if (d[i + 3] > 20) hit++; }
    return { hit, total };
  });
  expect(painted.hit).toBeGreaterThan(painted.total * 0.02);
  // The diagram sits in a browser frame labelled with the real product URL.
  await expect(page.locator('.tm-browser__url')).toContainText('tillmark.vercel.app');
  await expect(page.getByTestId('hero-diagram')).toBeVisible();
  // The proof strip cites the demo invoice's own on-chain paid receipt
  // (demo-004, paid live 30 Nov 2026, docs/DEPLOY.md).
  const strip = page.getByTestId('proof-strip');
  await expect(strip).toContainText('0x2c42bb7d');
  await expect(strip).toContainText('11,010,821');
  await expect(strip.locator('a')).toHaveAttribute('href', expect.stringContaining('explore.qore.network/tx/0x2c42bb7d'));
});

test('dashboard sidebar is fixed: it never scrolls away and never covers content', async ({ page }) => {
  // Regression: the old `position: sticky` sidebar scrolled away with the
  // page (sticky never engaged because `overflow-x: hidden` on body broke
  // it in Chrome), so after any scroll the sidebar vanished and the status
  // strip was left half-cut at the top of the viewport.
  // The proof band lives on the Proof tab now — open it by deep link.
  await page.goto('/app?nolenis#proof', { waitUntil: 'networkidle' });
  const side = page.locator('.tm-app__side');
  await expect(side).toHaveCSS('position', 'fixed');
  const boxAtTop = await side.boundingBox();
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(300);
  const boxScrolled = await side.boundingBox();
  expect(boxScrolled!.y).toBe(0);
  expect(boxScrolled!.height).toBe(boxAtTop!.height);
  // Nothing in main content hides under the fixed sidebar.
  const overlap = await page.evaluate(() => {
    const s = document.querySelector('.tm-app__side')!.getBoundingClientRect();
    const bad: string[] = [];
    document.querySelectorAll('.tm-app__main *').forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0 || b.top < 0 || b.top >= innerHeight) return;
      if (b.left < s.right - 1 && b.right > s.left + 1 && b.bottom > 0) bad.push(el.tagName);
    });
    return bad;
  });
  expect(overlap).toEqual([]);
  // Collapsing the sidebar narrows it and shifts main left by the same amount.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  const collapsed = await side.boundingBox();
  expect(collapsed!.width).toBe(76);
  const mainX = await page.evaluate(() => document.querySelector('.tm-app__main')!.getBoundingClientRect().x);
  expect(mainX).toBe(76);
  // The status strip is fully visible at scroll 0, nothing half-cut.
  const status = await page.getByTestId('dash-status').boundingBox();
  expect(status!.y).toBeGreaterThanOrEqual(0);
});

test('dashboard mobile: top header stays pinned while scrolling, no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await page.evaluate(() => window.scrollTo(0, 1200));
  await page.waitForTimeout(300);
  const top = await page.locator('.tm-app__top').boundingBox();
  expect(top!.y).toBe(0);
  const tabs = await page.locator('.tm-app__tabs').boundingBox();
  expect(tabs!.y + tabs!.height).toBe(844);
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflowX).toBe(false);
});

test('dashboard tabs: only the active tab is visible; switching updates the hash', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  // Three real tabs, Overview selected by default; the other panels are hidden.
  await expect(page.getByRole('tab')).toHaveCount(3);
  await expect(page.getByTestId('dash-tab-overview')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dash-tab-create')).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByTestId('demo-invoice-panel')).toBeHidden();
  await expect(page.getByTestId('dash-status')).toBeHidden();
  await expect(page.getByTestId('start-here')).toBeVisible();
  await page.getByTestId('dash-tab-create').click();
  await expect(page).toHaveURL(/#create$/);
  await expect(page.getByTestId('dash-tab-create')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('demo-invoice-panel')).toBeVisible();
  await expect(page.getByTestId('dash-status')).toBeHidden();
  await expect(page.getByTestId('start-here')).toBeHidden();
  await page.getByTestId('dash-tab-proof').click();
  await expect(page).toHaveURL(/#proof$/);
  await expect(page.getByTestId('dash-status')).toBeVisible();
  await expect(page.getByTestId('demo-invoice-panel')).toBeHidden();
  expect(errors).toEqual([]);
});

test('dashboard tabs: deep links, back/forward, and legacy anchors work', async ({ page }) => {
  await page.goto('/app?nolenis#proof', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('dash-tab-proof')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dash-status')).toBeVisible();
  await page.getByTestId('dash-tab-create').click();
  await expect(page).toHaveURL(/#create$/);
  await expect(page.getByTestId('demo-invoice-panel')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('dash-tab-proof')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dash-status')).toBeVisible();
  await page.goForward();
  await expect(page.getByTestId('dash-tab-create')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('demo-invoice-panel')).toBeVisible();
  // A legacy section anchor still lands on the tab that now holds it,
  // and the URL is normalised to the canonical tab hash.
  await page.goto('/app?nolenis#proof-band', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('dash-tab-proof')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/#proof$/);
  await page.goto('/app?nolenis#demo-panel', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('dash-tab-create')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/#create$/);
});

test('dashboard tabs: arrow keys move between tabs', async ({ page }) => {
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('dash-tab-overview').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('dash-tab-create')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/#create$/);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('dash-tab-proof')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('dash-tab-create')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(page.getByTestId('dash-tab-proof')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(page.getByTestId('dash-tab-overview')).toHaveAttribute('aria-selected', 'true');
});

test('dashboard tabs: flow-step links open the tab that holds the section', async ({ page }) => {
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('flow-step-proof').click();
  await expect(page.getByTestId('dash-tab-proof')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dash-status')).toBeVisible();
  await expect(page).toHaveURL(/#proof$/);
  await page.getByTestId('dash-tab-overview').click();
  await page.getByTestId('flow-step-create').click();
  await expect(page.getByTestId('dash-tab-create')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('demo-invoice-panel')).toBeVisible();
  await expect(page).toHaveURL(/#create$/);
});

test('dashboard tabs: sticky bar, zero overflow, zero console errors on every tab', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  for (const [w, h] of [[1920, 1080], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
    for (const tab of ['overview', 'create', 'proof'] as const) {
      await page.getByTestId(`dash-tab-${tab}`).click();
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${w}px ${tab} overflow`).toBe(0);
      // The tab bar stays pinned after scrolling deep — when the page
      // is tall enough to scroll at all (the Proof tab is short at 1920).
      // 'instant' bypasses the html smooth-scroll rule; the settle loop
      // waits out any in-flight animation before measuring.
      const pinned = await page.evaluate(() => {
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
        return new Promise<{ scrollable: boolean; barY: number }>((resolve) => {
          let last = -1;
          let stable = 0;
          const tick = () => {
            if (window.scrollY === last) {
              if (++stable >= 3) {
                const bar = document.querySelector('.tm-dash-tabs')!.getBoundingClientRect();
                resolve({ scrollable: document.body.scrollHeight > window.innerHeight, barY: bar.y });
                return;
              }
            } else {
              last = window.scrollY;
              stable = 0;
            }
            window.setTimeout(tick, 100);
          };
          window.setTimeout(tick, 100);
        });
      });
      if (pinned.scrollable) {
        expect(pinned.barY, `${w}px ${tab} pinned`).toBeGreaterThanOrEqual(0);
        expect(pinned.barY, `${w}px ${tab} pinned`).toBeLessThan(120);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  }
  expect(errors).toEqual([]);
});
