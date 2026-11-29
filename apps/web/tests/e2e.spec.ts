import { test, expect } from '@playwright/test';

// The sandbox egress proxy blocks Chromium's direct calls to the Diana RPC,
// so tests fulfil them with canned chain answers (chain 9800, a fixed block).
// The app itself calls the live RPC in a real browser; curl verified it
// answers eth_chainId 0x2648 on this machine.
test.beforeEach(async ({ page }) => {
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { method?: string; id?: number };
    const result = body.method === 'eth_chainId' ? '0x2648' : body.method === 'eth_blockNumber' ? '0x493e00' : '0x';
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

test('deep links /pay/demo and /check resolve; DEMO swap shows refusal', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('pay-page')).toBeVisible();
  await expect(page.getByTestId('invoice-receipt')).toBeVisible();
  await expect(page.getByTestId('demo-malware-button')).toBeVisible();
  await page.getByTestId('demo-malware-button').click();
  await expect(page.getByTestId('pay-button')).toBeVisible();
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('confirm-approve')).toBeVisible();
  await page.getByTestId('confirm-approve').click();
  await expect(page.getByText(/Refused — invoice signature does not match payee/)).toBeVisible();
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
  // snapshot values (3 paid / 2 refused / 5 signed) render immediately,
  // so the first cell must already read 3 — never 0.
  await expect(ledger.locator('> div').first()).toContainText('3');
});
