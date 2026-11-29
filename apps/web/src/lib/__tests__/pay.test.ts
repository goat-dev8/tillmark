import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  BAD_MERCHANT_SIGNATURE_SELECTOR,
  DEMO_CANONICAL,
  DEMO_DIGEST,
  DEMO_MESSAGE,
  DEMO_PUBLIC_KEY_HEX,
  DEMO_SIGNATURE_HEX,
  buildCanonicalMessage,
  buildPayCalldata,
  buildQrPayload,
  canonicalInvoiceDigest,
  canonicalOrderIdHash,
  decodeKeyStatus,
  decodePayLink,
  decodeRevertReason,
  encodeCanonicalInvoiceBody,
  encodePayLink,
  encodeQrPayload,
  fetchKeyStatus,
  keccak256BytesHex,
  keccak256Hex,
  verifyQrPayload,
} from '../chain';

const TINY_CALLDATA =
  '0x52fb49ce000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000002414200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000020102000000000000000000000000000000000000000000000000000000000000';
const REVERT_BLOB =
  '0x08c379a000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000020696e766f696365207369676e617475726520646f6573206e6f74206d61746368';

describe('keccak256 (js-sha3, checked against ethers vectors)', () => {
  it('hashes the empty string and "test" to the known values', () => {
    expect(keccak256Hex('')).toBe('0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
    expect(keccak256Hex('test')).toBe('0x9c22ff5f21f0b81b113e63f7db6da94fedef11b2119b4088b89664fb9a3cb658');
  });
  it('hashes bytes the same way as the string form', () => {
    expect(keccak256BytesHex(new TextEncoder().encode('test'))).toBe(keccak256Hex('test'));
  });
  it('orderIdHash of the demo order id matches the fixture', () => {
    expect(canonicalOrderIdHash(DEMO_CANONICAL.orderId)).toBe(DEMO_CANONICAL.orderIdHash);
  });
});

describe('canonical message + digest (must match the contract rebuild)', () => {
  it('builds the exact canonical message the fixture was signed over', () => {
    expect(buildCanonicalMessage(DEMO_CANONICAL)).toBe(DEMO_MESSAGE);
  });
  it('digests to the fixture digest', () => {
    expect(canonicalInvoiceDigest(DEMO_CANONICAL)).toBe(DEMO_DIGEST);
  });
  it('encodes the canonical JSON in fixed key order', () => {
    // Built from the fixture fields (not hardcoded): the fixture rotates
    // when it is paid and the JSON must track it.
    const b = DEMO_CANONICAL;
    expect(encodeCanonicalInvoiceBody(b)).toBe(
      `{"version":"tillmark-invoice-v1","chainId":9800,"contract":"${b.contract}","merchant":"${b.merchant}","payee":"${b.payee}","amount":"${b.amount}","denom":"uqor","orderId":"${b.orderId}","orderIdHash":"${b.orderIdHash}","expiryBlock":${b.expiryBlock},"nonce":"${b.nonce}"}`,
    );
  });
  it('the fixture signature is exactly 4,627 bytes and the pubkey 2,592', () => {
    expect(DEMO_SIGNATURE_HEX.length / 2).toBe(4627);
    expect(DEMO_PUBLIC_KEY_HEX.length / 2).toBe(2592);
  });
});

describe('QR payload + digest verification', () => {
  const payload = buildQrPayload({
    id: DEMO_DIGEST.slice(2, 18),
    url: `https://example.invalid/i/${DEMO_DIGEST.slice(2, 18)}`,
    digest: DEMO_DIGEST,
    body: DEMO_CANONICAL,
  });
  it('verifies a genuine payload', () => {
    expect(verifyQrPayload(payload)).toEqual({ ok: true });
  });
  it('rejects a swapped payee before any wallet call', () => {
    const tampered = { ...payload, body: { ...payload.body, payee: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' } };
    const check = verifyQrPayload(tampered);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/digest mismatch/);
  });
  it('rejects a swapped amount and a wrong digest', () => {
    const tamperedAmount = { ...payload, body: { ...payload.body, amount: '20000000000000000' } };
    expect(verifyQrPayload(tamperedAmount).ok).toBe(false);
    const wrongDigest = { ...payload, digest: `0x${'00'.repeat(32)}` };
    expect(verifyQrPayload(wrongDigest).ok).toBe(false);
  });
  it('rejects an orderId that does not hash to orderIdHash', () => {
    const tampered = { ...payload, body: { ...payload.body, orderId: 'demo-999' } };
    const check = verifyQrPayload(tampered);
    expect(check.ok).toBe(false);
  });
  it('round-trips through the pay link', () => {
    const link = encodePayLink(payload, 'https://tillmark.vercel.app');
    expect(link.startsWith('https://tillmark.vercel.app/pay/')).toBe(true);
    const back = decodePayLink(link.split('/pay/')[1]);
    expect(back).toEqual(payload);
    expect(verifyQrPayload(back)).toEqual({ ok: true });
  });
  it('encodes within the QR v40/L capacity', () => {
    expect(new TextEncoder().encode(encodeQrPayload(payload)).length).toBeLessThanOrEqual(2953);
  });
});

describe('pay calldata (checked against ethers encoding)', () => {
  it('encodes pay(bytes,bytes) exactly', () => {
    expect(buildPayCalldata('AB', '0x0102')).toBe(TINY_CALLDATA);
  });
  it('starts with the pay selector and carries both blobs', () => {
    const data = buildPayCalldata(encodeCanonicalInvoiceBody(DEMO_CANONICAL), `0x${DEMO_SIGNATURE_HEX}`);
    expect(data.startsWith('0x52fb49ce')).toBe(true);
    expect(data).toContain(DEMO_SIGNATURE_HEX.slice(0, 64));
    expect(data).toContain([...new TextEncoder().encode(DEMO_CANONICAL.orderId)].map((b) => b.toString(16).padStart(2, '0')).join(''));
  });
});

describe('revert reason decoding', () => {
  it('decodes Error(string) blobs', () => {
    expect(decodeRevertReason(REVERT_BLOB)).toBe('invoice signature does not match');
  });
  it('decodes the BadMerchantSignature custom error (v2 tamper revert)', () => {
    expect(decodeRevertReason(`0x${BAD_MERCHANT_SIGNATURE_SELECTOR}`)).toBe(
      'BadMerchantSignature: invoice signature does not match',
    );
  });
  it('returns null for non-Error data', () => {
    expect(decodeRevertReason('0x1234')).toBe(null);
    expect(decodeRevertReason('0x')).toBe(null);
  });
});

describe('pqcKeyStatus decoding', () => {
  function encodeKeyStatus(registered: boolean, algorithmId: number, pubkeyHex: string, possessionProven: boolean): string {
    const word = (v: bigint): string => v.toString(16).padStart(64, '0');
    const pubkey = pubkeyHex.startsWith('0x') ? pubkeyHex.slice(2) : pubkeyHex;
    const head = word(registered ? 1n : 0n) + word(BigInt(algorithmId)) + word(128n) + word(possessionProven ? 1n : 0n);
    const tail = word(BigInt(pubkey.length / 2)) + pubkey.padEnd(Math.ceil(pubkey.length / 64) * 64, '0');
    return `0x${head}${tail}`;
  }
  it('decodes a registered ML-DSA-87 PoP-proven key', () => {
    const blob = encodeKeyStatus(true, 1, DEMO_PUBLIC_KEY_HEX, true);
    expect(blob.length).toBeGreaterThanOrEqual(2 + 160 * 2);
    const decoded = decodeKeyStatus(blob);
    expect(decoded).toEqual({ registered: true, algorithmId: 1, pubkeyBytes: 2592, possessionProven: true });
  });
  it('decodes an unregistered merchant as all-zero', () => {
    const decoded = decodeKeyStatus(`0x${'00'.repeat(160)}`);
    expect(decoded).toEqual({ registered: false, algorithmId: 0, pubkeyBytes: 0, possessionProven: false });
  });
  it('rejects a short return (precompile not active)', () => {
    expect(() => decodeKeyStatus('0x1234')).toThrow(/too short/);
    expect(() => decodeKeyStatus('0x')).toThrow(/too short/);
  });
});

describe('fetchKeyStatus (mocked RPC)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  function encodeKeyStatus(registered: boolean, algorithmId: number, pubkeyHex: string, possessionProven: boolean): string {
    const word = (v: bigint): string => v.toString(16).padStart(64, '0');
    const pubkey = pubkeyHex.startsWith('0x') ? pubkeyHex.slice(2) : pubkeyHex;
    const head = word(registered ? 1n : 0n) + word(BigInt(algorithmId)) + word(128n) + word(possessionProven ? 1n : 0n);
    const tail = word(BigInt(pubkey.length / 2)) + pubkey.padEnd(Math.ceil(pubkey.length / 64) * 64, '0');
    return `0x${head}${tail}`;
  }
  it('reads the live merchant status instead of returning a stub', async () => {
    const blob = encodeKeyStatus(true, 1, DEMO_PUBLIC_KEY_HEX, true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: blob }), { status: 200 })));
    const status = await fetchKeyStatus(DEMO_CANONICAL.merchant);
    expect(status.pending).toBe(false);
    expect(status.registered).toBe(true);
    expect(status.algorithmId).toBe(1);
    expect(status.pubkeyBytes).toBe(2592);
    expect(status.possessionProven).toBe(true);
  });
  it('reports an unregistered merchant honestly', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: `0x${'00'.repeat(160)}` }), { status: 200 })));
    const status = await fetchKeyStatus('0x2222222222222222222222222222222222222222');
    expect(status.pending).toBe(false);
    expect(status.registered).toBe(false);
    expect(status.possessionProven).toBe(false);
  });
});
