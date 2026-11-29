/**
 * zod schemas for invoice bodies, envelopes and keys.
 * Addresses must be lowercase hex — mixed case breaks the byte match between
 * the off-chain message and the contract's rebuild, so it is rejected here.
 */
import { z } from "zod";
import {
  CHAIN_ID,
  ML_DSA_87_PUBLIC_KEY_LENGTH,
  ML_DSA_87_SIGNATURE_LENGTH,
} from "./constants.js";

const HEX_40 = /^[0-9a-f]{40}$/;
const HEX_64 = /^[0-9a-f]{64}$/;

/** Lowercase 0x EVM address. Uppercase / mixed-case / non-hex are rejected. */
export const lowercaseAddressSchema = z
  .string()
  .regex(/^0x[0-9a-f]{40}$/, "address must be a lowercase 0x hex address (40 hex chars)");

/** keccak256 hash, lowercase 0x hex (66 chars). */
export const hashSchema = z
  .string()
  .regex(/^0x[0-9a-f]{64}$/, "hash must be a lowercase 0x hex hash (64 hex chars)");

/** Decimal uint256 string, no leading zeros (except "0" itself). */
export const uint256DecimalSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/, "amount must be a decimal uint256 string")
  .refine((s) => {
    try {
      return BigInt(s) <= 2n ** 256n - 1n;
    } catch {
      return false;
    }
  }, "amount exceeds uint256");

/** Decimal nonce string. */
export const nonceSchema = z.string().regex(/^(0|[1-9][0-9]*)$/, "nonce must be a decimal string");

/** ML-DSA-87 public key, lowercase 0x hex, exactly 2592 bytes. */
export const publicKeySchema = z
  .string()
  .regex(/^0x[0-9a-f]+$/, "public key must be lowercase 0x hex")
  .refine(
    (s) => (s.length - 2) / 2 === ML_DSA_87_PUBLIC_KEY_LENGTH,
    `public key must be exactly ${ML_DSA_87_PUBLIC_KEY_LENGTH} bytes`,
  );

/** ML-DSA-87 signature, lowercase 0x hex, exactly 4627 bytes. */
export const signatureSchema = z
  .string()
  .regex(/^0x[0-9a-f]+$/, "signature must be lowercase 0x hex")
  .refine(
    (s) => (s.length - 2) / 2 === ML_DSA_87_SIGNATURE_LENGTH,
    `signature must be exactly ${ML_DSA_87_SIGNATURE_LENGTH} bytes`,
  );

/** The invoice body, as carried in the QR/link and signed by the merchant. */
export const invoiceBodySchema = z
  .object({
    version: z.literal("tillmark-invoice-v1"),
    chainId: z.literal(CHAIN_ID),
    contract: lowercaseAddressSchema,
    merchant: lowercaseAddressSchema,
    payee: lowercaseAddressSchema,
    amount: uint256DecimalSchema,
    denom: z.string().min(1).max(32),
    orderId: z.string().min(1).max(256),
    orderIdHash: hashSchema,
    expiryBlock: z.number().int().positive(),
    nonce: nonceSchema,
  })
  .strict();

export type InvoiceBody = z.infer<typeof invoiceBodySchema>;

/** What the server stores and serves: body + signature + derived fields. */
export const invoiceEnvelopeSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{16}$/, "id must be 16 lowercase hex chars"),
    body: invoiceBodySchema,
    signature: signatureSchema,
    message: z.string().min(1),
    /** The exact bytes signed: signArbitrary prefix + canonical message.
     *  Optional so envelopes stored before this field existed still parse. */
    signedMessage: z.string().min(1).optional(),
    digest: hashSchema,
    createdAt: z.string().datetime(),
  })
  .strict();

export type InvoiceEnvelope = z.infer<typeof invoiceEnvelopeSchema>;

/** A merchant registration submission (Pattern A): the shop name + payout
 *  the merchant bound to their PQ key with a signArbitrary signature. */
export const merchantRegistrationSchema = z
  .object({
    merchant: lowercaseAddressSchema,
    name: z
      .string()
      .min(1, "merchant name is required")
      .max(64, "merchant name must be at most 64 bytes")
      .refine((s) => new TextEncoder().encode(s).length <= 64,
        "merchant name must be at most 64 bytes")
      .refine((s) => !s.includes("|") && ![...s].some((c) => c < " " || c === "\x7f"),
        "merchant name must not contain | or control characters"),
    payout: lowercaseAddressSchema,
    signature: signatureSchema,
  })
  .strict();

export type MerchantRegistration = z.infer<typeof merchantRegistrationSchema>;

/**
 * Validate an invoice body against a known current block number.
 * Returns the parsed body, or throws a ZodError. Expiry is checked here
 * (not in the schema) because "expired" depends on the live chain head.
 */
export function validateInvoiceBody(
  body: unknown,
  opts: { currentBlock: number | bigint },
): InvoiceBody {
  const parsed = invoiceBodySchema.parse(body);
  if (BigInt(parsed.expiryBlock) <= BigInt(opts.currentBlock)) {
    throw new Error(
      `invoice expired: expiryBlock ${parsed.expiryBlock} <= current block ${opts.currentBlock}`,
    );
  }
  return parsed;
}

/** Re-exported for callers that only need the regexes. */
export const patterns = { HEX_40, HEX_64 };
