#!/usr/bin/env node
/**
 * Tillmark invoice server.
 *
 * Read-only, no secrets, no custody, no payment processing server-side.
 * The signature bytes are public by design — anyone who can see the invoice
 * can see its signature; only the merchant's secret can make a new one.
 *
 *   POST /invoices                  { body, signature } -> { id, url, digest }
 *   GET  /i/<id>                    { id, body, signature, message, digest, createdAt }
 *   GET  /health                    { ok, invoices, chain, … }
 *   GET  /api/invoices/<id>/status { id, paid, source, txHash?, blockNumber?, … }
 *   /rest/*                         proxy to the Cosmos REST endpoint
 *                                   (api-testnet has no CORS in browsers;
 *                                   evm-testnet is CORS-ok, so only REST
 *                                   needs this proxy)
 *
 * Env: PORT (default 3000), PUBLIC_URL (default http://localhost:PORT),
 *   TILLMARK_DATA_DIR (default ./data), INDEXER_URL (default http://localhost:4100),
 *   CHECKOUT_ADDRESS (0x…, optional — enables the paid() eth_call fallback),
 *   EVM_RPC_URL (default https://evm-testnet.qore.host).
 *
 * Testnet only (qorechain-diana, EVM chain id 9800). Testnet QOR is not money.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { decodeFunctionResult, encodeFunctionData, toHex } from "viem";
import {
  buildInvoiceMessage,
  CHECKOUT_ABI,
  CHAIN_ID,
  EVM_RPC_URL,
  invoiceBodySchema,
  invoiceDigest,
  REST_URL,
  signatureSchema,
} from "@tillmark/shared";
import { createStore } from "./store.js";

const PORT = Number.parseInt(process.env.PORT ?? "3000", 10);
const PUBLIC_URL = (process.env.PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/$/, "");
const DATA_DIR = process.env.TILLMARK_DATA_DIR ?? join(process.cwd(), "data");
const INDEXER_URL = (process.env.INDEXER_URL ?? "http://localhost:4100").replace(/\/$/, "");
const CHECKOUT_ADDRESS = (process.env.CHECKOUT_ADDRESS ?? "").toLowerCase();
const RPC_URL = process.env.EVM_RPC_URL ?? EVM_RPC_URL;

const store = createStore(DATA_DIR);
const startedAt = new Date().toISOString();

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) throw new Error("empty body");
  return JSON.parse(text);
}

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`EVM RPC failed: HTTP ${res.status}`);
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(`EVM RPC failed: ${json.error.message}`);
  return json.result;
}

/** Ask the indexer whether an invoice hash has been paid. Null when unknown. */
async function paidFromIndexer(
  digest: string,
): Promise<{ paid: boolean; txHash?: string; blockNumber?: number } | null> {
  try {
    const res = await fetch(`${INDEXER_URL}/api/paid/${digest}`);
    if (res.status === 404) return { paid: false };
    if (!res.ok) return null;
    const entry = (await res.json()) as { txHash: string; blockNumber: number };
    return { paid: true, txHash: entry.txHash, blockNumber: entry.blockNumber };
  } catch {
    return null;
  }
}

/** Fallback: read paid(bytes32) from the checkout contract directly. */
async function paidFromContract(digest: string): Promise<boolean | null> {
  if (!CHECKOUT_ADDRESS) return null;
  try {
    const data = encodeFunctionData({
      abi: CHECKOUT_ABI,
      functionName: "paid",
      args: [digest as `0x${string}`],
    });
    const result = (await rpcCall("eth_call", [{ to: CHECKOUT_ADDRESS, data }, "latest"])) as string;
    if (!result || result === "0x") return null;
    const paid = decodeFunctionResult({
      abi: CHECKOUT_ABI,
      functionName: "paid",
      data: result as `0x${string}`,
    }) as unknown as boolean;
    return paid;
  } catch {
    return null;
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const path = url.pathname;

    if (req.method === "GET" && path === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "tillmark-invoice-server",
        network: "qorechain-diana",
        chainId: CHAIN_ID,
        invoices: store.count(),
        checkoutAddress: CHECKOUT_ADDRESS || null,
        indexerUrl: INDEXER_URL,
        startedAt,
        testnetNote: "Testnet only. Testnet QOR is not money.",
      });
      return;
    }

    if (req.method === "POST" && path === "/invoices") {
      const raw = (await readJsonBody(req)) as { body?: unknown; signature?: unknown };
      const body = invoiceBodySchema.parse(raw.body);
      const signature = signatureSchema.parse(raw.signature);
      const message = buildInvoiceMessage(body);
      const digest = invoiceDigest(body);
      const id = digest.slice(2, 18);
      const envelope = {
        id,
        body,
        signature,
        message,
        digest,
        createdAt: new Date().toISOString(),
      };
      const existing = store.get(id);
      if (existing && existing.signature !== signature) {
        sendJson(res, 409, { error: `invoice id ${id} already exists with a different signature` });
        return;
      }
      store.put(envelope);
      sendJson(res, existing ? 200 : 201, { id, url: `${PUBLIC_URL}/i/${id}`, digest, message });
      return;
    }

    const shortMatch = /^\/i\/([0-9a-f]{16})$/.exec(path);
    if (req.method === "GET" && shortMatch) {
      const envelope = store.get(shortMatch[1]);
      if (!envelope) {
        sendJson(res, 404, { error: `unknown invoice id: ${shortMatch[1]}` });
        return;
      }
      sendJson(res, 200, envelope);
      return;
    }

    const statusMatch = /^\/api\/invoices\/([0-9a-f]{16})\/status$/.exec(path);
    if (req.method === "GET" && statusMatch) {
      const envelope = store.get(statusMatch[1]);
      if (!envelope) {
        sendJson(res, 404, { error: `unknown invoice id: ${statusMatch[1]}` });
        return;
      }
      const fromIndexer = await paidFromIndexer(envelope.digest);
      if (fromIndexer) {
        sendJson(res, 200, {
          id: envelope.id,
          digest: envelope.digest,
          paid: fromIndexer.paid,
          txHash: fromIndexer.txHash ?? null,
          blockNumber: fromIndexer.blockNumber ?? null,
          source: "indexer",
        });
        return;
      }
      const fromContract = await paidFromContract(envelope.digest);
      if (fromContract !== null) {
        sendJson(res, 200, {
          id: envelope.id,
          digest: envelope.digest,
          paid: fromContract,
          txHash: null,
          blockNumber: null,
          source: "contract paid()",
        });
        return;
      }
      sendJson(res, 200, {
        id: envelope.id,
        digest: envelope.digest,
        paid: false,
        txHash: null,
        blockNumber: null,
        source: "unknown — indexer and contract both unreachable; not confirmed paid",
      });
      return;
    }

    if (path.startsWith("/rest/")) {
      // Proxy to the Cosmos REST endpoint (no CORS in browsers).
      const target = `${REST_URL}${path.slice("/rest".length)}${url.search}`;
      const headers: Record<string, string> = {};
      if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];
      if (req.headers.accept) headers.accept = req.headers.accept;
      const upstream = await fetch(target, { method: req.method, headers });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        "content-type": upstream.headers.get("content-type") ?? "application/json",
        "content-length": Buffer.byteLength(text),
      });
      res.end(text);
      return;
    }

    sendJson(res, 404, { error: `not found: ${req.method} ${path}` });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    sendJson(res, 400, { error: message });
  }
});

server.listen(PORT, () => {
  console.log(`tillmark invoice server listening on :${PORT} (public URL ${PUBLIC_URL})`);
  console.log(`data dir: ${DATA_DIR}; indexer: ${INDEXER_URL}; checkout: ${CHECKOUT_ADDRESS || "(not set)"}`);
  console.log("Testnet only (qorechain-diana). Testnet QOR is not money.");
});
