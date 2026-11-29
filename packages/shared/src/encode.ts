/**
 * Invoice body bytes + pay() calldata.
 *
 * CONFIRMED against contracts/TillmarkCheckout.sol (Agent 1): the contract
 * parses the invoice as canonical JSON with exactly this fixed key order
 * and rebuilds the message with the same builder (message.ts). The SIGNED
 * bytes are the signArbitrary prefix + the message (message.ts,
 * invoiceSignedMessageBytes); invoiceHash = keccak256(message).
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
    inputs: [
      { internalType: "bytes", name: "invoice", type: "bytes" },
      { internalType: "bytes", name: "signature", type: "bytes" },
    ],
    name: "verify",
    outputs: [
      { internalType: "address", name: "merchant", type: "address" },
      { internalType: "bool", name: "registered", type: "bool" },
      { internalType: "bool", name: "possessionProven", type: "bool" },
      { internalType: "bool", name: "valid", type: "bool" },
      { internalType: "bytes32", name: "invoiceHash", type: "bytes32" },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      { internalType: "address", name: "merchant", type: "address" },
      { internalType: "string", name: "name", type: "string" },
      { internalType: "address", name: "payout", type: "address" },
      { internalType: "bytes", name: "signature", type: "bytes" },
    ],
    name: "registerMerchant",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "address", name: "merchant", type: "address" },
      { internalType: "string", name: "name", type: "string" },
      { internalType: "address", name: "payout", type: "address" },
      { internalType: "bytes", name: "signature", type: "bytes" },
    ],
    name: "verifyMerchantRegistration",
    outputs: [
      { internalType: "bool", name: "registered", type: "bool" },
      { internalType: "bool", name: "possessionProven", type: "bool" },
      { internalType: "bool", name: "valid", type: "bool" },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [{ internalType: "address", name: "", type: "address" }],
    name: "merchants",
    outputs: [
      { internalType: "string", name: "name", type: "string" },
      { internalType: "address", name: "payout", type: "address" },
      { internalType: "uint64", name: "registeredAt", type: "uint64" },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: "address", name: "merchant", type: "address" },
      { indexed: false, internalType: "string", name: "name", type: "string" },
      { indexed: true, internalType: "address", name: "payout", type: "address" },
    ],
    name: "MerchantRegistered",
    type: "event",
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
