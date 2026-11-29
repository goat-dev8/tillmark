import { describe, expect, it } from 'vitest';
import {
  buildInvoiceMessage, decodeInvoiceId, encodeInvoiceId, fromUqor, fromWei,
  InvoiceBodySchema, toWei, DEMO_INVOICE, DEMO_SIGNATURE_HEX, ML_DSA_87_SIG_BYTES,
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
    expect(buildInvoiceMessage(BODY)).toBe(
      'tillmark-invoice-v1|qorechain-diana|9800|0x404d346148ca754257f6c24e673afa4bd32617b9|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f|10000000000000000|uqor|491d404997a4a4abbbe953175edd2c626d7faf8d9c2beec8e593b09f4389fb22|12947067|3990266051',
    );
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
