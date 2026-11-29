import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  BROWSER_WALLET_LIMITS,
  PAYER_ONLY_TAG,
  createBrowserProvider,
  createMnemonic,
  decryptVault,
  deriveAddresses,
  encryptVault,
  isValidMnemonic,
  parseVaultFile,
  recoverTxSender,
  rlpDecode,
  rlpEncode,
  signLegacyTx,
} from '../browserWallet';

/** BIP-39 test-vector mnemonic: abandon x11 + about. */
const VECTOR_MNEMONIC = 'abandon '.repeat(11) + 'about';
const VECTOR_EVM = '0x9858effd232b4033e47d90003d41ec34ecaeda94';
const VECTOR_QOR = 'qor19rl4cm2hmr8afy4kldpxz3fka4jguq0agt672h';

function hex(bytes: Uint8Array): string {
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

describe('derivation (BIP-39/32/44)', () => {
  it('derives the known EVM + qor1 addresses from the test-vector seed', () => {
    expect(deriveAddresses(VECTOR_MNEMONIC)).toEqual({ evmAddress: VECTOR_EVM, qorAddress: VECTOR_QOR });
  });
  it('generates a fresh valid 24-word mnemonic', () => {
    const m = createMnemonic();
    expect(m.split(' ').length).toBe(24);
    expect(isValidMnemonic(m)).toBe(true);
    expect(isValidMnemonic('abandon '.repeat(11) + 'about')).toBe(true);
    expect(isValidMnemonic('not a real seed phrase at all')).toBe(false);
  });
  it('rejects an invalid mnemonic', () => {
    expect(() => deriveAddresses('hello world')).toThrow(/not a valid BIP-39/);
  });
  it('derives different keys for the two coin types', () => {
    const a = deriveAddresses(VECTOR_MNEMONIC);
    expect(a.evmAddress).not.toBe(a.qorAddress);
    expect(a.qorAddress.startsWith('qor1')).toBe(true);
  });
});

describe('RLP (Ethereum Yellow Paper vectors)', () => {
  it('encodes a short string', () => {
    expect(hex(rlpEncode(new TextEncoder().encode('dog')))).toBe('0x83646f67');
  });
  it('encodes a list of strings', () => {
    expect(hex(rlpEncode([new TextEncoder().encode('cat'), new TextEncoder().encode('dog')]))).toBe('0xc88363617483646f67');
  });
  it('encodes zero as the empty string and 1024 as two bytes', () => {
    expect(hex(rlpEncode(0n))).toBe('0x80');
    expect(hex(rlpEncode(1024n))).toBe('0x820400');
  });
  it('round-trips a nested list', () => {
    const input = [new TextEncoder().encode('a'), [1n, 2n], new Uint8Array(0)];
    const decoded = rlpDecode(rlpEncode(input));
    expect(decoded.rest.length).toBe(0);
    // RLP decode returns byte strings — the 1n/2n come back as 0x01/0x02.
    expect(decoded.value).toEqual([
      new Uint8Array([97]),
      [new Uint8Array([1]), new Uint8Array([2])],
      new Uint8Array(0),
    ]);
  });
});

describe('legacy EIP-155 signing', () => {
  const TO = '0x404d346148ca754257f6c24e673afa4bd32617b9';
  async function vectorKey(): Promise<Uint8Array> {
    // The vector seed's coin-60 private key, derived in the test through the
    // same public BIP-32 path the wallet uses — no hardcoded secret.
    const { mnemonicToSeedSync } = await import('@scure/bip39');
    const { HDKey } = await import('@scure/bip32');
    const key = HDKey.fromMasterSeed(mnemonicToSeedSync(VECTOR_MNEMONIC)).derive("m/44'/60'/0'/0/0").privateKey;
    if (!key) throw new Error('no vector key');
    return key;
  }
  it('signs a transaction whose sender recovers to the vector address', async () => {
    const key = await vectorKey();
    const tx = { nonce: 3n, gasPrice: 1000000000n, gasLimit: 700000n, to: TO, value: 10000000000000000n, data: new Uint8Array([1, 2, 3]) };
    const raw = signLegacyTx(tx, 9800, key);
    expect(raw.startsWith('0x')).toBe(true);
    expect(recoverTxSender(raw, 9800)).toBe(VECTOR_EVM);
    // Deterministic: the same tx + key signs to the same bytes.
    expect(signLegacyTx(tx, 9800, key)).toBe(raw);
  });
  it('a different chain id signs a different transaction', async () => {
    const key = await vectorKey();
    const tx = { nonce: 0n, gasPrice: 1n, gasLimit: 21000n, to: TO, value: 0n, data: new Uint8Array(0) };
    expect(signLegacyTx(tx, 9800, key)).not.toBe(signLegacyTx(tx, 1, key));
  });
});

describe('encrypted vault (AES-GCM + PBKDF2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('round-trips the mnemonic and rejects a wrong password', async () => {
    const vault = await encryptVault(VECTOR_MNEMONIC, 'correct horse battery staple');
    expect(vault.version).toBe(1);
    expect(vault.data).not.toContain('abandon');
    expect(JSON.stringify(vault)).not.toContain('abandon');
    await expect(decryptVault(vault, 'correct horse battery staple')).resolves.toBe(VECTOR_MNEMONIC);
    await expect(decryptVault(vault, 'wrong password')).rejects.toThrow(/Wrong password/);
  });
  it('rejects a tampered ciphertext', async () => {
    const vault = await encryptVault(VECTOR_MNEMONIC, 'password-123');
    const tampered = { ...vault, data: `${vault.data.slice(0, -4)}AAAA` };
    await expect(decryptVault(tampered, 'password-123')).rejects.toThrow(/Wrong password/);
  });
  it('parseVaultFile rejects garbage with a plain-language error', () => {
    expect(() => parseVaultFile('not json')).toThrow(/not a Tillmark key file/);
    expect(() => parseVaultFile('{"version":2}')).toThrow(/not a Tillmark key file/);
    expect(() => parseVaultFile(JSON.stringify({ version: 1, kdf: 'PBKDF2-SHA-256', iterations: 1, salt: 'AA==', iv: 'AA==', data: 'AA==' }))).not.toThrow();
  });
});

describe('browser EIP-1193 provider (mocked RPC)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  function rpcStub() {
    const seen: { method: string; params: unknown[] }[] = [];
    const sentRaw: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { method: string; params: unknown[] };
      seen.push(body);
      let result: unknown = '0x';
      if (body.method === 'eth_getTransactionCount') result = '0x3';
      else if (body.method === 'eth_gasPrice') result = '0x3b9aca00';
      else if (body.method === 'eth_estimateGas') result = '0x90000';
      else if (body.method === 'eth_sendRawTransaction') {
        sentRaw.push(body.params[0] as string);
        result = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
    }));
    return { seen, sentRaw };
  }
  it('answers accounts + chain id, and pays with a signed plain transaction', async () => {
    const { sentRaw } = rpcStub();
    const addresses = deriveAddresses(VECTOR_MNEMONIC);
    const provider = createBrowserProvider(VECTOR_MNEMONIC, addresses);
    expect(await provider.request({ method: 'eth_requestAccounts' })).toEqual([VECTOR_EVM]);
    expect(await provider.request({ method: 'eth_chainId' })).toBe('0x2648');
    const hash = await provider.request({
      method: 'eth_sendTransaction',
      params: [{ from: VECTOR_EVM, to: '0x404d346148ca754257f6c24e673afa4bd32617b9', value: '0x2386f26fc10000', data: '0x1234' }],
    });
    expect(hash).toBe('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(sentRaw).toHaveLength(1);
    // The broadcast bytes are a real signed transaction from the vector key.
    expect(recoverTxSender(sentRaw[0], 9800)).toBe(VECTOR_EVM);
  });
  it('refuses to send from another address', async () => {
    rpcStub();
    const addresses = deriveAddresses(VECTOR_MNEMONIC);
    const provider = createBrowserProvider(VECTOR_MNEMONIC, addresses);
    await expect(provider.request({
      method: 'eth_sendTransaction',
      params: [{ from: '0x0000000000000000000000000000000000000001', to: '0x404d346148ca754257f6c24e673afa4bd32617b9', value: '0x0', data: '0x' }],
    })).rejects.toThrow(/only send from its own address/);
  });
});

describe('payer-only scope (no merchant signing surface)', () => {
  it('tags the wallet as payer-only and states the merchant rule', () => {
    expect(PAYER_ONLY_TAG).toMatch(/Payer only/);
    expect(PAYER_ONLY_TAG).toMatch(/QoreX\/CLI/);
    expect(BROWSER_WALLET_LIMITS).toMatch(/cannot sign merchant invoices/);
    expect(BROWSER_WALLET_LIMITS).toMatch(/ML-DSA-87/);
  });
});
