/**
 * Canonical Tillmark invoice message.
 *
 * This is the ONE place the message format lives. The CLI signs exactly these
 * bytes (prefixed — see below), the server serves them, the frontend
 * recomputes them, and the TillmarkCheckout contract rebuilds them, prefixes
 * them, and passes the prefixed bytes to pqcVerify.
 * Any change here must change on the contract side too.
 *
 * Format (plan §2, exact):
 *   "tillmark-invoice-v1|qorechain-diana|" + chainId + "|" +
 *   contract(lowercase) + "|" + merchant(lowercase) + "|" + payee(lowercase) +
 *   "|" + amount + "|" + denom + "|" + orderIdHash + "|" + expiryBlock + "|" + nonce
 *
 * - chainId: EVM chain id, decimal (9800 on Diana testnet).
 * - contract / merchant / payee: lowercase 0x hex EVM addresses.
 * - amount: decimal string of wei (uint256, 18 decimals on the EVM lane).
 * - denom: native denom, "uqor".
 * - orderIdHash: keccak256(utf8(orderId)), lowercase 0x hex (66 chars).
 * - expiryBlock: block number (decimal). BLOCKHASH returns 0 on Diana, so
 *   expiry is a block number, never a block hash.
 * - nonce: decimal string; unique per merchant (the contract enforces
 *   single use via paid[invoiceHash]).
 *
 * SIGNED bytes: QoreX signArbitrary prefixes the data it signs with
 * "qorechain-msg-v1|qorechain-diana|" — so what the merchant's key actually
 * signs (and what the contract passes to pqcVerify) is
 *   SIGN_ARBITRARY_PREFIX + canonical message
 * (see invoiceSignedMessageBytes). invoiceDigest / invoiceHash is unchanged:
 * keccak256 of the CANONICAL message, not the prefixed bytes.
 */
import { keccak256, stringToBytes, toHex } from "viem";
import {
  CHAIN_ID,
  COSMOS_CHAIN_ID,
  INVOICE_MESSAGE_VERSION,
  MAX_MERCHANT_NAME_BYTES,
  MERCHANT_REGISTRATION_VERSION,
  SIGN_ARBITRARY_PREFIX,
} from "./constants.js";

export interface InvoiceMessageInput {
  chainId?: number;
  contract: string;
  merchant: string;
  payee: string;
  /** Decimal string of wei. */
  amount: string;
  denom: string;
  /** keccak256(utf8(orderId)), lowercase 0x hex. */
  orderIdHash: string;
  expiryBlock: number | bigint;
  /** Decimal string. */
  nonce: string;
}

/** keccak256 of the UTF-8 order id, lowercase 0x hex. */
export function orderIdHash(orderId: string): string {
  return keccak256(stringToBytes(orderId));
}

/** Build the exact canonical message string for an invoice. */
export function buildInvoiceMessage(input: InvoiceMessageInput): string {
  const chainId = input.chainId ?? CHAIN_ID;
  return [
    INVOICE_MESSAGE_VERSION,
    COSMOS_CHAIN_ID,
    String(chainId),
    input.contract.toLowerCase(),
    input.merchant.toLowerCase(),
    input.payee.toLowerCase(),
    input.amount,
    input.denom,
    input.orderIdHash.toLowerCase(),
    String(input.expiryBlock),
    String(input.nonce),
  ].join("|");
}

/** The message as raw bytes — exactly what pqcVerify checks. */
export function invoiceMessageBytes(input: InvoiceMessageInput): Uint8Array {
  return stringToBytes(buildInvoiceMessage(input));
}

/**
 * The bytes the merchant's key actually signs: the signArbitrary prefix +
 * the canonical message. QoreX applies the prefix itself when the merchant
 * signs through the wallet; the CLI and the server sign/verify these exact
 * bytes. The contract verifies pqcVerify(pubkey, sig, these bytes).
 */
export function invoiceSignedMessage(input: InvoiceMessageInput): string {
  return SIGN_ARBITRARY_PREFIX + buildInvoiceMessage(input);
}

/** invoiceSignedMessage as raw bytes. */
export function invoiceSignedMessageBytes(
  input: InvoiceMessageInput,
): Uint8Array {
  return stringToBytes(invoiceSignedMessage(input));
}

/** Prefix arbitrary signArbitrary data with the wallet's prefix. */
export function prefixedMessageBytes(data: Uint8Array | string): Uint8Array {
  const bytes = typeof data === "string" ? stringToBytes(data) : data;
  const prefix = stringToBytes(SIGN_ARBITRARY_PREFIX);
  const out = new Uint8Array(prefix.length + bytes.length);
  out.set(prefix, 0);
  out.set(bytes, prefix.length);
  return out;
}

/**
 * Merchant registration data: the exact string the merchant passes to
 * signArbitrary (before the wallet's prefix):
 *   "tillmark:merchant|<name>|<payout lowercase hex>"
 * The contract verifies PREFIX + this data.
 */
export function buildMerchantRegistrationData(
  name: string,
  payout: string,
): string {
  assertValidMerchantName(name);
  if (!/^0x[0-9a-f]{40}$/.test(payout)) {
    throw new Error("payout must be a lowercase 0x hex address (40 hex chars)");
  }
  return [
    MERCHANT_REGISTRATION_VERSION,
    name,
    payout.toLowerCase(),
  ].join("|");
}

/** Merchant registration data as the signed (prefixed) string. */
export function merchantRegistrationSignedMessage(
  name: string,
  payout: string,
): string {
  return SIGN_ARBITRARY_PREFIX + buildMerchantRegistrationData(name, payout);
}

/** Merchant registration data as the signed (prefixed) bytes. */
export function merchantRegistrationSignedBytes(
  name: string,
  payout: string,
): Uint8Array {
  return stringToBytes(merchantRegistrationSignedMessage(name, payout));
}

/**
 * Validate a merchant name the way the contract does: 1-64 UTF-8 bytes, no
 * "|" (it separates fields in the signed data) and no control characters.
 * Throws on the first violation.
 */
export function assertValidMerchantName(name: string): void {
  const bytes = stringToBytes(name);
  if (bytes.length < 1 || bytes.length > MAX_MERCHANT_NAME_BYTES) {
    throw new Error("merchant name must be 1-64 bytes");
  }
  for (const b of bytes) {
    if (b === 0x7c || b < 0x20 || b === 0x7f) {
      throw new Error(
        "merchant name must not contain | or control characters",
      );
    }
  }
}

/**
 * Digest of the canonical message: keccak256(message bytes).
 * This is the invoice id / invoiceHash: the value the contract emits in the
 * Paid event and the indexer keys paid invoices by.
 */
export function invoiceDigest(input: InvoiceMessageInput): string {
  return keccak256(invoiceMessageBytes(input));
}

/** keccak256 of arbitrary bytes, lowercase 0x hex. */
export function digestBytes(bytes: Uint8Array): string {
  return keccak256(bytes);
}

/** Hex-encode bytes (lowercase 0x). */
export function bytesToHex(bytes: Uint8Array): string {
  return toHex(bytes);
}
