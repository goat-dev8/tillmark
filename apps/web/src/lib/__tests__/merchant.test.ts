import { describe, expect, it } from 'vitest';
import {
  BAD_MERCHANT_SIGNATURE_SELECTOR,
  MERCHANTS_SELECTOR,
  VERIFY_SELECTOR,
  buildMerchantRegistrationData,
  buildVerifyCalldata,
  decodeMerchantRecord,
  decodeVerifyResult,
  extractRevertReason,
  merchantNameError,
  merchantRegistrationSignedMessage,
  prefixedInvoiceMessage,
  type CanonicalInvoiceBody,
} from '../chain';

const BODY: CanonicalInvoiceBody = {
  version: 'tillmark-invoice-v1',
  chainId: 9800,
  contract: '0x404d346148ca754257f6c24e673afa4bd32617b9',
  merchant: '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
  payee: '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
  amount: '10000000000000000',
  denom: 'uqor',
  orderId: 'coffee-001',
  orderIdHash: '0x7c3e81d32e2aedb946f95e2964110d928def636a69e654d056fa97b59430a2ec',
  expiryBlock: 10941817,
  nonce: '1',
};

const word = (v: bigint) => v.toString(16).padStart(64, '0');

describe('prefixedInvoiceMessage — the bytes the key actually signs', () => {
  it('is the signArbitrary prefix + the canonical message', () => {
    expect(prefixedInvoiceMessage(BODY)).toBe(
      'qorechain-msg-v1|qorechain-diana|tillmark-invoice-v1|qorechain-diana|9800|0x404d346148ca754257f6c24e673afa4bd32617b9|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f|10000000000000000|uqor|0x7c3e81d32e2aedb946f95e2964110d928def636a69e654d056fa97b59430a2ec|10941817|1',
    );
  });
});

describe('merchant registration data', () => {
  it('builds tillmark:merchant|<name>|<payout> and the prefixed signed message', () => {
    expect(
      buildMerchantRegistrationData('My Shop', '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f'),
    ).toBe('tillmark:merchant|My Shop|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f');
    expect(
      merchantRegistrationSignedMessage('My Shop', '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f'),
    ).toBe(
      'qorechain-msg-v1|qorechain-diana|tillmark:merchant|My Shop|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
    );
  });

  it('rejects an empty name, a 65-byte name, a pipe, and a bad payout', () => {
    expect(merchantNameError('')).toMatch(/1–64 bytes/);
    expect(merchantNameError('x'.repeat(65))).toMatch(/1–64 bytes/);
    expect(merchantNameError('A|B')).toMatch(/must not contain/);
    expect(merchantNameError('x'.repeat(64))).toBeNull();
    expect(() =>
      buildMerchantRegistrationData('My Shop', '0X205EFA6971F1FCB6403A65EDC1F6CAFB9BCB826F'),
    ).toThrow(/lowercase 0x address/);
  });
});

describe('BadMerchantSignature custom error', () => {
  it('decodes the 4-byte selector to the human reason', () => {
    expect(BAD_MERCHANT_SIGNATURE_SELECTOR).toMatch(/^[0-9a-f]{8}$/);
    const data = `0x${BAD_MERCHANT_SIGNATURE_SELECTOR}`;
    expect(extractRevertReason({ data })).toBe('BadMerchantSignature: invoice signature does not match');
    expect(extractRevertReason({ message: 'execution reverted: BadMerchantSignature()' })).toBe(
      'BadMerchantSignature: invoice signature does not match',
    );
  });
});

describe('Checkout.verify calldata + return decoding', () => {
  const sigHex = `0x${'ab'.repeat(4627)}`;

  it('builds verify(bytes,bytes) calldata under the verify selector', () => {
    const invoiceJson = JSON.stringify(BODY);
    const data = buildVerifyCalldata(invoiceJson, sigHex);
    expect(data.startsWith(VERIFY_SELECTOR)).toBe(true);
    expect(VERIFY_SELECTOR).toMatch(/^0x[0-9a-f]{8}$/);
    // The invoice JSON bytes are embedded in the calldata.
    expect(data).toContain(Buffer.from(invoiceJson, 'utf8').toString('hex').slice(0, 64));
  });

  it('decodes a genuine verify() return', () => {
    const invoiceHash = '0x5599f710216bc1feec14f87d3f2922165dcb01ee55ccbfbc139620a92c6ddb66';
    const raw = `0x${word(BigInt(BODY.merchant))}${word(1n)}${word(1n)}${word(1n)}${word(BigInt(invoiceHash))}`;
    const decoded = decodeVerifyResult(raw);
    expect(decoded.merchant).toBe(BODY.merchant);
    expect(decoded.registered).toBe(true);
    expect(decoded.possessionProven).toBe(true);
    expect(decoded.valid).toBe(true);
    expect(decoded.invoiceHash).toBe(invoiceHash);
  });

  it('decodes an invalid-signature verify() return (key fine, valid false)', () => {
    const raw = `0x${word(BigInt(BODY.merchant))}${word(1n)}${word(1n)}${word(0n)}${word(0n)}`;
    const decoded = decodeVerifyResult(raw);
    expect(decoded.registered).toBe(true);
    expect(decoded.valid).toBe(false);
  });

  it('refuses a short verify() return', () => {
    expect(() => decodeVerifyResult('0x1234')).toThrow(/too short/);
  });
});

describe('merchants() return decoding', () => {
  it('decodes a registered merchant record', () => {
    const name = 'My Shop';
    const nameHex = Buffer.from(name, 'utf8').toString('hex');
    const padded = nameHex.padEnd(Math.ceil(nameHex.length / 64) * 64, '0');
    const raw = `0x${word(96n)}${word(BigInt(BODY.payee))}${word(1795000000n)}${word(BigInt(name.length))}${padded}`;
    const decoded = decodeMerchantRecord(raw);
    expect(decoded.name).toBe('My Shop');
    expect(decoded.payout).toBe(BODY.payee);
    expect(decoded.registeredAt).toBe(1795000000);
  });

  it('decodes an empty record (unregistered merchant)', () => {
    const raw = `0x${word(96n)}${word(0n)}${word(0n)}${word(0n)}`;
    const decoded = decodeMerchantRecord(raw);
    expect(decoded.name).toBe('');
    expect(decoded.payout).toBe('0x0000000000000000000000000000000000000000');
    expect(decoded.registeredAt).toBe(0);
  });

  it('refuses a short merchants() return', () => {
    expect(() => decodeMerchantRecord('0x1234')).toThrow(/too short/);
  });

  it('computes the merchants selector from the signature', () => {
    expect(MERCHANTS_SELECTOR).toMatch(/^0x[0-9a-f]{8}$/);
  });
});
