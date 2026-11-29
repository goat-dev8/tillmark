/**
 * QR / short-link payload.
 *
 * The 4,627-byte ML-DSA-87 signature does NOT fit in one QR (QR v40/L holds
 * ~2,953 bytes), so the QR carries the invoice body + digest + short URL —
 * never the raw signature. The payer's checkout fetches the signature from
 * the URL and verifies it before paying.
 */
import { QR_V40_L_CAPACITY_BYTES } from "./constants.js";
import type { InvoiceBody } from "./schemas.js";

export interface QrPayload {
  /** Payload version. */
  v: 1;
  /** Short invoice id (first 16 hex chars of the digest). */
  id: string;
  /** Short URL the payer fetches body + signature from, e.g. https://…/i/<id>. */
  url: string;
  /** keccak256 of the canonical message, lowercase 0x hex. */
  digest: string;
  /** The invoice body itself (merchant, payee, amount, order id, expiry, nonce). */
  body: InvoiceBody;
}

/** Build the QR payload for an invoice served at `url`. */
export function buildQrPayload(args: {
  id: string;
  url: string;
  digest: string;
  body: InvoiceBody;
}): QrPayload {
  return { v: 1, id: args.id, url: args.url, digest: args.digest, body: args.body };
}

/** Encode the QR payload as a compact JSON string (what goes in the QR). */
export function encodeQrPayload(payload: QrPayload): string {
  const s = JSON.stringify(payload);
  if (new TextEncoder().encode(s).length > QR_V40_L_CAPACITY_BYTES) {
    throw new Error(
      `QR payload too large: ${new TextEncoder().encode(s).length} bytes > ${QR_V40_L_CAPACITY_BYTES} (QR v40/L)`,
    );
  }
  return s;
}

/** Decode a QR payload string back to a QrPayload (validates shape loosely). */
export function decodeQrPayload(s: string): QrPayload {
  const parsed: unknown = JSON.parse(s);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as QrPayload).v !== 1 ||
    typeof (parsed as QrPayload).id !== "string" ||
    typeof (parsed as QrPayload).url !== "string" ||
    typeof (parsed as QrPayload).digest !== "string" ||
    typeof (parsed as QrPayload).body !== "object"
  ) {
    throw new Error("invalid Tillmark QR payload");
  }
  return parsed as QrPayload;
}
