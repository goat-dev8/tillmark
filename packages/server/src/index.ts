#!/usr/bin/env node
/**
 * Tillmark invoice server.
 *
 * Read-only, no secrets, no custody, no payment processing server-side.
 * The signature bytes are public by design — anyone who can see the invoice
 * can see its signature; only the merchant's secret can make a new one.
 *
 *   POST /invoices                  { body, signature, publicKey? } -> { id, url, digest }
 *   GET  /i/<id>                    { id, body, signature, message, signedMessage, digest, createdAt }
 *   GET  /health                    { ok, invoices, chain, … }
 *   GET  /api/invoices/<id>/status { id, paid, source, txHash?, blockNumber?, … }
 *   POST /api/merchant/register     { merchant, name, payout, signature } -> { txHash, blockNumber, status }
 *                                   Relayer (Pattern A): verifies the merchant-registration
 *                                   signature against the merchant's on-chain PQ key, then
 *                                   broadcasts TillmarkCheckout.registerMerchant from the
 *                                   funded relayer account. Requires RELAYER_PRIVATE_KEY
 *                                   (Render env only, never in the repo) and CHECKOUT_ADDRESS.
 *                                   The relayer can censor but never forge: only the
 *                                   merchant's key makes a valid signature.
 *   GET  /api/merchant/<address>    { registered, name?, payout?, registeredAt? } (chain read)
 *   GET  /rest/*                    proxy to the Cosmos REST endpoint
 *                                   (api-testnet has no CORS in browsers;
 *                                   evm-testnet is CORS-ok, so only REST
 *                                   needs this proxy)
 *
 * Hardening (same shape as the restricted GET proxy pattern):
 * - CORS preflight: OPTIONS on any path answers 204 with
 *   Access-Control-Allow-Methods/Headers (GET, POST, content-type)
 *   before rate limiting — the page POSTs cross-origin with
 *   Content-Type: application/json, so without this the browser's
 *   preflight fails and no invoice can be published from the page (D9).
 * - per-client rate limit (default 60 req/min, env RATE_LIMIT_PER_MINUTE),
 *   429 with Retry-After when exceeded;
 * - /rest/* is GET-only (405 otherwise), allow-listed to /qorechain/ and
 *   /cosmos/ upstream paths (403 otherwise), 15 s upstream timeout and a
 *   5 MB upstream response cap;
 * - POST /invoices bodies are capped at 64 KiB (413 when exceeded);
 * - POST /invoices verifies the ML-DSA-87 signature BEFORE storing:
 *   the merchant's on-chain pqcKeyStatus public key is authoritative when
 *   the merchant is registered; otherwise a caller-supplied publicKey
 *   (2592 bytes) is verified against. The signature is verified over the
 *   PREFIXED signed bytes ("qorechain-msg-v1|qorechain-diana|" + canonical
 *   message) — the same bytes the contract checks. A signature over the
 *   raw message is rejected (422) and nothing is stored, so a forged
 *   signature can never squat an invoice id ahead of the real merchant. A
 *   later chain-verified submission replaces a provided-key-only entry
 *   whose signature does not verify against the on-chain key.
 * - POST /api/merchant/register verifies the registration signature
 *   against the on-chain key BEFORE broadcasting, and refuses (422) when
 *   the merchant is not registered on chain. Without RELAYER_PRIVATE_KEY
 *   the endpoint answers 503 (relayer not configured) — it never holds a
 *   key in code, config files, or logs.
 *
 * Env: PORT (default 3000), PUBLIC_URL (default http://localhost:PORT),
 *   TILLMARK_DATA_DIR (default ./data), INDEXER_URL (default http://localhost:4100),
 *   CHECKOUT_ADDRESS (0x…, optional — enables the paid() eth_call fallback),
 *   EVM_RPC_URL (default https://evm-testnet.qore.host),
 *   RATE_LIMIT_PER_MINUTE (default 60),
 *   RELAYER_PRIVATE_KEY (0x…, Render env only — the relayer account that
 *   pays gas for registerMerchant; never commit it, never log it).
 *
 * Testnet only (qorechain-diana, EVM chain id 9800). Testnet QOR is not money.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  decodeFunctionResult,
  defineChain,
  encodeFunctionData,
  hexToBytes,
  http,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mldsa87 } from "@qorechain/pqc";
import {
  buildInvoiceMessage,
  CHECKOUT_ABI,
  CHAIN_ID,
  EVM_RPC_URL,
  invoiceBodySchema,
  invoiceDigest,
  invoiceSignedMessage,
  invoiceSignedMessageBytes,
  merchantRegistrationSchema,
  merchantRegistrationSignedBytes,
  PQC_KEY_STATUS_ADDRESS,
  publicKeySchema,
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
/** Relayer key: server env only (Render dashboard). Never in the repo,
 *  never logged, never returned. Absent = the relayer endpoint is off. */
const RELAYER_PRIVATE_KEY = (process.env.RELAYER_PRIVATE_KEY ?? "").trim();

/** Diana chain definition for the relayer's viem wallet client. */
const DIANA_CHAIN = defineChain({
  id: CHAIN_ID,
  name: "QoreChain Diana Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

/** POST /invoices body cap: signature (9,256 hex chars) + body + optional
 *  public key (5,186 hex chars) is ~16 KiB; 64 KiB leaves ample headroom. */
const MAX_INVOICE_BODY_BYTES = 64 * 1024;
/** Upstream proxy limits (restricted-proxy pattern). */
const REST_UPSTREAM_TIMEOUT_MS = 15_000;
const REST_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const REST_ALLOWED_PREFIXES = ["/qorechain/", "/cosmos/"];
/** Chain reads (indexer / eth_call) must not hang a request. */
const CHAIN_READ_TIMEOUT_MS = 10_000;
const KEY_STATUS_TIMEOUT_MS = 8_000;

const RATE_LIMIT_PER_MINUTE = (() => {
  const v = Number(process.env.RATE_LIMIT_PER_MINUTE ?? "60");
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 60;
})();

const store = await createStore(DATA_DIR);
const startedAt = new Date().toISOString();

/* ------------------------------------------------------------------ */
/* Rate limiting: per-client fixed window, keyed like the restricted  */
/* proxy — leftmost X-Forwarded-For entry behind a proxy, else the    */
/* socket address. Guards fairness of a public endpoint, not auth.    */
/* ------------------------------------------------------------------ */
function rateLimitKey(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"]?.toString().split(",")[0]?.trim();
  return forwarded || req.socket?.remoteAddress || "unknown";
}

function createRateLimiter(perMinute: number) {
  const buckets = new Map<string, number[]>();
  return (ip: string): boolean => {
    const now = Date.now();
    const windowStart = now - 60_000;
    let bucket = buckets.get(ip);
    if (!bucket) {
      bucket = [];
      buckets.set(ip, bucket);
    }
    while (bucket.length > 0 && bucket[0] <= windowStart) bucket.shift();
    if (bucket.length >= perMinute) return false;
    bucket.push(now);
    return true;
  };
}

const allowRequest = createRateLimiter(RATE_LIMIT_PER_MINUTE);

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json",
    // Invoices are public by design; browsers fetch /i/<id> cross-origin.
    "access-control-allow-origin": "*",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/** Read a request body, enforcing the byte cap. Throws on empty/oversize. */
async function readCappedBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > maxBytes) {
      // Drain nothing further: stop reading so a huge body cannot keep the
      // connection busy. The socket is destroyed by the caller on error.
      throw Object.assign(new Error(`request body exceeds ${maxBytes} bytes`), {
        statusCode: 413,
      });
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) throw new Error("empty body");
  return text;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return JSON.parse(await readCappedBody(req, MAX_INVOICE_BODY_BYTES));
}

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(CHAIN_READ_TIMEOUT_MS),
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
    const res = await fetch(`${INDEXER_URL}/api/paid/${digest}`, {
      signal: AbortSignal.timeout(CHAIN_READ_TIMEOUT_MS),
    });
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

/* ------------------------------------------------------------------ */
/* Invoice signature verification (before storage).                   */
/*                                                                    */
/* The merchant's on-chain pqcKeyStatus public key is authoritative:  */
/* the checkout contract verifies against exactly that key, so a     */
/* signature that fails against it can never pay. When the merchant   */
/* is not (yet) registered on chain, a caller-supplied publicKey is   */
/* verified instead — but such an invoice cannot pay on chain until   */
/* the merchant registers, and a later chain-verified submission for  */
/* the same id replaces a provided-key-only entry. Without either a   */
/* chain key or a supplied public key the signature is unverifiable   */
/* and storage is refused.                                            */
/* ------------------------------------------------------------------ */
const KEY_STATUS_ABI = [
  {
    inputs: [{ internalType: "address", name: "account", type: "address" }],
    name: "pqcKeyStatus",
    outputs: [
      { internalType: "bool", name: "registered", type: "bool" },
      { internalType: "uint8", name: "algorithmId", type: "uint8" },
      { internalType: "bytes", name: "pubkey", type: "bytes" },
      { internalType: "bool", name: "possessionProven", type: "bool" },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** On-chain PQ key for a merchant, or null when unregistered / unreachable. */
async function readMerchantKeyOnChain(
  merchant: string,
): Promise<{ publicKey: string; registered: boolean; possessionProven: boolean } | null> {
  try {
    const data = encodeFunctionData({
      abi: KEY_STATUS_ABI,
      functionName: "pqcKeyStatus",
      args: [merchant as `0x${string}`],
    });
    const res = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: PQC_KEY_STATUS_ADDRESS, data }, "latest"],
      }),
      signal: AbortSignal.timeout(KEY_STATUS_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: string; error?: { message: string } };
    if (json.error || !json.result || json.result === "0x") return null;
    const [registered, algorithmId, pubkey, possessionProven] = decodeFunctionResult({
      abi: KEY_STATUS_ABI,
      functionName: "pqcKeyStatus",
      data: json.result as `0x${string}`,
    }) as [boolean, number, string, boolean];
    if (!registered) return null;
    if (algorithmId !== 1) return null;
    if (!pubkey || pubkey === "0x" || (pubkey.length - 2) / 2 !== 2592) return null;
    return { publicKey: pubkey.toLowerCase(), registered, possessionProven };
  } catch {
    return null;
  }
}

function verifySignature(
  publicKeyHex: string,
  messageBytes: Uint8Array,
  signatureHex: string,
): boolean {
  try {
    return mldsa87.verify(
      hexToBytes(publicKeyHex as `0x${string}`),
      messageBytes,
      hexToBytes(signatureHex as `0x${string}`),
    );
  } catch {
    return false;
  }
}

export interface InvoiceVerification {
  /** "chain" when the signature verified against the on-chain key. */
  keySource: "chain" | "provided";
  /** Lowercase on-chain public key when the merchant is registered. */
  chainPublicKey: string | null;
}

/**
 * Verify an invoice signature before storage. Throws an Error with a
 * `statusCode` (422) when the signature cannot be verified; returns the
 * verification provenance otherwise. Never stores on failure.
 */
async function verifyInvoiceSignature(args: {
  body: ReturnType<typeof invoiceBodySchema.parse>;
  signature: string;
  publicKey?: string;
}): Promise<InvoiceVerification> {
  // The signed bytes are PREFIX + canonical message (what QoreX
  // signArbitrary produces and the contract verifies). A signature over
  // the raw message fails here, exactly as on chain.
  const messageBytes = invoiceSignedMessageBytes(args.body);
  const chainKey = await readMerchantKeyOnChain(args.body.merchant);
  if (chainKey) {
    if (args.publicKey && args.publicKey.toLowerCase() !== chainKey.publicKey) {
      throw Object.assign(
        new Error("provided publicKey does not match the merchant's registered on-chain key"),
        { statusCode: 422 },
      );
    }
    if (!verifySignature(chainKey.publicKey, messageBytes, args.signature)) {
      throw Object.assign(
        new Error("invoice signature does not verify against the merchant's registered on-chain key"),
        { statusCode: 422 },
      );
    }
    return { keySource: "chain", chainPublicKey: chainKey.publicKey };
  }
  if (!args.publicKey) {
    throw Object.assign(
      new Error(
        "cannot verify invoice signature: merchant key is not registered on chain and no publicKey was provided",
      ),
      { statusCode: 422 },
    );
  }
  if (!verifySignature(args.publicKey, messageBytes, args.signature)) {
    throw Object.assign(new Error("invoice signature does not verify against the provided publicKey"), {
      statusCode: 422,
    });
  }
  return { keySource: "provided", chainPublicKey: null };
}

const server = createServer(async (req, res) => {
  try {
    // D9 (29 Nov 2026): the browser POSTs /invoices and
    // /api/merchant/register cross-origin (tillmark.vercel.app → this
    // server) with Content-Type: application/json, so the browser sends
    // a CORS preflight OPTIONS first. The server used to answer 404 for
    // OPTIONS — a failed preflight, so the POST never happened and no
    // invoice could ever be published from the page. Answer the
    // preflight here, before rate limiting, with the methods/headers the
    // page uses. (GETs are simple requests: sendJson already allows any
    // origin for them.)
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
        "content-length": "0",
      });
      res.end();
      return;
    }

    if (!allowRequest(rateLimitKey(req))) {
      res.writeHead(429, { "content-type": "application/json", "retry-after": "60" });
      res.end(JSON.stringify({ error: "rate limited: try again in a minute" }));
      return;
    }

    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const path = url.pathname;

    if (req.method === "GET" && path === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "tillmark-invoice-server",
        network: "qorechain-diana",
        chainId: CHAIN_ID,
        invoices: await store.count(),
        storeBackend: store.backend,
        checkoutAddress: CHECKOUT_ADDRESS || null,
        // Boolean only: the key itself is never exposed, logged, or returned.
        relayerConfigured: RELAYER_PRIVATE_KEY.length > 0 && CHECKOUT_ADDRESS.length > 0,
        indexerUrl: INDEXER_URL,
        startedAt,
        testnetNote: "Testnet only. Testnet QOR is not money.",
      });
      return;
    }

    /* -------------------------------------------------------------- */
    /* Merchant registry relayer (Pattern A).                         */
    /*                                                                */
    /* POST /api/merchant/register { merchant, name, payout, signature } */
    /* 1. Validate the shape (name 1-64 bytes, no "|", payout address). */
    /* 2. Verify the signature against the merchant's ON-CHAIN PQ key */
    /*    over the PREFIXED registration bytes. A merchant whose key is  */
    /*    not registered on chain is refused (422) — the relayer never  */
    /*    broadcasts a signature it cannot verify.                      */
    /* 3. Broadcast TillmarkCheckout.registerMerchant from the funded   */
    /*    relayer account (RELAYER_PRIVATE_KEY, server env only) and    */
    /*    wait for the receipt. The relayer pays the gas; the merchant   */
    /*    pays nothing. The relayer can censor a registration but can   */
    /*    never forge one: only the merchant's key makes a valid sig.   */
    /* Without RELAYER_PRIVATE_KEY (or CHECKOUT_ADDRESS) the endpoint   */
    /* answers 503 — it is off, not broken.                            */
    /* -------------------------------------------------------------- */
    if (req.method === "POST" && path === "/api/merchant/register") {
      if (!RELAYER_PRIVATE_KEY || !CHECKOUT_ADDRESS) {
        sendJson(res, 503, {
          error:
            "merchant relayer is not configured on this server (RELAYER_PRIVATE_KEY / CHECKOUT_ADDRESS missing) — registration cannot be relayed yet",
        });
        return;
      }
      const raw = (await readJsonBody(req)) as unknown;
      const registration = merchantRegistrationSchema.parse(raw);
      const chainKey = await readMerchantKeyOnChain(registration.merchant);
      if (!chainKey) {
        throw Object.assign(
          new Error(
            "merchant key is not registered on chain (or the key-status read failed) — cannot verify the registration signature",
          ),
          { statusCode: 422 },
        );
      }
      if (
        !verifySignature(
          chainKey.publicKey,
          merchantRegistrationSignedBytes(registration.name, registration.payout),
          registration.signature,
        )
      ) {
        throw Object.assign(
          new Error("merchant-registration signature does not verify against the merchant's registered on-chain key"),
          { statusCode: 422 },
        );
      }
      let relayer;
      try {
        relayer = createWalletClient({
          account: privateKeyToAccount(RELAYER_PRIVATE_KEY as `0x${string}`),
          chain: DIANA_CHAIN,
          transport: http(RPC_URL),
        });
      } catch {
        sendJson(res, 503, { error: "merchant relayer is misconfigured (bad RELAYER_PRIVATE_KEY)" });
        return;
      }
      let txHash: string;
      try {
        txHash = await relayer.writeContract({
          address: CHECKOUT_ADDRESS as `0x${string}`,
          abi: CHECKOUT_ABI,
          functionName: "registerMerchant",
          args: [
            registration.merchant as `0x${string}`,
            registration.name,
            registration.payout as `0x${string}`,
            registration.signature as `0x${string}`,
          ],
        });
      } catch (e) {
        sendJson(res, 502, {
          error: `relayer broadcast failed: ${e instanceof Error ? e.message : String(e)}`,
        });
        return;
      }
      try {
        // waitForTransactionReceipt is a public-client action; a
        // WalletClient does not have it (viem 2.x typing — this was the
        // TS2339 that failed every Render build since 06:09).
        const publicClient = createPublicClient({
          chain: DIANA_CHAIN,
          transport: http(RPC_URL),
        });
        const receipt = await publicClient.waitForTransactionReceipt({
          hash: txHash as `0x${string}`,
          timeout: 120_000,
        });
        sendJson(res, receipt.status === "success" ? 200 : 502, {
          txHash,
          blockNumber: Number(receipt.blockNumber),
          status: receipt.status,
          merchant: registration.merchant,
          name: registration.name,
          payout: registration.payout,
        });
      } catch {
        // Broadcast landed (we have a hash) but the receipt did not arrive
        // in time: report the hash honestly as pending, never as failed.
        sendJson(res, 202, {
          txHash,
          blockNumber: null,
          status: "pending",
          merchant: registration.merchant,
          name: registration.name,
          payout: registration.payout,
          note: "broadcast succeeded; receipt not yet seen — check the explorer before retrying",
        });
      }
      return;
    }

    const merchantMatch = /^\/api\/merchant\/(0x[0-9a-f]{40})$/.exec(path);
    if (req.method === "GET" && merchantMatch) {
      if (!CHECKOUT_ADDRESS) {
        sendJson(res, 503, {
          error: "merchant registry not configured: CHECKOUT_ADDRESS is not set on this server",
        });
        return;
      }
      const merchant = merchantMatch[1];
      try {
        const data = encodeFunctionData({
          abi: CHECKOUT_ABI,
          functionName: "merchants",
          args: [merchant as `0x${string}`],
        });
        const result = (await rpcCall("eth_call", [{ to: CHECKOUT_ADDRESS, data }, "latest"])) as string;
        if (!result || result === "0x") {
          sendJson(res, 200, { merchant, registered: false, source: "contract merchants()" });
          return;
        }
        const [name, payout, registeredAt] = decodeFunctionResult({
          abi: CHECKOUT_ABI,
          functionName: "merchants",
          data: result as `0x${string}`,
        }) as [string, string, bigint];
        if (!name && payout === "0x0000000000000000000000000000000000000000") {
          sendJson(res, 200, { merchant, registered: false, source: "contract merchants()" });
          return;
        }
        sendJson(res, 200, {
          merchant,
          registered: true,
          name,
          payout: payout.toLowerCase(),
          registeredAt: Number(registeredAt),
          source: "contract merchants()",
        });
      } catch {
        sendJson(res, 502, { error: "merchant registry read failed (chain unreachable)" });
      }
      return;
    }

    if (req.method === "POST" && path === "/invoices") {
      const raw = (await readJsonBody(req)) as {
        body?: unknown;
        signature?: unknown;
        publicKey?: unknown;
      };
      const body = invoiceBodySchema.parse(raw.body);
      const signature = signatureSchema.parse(raw.signature);
      const publicKey =
        raw.publicKey === undefined ? undefined : publicKeySchema.parse(raw.publicKey);
      const verification = await verifyInvoiceSignature({ body, signature, publicKey });
      const message = buildInvoiceMessage(body);
      const signedMessage = invoiceSignedMessage(body);
      const digest = invoiceDigest(body);
      const id = digest.slice(2, 18);
      const envelope = {
        id,
        body,
        signature,
        message,
        signedMessage,
        digest,
        createdAt: new Date().toISOString(),
      };
      const existing = await store.get(id);
      if (existing && existing.signature !== signature) {
        // Anti-squat recovery: a chain-verified submission replaces a
        // provided-key-only entry whose signature fails against the
        // on-chain key (i.e. the earlier entry could never pay). Any
        // other conflict stays a 409 — first valid submission wins.
        if (verification.keySource === "chain" && verification.chainPublicKey) {
          const existingVerifiesOnChain = verifySignature(
            verification.chainPublicKey,
            invoiceSignedMessageBytes(existing.body),
            existing.signature,
          );
          if (!existingVerifiesOnChain) {
            await store.put(envelope);
            sendJson(res, 200, {
              id,
              url: `${PUBLIC_URL}/i/${id}`,
              digest,
              message,
              signedMessage,
              keySource: verification.keySource,
              replacedUnverifiableEntry: true,
            });
            return;
          }
        }
        sendJson(res, 409, { error: `invoice id ${id} already exists with a different signature` });
        return;
      }
      await store.put(envelope);
      sendJson(res, existing ? 200 : 201, {
        id,
        url: `${PUBLIC_URL}/i/${id}`,
        digest,
        message,
        signedMessage,
        keySource: verification.keySource,
      });
      return;
    }

    const shortMatch = /^\/i\/([0-9a-f]{16})$/.exec(path);
    if (req.method === "GET" && shortMatch) {
      const envelope = await store.get(shortMatch[1]);
      if (!envelope) {
        sendJson(res, 404, { error: `unknown invoice id: ${shortMatch[1]}` });
        return;
      }
      sendJson(res, 200, envelope);
      return;
    }

    const statusMatch = /^\/api\/invoices\/([0-9a-f]{16})\/status$/.exec(path);
    if (req.method === "GET" && statusMatch) {
      const envelope = await store.get(statusMatch[1]);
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
      // Restricted proxy (GET only, allow-listed paths, timeout, size cap).
      if (req.method !== "GET") {
        sendJson(res, 405, { error: "only GET is proxied under /rest/*" });
        return;
      }
      const upstreamPath = path.slice("/rest".length);
      if (!REST_ALLOWED_PREFIXES.some((p) => upstreamPath.startsWith(p))) {
        sendJson(res, 403, { error: "path not on the /rest allow-list (/qorechain/, /cosmos/)" });
        return;
      }
      const target = `${REST_URL}${upstreamPath}${url.search}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REST_UPSTREAM_TIMEOUT_MS);
      try {
        const upstream = await fetch(target, {
          method: "GET",
          signal: controller.signal,
          headers: { accept: req.headers.accept ?? "application/json" },
        });
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length > REST_MAX_RESPONSE_BYTES) {
          sendJson(res, 502, { error: "upstream response too large" });
          return;
        }
        res.writeHead(upstream.status, {
          "content-type": upstream.headers.get("content-type") ?? "application/json",
          "content-length": buf.length,
        });
        res.end(buf);
      } catch (e) {
        const aborted = e instanceof Error && e.name === "AbortError";
        sendJson(res, 502, { error: aborted ? "upstream timed out" : "upstream fetch failed" });
      } finally {
        clearTimeout(timer);
      }
      return;
    }

    sendJson(res, 404, { error: `not found: ${req.method} ${path}` });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const status =
      e instanceof Error && "statusCode" in e && typeof (e as { statusCode?: unknown }).statusCode === "number"
        ? (e as { statusCode: number }).statusCode
        : 400;
    // A 413 means the body was abandoned mid-stream; the for-await cleanup
    // destroys the request stream, and the JSON error below still goes out.
    sendJson(res, status, { error: message });
  }
});

server.listen(PORT, () => {
  console.log(`tillmark invoice server listening on :${PORT} (public URL ${PUBLIC_URL})`);
  console.log(`data dir: ${DATA_DIR}; invoice store: ${store.backend}; indexer: ${INDEXER_URL}; checkout: ${CHECKOUT_ADDRESS || "(not set)"}`);
  console.log(`merchant relayer: ${RELAYER_PRIVATE_KEY && CHECKOUT_ADDRESS ? "configured" : "NOT configured (RELAYER_PRIVATE_KEY / CHECKOUT_ADDRESS missing)"}`);
  console.log(`rate limit: ${RATE_LIMIT_PER_MINUTE}/min per client; invoice body cap: ${MAX_INVOICE_BODY_BYTES} bytes`);
  console.log("Testnet only (qorechain-diana). Testnet QOR is not money.");
});
