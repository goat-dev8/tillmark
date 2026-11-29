#!/usr/bin/env node
/**
 * Tillmark Paid-event indexer.
 *
 * Polls eth_getLogs for Paid events from the TillmarkCheckout contract in
 * 5000-block ranges and serves the paid-invoice list:
 *
 *   GET /api/paid                  [{ invoiceHash, merchant, payer, amount, txHash, blockNumber, logIndex }]
 *   GET /api/paid/<invoiceHash>   one record, or 404
 *   GET /health                    { ok, checkoutAddress, lastScannedBlock, paidCount, … }
 *
 * The "Paid" count on the frontend comes from this chain read — never a
 * typed number. Everything is EVM-only: eth_getLogs misses cross-VM calls.
 *
 * Env: PORT (default 4100), CHECKOUT_ADDRESS (0x…, required to index;
 *   without it the service runs but reports waitingForContract),
 *   START_BLOCK (default: current head at first start),
 *   EVM_RPC_URL (default https://evm-testnet.qore.host),
 *   POLL_INTERVAL_MS (default 15000), TILLMARK_DATA_DIR (default ./data).
 *
 * Testnet only (qorechain-diana, EVM chain id 9800). Testnet QOR is not money.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { CHAIN_ID } from "@tillmark/shared";
import { getBlockNumber, scanToHead, type PollerState } from "./poller.js";

const PORT = Number.parseInt(process.env.PORT ?? "4100", 10);
const CHECKOUT_ADDRESS = (process.env.CHECKOUT_ADDRESS ?? "").toLowerCase();
const RPC_URL = process.env.EVM_RPC_URL ?? "https://evm-testnet.qore.host";
const POLL_INTERVAL_MS = Number.parseInt(process.env.POLL_INTERVAL_MS ?? "15000", 10);
const DATA_DIR = process.env.TILLMARK_DATA_DIR ?? join(process.cwd(), "data");

mkdirSync(DATA_DIR, { recursive: true });
const stateFile = join(DATA_DIR, "indexer-state.json");

function loadState(): PollerState {
  if (existsSync(stateFile)) {
    try {
      return JSON.parse(readFileSync(stateFile, "utf8")) as PollerState;
    } catch {
      // fall through to fresh state
    }
  }
  return { lastScannedBlock: -1, paid: {} };
}

const state = loadState();
let lastError: string | null = null;
let lastScanAt: string | null = null;

function persist(): void {
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n");
}

async function pollOnce(): Promise<void> {
  if (!CHECKOUT_ADDRESS) return;
  try {
    const head = await getBlockNumber(RPC_URL);
    if (state.lastScannedBlock < 0) {
      // First start with no START_BLOCK: begin at the head (no history to
      // replay before the indexer existed).
      const start = process.env.START_BLOCK ? Number.parseInt(process.env.START_BLOCK, 10) : head;
      state.lastScannedBlock = start - 1;
    }
    const found = await scanToHead({ rpcUrl: RPC_URL, checkoutAddress: CHECKOUT_ADDRESS, state, headBlock: head });
    lastScanAt = new Date().toISOString();
    lastError = null;
    if (found > 0) console.log(`indexer: found ${found} new Paid event(s), head ${head}`);
    persist();
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    console.error(`indexer: poll failed: ${lastError}`);
  }
}

const server = createServer((req, res) => {
  const send = (status: number, obj: unknown) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
  };
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  if (req.method === "GET" && url.pathname === "/health") {
    send(200, {
      ok: true,
      service: "tillmark-paid-indexer",
      network: "qorechain-diana",
      chainId: CHAIN_ID,
      checkoutAddress: CHECKOUT_ADDRESS || null,
      waitingForContract: !CHECKOUT_ADDRESS,
      lastScannedBlock: state.lastScannedBlock,
      paidCount: Object.keys(state.paid).length,
      lastScanAt,
      lastError,
      testnetNote: "Testnet only. Testnet QOR is not money.",
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/paid") {
    const records = Object.values(state.paid).sort((a, b) => a.blockNumber - b.blockNumber);
    send(200, records);
    return;
  }
  const one = /^\/api\/paid\/(0x[0-9a-f]{64})$/.exec(url.pathname);
  if (req.method === "GET" && one) {
    const record = state.paid[one[1].toLowerCase()];
    if (!record) {
      send(404, { error: `no Paid event for invoice hash ${one[1]}` });
      return;
    }
    send(200, record);
    return;
  }
  send(404, { error: `not found: ${req.method} ${url.pathname}` });
});

server.listen(PORT, () => {
  console.log(`tillmark indexer listening on :${PORT}`);
  console.log(`checkout: ${CHECKOUT_ADDRESS || "(not set — waiting for contract deployment)"}; rpc: ${RPC_URL}`);
  void pollOnce();
  setInterval(() => void pollOnce(), POLL_INTERVAL_MS);
});
