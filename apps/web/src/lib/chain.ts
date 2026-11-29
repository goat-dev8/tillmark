import { z } from 'zod';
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
  '0x404d346148ca754257F6c24e673afA4bd32617B9';
export const CONTRACT_DEPLOYED =
  CONTRACT_ADDRESS !== '0x0000000000000000000000000000000000000000';
/** Live test merchant (PoP-proven ML-DSA-87 key, docs/DEPLOY.md). The demo
 *  fixture merchant is a separate demo-only keypair. */
export const LIVE_MERCHANT = '0x074af037910ae6cd708781df7efcd84d4ed1fd07';
export const PQC_VERIFY = '0x0000000000000000000000000000000000000a01';
export const PQC_KEY_STATUS = '0x0000000000000000000000000000000000000a02';
export const ML_DSA_87_SIG_BYTES = 4627;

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

/** Canonical message — plan spec, byte-exact. Addresses lowercase. */
export function buildInvoiceMessage(body: InvoiceBody, contract = CONTRACT_ADDRESS): string {
  return [
    'tillmark-invoice-v1',
    CHAIN_NAME,
    String(CHAIN_ID),
    contract.toLowerCase(),
    body.merchant.toLowerCase(),
    body.payee.toLowerCase(),
    body.amountWei,
    body.denom,
    body.orderIdHash,
    String(body.expiryBlock),
    String(body.nonce),
  ].join('|');
}

export function shortHash(h: string, n = 6): string {
  return h.length > 2 * n + 5 ? `${h.slice(0, 2 + n)}…${h.slice(-n)}` : h;
}
export function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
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

/** Demo merchant: the fixture key. Labelled DEMO everywhere it is used. */
export const DEMO_INVOICE: InvoiceBody = {
  merchant: fixture.merchant as `0x${string}`,
  payee: fixture.payee as `0x${string}`,
  amountWei: fixture.amountWei,
  denom: 'uqor',
  orderIdHash: fixture.orderIdHash,
  expiryBlock: fixture.expiryBlock,
  nonce: fixture.nonce,
};
export const DEMO_MESSAGE = fixture.message;
export const DEMO_SIGNATURE_HEX = fixture.signatureHex;
export const DEMO_PUBKEY_HEX = fixture.publicKeySpkiDerHex;
export function demoSignatureBytes(): Uint8Array {
  const bytes = new Uint8Array(DEMO_SIGNATURE_HEX.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(DEMO_SIGNATURE_HEX.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/* ---------- minimal JSON-RPC (CORS-ok EVM endpoint, no REST needed) ---------- */
async function rpc(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(json.error.message);
  return json.result;
}
export async function fetchChainId(): Promise<number> {
  const r = (await rpc('eth_chainId', [])) as string;
  return parseInt(r, 16);
}
export async function fetchBlockNumber(): Promise<number> {
  const r = (await rpc('eth_blockNumber', [])) as string;
  return parseInt(r, 16);
}
/** pqcKeyStatus(merchant) -> 4-tuple incl. possessionProven.
 *  NOT YET WIRED: the exact precompile calldata is pinned by Agent 1's
 *  CONTRACT_API.md when it lands. This function deliberately does NOT guess
 *  a selector — callers must show "key status pending contract API" until
 *  then, instead of displaying a fabricated value. */
export async function fetchKeyStatus(_merchant: string): Promise<{ raw: string | null; possessionProven: boolean | null; pending: true }> {
  return { raw: null, possessionProven: null, pending: true };
}

/** Fetch a signature for an invoice id from Agent 2's server; demo ids resolve locally. */
export async function fetchSignature(id: string): Promise<string | null> {
  if (id === encodeInvoiceId(DEMO_INVOICE)) return DEMO_SIGNATURE_HEX;
  const base = import.meta.env.VITE_API_BASE as string | undefined;
  if (!base) return null;
  try {
    const res = await fetch(`${base}/i/${encodeURIComponent(id)}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { signatureHex?: string };
    return json.signatureHex ?? null;
  } catch {
    return null;
  }
}

export type Stats = { paid: number; refusals: number; invoices: number; capturedAt: string; source: string };
export async function fetchSnapshot(): Promise<Stats> {
  const res = await fetch('/snapshot.json');
  return (await res.json()) as Stats;
}
