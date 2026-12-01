/**
 * Live reads for the /app dashboard — all through the same-origin
 * proxies (/api/qore-evm, /api/indexer; see vite.config.ts and
 * vercel.json), so the browser never fetches an external host directly.
 * Every function is nullable, never throwing: when a live read fails the
 * dashboard falls back to its recorded snapshot, honestly labelled.
 *
 * Verified live 30 Nov 2026 (~06:00 EET): Diana block ~11,011,700;
 * indexer /health lastScannedBlock 11011694, paidCount 5 (v2 only),
 * lastError null; demo-004 tx 0x2c42bb7d… block 11010821 status 1 with
 * the Paid event; paid(demo-004 digest) = true on chain; paid(demo-005
 * digest) = false; demo merchant key registered + PoP-proven
 * (pqcKeyStatus), but NOT in the v2 merchants() registry (registry
 * membership is optional for pay()).
 *
 * Update 1 Dec 2026: demo-005 was paid live (tx 0xff3a3957…, block
 * 11108747) — paid(demo-005 digest) = true now; the hero fixture is
 * demo-006, paid(demo-006 digest) = false (verified on chain at
 * generation, head 11109113; indexer paidCount 6 v2).
 */
import {
  CONTRACT_ADDRESS,
  DEMO_CANONICAL,
  DEMO_SIGNATURE_HEX,
  PAID_SELECTOR,
  buildVerifyCalldata,
  decodeVerifyResult,
  encodeCanonicalInvoiceBody,
  fetchSnapshot,
  type Stats,
} from './chain';

export const EVM_RPC_URL = '/api/qore-evm';
export const INDEXER_BASE = '/api/indexer';

export interface PaidRecord {
  invoiceHash: string;
  merchant: string;
  payer: string;
  /** Amount in wei, decimal string. */
  amount: string;
  txHash: string;
  blockNumber: number;
  logIndex: number;
}

export interface IndexerPaid {
  /** Oldest first. */
  records: PaidRecord[];
  lastScannedBlock: number;
  paidCount: number;
}

async function rpcViaProxy(method: string, params: unknown[]): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(EVM_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`proxy ${res.status}`);
    const json = (await res.json()) as { result?: unknown; error?: { message: string } };
    if (json.error) throw new Error(json.error.message ?? 'RPC error');
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

/** Live Diana block number, or null when the RPC does not answer. */
export async function fetchBlockNumberLive(): Promise<number | null> {
  try {
    const r = (await rpcViaProxy('eth_blockNumber', [])) as string;
    return parseInt(r, 16);
  } catch {
    return null;
  }
}

/** Live v2 paid list from the indexer, or null when it does not answer.
 *  The indexer watches the v2 contract only, so this is the v2 paid
 *  count — the recorded snapshot (9 paid) covers v1 + v2. */
export async function fetchIndexerPaid(): Promise<IndexerPaid | null> {
  try {
    const [paidRes, healthRes] = await Promise.all([
      fetch(`${INDEXER_BASE}/api/paid`),
      fetch(`${INDEXER_BASE}/health`),
    ]);
    if (!paidRes.ok) return null;
    const records = (await paidRes.json()) as PaidRecord[];
    let lastScannedBlock = 0;
    let paidCount = records.length;
    if (healthRes.ok) {
      const h = (await healthRes.json()) as { lastScannedBlock?: number; paidCount?: number };
      lastScannedBlock = h.lastScannedBlock ?? 0;
      paidCount = h.paidCount ?? records.length;
    }
    return {
      records: [...records].sort((a, b) => a.blockNumber - b.blockNumber),
      lastScannedBlock,
      paidCount,
    };
  } catch {
    return null;
  }
}

/**
 * Live Checkout.verify() for the demo invoice: true when the demo
 * signature verifies on chain, false when it does not, null when
 * verify() is unavailable (RPC down, or the deployed contract predates
 * verify()). The demo pay landing on chain already proves the
 * signature verifies; this is the read that shows it live.
 */
export async function fetchDemoVerified(): Promise<boolean | null> {
  try {
    const data = buildVerifyCalldata(encodeCanonicalInvoiceBody(DEMO_CANONICAL), DEMO_SIGNATURE_HEX);
    const raw = (await rpcViaProxy('eth_call', [{ to: CONTRACT_ADDRESS, data }, 'latest'])) as string;
    if (!raw || raw === '0x') return null;
    return decodeVerifyResult(raw).valid;
  } catch {
    return null;
  }
}

/** Live paid(bytes32) for a digest through the proxy, or null. */
export async function fetchPaidViaProxy(digest: string): Promise<boolean | null> {
  try {
    const data = `${PAID_SELECTOR}${digest.slice(2).padStart(64, '0')}`;
    const raw = (await rpcViaProxy('eth_call', [{ to: CONTRACT_ADDRESS, data }, 'latest'])) as string;
    if (!raw || raw === '0x') return null;
    return BigInt(raw) !== 0n;
  } catch {
    return null;
  }
}

export { fetchSnapshot, type Stats };

/** The recorded snapshot file carries more than Stats: the full paid-tx
 *  list the proof band falls back to when the indexer does not answer. */
export interface SnapshotData extends Stats {
  paid_txs?: string[];
  invoice_hashes?: string[];
}

/** Recorded snapshot, or null when even /snapshot.json does not answer. */
export async function fetchSnapshotData(): Promise<SnapshotData | null> {
  try {
    return (await fetchSnapshot()) as SnapshotData;
  } catch {
    return null;
  }
}
