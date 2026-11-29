import { test, expect } from '@playwright/test';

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
  await expect(page.getByText(/No EVM wallet found in this browser/)).toBeVisible();
  await page.goto('/check?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('check-page')).toBeVisible();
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
  await expect(page.getByTestId('hero-node-4')).toContainText('Recorded · 29 Nov 2026');
  await expect(page.getByTestId('hero-node-4')).toContainText('585,799');
});

test('dashboard shows Copy message to sign on first load', async ({ page }) => {
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('demo-invoice-panel')).toBeVisible();
  await expect(page.getByTestId('copy-demo-message')).toBeVisible();
  await expect(page.getByTestId('copy-demo-message')).toContainText('Copy message to sign');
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
  // snapshot values (3 paid / 7 refused / 3 signed) render immediately,
  // so the first cell must already read 3 — never 0.
  await expect(ledger.locator('> div').first()).toContainText('3');
});

test('receipt stats are stable: first paint already shows 3 / 7 / 3', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const ledger = page.locator('.tm-ledger');
  const cells = ledger.locator('> div strong');
  await expect(cells.nth(0)).toContainText('3');
  await expect(cells.nth(1)).toContainText('7');
  await expect(cells.nth(2)).toContainText('3');
  // no drift after the snapshot fetch resolves and the live refetch runs
  await page.waitForTimeout(4000);
  await expect(cells.nth(0)).toContainText('3');
  await expect(cells.nth(1)).toContainText('7');
  await expect(cells.nth(2)).toContainText('3');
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

test('hero node bodies have no dead gap above the seal / PAID stamp', async ({ page }) => {
  await page.goto('/?nolenis', { waitUntil: 'networkidle' });
  const gaps = await page.evaluate(() => {
    const out: Record<string, number> = {};
    const sign = document.querySelector('[data-testid="hero-node-2"] .tm-hero-node__body')!;
    const seal = sign.querySelector('.tm-hero-seal, .tm-hero-seal--live')!;
    const sig = sign.querySelector('.tm-hero-sig')!;
    out.signSealToSig = sig.getBoundingClientRect().top - seal.getBoundingClientRect().bottom;
    const paid = document.querySelector('[data-testid="hero-node-4"] .tm-hero-node__body')!;
    const stamp = paid.querySelector('.tm-hero-paid')!;
    const table = paid.querySelector('.tm-hero-mini')!;
    out.paidStampToTable = table.getBoundingClientRect().top - stamp.getBoundingClientRect().bottom;
    return out;
  });
  expect(gaps.signSealToSig).toBeLessThan(60);
  expect(gaps.paidStampToTable).toBeLessThan(60);
});
