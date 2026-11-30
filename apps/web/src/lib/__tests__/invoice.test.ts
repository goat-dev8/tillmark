import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  DEFAULT_API_BASE, apiBase, buildInvoiceMessage, buildQrPayload, canonicalInvoiceDigest, canonicalOrderIdHash, decodeInvoiceId, encodeInvoiceId, fromUqor, fromWei,
  CanonicalInvoiceBodySchema, DEMO_CANONICAL, DEMO_DIGEST, InvoiceBodySchema, randomInvoiceNonce, shortHash, toWei, DEMO_INVOICE, DEMO_MESSAGE, DEMO_SIGNATURE_HEX, ML_DSA_87_SIG_BYTES,
  verifyQrPayload,
} from '../chain';

const BODY = { ...DEMO_INVOICE };

describe('invoice display formatting', () => {
  it('formats the demo amount as 0.01 QOR', () => {
    expect(fromWei(BigInt(BODY.amountWei))).toBe('0.01');
  });
  it('formats whole wei without a fraction', () => {
    expect(fromWei(1_000_000_000_000_000_000n)).toBe('1');
  });
  it('formats uqor (6dp) separately from wei (18dp)', () => {
    expect(fromUqor(2_500_000n)).toBe('2.5');
    expect(fromUqor(1n)).toBe('0.000001');
  });
});

describe('amount scaling — one function, 6 vs 18 decimals', () => {
  it('toWei(2.5, 18) = 2.5e18', () => {
    expect(toWei('2.5', 18)).toBe(2_500_000_000_000_000_000n);
  });
  it('toWei(2.5, 6) = 2_500_000 (uqor)', () => {
    expect(toWei('2.5', 6)).toBe(2_500_000n);
  });
  it('round-trips: fromWei(toWei(x,18)) == x', () => {
    expect(fromWei(toWei('0.000001', 18))).toBe('0.000001');
    expect(fromWei(toWei('123.456789', 18))).toBe('123.456789');
  });
  it('round-trips uqor: fromUqor(toWei(x,6)) == x', () => {
    expect(fromUqor(toWei('123.456789', 6))).toBe('123.456789');
  });
  it('rejects more decimals than the denom allows', () => {
    expect(() => toWei('1.1234567', 6)).toThrow();
    expect(() => toWei('abc', 18)).toThrow();
  });
  it('6dp and 18dp never collide: 1 uqor-unit != 1 wei-unit', () => {
    expect(toWei('1', 6)).not.toBe(toWei('1', 18));
    expect(toWei('1', 6)).toBe(1_000_000n);
  });
});

describe('zod invoice validation', () => {
  it('accepts the demo invoice', () => {
    expect(InvoiceBodySchema.safeParse(BODY).success).toBe(true);
  });
  it('rejects mixed-case addresses (message must be lowercase)', () => {
    expect(InvoiceBodySchema.safeParse({ ...BODY, payee: '0x8A1F3C2D4E5F60718293A4B5C6D7E8F90A1B2C3D' }).success).toBe(false);
  });
  it('rejects a non-uqor denom and a bad order hash', () => {
    expect(InvoiceBodySchema.safeParse({ ...BODY, denom: 'qor' }).success).toBe(false);
    expect(InvoiceBodySchema.safeParse({ ...BODY, orderIdHash: 'xyz' }).success).toBe(false);
  });
  it('rejects a non-integer amountWei', () => {
    expect(InvoiceBodySchema.safeParse({ ...BODY, amountWei: '2.5' }).success).toBe(false);
  });
});

describe('canonical message + invoice ids', () => {
  it('builds the exact plan-spec message', () => {
    // Built from the fixture fields (not hardcoded): the fixture rotates
    // when it is paid (demo-004 -> demo-005, 30 Nov 2026) and the message
    // must track it.
    expect(buildInvoiceMessage(BODY)).toBe(
      `tillmark-invoice-v1|qorechain-diana|9800|${DEMO_CANONICAL.contract}|${DEMO_CANONICAL.merchant}|${DEMO_CANONICAL.payee}|${DEMO_CANONICAL.amount}|uqor|${DEMO_CANONICAL.orderIdHash}|${DEMO_CANONICAL.expiryBlock}|${DEMO_CANONICAL.nonce}`,
    );
  });
  it('the legacy rebuild is byte-identical to the signed fixture message', () => {
    // toLegacyBody strips the 0x from orderIdHash; the rebuild must put it
    // back, or the message (and its digest) would not match the signature.
    expect(buildInvoiceMessage(DEMO_INVOICE)).toBe(DEMO_MESSAGE);
  });
  it('a swapped payee changes the message (so verification must fail)', () => {
    const tampered = { ...BODY, payee: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' };
    expect(buildInvoiceMessage(tampered)).not.toBe(buildInvoiceMessage(BODY));
  });
  it('invoice id round-trips through base64url', () => {
    expect(decodeInvoiceId(encodeInvoiceId(BODY))).toEqual(BODY);
  });
  it('the fixture signature is exactly 4,627 bytes', () => {
    expect(DEMO_SIGNATURE_HEX.length / 2).toBe(ML_DSA_87_SIG_BYTES);
    expect(DEMO_SIGNATURE_HEX.length).toBe(9254);
  });
});

describe('dashboard-created invoices are canonical (keccak orderIdHash)', () => {
  // Exactly what Dashboard.create() builds: orderIdHash = keccak256(orderId),
  // orderId carried in the body, canonical key order.
  function dashboardBody(orderId: string) {
    return CanonicalInvoiceBodySchema.parse({
      version: 'tillmark-invoice-v1',
      chainId: 9800,
      contract: '0x52c2aea7f7ef598801f27d8b2f2ffefff9f5664e',
      merchant: '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
      payee: '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
      amount: '10000000000000000',
      denom: 'uqor',
      orderId,
      orderIdHash: canonicalOrderIdHash(orderId),
      expiryBlock: 12954863,
      nonce: '12345',
    });
  }
  function qrFor(body: ReturnType<typeof dashboardBody>) {
    const digest = canonicalInvoiceDigest(body);
    return buildQrPayload({ id: digest.slice(2, 18), url: 'https://example.test/pay/x', digest, body });
  }

  it('the demo fixture itself passes the same check (keccak256 of its order id)', () => {
    expect(canonicalOrderIdHash(DEMO_CANONICAL.orderId)).toBe(DEMO_CANONICAL.orderIdHash);
    expect(verifyQrPayload(buildQrPayload({ id: DEMO_DIGEST.slice(2, 18), url: 'https://example.test/pay/demo', digest: DEMO_DIGEST, body: DEMO_CANONICAL }))).toEqual({ ok: true });
  });
  it('a dashboard-created body verifies as a QR payload', () => {
    expect(verifyQrPayload(qrFor(dashboardBody('ORDER-1042')))).toEqual({ ok: true });
  });
  it('a SHA-256 orderIdHash (the old dashboard bug) fails verification', () => {
    const sha = `0x${createHash('sha256').update('ORDER-1042').digest('hex')}`;
    expect(sha).not.toBe(canonicalOrderIdHash('ORDER-1042'));
    const body = { ...dashboardBody('ORDER-1042'), orderIdHash: sha };
    const check = verifyQrPayload(qrFor(body));
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/orderId hash mismatch/);
  });
});

describe('apiBase — D9: the published build always has an invoice server', () => {
  it('defaults to the production Render server when VITE_API_BASE is unset', () => {
    expect(DEFAULT_API_BASE).toBe('https://tillmark-invoice-server.onrender.com');
    expect(apiBase()).toBe(DEFAULT_API_BASE);
  });
});

describe('shortHash — D11: a doubled 0x prefix never reaches the page', () => {
  it('renders a normal hash shortened', () => {
    expect(shortHash('0xe083832d8b77443b067f8bea8bbbf1709c7f5fba71419e95fbfd0c513bf69c63')).toBe('0xe08383…f69c63');
  });
  it('collapses a 0x0x prefix instead of printing it', () => {
    expect(shortHash('0x0xe083832d8b77443b067f8bea8bbbf1709c7f5fba71419e95fbfd0c513bf69c63')).toBe('0xe08383…f69c63');
  });
  it('leaves a short value untouched', () => {
    expect(shortHash('0x1234')).toBe('0x1234');
  });
});

describe('randomInvoiceNonce — D28: no more Date.now() % 100000 collisions', () => {
  it('returns a 10-digit decimal string', () => {
    const nonce = randomInvoiceNonce();
    expect(nonce).toMatch(/^\d{10}$/);
  });
  it('never has a leading zero — the canonical schema rejects them, so a zero-padded nonce threw on parse and the invoice silently never appeared', () => {
    for (let i = 0; i < 200; i++) {
      const nonce = randomInvoiceNonce();
      expect(nonce).toMatch(/^[1-9][0-9]{9}$/);
      expect(CanonicalInvoiceBodySchema.safeParse({ ...DEMO_CANONICAL, nonce }).success).toBe(true);
    }
  });
  it('returns distinct values across rapid calls', () => {
    const seen = new Set(Array.from({ length: 20 }, () => randomInvoiceNonce()));
    expect(seen.size).toBeGreaterThan(15);
  });
});
