import { z } from 'zod';
import { keccak256 } from 'js-sha3';
import fixture from './signatureFixture.json';

/** Integration seam (Agent 1 / Agent 2). The default is the live deployed
 *  TillmarkCheckout on Diana (docs/DEPLOY.md); VITE_CONTRACT_ADDRESS
 *  overrides it for a local deploy. The demo fixture signature is bound
 *  to this address — if the default changes, regenerate the fixture. */
export const CHAIN_ID = 9800;
export const CHAIN_NAME = 'qorechain-diana';
export const RPC_URL = import.meta.env.VITE_RPC_URL ?? 'https://evm-testnet.qore.host';
export const EXPLORER = 'https://explore.qore.network';
export const CONTRACT_ADDRESS =
  (import.meta.env.VITE_CONTRACT_ADDRESS as string | undefined) ??
  '0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e';
export const CONTRACT_DEPLOYED =
  CONTRACT_ADDRESS !== '0x0000000000000000000000000000000000000000';
/**
 * Invoice-server base URL. D9 (29 Nov 2026): the published Vercel build
 * shipped with VITE_API_BASE unset, so the merchant page signed invoices
 * that had nowhere to be published (payLink null) and registration had no
 * relayer to submit to. The default below IS the live production server
 * (tillmark-invoice-server.onrender.com, v2 checkout, relayer configured),
 * so a build with no env var set still publishes. VITE_API_BASE overrides
 * it (local server on :4000 in dev, a staging server, …). Never an empty
 * string: an explicitly empty env value falls back to the default too.
 */
export const DEFAULT_API_BASE = 'https://tillmark-invoice-server.onrender.com';
export function apiBase(): string {
  const env = (import.meta.env.VITE_API_BASE as string | undefined)?.trim();
  return env ? env.replace(/\/$/, '') : DEFAULT_API_BASE;
}
/** Live test merchant (PoP-proven ML-DSA-87 key, docs/DEPLOY.md).
 *  Rotated 29 Nov 2026: the previous test merchant key was retired after
 *  its key file was found in the shared workspace; this is the replacement.
 *  The demo fixture is signed by this same merchant (its signature is
 *  public by design — it is bound to one demo invoice only). */
export const LIVE_MERCHANT = '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f';
export const LIVE_MERCHANT_BECH32 = 'qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q';
export const PQC_VERIFY = '0x0000000000000000000000000000000000000a01';
export const PQC_KEY_STATUS = '0x0000000000000000000000000000000000000a02';
export const ML_DSA_87_SIG_BYTES = 4627;
export const ML_DSA_87_PUBKEY_BYTES = 2592;
/** Prefix QoreX signArbitrary applies to every signed message. The merchant
 *  signs the canonical message (or the registration data) as `data`; the
 *  contract verifies PREFIX + data with pqcVerify. */
export const SIGN_ARBITRARY_PREFIX = 'qorechain-msg-v1|qorechain-diana|';
/** Merchant registration data tag: "tillmark:merchant|<name>|<payout>". */
export const MERCHANT_REGISTRATION_VERSION = 'tillmark:merchant';
/** Longest merchant name the registry accepts, in bytes. */
export const MAX_MERCHANT_NAME_BYTES = 64;
/** pay() on the live v2 contract costs ~611k gas estimated
 *  (eth_estimateGas 611,067; receipts 606,066 with a tight limit,
 *  ~617k with a loose limit under the 50% floor rule — the estimate is
 *  the tighter number). The superseded v1 contract cost ~590k
 *  (590,512–590,800). 500k runs out of gas before the revert reason
 *  (observed live). Estimate first, then estimate + 10%; this is only
 *  the fallback when estimation itself fails. */
export const PAY_GAS_LIMIT_FALLBACK = 700_000;

export const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
export const HASH_RE = /^0x[0-9a-f]{64}$/;

/** The ONE place amount scaling lives. uqor (Cosmos) is 6 decimals;
 *  EVM QOR balances are 18 decimals. Convert once, here, and test it. */
export function toWei(amountQor: string, decimals: 6 | 18): bigint {
  const [whole = '0', frac = ''] = amountQor.trim().split('.');
  if (!/^\d+$/.test(whole) || (frac && !/^\d+$/.test(frac))) {
    throw new Error('Amount must be a decimal number');
  }
  if (frac.length > decimals) throw new Error(`Too many decimals for ${decimals}-decimal denom`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
/** EVM-side display: wei (18dp) -> QOR string, up to 6 fractional digits. */
export function fromWei(wei: bigint): string {
  const whole = wei / 10n ** 18n;
  const frac = (wei % 10n ** 18n).toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}
/** Cosmos-side display: uqor (6dp) -> QOR string. */
export function fromUqor(uqor: bigint): string {
  const whole = uqor / 1_000_000n;
  const frac = (uqor % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

/* ------------------------------------------------------------------ */
/* Legacy dashboard body (kept for Dashboard / Landing / CheckPage).  */
/* NOTE: this shape is NOT what the checkout contract verifies. Its   */
/* orderIdHash is a bare 64-hex string and there is no orderId, so a  */
/* legacy link cannot be paid on chain — the contract needs the       */
/* orderId and keccak256(orderId) == orderIdHash. PayPage refuses to  */
/* broadcast legacy links and says so. Real pays use the canonical    */
/* body below (the same shape the CLI signs and the contract parses). */
/* ------------------------------------------------------------------ */
export const InvoiceBodySchema = z.object({
  merchant: z.string().regex(ADDRESS_RE, 'merchant must be a lowercase 0x address'),
  payee: z.string().regex(ADDRESS_RE, 'payee must be a lowercase 0x address'),
  amountWei: z.string().regex(/^\d+$/, 'amountWei must be a decimal integer string'),
  denom: z.literal('uqor'),
  orderIdHash: z.string().regex(/^[0-9a-f]{64}$/, 'orderIdHash must be 64 lowercase hex chars'),
  expiryBlock: z.number().int().positive(),
  nonce: z.number().int().nonnegative(),
});
export type InvoiceBody = z.infer<typeof InvoiceBodySchema>;

/** Legacy display message — plan spec, byte-exact. Addresses lowercase. */
export function buildInvoiceMessage(body: InvoiceBody, contract = CONTRACT_ADDRESS): string {
  // orderIdHash may arrive with or without the 0x prefix (toLegacyBody
  // strips it); the canonical message always carries it — without the
  // prefix the rebuilt message (and its digest) would not match the
  // signature that was actually made.
  const orderIdHash = body.orderIdHash.startsWith('0x') ? body.orderIdHash.toLowerCase() : `0x${body.orderIdHash.toLowerCase()}`;
  return [
    'tillmark-invoice-v1',
    CHAIN_NAME,
    String(CHAIN_ID),
    contract.toLowerCase(),
    body.merchant.toLowerCase(),
    body.payee.toLowerCase(),
    body.amountWei,
    body.denom,
    orderIdHash,
    String(body.expiryBlock),
    String(body.nonce),
  ].join('|');
}

export function shortHash(h: string, n = 6): string {
  // D11: several call sites passed `0x${hash}` where the hash was already
  // 0x-prefixed, rendering "0x0x…". Normalise a doubled prefix here so a
  // stray extra 0x can never reach the page again; call sites pass the
  // hash as-is.
  const clean = h.startsWith('0x0x') ? h.slice(2) : h;
  return clean.length > 2 * n + 5 ? `${clean.slice(0, 2 + n)}…${clean.slice(-n)}` : clean;
}
export function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}
/** Invoice nonce: a random 10-digit decimal string. The old nonce was
 *  `Date.now() % 100000` — a 100k space at millisecond granularity, so
 *  two invoices created in the same millisecond with identical fields
 *  collided on the digest (D28). crypto.getRandomValues gives a 2^32
 *  space; Math.random is only a fallback for environments without it.
 *  The first digit is never 0: the schema rejects leading zeros, so a
 *  zero-padded short value (e.g. "0000000123") threw on parse and the
 *  invoice silently never appeared — the range is [1_000_000_000,
 *  10_000_000_000), always exactly 10 digits. */
export function randomInvoiceNonce(): string {
  try {
    const buf = new Uint32Array(1);
    globalThis.crypto?.getRandomValues(buf);
    return String(1000000000 + (buf[0] % 9000000000));
  } catch {
    return String(1000000000 + Math.floor(Math.random() * 9000000000));
  }
}
export function explorerTx(hash: string): string { return `${EXPLORER}/tx/${hash}`; }
export function explorerAddress(addr: string): string { return `${EXPLORER}/address/${addr}`; }

/** URL-safe invoice id: base64url(JSON body). The QR/link carries the body;
 *  the 4,627-byte signature is fetched from the server (never in the QR). */
export function encodeInvoiceId(body: InvoiceBody): string {
  const json = JSON.stringify(body);
  return btoa(unescape(encodeURIComponent(json))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function decodeInvoiceId(id: string): InvoiceBody {
  const json = decodeURIComponent(escape(atob(id.replaceAll('-', '+').replaceAll('_', '/'))));
  return InvoiceBodySchema.parse(JSON.parse(json));
}

export function sha256Hex(text: string): Promise<string> {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then((buf) =>
    [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  );
}

/* ------------------------------------------------------------------ */
/* Canonical invoice body — the shape the contract parses and the CLI */
/* signs (packages/shared + contracts/TillmarkCheckout.sol). The     */
/* message below is byte-identical to the contract's rebuild: the    */
/* orderIdHash carries its 0x prefix and orderId is bound to it by   */
/* keccak256(orderId).                                                */
/* ------------------------------------------------------------------ */
export const CanonicalInvoiceBodySchema = z.object({
  version: z.literal('tillmark-invoice-v1'),
  chainId: z.literal(CHAIN_ID),
  contract: z.string().regex(ADDRESS_RE),
  merchant: z.string().regex(ADDRESS_RE),
  payee: z.string().regex(ADDRESS_RE),
  amount: z.string().regex(/^(0|[1-9][0-9]*)$/, 'amount must be a decimal uint256 string'),
  denom: z.literal('uqor'),
  orderId: z.string().min(1).max(256),
  orderIdHash: z.string().regex(HASH_RE, 'orderIdHash must be a 0x-prefixed keccak256 hash'),
  expiryBlock: z.number().int().positive(),
  nonce: z.string().regex(/^(0|[1-9][0-9]*)$/, 'nonce must be a decimal string'),
});
export type CanonicalInvoiceBody = z.infer<typeof CanonicalInvoiceBodySchema>;

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length % 2 !== 0) throw new Error('hex string has odd length');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function bytesToHex(bytes: Uint8Array): string {
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}
/** keccak256 of a UTF-8 string, lowercase 0x hex. */
export function keccak256Hex(text: string): string {
  return `0x${keccak256(text)}`;
}
/** keccak256 of raw bytes, lowercase 0x hex. */
export function keccak256BytesHex(bytes: Uint8Array): string {
  return bytesToHex(new Uint8Array(keccak256.arrayBuffer(bytes)));
}
/** keccak256(utf8(orderId)) — what the contract checks orderId against. */
export function canonicalOrderIdHash(orderId: string): string {
  return keccak256Hex(orderId);
}

/** The canonical message — byte-identical to TillmarkCheckout's rebuild. */
export function buildCanonicalMessage(body: CanonicalInvoiceBody): string {
  return [
    'tillmark-invoice-v1',
    CHAIN_NAME,
    String(body.chainId),
    body.contract.toLowerCase(),
    body.merchant.toLowerCase(),
    body.payee.toLowerCase(),
    body.amount,
    body.denom,
    body.orderIdHash.toLowerCase(),
    String(body.expiryBlock),
    String(body.nonce),
  ].join('|');
}

/** Digest / invoiceHash: keccak256 of the canonical message bytes. */
export function canonicalInvoiceDigest(body: CanonicalInvoiceBody): string {
  return keccak256Hex(buildCanonicalMessage(body));
}

/** The exact bytes the merchant's key signs: the signArbitrary prefix +
 *  the canonical message. QoreX applies the prefix itself; the contract
 *  verifies pqcVerify(pubkey, sig, these bytes). */
export function prefixedInvoiceMessage(body: CanonicalInvoiceBody): string {
  return SIGN_ARBITRARY_PREFIX + buildCanonicalMessage(body);
}

/** Validate a merchant name the way the contract does: 1-64 UTF-8 bytes,
 *  no "|" and no control characters. Returns an error message or null. */
export function merchantNameError(name: string): string | null {
  const bytes = new TextEncoder().encode(name).length;
  if (bytes < 1 || bytes > MAX_MERCHANT_NAME_BYTES) return 'Shop name must be 1–64 bytes.';
  if (name.includes('|') || [...name].some((c) => c < ' ' || c === '\x7f')) {
    return 'Shop name must not contain | or control characters.';
  }
  return null;
}

/** Merchant registration data: the exact string the merchant passes to
 *  signArbitrary (before the wallet's prefix). */
export function buildMerchantRegistrationData(name: string, payout: string): string {
  const err = merchantNameError(name);
  if (err) throw new Error(err);
  if (!ADDRESS_RE.test(payout)) throw new Error('Payout must be a lowercase 0x address.');
  return [MERCHANT_REGISTRATION_VERSION, name, payout.toLowerCase()].join('|');
}

/** Merchant registration data as the signed (prefixed) string. */
export function merchantRegistrationSignedMessage(name: string, payout: string): string {
  return SIGN_ARBITRARY_PREFIX + buildMerchantRegistrationData(name, payout);
}

/** Fixed key order for the canonical JSON the contract parses. */
const CANONICAL_BODY_KEYS = [
  'version', 'chainId', 'contract', 'merchant', 'payee', 'amount',
  'denom', 'orderId', 'orderIdHash', 'expiryBlock', 'nonce',
] as const;

/** Canonical JSON invoice bytes (fixed key order, no whitespace). */
export function encodeCanonicalInvoiceBody(body: CanonicalInvoiceBody): string {
  const ordered: Record<string, unknown> = {};
  for (const k of CANONICAL_BODY_KEYS) ordered[k] = body[k];
  return JSON.stringify(ordered);
}

/** Legacy display body for a canonical body (InvoiceReceipt etc.). */
export function toLegacyBody(body: CanonicalInvoiceBody): InvoiceBody {
  return {
    merchant: body.merchant,
    payee: body.payee,
    amountWei: body.amount,
    denom: 'uqor',
    orderIdHash: body.orderIdHash.slice(2),
    expiryBlock: body.expiryBlock,
    nonce: Number(body.nonce),
  };
}

/* ------------------------------------------------------------------ */
/* QR payload (packages/shared/src/qr.ts): { v, id, url, digest, body }.
 * The QR/link carries the body + digest + short URL — never the raw
 * signature. The payer recomputes the digest from the body and compares
 * it with the QR's digest BEFORE paying; a mismatch means the link was
 * tampered with and the page refuses to pay.                          */
/* ------------------------------------------------------------------ */
export interface QrPayload {
  v: 1;
  id: string;
  url: string;
  digest: string;
  body: CanonicalInvoiceBody;
}
export const QR_V40_L_CAPACITY_BYTES = 2953;

export function buildQrPayload(args: { id: string; url: string; digest: string; body: CanonicalInvoiceBody }): QrPayload {
  return { v: 1, id: args.id, url: args.url, digest: args.digest, body: args.body };
}
export function encodeQrPayload(payload: QrPayload): string {
  const s = JSON.stringify(payload);
  if (new TextEncoder().encode(s).length > QR_V40_L_CAPACITY_BYTES) {
    throw new Error(`QR payload too large: ${new TextEncoder().encode(s).length} bytes > ${QR_V40_L_CAPACITY_BYTES} (QR v40/L)`);
  }
  return s;
}
export function decodeQrPayload(s: string): QrPayload {
  const parsed: unknown = JSON.parse(s);
  if (
    typeof parsed !== 'object' || parsed === null ||
    (parsed as QrPayload).v !== 1 ||
    typeof (parsed as QrPayload).id !== 'string' ||
    typeof (parsed as QrPayload).url !== 'string' ||
    typeof (parsed as QrPayload).digest !== 'string' ||
    typeof (parsed as QrPayload).body !== 'object'
  ) throw new Error('invalid Tillmark QR payload');
  const payload = parsed as QrPayload;
  payload.body = CanonicalInvoiceBodySchema.parse(payload.body);
  return payload;
}

/** Recompute the digest from the received body and compare with the QR.
 *  Returns { ok: true } only when the digest AND the short id both match
 *  the body — any rewrite of payee, amount, orderId or expiry fails here,
 *  before any wallet call. */
export function verifyQrPayload(payload: QrPayload): { ok: true } | { ok: false; reason: string } {
  const digest = canonicalInvoiceDigest(payload.body);
  if (digest.toLowerCase() !== payload.digest.toLowerCase()) {
    return { ok: false, reason: `digest mismatch: QR says ${payload.digest} but the received body digests to ${digest} — the link was altered after signing` };
  }
  if (payload.id !== digest.slice(2, 18)) {
    return { ok: false, reason: `id mismatch: QR id ${payload.id} is not the digest prefix ${digest.slice(2, 18)}` };
  }
  if (payload.body.orderIdHash.toLowerCase() !== canonicalOrderIdHash(payload.body.orderId)) {
    return { ok: false, reason: 'orderId hash mismatch: keccak256(orderId) does not equal the signed orderIdHash' };
  }
  return { ok: true };
}

export function base64urlEncode(text: string): string {
  return btoa(unescape(encodeURIComponent(text))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function base64urlDecode(s: string): string {
  return decodeURIComponent(escape(atob(s.replaceAll('-', '+').replaceAll('_', '/'))));
}
/** Pay link carrying a QrPayload: /pay/<base64url(QrPayload JSON)>. */
export function encodePayLink(payload: QrPayload, origin = location.origin): string {
  return `${origin}/pay/${base64urlEncode(encodeQrPayload(payload))}`;
}
export function decodePayLink(id: string): QrPayload {
  return decodeQrPayload(base64urlDecode(id));
}

/* ------------------------------------------------------------------ */
/* Demo invoice — canonical, signed by the live test merchant (the    */
/* fixture signature is public by design and bound to this one demo   */
/* invoice only). The demo merchant is registered + PoP-proven on     */
/* chain, so a demo pay really pays and a swapped-payee demo pay      */
/* really reverts with BadMerchantSignature.                          */
/*                                                                    */
/* The fixture was regenerated for the v2 contract (commit e9533d6):  */
/* it is signed over the prefixed signed bytes the v2 source hashes,  */
/* and Checkout.verify() returns valid=true against the deployed v2   */
/* contract. The old "will NOT verify until re-generated" note was    */
/* removed 29 Nov 2026 — do not re-add it. If the contract or the     */
/* signed-byte format ever changes, regenerate the fixture with the   */
/* merchant key instead of editing it by hand; see                    */
/* docs/REDEPLOY_AND_RELAYER.md.                                      */
/* ------------------------------------------------------------------ */
export const DEMO_CANONICAL: CanonicalInvoiceBody = {
  version: 'tillmark-invoice-v1',
  chainId: CHAIN_ID,
  contract: (fixture.contract as string).toLowerCase(),
  merchant: (fixture.merchant as string).toLowerCase(),
  payee: (fixture.payee as string).toLowerCase(),
  amount: fixture.amount,
  denom: 'uqor',
  orderId: fixture.orderId,
  orderIdHash: (fixture.orderIdHash as string).toLowerCase(),
  expiryBlock: fixture.expiryBlock,
  nonce: String(fixture.nonce),
};
/** Legacy-shaped view of the demo, for Dashboard / receipt display. */
export const DEMO_INVOICE: InvoiceBody = toLegacyBody(DEMO_CANONICAL);
export const DEMO_MESSAGE = fixture.message;
export const DEMO_DIGEST = fixture.digest;
export const DEMO_SIGNATURE_HEX = fixture.signatureHex;
export const DEMO_PUBLIC_KEY_HEX = fixture.publicKeyHex;

/** demo-004 — the previous hero fixture, paid live 30 Nov 2026
 *  (tx 0x2c42bb7d…, block 11010821, Paid event, gasUsed 617,126).
 *  It is history now. demo-005 followed it and was paid live 1 Dec 2026
 *  (tx 0xff3a3957…, block 11108747, Paid event, gasUsed 616,454);
 *  the hero fixture is now demo-006. The verifier
 *  (/check) recognises demo-004's digest and its payment tx and reads
 *  paid() live for its digest, and /check lists its receipt.
 *  Digest verified live against the v2 contract 30 Nov 2026:
 *  paid(0xfe6da572…) = true, paid(demo-005 digest) = true,
 *  paid(demo-006 digest) = false. */
export const DEMO_004_DIGEST = '0xfe6da5727fd7258a14f316818b28a05a84cda1c0da04b27d0aee8c72f44ab138';
export const DEMO_004_TX = '0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d';
export const DEMO_004_BLOCK = 11010821;

/** demo-005 — the previous hero fixture, paid live 1 Dec 2026
 *  (tx 0xff3a3957…, block 11108747, Paid event, gasUsed 616,454,
 *  payer 0x62730609…). It is history now; the hero fixture is
 *  demo-006. The verifier (/check) recognises demo-005's digest and
 *  its payment tx and reads paid() live for its digest, and /check
 *  lists its receipt. It was paid by the funding executor's
 *  MetaMask-import proof run — the pay that proved an imported
 *  MetaMask-origin account can send EVM txs via QoreX.
 *  Digest verified live against the v2 contract 1 Dec 2026:
 *  paid(0x4688a70d…) = true; receipt status 1, 1 Paid log. */
export const DEMO_005_DIGEST = '0x4688a70dfed64bc84fa290f6b567983152651d1881d4429dc0780646d0ee5781';
export const DEMO_005_TX = '0xff3a3957638fc51ba9febaa339a1dbac2c1c0bbbb83f8eeb4fa10c3455c95903';
export const DEMO_005_BLOCK = 11108747;

/** demo-003 — the hero fixture before demo-004, paid live via QoreX
 *  29 Nov 2026 (tx 0x2df33274…, block 10988242, Paid event,
 *  gasUsed 616,658). The verifier (/check) recognises demo-003's
 *  digest and its payment tx and reads paid() live for its digest
 *  (T-3), and /check lists its receipt (T-2).
 *  Digest verified live against the v2 contract 30 Nov 2026:
 *  paid(0x8096087d…) = true. */
export const DEMO_003_DIGEST = '0x8096087d0785eadcbe7ca32e7687b3186e4c6795d40e9240a811f0b5403ce6f6';
export const DEMO_003_TX = '0x2df332747fc085665c61259ea2e9da9aebef040c232972aeeb24d72f1d5b7af9';
export const DEMO_003_BLOCK = 10988242;
export function demoSignatureBytes(): Uint8Array {
  return hexToBytes(DEMO_SIGNATURE_HEX);
}

/* ---------- minimal JSON-RPC (CORS-ok EVM endpoint, no REST needed) ---------- */
/** Exported for the in-browser payer wallet, which signs and broadcasts its
 *  own plain EVM transactions through this same endpoint. */
export async function rpc(method: string, params: unknown[]): Promise<unknown> {
  // A hung RPC must become a visible error, never an infinite "loading…".
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`RPC ${res.status}`);
    const json = (await res.json()) as { result?: unknown; error?: { message: string; data?: string } };
    if (json.error) {
      const err = new Error(json.error.message) as Error & { data?: string };
      err.data = json.error.data;
      throw err;
    }
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}
export async function fetchChainId(): Promise<number> {
  const r = (await rpc('eth_chainId', [])) as string;
  return parseInt(r, 16);
}
export async function fetchBlockNumber(): Promise<number> {
  const r = (await rpc('eth_blockNumber', [])) as string;
  return parseInt(r, 16);
}
/** Live native balance (wei) of an address, or null when the RPC does not answer. */
export async function fetchBalance(address: string): Promise<bigint | null> {
  try {
    const r = (await rpc('eth_getBalance', [address, 'latest'])) as string;
    return BigInt(r);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* pqcKeyStatus — REAL read of the 0x…0a02 precompile.                 */
/* pqcKeyStatus(address) -> (bool registered, uint8 algorithmId,      */
/* bytes pubkey, bool possessionProven). The contract requires the     */
/* return to be at least 160 bytes (a 4-tuple encoding); anything     */
/* shorter means the precompile is not active.                        */
/* ------------------------------------------------------------------ */
export const PQC_KEY_STATUS_SELECTOR = '0x850dfe51';
export const PAID_EVENT_TOPIC0 = '0x37db9851b6c9a32f8ddcf4734e6526de7c85268ef735f7883ea70dc8a39c9c85';
export const PAY_SELECTOR = '0x52fb49ce';
export const PAID_SELECTOR = '0xadd89bb2';
export const REVERT_SELECTOR = '0x08c379a0';
/** Computed from the function/error signatures (js-sha3 keccak256): the
 *  contract's verify(bytes,bytes) and merchants(address) views, and the
 *  BadMerchantSignature custom error pay()/registerMerchant revert with. */
export const VERIFY_SELECTOR = `0x${keccak256('verify(bytes,bytes)').slice(0, 8)}`;
export const MERCHANTS_SELECTOR = `0x${keccak256('merchants(address)').slice(0, 8)}`;
export const BAD_MERCHANT_SIGNATURE_SELECTOR = keccak256('BadMerchantSignature()').slice(0, 8);

export interface KeyStatus {
  raw: string | null;
  registered: boolean;
  algorithmId: number | null;
  pubkeyBytes: number | null;
  possessionProven: boolean | null;
  /** False once the chain has answered (or failed); true only while loading. */
  pending: boolean;
  error?: string;
}

/** Decode a pqcKeyStatus eth_call return. Throws on a short/invalid blob. */
export function decodeKeyStatus(raw: string): Omit<KeyStatus, 'raw' | 'pending'> {
  const bytes = hexToBytes(raw);
  if (bytes.length < 160) throw new Error(`pqcKeyStatus return too short: ${bytes.length} bytes (need >= 160)`);
  const word = (i: number): bigint => {
    let v = 0n;
    for (let j = 0; j < 32; j++) v = (v << 8n) | BigInt(bytes[i * 32 + j]);
    return v;
  };
  const registered = word(0) !== 0n;
  const algorithmId = Number(word(1) & 0xffn);
  const offset = Number(word(2));
  const possessionProven = word(3) !== 0n;
  if (offset + 32 > bytes.length) throw new Error('pqcKeyStatus return has a bad bytes offset');
  const len = Number(word(offset / 32));
  if (offset + 32 + len > bytes.length) throw new Error('pqcKeyStatus return has a bad bytes length');
  return { registered, algorithmId, pubkeyBytes: len, possessionProven };
}

export async function fetchKeyStatus(merchant: string): Promise<KeyStatus> {
  const data = `${PQC_KEY_STATUS_SELECTOR}${'00'.repeat(12)}${merchant.slice(2).toLowerCase()}`;
  try {
    const raw = (await rpc('eth_call', [{ to: PQC_KEY_STATUS, data }, 'latest'])) as string;
    if (!raw || raw === '0x') {
      return { raw, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: false, error: 'pqcKeyStatus precompile returned no data (not active?)' };
    }
    const decoded = decodeKeyStatus(raw);
    return { raw, ...decoded, pending: false };
  } catch (e) {
    return { raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/* ------------------------------------------------------------------ */
/* Checkout.verify(bytes,bytes) — the live "signature verified on     */
/* chain" check (eth_call, no gas). Ships with the redeploy: the       */
/* currently deployed contract has no verify(), so an eth_call to it   */
/* reverts and fetchInvoiceVerification reports 'unavailable' instead  */
/* of claiming anything. verify() is signature-only — it does NOT      */
/* check expiry, paid, value, chain or contract; pay() still does.    */
/* ------------------------------------------------------------------ */

export interface InvoiceVerification {
  state: 'verified' | 'invalid' | 'unavailable';
  merchant: string | null;
  registered: boolean | null;
  possessionProven: boolean | null;
  valid: boolean | null;
  invoiceHash: string | null;
  /** Human note when state is 'unavailable' (RPC down, or the deployed
   *  contract predates verify()). */
  note?: string;
}

/** verify(bytes invoice, bytes signature) calldata, 0x hex. */
export function buildVerifyCalldata(invoiceJson: string, signatureHex: string): string {
  const invoice = new TextEncoder().encode(invoiceJson);
  const sig = hexToBytes(signatureHex);
  const headSize = 64;
  const invoiceSize = 32 + Math.ceil(invoice.length / 32) * 32;
  const sigOffset = headSize + invoiceSize;
  return `0x${VERIFY_SELECTOR.slice(2)}${abiWord(64n)}${abiWord(BigInt(sigOffset))}${abiBytes(invoice)}${abiBytes(sig)}`;
}

/** Decode a verify() eth_call return: (address, bool, bool, bool, bytes32). */
export function decodeVerifyResult(raw: string): Omit<InvoiceVerification, 'state'> {
  const bytes = hexToBytes(raw);
  if (bytes.length < 160) throw new Error(`verify() return too short: ${bytes.length} bytes (need >= 160)`);
  const word = (i: number): bigint => {
    let v = 0n;
    for (let j = 0; j < 32; j++) v = (v << 8n) | BigInt(bytes[i * 32 + j]);
    return v;
  };
  const merchant = `0x${word(0).toString(16).padStart(64, '0').slice(-40)}`;
  const invoiceHash = `0x${word(4).toString(16).padStart(64, '0')}`;
  return {
    merchant,
    registered: word(1) !== 0n,
    possessionProven: word(2) !== 0n,
    valid: word(3) !== 0n,
    invoiceHash,
  };
}

/** Live verify() eth_call. Never throws: failures are 'unavailable'. */
export async function fetchInvoiceVerification(
  invoiceJson: string,
  signatureHex: string,
): Promise<InvoiceVerification> {
  try {
    const data = buildVerifyCalldata(invoiceJson, signatureHex);
    const raw = (await rpc('eth_call', [{ to: CONTRACT_ADDRESS, data }, 'latest'])) as string;
    if (!raw || raw === '0x') {
      return { state: 'unavailable', merchant: null, registered: null, possessionProven: null, valid: null, invoiceHash: null, note: 'verify() returned no data' };
    }
    const decoded = decodeVerifyResult(raw);
    return { state: decoded.valid ? 'verified' : 'invalid', ...decoded };
  } catch (e) {
    return {
      state: 'unavailable',
      merchant: null,
      registered: null,
      possessionProven: null,
      valid: null,
      invoiceHash: null,
      note: 'on-chain verification is unavailable on the deployed contract — verify() ships with the redeploy (see docs/REDEPLOY_AND_RELAYER.md)',
    };
  }
}

/* ------------------------------------------------------------------ */
/* Merchant registry read: merchants(address) -> (name, payout,        */
/* registeredAt). Naming only — pay() does not require registry        */
/* membership, so an unregistered merchant is 'not-registered', never  */
/* a payment blocker.                                                  */
/* ------------------------------------------------------------------ */

export interface MerchantRecord {
  state: 'found' | 'not-registered' | 'unavailable';
  name: string | null;
  payout: string | null;
  registeredAt: number | null;
  note?: string;
}

/** Decode a merchants(address) eth_call return. */
export function decodeMerchantRecord(raw: string): Omit<MerchantRecord, 'state'> {
  const bytes = hexToBytes(raw);
  if (bytes.length < 96) throw new Error(`merchants() return too short: ${bytes.length} bytes (need >= 96)`);
  const word = (i: number): bigint => {
    let v = 0n;
    for (let j = 0; j < 32; j++) v = (v << 8n) | BigInt(bytes[i * 32 + j]);
    return v;
  };
  const offset = Number(word(0));
  const payout = `0x${word(1).toString(16).padStart(64, '0').slice(-40)}`;
  const registeredAt = Number(word(2));
  if (offset + 32 > bytes.length) throw new Error('merchants() return has a bad string offset');
  const len = Number(word(offset / 32));
  if (offset + 32 + len > bytes.length) throw new Error('merchants() return has a bad string length');
  const name = new TextDecoder().decode(bytes.slice(offset + 32, offset + 32 + len));
  return { name, payout, registeredAt };
}

/** Live merchants() eth_call. Never throws: failures are 'unavailable'. */
export async function fetchMerchantRecord(merchant: string): Promise<MerchantRecord> {
  try {
    const data = `${MERCHANTS_SELECTOR}${'00'.repeat(12)}${merchant.slice(2).toLowerCase()}`;
    const raw = (await rpc('eth_call', [{ to: CONTRACT_ADDRESS, data }, 'latest'])) as string;
    if (!raw || raw === '0x') {
      return { state: 'unavailable', name: null, payout: null, registeredAt: null, note: 'merchants() returned no data' };
    }
    const decoded = decodeMerchantRecord(raw);
    const isZeroPayout = decoded.payout === '0x0000000000000000000000000000000000000000';
    if (!decoded.name && isZeroPayout) {
      return { state: 'not-registered', name: null, payout: null, registeredAt: null };
    }
    return { state: 'found', ...decoded };
  } catch {
    return {
      state: 'unavailable',
      name: null,
      payout: null,
      registeredAt: null,
      note: 'merchant registry read failed — the deployed contract predates the registry (it ships with the redeploy)',
    };
  }
}

/* ------------------------------------------------------------------ */
/* Invoice envelopes (server GET /i/<id>): { id, body, signature,    */
/* message, digest, createdAt }. The signature field is `signature` — */
/* the old client read `signatureHex` and so never found one.         */
/* ------------------------------------------------------------------ */
export interface InvoiceEnvelope {
  id: string;
  body: CanonicalInvoiceBody;
  signature: string;
  message: string;
  /** The exact bytes signed: signArbitrary prefix + canonical message. */
  signedMessage?: string;
  digest: string;
  createdAt: string;
}

export async function fetchInvoiceEnvelope(url: string): Promise<InvoiceEnvelope | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<InvoiceEnvelope> & { signatureHex?: string };
    if (!json.body || typeof json.digest !== 'string') return null;
    const signature = json.signature ?? json.signatureHex ?? null;
    if (!signature) return null;
    const body = CanonicalInvoiceBodySchema.parse(json.body);
    // The served body must digest to the served digest — otherwise the
    // server (or the link) is serving a different invoice than signed.
    if (canonicalInvoiceDigest(body).toLowerCase() !== json.digest.toLowerCase()) return null;
    return { id: json.id ?? '', body, signature, message: json.message ?? buildCanonicalMessage(body), signedMessage: json.signedMessage ?? undefined, digest: json.digest, createdAt: json.createdAt ?? '' };
  } catch {
    return null;
  }
}

/** Fetch a signature for an invoice id from the invoice server. The demo
 *  id resolves locally from the fixture; a 16-hex short id is fetched as
 *  /i/<id> under apiBase() (D9: the production server by default). */
export async function fetchSignature(id: string): Promise<string | null> {
  if (id === 'demo' || id === encodeInvoiceId(DEMO_INVOICE)) return DEMO_SIGNATURE_HEX;
  const base = apiBase();
  try {
    const res = await fetch(`${base}/i/${encodeURIComponent(id)}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { signature?: string; signatureHex?: string };
    return json.signature ?? json.signatureHex ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Real pay: build pay(bytes,bytes) calldata, preflight with eth_call */
/* (to learn the true revert reason without spending gas), then        */
/* broadcast with the payer's wallet and wait for the receipt. The    */
/* result always carries the REAL tx hash and the REAL on-chain       */
/* outcome — never a locally simulated "paid" / "refused".            */
/* ------------------------------------------------------------------ */
function abiWord(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}
function abiBytes(data: Uint8Array): string {
  const hex = [...data].map((b) => b.toString(16).padStart(2, '0')).join('');
  const padded = hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
  return `${abiWord(BigInt(data.length))}${padded}`;
}
/** pay(bytes invoice, bytes signature) calldata, 0x hex. */
export function buildPayCalldata(invoiceJson: string, signatureHex: string): string {
  const invoice = new TextEncoder().encode(invoiceJson);
  const sig = hexToBytes(signatureHex);
  const headSize = 64;
  const invoiceSize = 32 + Math.ceil(invoice.length / 32) * 32;
  const sigOffset = headSize + invoiceSize;
  return `0x${PAY_SELECTOR.slice(2)}${abiWord(64n)}${abiWord(BigInt(sigOffset))}${abiBytes(invoice)}${abiBytes(sig)}`;
}

/** Decode an Error(string) revert blob (0x08c379a0…) to its reason. */
export function decodeRevertReason(data: string): string | null {
  try {
    // Custom error: BadMerchantSignature() — 4-byte selector, no args.
    // pay()/registerMerchant revert with this when the ML-DSA-87 signature
    // does not verify over the prefixed signed bytes (swapped payee,
    // amount, order id, or a raw-message signature).
    if (data.toLowerCase().startsWith(`0x${BAD_MERCHANT_SIGNATURE_SELECTOR}`)) {
      return 'BadMerchantSignature: invoice signature does not match';
    }
    if (!data.startsWith(REVERT_SELECTOR)) return null;
    const bytes = hexToBytes(data);
    if (bytes.length < 4 + 32 + 32) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const len = Number(view.getBigUint64(4 + 32 + 24, false));
    if (4 + 64 + len > bytes.length) return null;
    return new TextDecoder().decode(bytes.slice(4 + 64, 4 + 64 + len));
  } catch {
    return null;
  }
}

/** Pull a revert reason out of an eth_call / wallet error, if it has one. */
export function extractRevertReason(e: unknown): string | null {
  if (!e || typeof e !== 'object') return null;
  const err = e as { data?: unknown; message?: string; reason?: string };
  if (typeof err.data === 'string') {
    const r = decodeRevertReason(err.data);
    if (r) return r;
  }
  const msg = err.message ?? '';
  if (/BadMerchantSignature/.test(msg)) return 'BadMerchantSignature: invoice signature does not match';
  const m = msg.match(/reverted with reason string '([^']+)'/) ?? msg.match(/execution reverted: (.+?)(?:["'\n]|$)/);
  if (m) return m[1];
  if (typeof err.reason === 'string' && err.reason) return err.reason;
  return null;
}

export interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}
/**
 * Legacy direct read of `window.ethereum`. Kept for compatibility only:
 * QoreX NEVER sets `window.ethereum`, so new code must resolve the provider
 * through `discoverWalletProvider()` in `./wallet` (EIP-6963 QoreX first,
 * then `window.qorex.evm`, then `window.ethereum`).
 */
export function getEthereum(): EthereumProvider | null {
  const eth = (window as unknown as { ethereum?: EthereumProvider }).ethereum;
  return eth ?? null;
}

/** eth_call preflight for a pay: { ok } or { ok: false, reason }. A network
 *  failure is { ok: null } — unknown, not a refusal. */
export async function preflightPay(args: { from: string; data: string; valueWei: bigint }): Promise<{ ok: true } | { ok: false; reason: string } | { ok: null; error: string }> {
  try {
    await rpc('eth_call', [{ from: args.from, to: CONTRACT_ADDRESS, data: args.data, value: `0x${args.valueWei.toString(16)}` }, 'latest']);
    return { ok: true };
  } catch (e) {
    const reason = extractRevertReason(e);
    if (reason) return { ok: false, reason };
    const msg = e instanceof Error ? e.message : String(e);
    if (/revert/i.test(msg)) return { ok: false, reason: msg.slice(0, 300) };
    return { ok: null, error: msg };
  }
}

/** Read paid(bytes32) from the checkout contract. */
export async function fetchPaidOnChain(digest: string): Promise<boolean | null> {
  try {
    const data = `${PAID_SELECTOR}${digest.slice(2).padStart(64, '0')}`;
    const raw = (await rpc('eth_call', [{ to: CONTRACT_ADDRESS, data }, 'latest'])) as string;
    if (!raw || raw === '0x') return null;
    return BigInt(raw) !== 0n;
  } catch {
    return null;
  }
}

export interface PayBroadcastResult {
  hash: string;
  status: 1 | 0 | null;
  blockNumber: number | null;
  revertReason: string | null;
  paidEvent: boolean;
}

/**
 * Broadcast a real pay() to TillmarkCheckout and wait for its receipt.
 * `broadcastEvenIfReverting` is for the DEMO-malware case: the caller has
 * already warned the user the tx WILL revert, and wants the real failing
 * tx hash as proof. For a genuine pay, a preflight revert refuses locally
 * (no gas burned) instead of broadcasting.
 */
export async function broadcastPay(args: {
  invoiceJson: string;
  signatureHex: string;
  valueWei: bigint;
  digest: string;
  broadcastEvenIfReverting?: boolean;
  /** The wallet provider the user connected with (from `useWallet()`).
   *  When omitted, the provider is resolved fresh: EIP-6963 QoreX first,
   *  then `window.qorex.evm`, then `window.ethereum`. Never `window.ethereum`
   *  directly — QoreX never sets it, so that read misses QoreX entirely. */
  provider?: EthereumProvider;
  /** True when `provider` is QoreX. With QoreX the site must not attempt a
   *  network switch (QoreX answers 4100); the user switches in QoreX itself. */
  isQoreX?: boolean;
  /** Called with the tx hash the moment the wallet broadcasts, before the
   *  receipt arrives. N-5 (29 Nov 2026): the pay page used to show the
   *  hash only after the receipt (up to 3 min of polling), so a broadcast
   *  whose receipt was slow looked like nothing had happened. The hash
   *  is the proof of broadcast; the receipt only adds its outcome. */
  onHash?: (hash: string) => void;
}): Promise<PayBroadcastResult> {
  let eth: EthereumProvider;
  let isQoreX = args.isQoreX ?? false;
  // Dynamic import: wallet.ts imports chain.ts for its constants, so a
  // static import back would be a cycle.
  const walletLib = await import('./wallet');
  if (args.provider) {
    eth = args.provider;
  } else {
    const wallet = await walletLib.discoverWalletProvider();
    if (!wallet) throw new Error('No EVM wallet found in this browser. Install a wallet to send the on-chain payment.');
    eth = wallet.provider;
    isQoreX = wallet.isQoreX;
  }
  const chain = await walletLib.ensureDianaChain(eth, isQoreX);
  if (!chain.ok) throw new Error(chain.message);
  const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
  const from = accounts[0];
  if (!from) throw new Error('No wallet account available.');

  const data = buildPayCalldata(args.invoiceJson, args.signatureHex);
  const preflight = await preflightPay({ from, data, valueWei: args.valueWei });
  if (preflight.ok === false && !args.broadcastEvenIfReverting) {
    throw Object.assign(new Error(`Refused — ${preflight.reason}`), { revertReason: preflight.reason });
  }
  const predictedReason = preflight.ok === false ? preflight.reason : null;

  let gasLimit = BigInt(PAY_GAS_LIMIT_FALLBACK);
  try {
    const est = (await eth.request({
      method: 'eth_estimateGas',
      params: [{ from, to: CONTRACT_ADDRESS, data, value: `0x${args.valueWei.toString(16)}` }],
    })) as string;
    gasLimit = (BigInt(est) * 110n) / 100n;
  } catch {
    // Estimation fails exactly when the call would revert (tampered demo):
    // keep the fallback limit so the revert lands on chain.
  }

  let hash: string;
  try {
    hash = (await eth.request({
      method: 'eth_sendTransaction',
      params: [{
        from,
        to: CONTRACT_ADDRESS,
        data,
        value: `0x${args.valueWei.toString(16)}`,
        gas: `0x${gasLimit.toString(16)}`,
      }],
    })) as string;
  } catch (e) {
    // QoreX answers 4100 when the account is a coin-118 account that cannot
    // send on the EVM lane (only coin-60 / MetaMask-imported accounts can);
    // 4001 is the user refusing in the wallet.
    const err = e as { code?: number };
    if (err.code === 4100) throw new Error(walletLib.QOREX_COIN60_ERROR);
    if (err.code === 4001) throw new Error(walletLib.PAY_CLOSED_MESSAGE);
    throw e;
  }

  // The hash exists now, even though the receipt does not yet: report it
  // immediately so the page can show the broadcast (N-5).
  args.onHash?.(hash);

  // Wait for the receipt on the public RPC (CORS-ok).
  const deadline = Date.now() + 180_000;
  for (;;) {
    const receipt = (await rpc('eth_getTransactionReceipt', [hash])) as {
      status?: string;
      blockNumber?: string;
      logs?: { topics?: string[] }[];
    } | null;
    if (receipt) {
      const status = receipt.status === '0x1' ? 1 : receipt.status === '0x0' ? 0 : null;
      const paidEvent = (receipt.logs ?? []).some(
        (l) => l.topics && l.topics[0]?.toLowerCase() === PAID_EVENT_TOPIC0 && l.topics[1]?.toLowerCase() === args.digest.toLowerCase(),
      );
      return {
        hash,
        status,
        blockNumber: receipt.blockNumber ? parseInt(receipt.blockNumber, 16) : null,
        revertReason: status === 0 ? (predictedReason ?? 'transaction reverted on chain (no reason returned)') : null,
        paidEvent,
      };
    }
    if (Date.now() > deadline) {
      return { hash, status: null, blockNumber: null, revertReason: null, paidEvent: false };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export type Stats = { paid: number; refusals: number; invoices: number; capturedAt: string; source: string };
export async function fetchSnapshot(): Promise<Stats> {
  const res = await fetch('/snapshot.json');
  return (await res.json()) as Stats;
}
