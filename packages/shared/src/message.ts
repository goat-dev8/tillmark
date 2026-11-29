/**
 * Canonical Tillmark invoice message.
 *
 * This is the ONE place the message format lives. The CLI signs exactly these
 * bytes, the server serves them, the frontend recomputes them, and the
 * TillmarkCheckout contract rebuilds them and passes them raw to pqcVerify.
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
 */
import { keccak256, stringToBytes, toHex } from "viem";
import { CHAIN_ID, COSMOS_CHAIN_ID, INVOICE_MESSAGE_VERSION } from "./constants.js";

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
