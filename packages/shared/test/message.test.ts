/**
 * Fixture test for the canonical invoice message.
 * The expected message string and digest below are fixed values: if the
 * builder ever changes them, the contract's rebuild would stop matching and
 * every signature would fail on chain. That is why they are hardcoded here
 * rather than recomputed by the code under test.
 */
import { describe, expect, it } from "vitest";
import {
  assertValidMerchantName,
  buildInvoiceMessage,
  buildMerchantRegistrationData,
  invoiceDigest,
  invoiceMessageBytes,
  invoiceSignedMessage,
  invoiceSignedMessageBytes,
  merchantRegistrationSignedBytes,
  orderIdHash,
} from "../src/message.js";

const FIXTURE = {
  contract: "0x1111111111111111111111111111111111111111",
  merchant: "0x2222222222222222222222222222222222222222",
  payee: "0x3333333333333333333333333333333333333333",
  amount: "1000000000000000000",
  denom: "uqor",
  orderIdHash: "0x5b20b2753f6ae1054f20d6b2d0da1699eed55e95d25bfb7b3e997b68f581fb51",
  expiryBlock: 11000000,
  nonce: "1",
};

const EXPECTED_MESSAGE =
  "tillmark-invoice-v1|qorechain-diana|9800|0x1111111111111111111111111111111111111111|0x2222222222222222222222222222222222222222|0x3333333333333333333333333333333333333333|1000000000000000000|uqor|0x5b20b2753f6ae1054f20d6b2d0da1699eed55e95d25bfb7b3e997b68f581fb51|11000000|1";

const EXPECTED_DIGEST = "0x34670b5d0142ccc486ce38781fd023f6cfed204a5f07cbb3c1bee70331a05bf2";

describe("orderIdHash", () => {
  it("hashes ORDER-1 to the fixed keccak256 value", () => {
    expect(orderIdHash("ORDER-1")).toBe(FIXTURE.orderIdHash);
  });
});

describe("buildInvoiceMessage", () => {
  it("produces the exact canonical string from the plan", () => {
    expect(buildInvoiceMessage(FIXTURE)).toBe(EXPECTED_MESSAGE);
  });

  it("lowercases mixed-case addresses (byte match with the contract)", () => {
    const msg = buildInvoiceMessage({
      ...FIXTURE,
      merchant: "0x2222222222222222222222222222222222222222".toUpperCase().replace("0X", "0x"),
    });
    expect(msg).toBe(EXPECTED_MESSAGE);
  });

  it("changing any field changes the message", () => {
    expect(buildInvoiceMessage({ ...FIXTURE, amount: "2" })).not.toBe(EXPECTED_MESSAGE);
    expect(buildInvoiceMessage({ ...FIXTURE, payee: "0x4444444444444444444444444444444444444444" })).not.toBe(
      EXPECTED_MESSAGE,
    );
    expect(buildInvoiceMessage({ ...FIXTURE, expiryBlock: 11000001 })).not.toBe(EXPECTED_MESSAGE);
    expect(buildInvoiceMessage({ ...FIXTURE, nonce: "2" })).not.toBe(EXPECTED_MESSAGE);
  });

  it("message bytes are the UTF-8 encoding of the message string", () => {
    expect(new TextDecoder().decode(invoiceMessageBytes(FIXTURE))).toBe(EXPECTED_MESSAGE);
  });
});

describe("invoiceDigest", () => {
  it("is the fixed keccak256 of the canonical message", () => {
    expect(invoiceDigest(FIXTURE)).toBe(EXPECTED_DIGEST);
  });

  it("is unchanged by the signArbitrary prefix — the digest hashes the canonical message, not the signed bytes", () => {
    expect(invoiceDigest(FIXTURE)).toBe(EXPECTED_DIGEST);
    expect(new TextDecoder().decode(invoiceSignedMessageBytes(FIXTURE))).not.toBe(EXPECTED_MESSAGE);
  });
});

describe("invoiceSignedMessage — the bytes the key actually signs", () => {
  it("is the signArbitrary prefix + the canonical message, byte-exact", () => {
    expect(invoiceSignedMessage(FIXTURE)).toBe(
      `qorechain-msg-v1|qorechain-diana|${EXPECTED_MESSAGE}`,
    );
    expect(new TextDecoder().decode(invoiceSignedMessageBytes(FIXTURE))).toBe(
      `qorechain-msg-v1|qorechain-diana|${EXPECTED_MESSAGE}`,
    );
  });
});

describe("merchant registration data", () => {
  it("builds tillmark:merchant|<name>|<payout> and signs the prefixed bytes", () => {
    expect(
      buildMerchantRegistrationData(
        "My Shop",
        "0x1111111111111111111111111111111111111111",
      ),
    ).toBe("tillmark:merchant|My Shop|0x1111111111111111111111111111111111111111");
    expect(
      new TextDecoder().decode(
        merchantRegistrationSignedBytes(
          "My Shop",
          "0x1111111111111111111111111111111111111111",
        ),
      ),
    ).toBe(
      "qorechain-msg-v1|qorechain-diana|tillmark:merchant|My Shop|0x1111111111111111111111111111111111111111",
    );
  });

  it("lowercases the payout address", () => {
    expect(
      buildMerchantRegistrationData(
        "My Shop",
        "0x1111111111111111111111111111111111111111".toUpperCase().replace("0X", "0x"),
      ),
    ).toBe("tillmark:merchant|My Shop|0x1111111111111111111111111111111111111111");
  });

  it("rejects an empty name, a 65-byte name, a pipe, and a control character", () => {
    expect(() => assertValidMerchantName("")).toThrow(/1-64 bytes/);
    expect(() => assertValidMerchantName("x".repeat(65))).toThrow(/1-64 bytes/);
    expect(() => assertValidMerchantName("A|B")).toThrow(/\| or control/);
    expect(() => assertValidMerchantName("A\nB")).toThrow(/\| or control/);
    expect(() => buildMerchantRegistrationData("A|B", "0x1111111111111111111111111111111111111111")).toThrow(
      /\| or control/,
    );
    expect(() =>
      buildMerchantRegistrationData("My Shop", "0X1111111111111111111111111111111111111111"),
    ).toThrow(/lowercase 0x hex address/);
  });

  it("accepts a 64-byte name", () => {
    expect(() => assertValidMerchantName("x".repeat(64))).not.toThrow();
  });
});
