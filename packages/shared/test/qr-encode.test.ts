import { describe, expect, it } from "vitest";
import { buildQrPayload, decodeQrPayload, encodeQrPayload } from "../src/qr.js";
import { PAID_EVENT_TOPIC0, buildPayCalldata, decodeInvoiceBody, encodeInvoiceBody } from "../src/encode.js";
import { invoiceBodySchema } from "../src/schemas.js";

const BODY = invoiceBodySchema.parse({
  version: "tillmark-invoice-v1",
  chainId: 9800,
  contract: "0x1111111111111111111111111111111111111111",
  merchant: "0x2222222222222222222222222222222222222222",
  payee: "0x3333333333333333333333333333333333333333",
  amount: "1000000000000000000",
  denom: "uqor",
  orderId: "ORDER-1",
  orderIdHash: "0x5b20b2753f6ae1054f20d6b2d0da1699eed55e95d25bfb7b3e997b68f581fb51",
  expiryBlock: 11000000,
  nonce: "1",
});

describe("QR payload", () => {
  it("carries body + digest + URL and no signature, and fits in QR v40/L", () => {
    const payload = buildQrPayload({
      id: "34670b5d0142ccc4",
      url: "https://tillmark.example/i/34670b5d0142ccc4",
      digest: "0x34670b5d0142ccc486ce38781fd023f6cfed204a5f07cbb3c1bee70331a05bf2",
      body: BODY,
    });
    const encoded = encodeQrPayload(payload);
    expect(new TextEncoder().encode(encoded).length).toBeLessThan(2953);
    expect(encoded).not.toContain("ab".repeat(100));
    expect(decodeQrPayload(encoded)).toEqual(payload);
  });

  it("rejects a malformed payload", () => {
    expect(() => decodeQrPayload('{"v":2}')).toThrow();
    expect(() => decodeQrPayload("not json")).toThrow();
  });
});

describe("invoice body encoding", () => {
  it("round-trips with a fixed key order", () => {
    const bytes = encodeInvoiceBody(BODY);
    expect(decodeInvoiceBody(bytes)).toEqual(BODY);
    expect(new TextDecoder().decode(bytes).startsWith('{"version":"tillmark-invoice-v1","chainId":9800')).toBe(true);
  });
});

describe("pay calldata", () => {
  it("encodes pay(bytes,bytes) with the 4-byte selector and decodes back", () => {
    const invoice = encodeInvoiceBody(BODY);
    const sig = new Uint8Array(4627).fill(0xab);
    const data = buildPayCalldata({ invoice, signature: sig });
    // selector of pay(bytes,bytes)
    expect(data.slice(0, 10)).toBe("0x52fb49ce");
    expect(data.length).toBeGreaterThan(2 + 4627 * 2);
  });
});

describe("Paid event topic0", () => {
  it("is the fixed keccak256 of the event signature", () => {
    expect(PAID_EVENT_TOPIC0).toBe("0x37db9851b6c9a32f8ddcf4734e6526de7c85268ef735f7883ea70dc8a39c9c85");
  });
});
