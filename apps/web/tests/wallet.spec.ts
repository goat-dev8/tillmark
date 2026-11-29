import { test, expect } from '@playwright/test';

// Smoke tests for the wallet connect button, with a fake QoreX provider.
// The sandbox egress proxy blocks Chromium's direct calls to the Diana RPC,
// so tests fulfil them with canned chain answers (chain 9800, a fixed block),
// as in e2e.spec.ts. No real QoreX extension is installed here — a live
// check with the extension still needs doing by a human.
function keyStatusBlob(): string {
  // pqcKeyStatus -> (registered=true, algorithmId=1, 2592-byte pubkey, PoP=true).
  const word = (v: bigint) => v.toString(16).padStart(64, '0');
  const head = word(1n) + word(1n) + word(128n) + word(1n);
  const tail = word(2592n) + '00'.repeat(2592);
  return `0x${head}${tail}`;
}

const QOREX_ADDRESS = '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f';

/** Fake QoreX: answers `eip6963:requestProvider` with rdns network.qore.qorex.
 *  `chainId` is the chain its provider reports; `approved` decides whether
 *  the silent `eth_accounts` read already returns the account. Approval is
 *  kept in localStorage so it survives a reload (like a real wallet). */
function installFakeQorex(chainId = '0x2648', approved = false) {
  return `
    if (${approved}) localStorage.setItem('tm-fake-approved', '1');
    window.__fakeQorex = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') { localStorage.setItem('tm-fake-approved', '1'); return ['${QOREX_ADDRESS}']; }
        if (method === 'eth_accounts') return localStorage.getItem('tm-fake-approved') ? ['${QOREX_ADDRESS}'] : [];
        if (method === 'eth_chainId') return '${chainId}';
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

test('connect button finds QoreX via EIP-6963 and shows address + chain + live key status', async ({ page }) => {
  await page.addInitScript(installFakeQorex('0x2648', false));
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('wallet-connect-button').first()).toBeVisible();
  await page.getByTestId('wallet-connect-button').first().click();
  const status = page.getByTestId('wallet-status').first();
  await expect(status).toContainText('QoreX');
  await expect(status).toContainText('0x205e…826f');
  await expect(status).toContainText('Diana · 9800');
  const key = page.getByTestId('wallet-key-status').first();
  await expect(key).toContainText('registered');
  await expect(key).toContainText('ML-DSA-87');
  await expect(key).toContainText('2,592 bytes');
  await expect(key).toContainText('possession proven');
  await expect(key.locator('a')).toHaveAttribute('href', expect.stringContaining('explore.qore.network/address/0x205e'));
  // Disconnect forgets the site-side state and the button comes back.
  await page.getByTestId('wallet-disconnect-button').first().click();
  await expect(page.getByTestId('wallet-connect-button').first()).toBeVisible();
});

test('QoreX on the wrong network shows the in-QoreX switch steps, never a site switch', async ({ page }) => {
  await page.addInitScript(installFakeQorex('0x1', false));
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  const status = page.getByTestId('wallet-status').first();
  await expect(status).toContainText('QoreX');
  await expect(status).toContainText('Wrong network');
  await expect(status).toContainText('chain 1');
  const steps = page.getByTestId('wallet-qorex-switch').first();
  await expect(steps).toContainText('Switch the network in QoreX itself');
  await expect(steps).toContainText('7 times');
  await expect(steps).toContainText('Switch to testnet (diana)');
});

test('window.qorex.evm fallback connects when nothing announces', async ({ page }) => {
  await page.addInitScript(`
    window.qorex = { evm: {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') return ['${QOREX_ADDRESS}'];
        if (method === 'eth_accounts') return [];
        if (method === 'eth_chainId') return '0x2648';
        throw new Error('unsupported method ' + method);
      },
    }};
  `);
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-status').first()).toContainText('QoreX');
  await expect(page.getByTestId('wallet-status').first()).toContainText('Diana · 9800');
});

test('no wallet at all: connect reports it, and pay still refuses honestly', async ({ page }) => {
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-connect').first()).toContainText('No EVM wallet found in this browser');
  await page.getByTestId('pay-button').click();
  await expect(page.getByTestId('confirm-approve')).toBeVisible();
  await page.getByTestId('confirm-approve').click();
  // Scoped to the pay page: the same message also shows in the sidebar
  // wallet slot, so an unscoped getByText would match two elements.
  await expect(page.getByTestId('pay-page').getByText(/No EVM wallet found in this browser/)).toBeVisible();
});

test('auto-reconnect: a remembered connection returns on reload without a prompt', async ({ page }) => {
  await page.addInitScript(installFakeQorex('0x2648', false));
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-status').first()).toContainText('QoreX');
  await page.reload({ waitUntil: 'networkidle' });
  // No click after the reload: the stored connection reconnects silently.
  await expect(page.getByTestId('wallet-status').first()).toContainText('QoreX');
  await expect(page.getByTestId('wallet-status').first()).toContainText('0x205e…826f');
});

test('focus re-reads the account: a changed account shows up without reconnecting', async ({ page }) => {
  await page.addInitScript(`
    window.__fakeAccounts = [];
    window.__fakeQorex = {
      request: async ({ method }) => {
        if (method === 'eth_requestAccounts') { window.__fakeAccounts = ['${QOREX_ADDRESS}']; return window.__fakeAccounts; }
        if (method === 'eth_accounts') return window.__fakeAccounts;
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
  `);
  await page.goto('/app?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-status').first()).toContainText('0x205e…826f');
  await page.evaluate(() => { (window as unknown as { __fakeAccounts: string[] }).__fakeAccounts = ['0x2222222222222222222222222222222222222222']; });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('wallet-status').first()).toContainText('0x2222…2222');
});

test('free proof: QoreX native lane signs one short message, no transaction', async ({ page }) => {
  await page.addInitScript(`
    window.qorex = {
      native: {
        isQoreX: true,
        capabilities: ['signArbitrary'],
        enable: async () => {},
        getKey: async () => ({ bech32Address: 'qor1testproofaddress', algo: 'secp256k1', pubKey: new Uint8Array(33) }),
        signDirect: async () => ({}),
        signArbitrary: async () => ({ signature: 'aa', pub_key: { type: '', value: '' } }),
      },
      evm: {
        request: async ({ method }) => {
          if (method === 'eth_requestAccounts') return ['${QOREX_ADDRESS}'];
          if (method === 'eth_accounts') return [];
          if (method === 'eth_chainId') return '0x2648';
          throw new Error('unsupported method ' + method);
        },
      },
    };
  `);
  await page.goto('/pay/demo?nolenis', { waitUntil: 'networkidle' });
  await page.getByTestId('wallet-connect-button').first().click();
  await expect(page.getByTestId('wallet-status').first()).toContainText('QoreX');
  await expect(page.getByTestId('wallet-sign-proof-button').first()).toBeVisible();
  await page.getByTestId('wallet-sign-proof-button').first().click();
  const proof = page.getByTestId('wallet-proof-done').first();
  await expect(proof).toContainText('Signed as qor1testproofaddress');
  await expect(proof).toContainText('Tillmark free proof');
  await expect(proof).toContainText('no transaction was sent');
});
