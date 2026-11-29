import { describe, expect, it } from "vitest";
import { formatQorFromWei, qorToUqor, uqorToWei, weiToUqor } from "../src/units.js";

describe("uqor <-> wei (the one conversion)", () => {
  it("1 uqor = 10^12 wei", () => {
    expect(uqorToWei(1n)).toBe(10n ** 12n);
  });
  it("1 QOR = 1_000_000 uqor = 10^18 wei", () => {
    expect(uqorToWei(1_000_000n)).toBe(10n ** 18n);
  });
  it("round-trips", () => {
    expect(weiToUqor(uqorToWei(123456n))).toBe(123456n);
  });
  it("weiToUqor throws on a non-exact amount instead of rounding money", () => {
    expect(() => weiToUqor(1n)).toThrow(/not an exact multiple/);
    expect(() => weiToUqor(10n ** 12n + 1n)).toThrow();
  });
  it("rejects negative amounts", () => {
    expect(() => uqorToWei(-1n)).toThrow();
    expect(() => weiToUqor(-1n)).toThrow();
  });
});

describe("formatQorFromWei", () => {
  it("formats 1 QOR and fractions with 6 decimals", () => {
    expect(formatQorFromWei(10n ** 18n)).toBe("1.000000");
    expect(formatQorFromWei(1500000n * 10n ** 12n)).toBe("1.500000");
    expect(formatQorFromWei(0n)).toBe("0.000000");
  });
});

describe("qorToUqor", () => {
  it("parses decimal QOR to uqor", () => {
    expect(qorToUqor("1")).toBe(1_000_000n);
    expect(qorToUqor("1.5")).toBe(1_500_000n);
    expect(qorToUqor("0.000001")).toBe(1n);
  });
  it("rejects more than 6 fractional digits", () => {
    expect(() => qorToUqor("1.0000001")).toThrow();
  });
});
