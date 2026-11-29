import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The demo fixture rotates (demo-001 was paid live 29 Nov 2026); the canned
// Paid-event log below carries the current fixture digest, not a stale one.
const DEMO_FIXTURE = JSON.parse(
  readFileSync(new URL('../src/lib/signatureFixture.json', import.meta.url), 'utf8'),
) as { digest: string };

// Browser-wallet (payer only) tests, with a fake Diana RPC.
// No real QoreX is installed here. The chain answers are canned, so the pay
// test proves the browser wallet signs + broadcasts through the real
// broadcastPay code path — it does NOT prove Diana accepts a plain
// transaction from a fresh account live; that still needs a funded live test.
const MERCHANT = '205efa6971f1fcb6403a65edc1f6cafb9bcb826f';
const DEMO_DIGEST = DEMO_FIXTURE.digest;
const PAID_TOPIC0 = '0x37db9851b6c9a32f8ddcf4734e6526de7c85268ef735f7883ea70dc8a39c9c85';
const FAKE_TX = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function keyStatusBlob(): string {
  const word = (v: bigint) => v.toString(16).padStart(64, '0');
  const head = word(1n) + word(1n) + word(128n) + word(1n);
  const tail = word(2592n) + '00'.repeat(2592);
  return `0x${head}${tail}`;
}

test.beforeEach(async ({ page }) => {
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { method?: string; id?: number; params?: [{ to?: string; data?: string }] };
    let result: unknown = '0x';
    if (body.method === 'eth_chainId') result = '0x2648';
    else if (body.method === 'eth_blockNumber') result = '0x493e00';
    else if (body.method === 'eth_getBalance') result = '0x3635c9adc5dea00000'; // 1000 QOR
    else if (body.method === 'eth_getTransactionCount') result = '0x0';
    else if (body.method === 'eth_gasPrice') result = '0x3b9aca00';
    else if (body.method === 'eth_estimateGas') result = '0x90000';
    else if (body.method === 'eth_sendRawTransaction') result = FAKE_TX;
    else if (body.method === 'eth_getTransactionReceipt') {
      result = {
        status: '0x1',
        blockNumber: '0x493e01',
        logs: [{ topics: [PAID_TOPIC0, DEMO_DIGEST] }],
      };
    } else if (body.method === 'eth_call' && body.params?.[0]?.to === '0x0000000000000000000000000000000000000a02') {
      // Merchant key: registered. Any other address: unregistered (zeros) —
      // so the fresh browser wallet reads as a plain-EVM payer.
      result = body.params[0].data?.endsWith(MERCHANT) ? keyStatusBlob() : `0x${'00'.repeat(160)}`;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result }) });
  });
});

const PASSWORD = 'test-password-123';

async function createBrowserWallet(page: import('@playwright/test').Page) {
  await page.getByTestId('browser-wallet-create-button').click();
  const panel = page.getByTestId('browser-wallet');
  await panel.getByLabel('Password for this wallet').fill(PASSWORD);
  await panel.getByLabel('Repeat the password').fill(PASSWORD);
  await page.getByTestId('browser-wallet-create-submit').click();
  await expect(page.getByTestId('browser-wallet-seed')).toBeVisible();
}

test('browser wallet: create shows the seed once, then the payer addresses', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  const panel = page.getByTestId('browser-wallet');
  await expect(panel).toContainText('Payer only — invoices are signed by the merchant in QoreX/CLI');
  await expect(panel).toContainText('cannot sign merchant invoices');
  await createBrowserWallet(page);
  await expect(page.locator('.tm-bwallet__seed li')).toHaveCount(24);
  await expect(panel).toContainText('only time Tillmark shows them');
  await page.getByTestId('browser-wallet-backup-done').click();
  await expect(page.getByTestId('browser-wallet-seed')).toHaveCount(0);
  const unlocked = page.getByTestId('browser-wallet-unlocked');
  await expect(unlocked).toContainText('Payer address (EVM)');
  await expect(unlocked).toContainText('QoreChain address');
  await expect(unlocked.locator('.tm-mono').first()).toContainText('0x');
  await expect(unlocked).toContainText('qor1');
  await expect(unlocked).toContainText('1000 QOR (live)');
  await expect(unlocked).toContainText('Plain EVM payment');
});

test('browser wallet: lock + unlock with the password, wrong password refused', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await createBrowserWallet(page);
  await page.getByTestId('browser-wallet-backup-done').click();
  await page.getByTestId('browser-wallet-lock-button').click();
  await expect(page.getByTestId('browser-wallet-locked')).toBeVisible();
  const panel = page.getByTestId('browser-wallet');
  await panel.getByLabel('Password for this wallet').fill('wrong-password');
  await page.getByTestId('browser-wallet-unlock-button').click();
  await expect(panel).toContainText('Wrong password');
  await panel.getByLabel('Password for this wallet').fill(PASSWORD);
  await page.getByTestId('browser-wallet-unlock-button').click();
  await expect(page.getByTestId('browser-wallet-unlocked')).toBeVisible();
});

test('browser wallet: export + import round-trips to the same addresses', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await createBrowserWallet(page);
  await page.getByTestId('browser-wallet-backup-done').click();
  const address = await page.getByTestId('browser-wallet-unlocked').locator('.tm-mono').first().textContent();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('browser-wallet-export-button').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('tillmark-browser-wallet.json');
  const path = await download.path();
  // Delete the wallet, then import the exported file back.
  await page.getByTestId('browser-wallet-delete-button').click();
  await page.getByTestId('browser-wallet-delete-confirm').click();
  await expect(page.getByTestId('browser-wallet-none')).toBeVisible();
  await page.setInputFiles('[data-testid="browser-wallet-import-input"]', path!);
  await expect(page.getByTestId('browser-wallet-locked')).toBeVisible();
  const panel = page.getByTestId('browser-wallet');
  await panel.getByLabel('Password for this wallet').fill(PASSWORD);
  await page.getByTestId('browser-wallet-unlock-button').click();
  const restored = await page.getByTestId('browser-wallet-unlocked').locator('.tm-mono').first().textContent();
  expect(restored).toBe(address);
});

test('browser wallet pays the demo invoice on the mocked chain', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await createBrowserWallet(page);
  await page.getByTestId('browser-wallet-backup-done').click();
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('confirm-approve')).toBeVisible();
  // The review names the browser wallet as the payer.
  await expect(page.locator('.tm-sheet-card')).toContainText('Browser wallet');
  await page.getByTestId('confirm-approve').click();
  await expect(page.getByTestId('pay-page')).toContainText('Paid on chain');
  // The tx hash is shown shortened (shortHash): 0xaaaaaa…aaaaaa — but the
  // link behind it carries the full mocked hash.
  await expect(page.getByTestId('pay-page').locator(`a[href$="/tx/${FAKE_TX}"]`)).toHaveCount(1);
});

test('browser wallet is payer-only: no trace of it on the merchant page', async ({ page }) => {
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('browser-wallet')).toHaveCount(0);
  await expect(page.getByTestId('fast-path')).toBeVisible();
  await expect(page.getByTestId('fast-path')).toContainText('One minute, with a wallet');
  await expect(page.getByTestId('fast-path')).toContainText('Sign');
  await expect(page.getByTestId('wallet-onboarding')).toContainText('free proof');
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('browser-wallet')).toHaveCount(1);
});
