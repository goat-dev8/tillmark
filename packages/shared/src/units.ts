/**
 * uqor <-> wei conversion.
 *
 * THE one place this conversion lives (plan §6 pitfall): the Cosmos side
 * counts the native token in uqor with 6 decimals, the EVM side counts the
 * same token in wei with 18 decimals. 1 QOR = 1_000_000 uqor = 10^18 wei,
 * so 1 uqor = 10^12 wei. Every other module must call these functions —
 * never inline the factor.
 */

/** 1 uqor = 10^12 wei. */
export const UQOR_TO_WEI = 10n ** 12n;

/** Convert a uqor amount (bigint) to wei (bigint). Exact, no rounding. */
export function uqorToWei(uqor: bigint): bigint {
  if (uqor < 0n) throw new Error("uqor amount must not be negative");
  return uqor * UQOR_TO_WEI;
}

/**
 * Convert a wei amount (bigint) to uqor (bigint).
 * Throws when the wei amount is not an exact multiple of 10^12 — silently
 * rounding a money amount would be a bug, so the caller must decide.
 */
export function weiToUqor(wei: bigint): bigint {
  if (wei < 0n) throw new Error("wei amount must not be negative");
  if (wei % UQOR_TO_WEI !== 0n) {
    throw new Error(`wei amount ${wei} is not an exact multiple of 1 uqor (10^12 wei)`);
  }
  return wei / UQOR_TO_WEI;
}

/** Format a wei amount as a QOR decimal string with 6 fractional digits. */
export function formatQorFromWei(wei: bigint): string {
  if (wei < 0n) throw new Error("wei amount must not be negative");
  const whole = wei / 10n ** 18n;
  const frac = wei % 10n ** 18n;
  const frac6 = frac / 10n ** 12n;
  return `${whole}.${frac6.toString().padStart(6, "0")}`;
}

/** Parse a QOR decimal string (up to 6 fractional digits) to uqor. */
export function qorToUqor(qor: string): bigint {
  const m = /^([0-9]+)(?:\.([0-9]{1,6}))?$/.exec(qor.trim());
  if (!m) throw new Error(`invalid QOR amount: ${qor}`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
}
