import { test, expect } from '@playwright/test';

// Merchant page (Pattern A, LIVE signArbitrary): register shop + sign invoices
// through QoreX signArbitrary. The sandbox has no real QoreX extension, so
// tests use a fake native lane — one that refuses signArbitrary exactly the
// way the installed types say current builds do, and one that returns a
// well-formed 4627-byte signature. The RPC is stubbed with canned chain
// answers, as in wallet.spec.ts. No real signing or broadcast happens here.

function keyStatusBlob(): string {
  // pqcKeyStatus -> (registered=true, algorithmId=1, 2592-byte pubkey, PoP=true).
  const word = (v: bigint) => v.toString(16).padStart(64, '0');
  const head = word(1n) + word(1n) + word(128n) + word(1n);
  const tail = word(2592n) + '00'.repeat(2592);
  return `0x${head}${tail}`;
}

function emptyMerchantsBlob(): string {
  // merchants(address) -> (name="", payout=0x0, registeredAt=0).
  const word = (v: bigint) => v.toString(16).padStart(64, '0');
  return `0x${word(96n)}${word(0n)}${word(0n)}${word(0n)}`;
}

const QOREX_ADDRESS = '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f';
const QOREX_BECH32 = 'qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q';
const CONTRACT = '0x52c2aea7f7ef598801f27d8b2f2ffefff9f5664e';

function installFakeQorex() {
  return `
    window.__fakeQorex = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['${QOREX_ADDRESS}'];
        if (method === 'eth_accounts') return ['${QOREX_ADDRESS}'];
        if (method === 'eth_chainId') return '0x2648';
        throw new Error('unsupported method ' + method);
      },
    };
    window.addEventListener('eip6963:requestProvider', () => {
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: {
        info: { uuid: 'qorex-test', name: 'QoreX', icon: '', rdns: 'network.qore.qorex' },
        provider: window.__fakeQorex,
      }}));
    });
  `;
}

function installFakeNative(signArbitraryBody: string) {
  return `
    window.qorex = {
      native: {
        isQoreX: true,
        capabilities: [],
        enable: async () => {},
        getKey: async () => ({ bech32Address: '${QOREX_BECH32}', algo: 'secp256k1', pubKey: new Uint8Array(33) }),
        signDirect: async () => ({}),
        signArbitrary: async () => { ${signArbitraryBody} },
      },
      evm: window.__fakeQorex,
    };
  `;
}

test.beforeEach(async ({ page }) => {
  await page.route('https://evm-testnet.qore.host/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { method?: string; id?: number; params?: [{ to?: string }] };
    let result = '0x';
    if (body.method === 'eth_chainId') result = '0x2648';
    else if (body.method === 'eth_blockNumber') result = '0x493e00';
    else if (body.method === 'eth_call' && body.params?.[0]?.to === '0x0000000000000000000000000000000000000a02') result = keyStatusBlob();
    else if (body.method === 'eth_call' && body.params?.[0]?.to?.toLowerCase() === '${CONTRACT}') result = emptyMerchantsBlob();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result }) });
  });
});

test('merchant page shows the LIVE signArbitrary banner and the register form', async ({ page }) => {
  await page.goto('/merchant?nolenis', { waitUntil: 'networkidle' });
  const merchant = page.getByTestId('merchant-page');
  await expect(merchant).toBeVisible();
  await expect(page.getByTestId('probe-gated-banner')).toContainText('LIVE');
  await expect(page.getByTestId('probe-gated-banner')).toContainText('day-1 probe');
  await expect(merchant.getByText('Register shop', { exact: false }).first()).toBeVisible();
  await expect(merchant.getByText('New invoice', { exact: false }).first()).toBeVisible();
  await expect(merchant).toContainText('tillmark:merchant|');
});

test('register without QoreX says so instead of failing silently', async ({ page }) => {
  await page.goto('/merchant?nolenis', { waitUntil: 'networkidle' });
  await page.getByLabel('Shop name').fill('My Shop');
  await page.getByLabel('Payout address (lowercase)').fill(QOREX_ADDRESS);
  await page.getByRole('button', { name: 'Register shop' }).click();
  await expect(page.getByTestId('register-result')).toContainText('needs QoreX');
});

test('register form validates the shop name', async ({ page }) => {
  await page.goto('/merchant?nolenis', { waitUntil: 'networkidle' });
  await page.getByLabel('Payout address (lowercase)').fill(QOREX_ADDRESS);
  await page.getByRole('button', { name: 'Register shop' }).click();
  await expect(page.getByTestId('merchant-page')).toContainText('Shop name is required');
});

test('a QoreX build that refuses signArbitrary gets the human message, and the page keeps working', async ({ page }) => {
  await page.addInitScript(installFakeQorex());
  await page.addInitScript(installFakeNative(`throw new Error('QoreX: signArbitrary not yet supported');`));
  await page.goto('/merchant?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-status').first()).toContainText('QoreX');
  await page.getByLabel('Shop name').fill('My Shop');
  await page.getByLabel('Payout address (lowercase)').fill(QOREX_ADDRESS);
  await page.getByRole('button', { name: 'Register shop' }).click();
  const result = page.getByTestId('register-result');
  await expect(result).toContainText('doesn’t offer message signing yet');
  await expect(result).toContainText('day-1 probe');
  // The page is still usable: the form and the CLI fallback are there.
  await expect(page.getByTestId('merchant-page')).toContainText('CLI fallback');
  await expect(page.getByRole('button', { name: 'Register shop' })).toBeEnabled();
});

test('a well-formed QoreX signature with the invoice server unreachable reports it honestly', async ({ page }) => {
  await page.addInitScript(installFakeQorex());
  await page.addInitScript(installFakeNative(`return { signature: '0x' + 'ab'.repeat(4627) };`));
  await page.goto('/merchant?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-status').first()).toContainText('QoreX');
  await page.getByLabel('Shop name').fill('My Shop');
  await page.getByLabel('Payout address (lowercase)').fill(QOREX_ADDRESS);
  await page.getByRole('button', { name: 'Register shop' }).click();
  const result = page.getByTestId('register-result');
  // D9: the server is configured by default, so the failure here is
  // unreachable, not unconfigured — and the signature must survive it.
  await expect(result).toContainText('Invoice server unreachable');
  await expect(result).toContainText('Copy signature');
});

test('invoice sign with the invoice server unreachable keeps the signature copyable (N-1)', async ({ page }) => {
  await page.addInitScript(installFakeQorex());
  await page.addInitScript(installFakeNative(`return { signature: '0x' + 'ab'.repeat(4627) };`));
  await page.goto('/merchant?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-status').first()).toContainText('QoreX');
  await page.getByRole('button', { name: 'Sign invoice with QoreX' }).click();
  const result = page.getByTestId('invoice-result');
  await expect(result).toContainText('Invoice server unreachable');
  // The signature must survive the missing server: copyable, with the
  // envelope and the CLI publish command that carries it.
  await expect(result).toContainText('Copy signature (4,627 bytes)');
  await expect(result).toContainText('Copy invoice envelope');
  await expect(result).toContainText('Publish it with the CLI');
  await expect(result).toContainText('tillmark publish-invoice --invoice invoice-');
});
