/**
 * Invoice body bytes + pay() calldata.
 *
 * PROVISIONAL ENCODING NOTE: the TillmarkCheckout contract is written by a
 * parallel agent and its CONTRACT_API.md had not landed when this was built.
 * The canonical MESSAGE bytes are fixed (see message.ts) and are what
 * pqcVerify checks. The invoice BODY bytes passed to pay() are, until the
 * contract API lands, the canonical JSON encoding below (fixed key order,
 * UTF-8). When CONTRACT_API.md appears, update encodeInvoiceBody /
 * decodeInvoiceBody here and in the contract together — the message builder
 * does not change.
 */
import { encodeFunctionData, hexToBytes, keccak256, stringToBytes, toHex } from "viem";
import type { InvoiceBody } from "./schemas.js";

/** Fixed key order for the canonical JSON encoding of an invoice body. */
const BODY_KEYS = [
  "version",
  "chainId",
  "contract",
  "merchant",
  "payee",
  "amount",
  "denom",
  "orderId",
  "orderIdHash",
  "expiryBlock",
  "nonce",
] as const;

/** Encode an invoice body as canonical JSON UTF-8 bytes (fixed key order). */
export function encodeInvoiceBody(body: InvoiceBody): Uint8Array {
  const ordered: Record<string, unknown> = {};
  for (const k of BODY_KEYS) ordered[k] = body[k];
  return stringToBytes(JSON.stringify(ordered));
}

/** Decode canonical JSON invoice bytes back to a body (does not validate). */
export function decodeInvoiceBody(bytes: Uint8Array): InvoiceBody {
  return JSON.parse(new TextDecoder().decode(bytes)) as InvoiceBody;
}

/** ABI of the checkout entry point, per the plan (pay(bytes invoice, bytes sig)). */
export const CHECKOUT_ABI = [
  {
    inputs: [
      { internalType: "bytes", name: "invoice", type: "bytes" },
      { internalType: "bytes", name: "signature", type: "bytes" },
    ],
    name: "pay",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [{ internalType: "bytes32", name: "invoiceHash", type: "bytes32" }],
    name: "paid",
    outputs: [{ internalType: "bool", name: "", type: "bool" }],
    stateMutability: "view",
    type: "function",
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: "bytes32", name: "invoiceHash", type: "bytes32" },
      { indexed: true, internalType: "address", name: "merchant", type: "address" },
      { indexed: true, internalType: "address", name: "payer", type: "address" },
      { indexed: false, internalType: "uint256", name: "amount", type: "uint256" },
    ],
    name: "Paid",
    type: "event",
  },
] as const;

/**
 * Build the calldata the payer's wallet sends to TillmarkCheckout.pay().
 * value (msg.value) must equal the invoice amount; it is NOT part of the
 * calldata and the contract checks msg.value == amount.
 */
export function buildPayCalldata(args: { invoice: Uint8Array; signature: Uint8Array }): string {
  return encodeFunctionData({
    abi: CHECKOUT_ABI,
    functionName: "pay",
    args: [toHex(args.invoice), toHex(args.signature)],
  });
}

/** keccak256 topic0 of the Paid event, computed from the event signature. */
export const PAID_EVENT_TOPIC0 = keccak256(
  stringToBytes("Paid(bytes32,address,address,uint256)"),
);

export { hexToBytes };
