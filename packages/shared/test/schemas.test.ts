import { describe, expect, it } from "vitest";
import { invoiceBodySchema, signatureSchema, validateInvoiceBody } from "../src/schemas.js";

const VALID_BODY = {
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
};

describe("invoiceBodySchema", () => {
  it("accepts a valid body", () => {
    expect(invoiceBodySchema.parse(VALID_BODY)).toEqual(VALID_BODY);
  });

  it("rejects an uppercase / mixed-case address", () => {
    const hexAddr = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, payee: hexAddr.toUpperCase().replace("0X", "0x") })).toThrow();
    // checksummed mixed-case address is also rejected: the message must be lowercase
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, payee: "0xAbcdefabcdefabcdefabcdefabcdefabcdefabcd" })).toThrow();
  });

  it("rejects a short address and a non-hex address", () => {
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, merchant: "0x2222" })).toThrow();
    expect(() =>
      invoiceBodySchema.parse({ ...VALID_BODY, merchant: "0xzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }),
    ).toThrow();
  });

  it("rejects a wrong-size orderIdHash", () => {
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, orderIdHash: "0x1234" })).toThrow();
  });

  it("rejects a non-decimal / negative / overflowing amount", () => {
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, amount: "1.5" })).toThrow();
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, amount: "-1" })).toThrow();
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, amount: "01" })).toThrow();
    expect(() =>
      invoiceBodySchema.parse({ ...VALID_BODY, amount: "2".repeat(100) }),
    ).toThrow();
  });

  it("rejects the wrong chain id and the wrong version", () => {
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, chainId: 9801 })).toThrow();
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, version: "tillmark-invoice-v2" })).toThrow();
  });

  it("rejects unknown extra fields (strict)", () => {
    expect(() => invoiceBodySchema.parse({ ...VALID_BODY, extra: 1 })).toThrow();
  });
});

describe("signatureSchema", () => {
  it("accepts exactly 4627 bytes of lowercase hex", () => {
    expect(signatureSchema.parse("0x" + "ab".repeat(4627))).toBe("0x" + "ab".repeat(4627));
  });
  it("rejects 4626 and 4628 bytes", () => {
    expect(() => signatureSchema.parse("0x" + "ab".repeat(4626))).toThrow();
    expect(() => signatureSchema.parse("0x" + "ab".repeat(4628))).toThrow();
  });
  it("rejects uppercase hex", () => {
    expect(() => signatureSchema.parse("0x" + "AB".repeat(4627))).toThrow();
  });
});

describe("validateInvoiceBody expiry", () => {
  it("accepts when expiryBlock is above the current block", () => {
    expect(validateInvoiceBody(VALID_BODY, { currentBlock: 10999999 }).expiryBlock).toBe(11000000);
  });
  it("rejects an expired invoice (expiryBlock <= current block)", () => {
    expect(() => validateInvoiceBody(VALID_BODY, { currentBlock: 11000000 })).toThrow(/expired/);
    expect(() => validateInvoiceBody(VALID_BODY, { currentBlock: 12000000 })).toThrow(/expired/);
  });
});
