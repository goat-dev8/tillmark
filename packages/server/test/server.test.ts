import { createServer, type Server as HttpServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mldsa87 } from "@qorechain/pqc";
import { encodeFunctionResult, hexToBytes, toHex } from "viem";
import {
  buildInvoiceMessage,
  invoiceDigest,
  invoiceMessageBytes,
  invoiceSignedMessageBytes,
  merchantRegistrationSignedBytes,
  orderIdHash,
} from "@tillmark/shared";

const SERVER = join(import.meta.dirname, "..", "src", "index.ts");
const PORT = 34000 + Math.floor(Math.random() * 1000); // fresh port per run: no stale server can hold it
const BASE = `http://localhost:${PORT}`;
let proc: ChildProcess;

async function waitForHealth(base: string, timeoutMs = 90_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > timeoutMs) throw new Error(`server ${base} did not come up`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function signedInvoice(nonce = "99", orderId = "ORDER-SERVER-1") {
  const { publicKey, secretKey } = mldsa87.keygen();
  const body = {
    version: "tillmark-invoice-v1" as const,
    chainId: 9800 as const,
    contract: "0x1111111111111111111111111111111111111111",
    merchant: "0x2222222222222222222222222222222222222222",
    payee: "0x3333333333333333333333333333333333333333",
    amount: "1000000000000000000",
    denom: "uqor",
    orderId,
    orderIdHash: orderIdHash(orderId),
    expiryBlock: 99999999,
    nonce,
  };
  // The key signs PREFIX + canonical message (what QoreX signArbitrary
  // produces and the contract verifies). A raw-message signature is
  // rejected by the server (422) — see the test below.
  const signature = toHex(mldsa87.sign(secretKey, invoiceSignedMessageBytes(body)));
  return { body, signature, publicKey: toHex(publicKey), message: buildInvoiceMessage(body) };
}

async function postInvoice(
  base: string,
  payload: Record<string, unknown>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${base}/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

beforeAll(async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "tillmark-server-"));
  proc = spawn("npx", ["tsx", SERVER], {
    env: {
      ...process.env,
      PORT: String(PORT),
      PUBLIC_URL: BASE,
      TILLMARK_DATA_DIR: dataDir,
      INDEXER_URL: "http://localhost:9", // unreachable: status must degrade honestly
    },
    stdio: "pipe",
  });
  await waitForHealth(BASE);
}, 120_000);

afterAll(() => {
  proc?.kill();
});

describe("invoice server", () => {
  it("GET /health reports the service and zero invoices", async () => {
    const res = await fetch(`${BASE}/health`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; chainId: number; invoices: number };
    expect(json.ok).toBe(true);
    expect(json.chainId).toBe(9800);
    expect(json.invoices).toBe(0);
  });

  it("OPTIONS answers the browser CORS preflight for the POST endpoints (D9)", async () => {
    // The page POSTs /invoices and /api/merchant/register cross-origin
    // with Content-Type: application/json, so the browser preflights.
    // A 404 here used to fail the preflight and no invoice could ever be
    // published from the page.
    for (const path of ["/invoices", "/api/merchant/register"]) {
      const res = await fetch(`${BASE}${path}`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://tillmark.vercel.app",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(res.headers.get("access-control-allow-methods") ?? "").toContain("POST");
      expect(res.headers.get("access-control-allow-headers") ?? "").toContain("content-type");
    }
  });

  it("POST /invoices stores and GET /i/<id> returns body + signature + digest", async () => {
    const inv = signedInvoice();
    const { status, json: created } = await postInvoice(BASE, {
      body: inv.body,
      signature: inv.signature,
      publicKey: inv.publicKey,
    });
    expect(status).toBe(201);
    expect(created.digest).toBe(invoiceDigest(inv.body));
    expect(created.url).toBe(`${BASE}/i/${created.id}`);
    expect(created.keySource).toBe("provided"); // merchant 0x2222… is not registered on chain

    const got = await fetch(`${BASE}/i/${created.id as string}`);
    expect(got.status).toBe(200);
    const envelope = (await got.json()) as typeof inv & { id: string; digest: string };
    expect(envelope.body).toEqual(inv.body);
    expect(envelope.signature).toBe(inv.signature);
    expect(envelope.message).toBe(inv.message);
    expect(envelope.digest).toBe(created.digest);
    // the signature verifies against the key that signed it, over the
    // prefixed signed bytes
    expect(
      mldsa87.verify(
        hexToBytes(inv.publicKey as `0x${string}`),
        invoiceSignedMessageBytes(inv.body),
        hexToBytes(envelope.signature as `0x${string}`),
      ),
    ).toBe(true);
  }, 30_000);

  it("POST rejects a signature made over the RAW message (no prefix)", async () => {
    // A v1-format signature (raw canonical message, no signArbitrary
    // prefix) must be refused with 422, exactly as the contract refuses
    // it with BadMerchantSignature.
    const { publicKey, secretKey } = mldsa87.keygen();
    const body = {
      version: "tillmark-invoice-v1" as const,
      chainId: 9800 as const,
      contract: "0x1111111111111111111111111111111111111111",
      merchant: "0x2222222222222222222222222222222222222222",
      payee: "0x3333333333333333333333333333333333333333",
      amount: "1000000000000000000",
      denom: "uqor",
      orderId: "ORDER-SERVER-RAW",
      orderIdHash: orderIdHash("ORDER-SERVER-RAW"),
      expiryBlock: 99999999,
      nonce: "94",
    };
    const rawSig = toHex(mldsa87.sign(secretKey, invoiceMessageBytes(body)));
    const res = await postInvoice(BASE, {
      body,
      signature: rawSig,
      publicKey: toHex(publicKey),
    });
    expect(res.status).toBe(422);
  }, 30_000);

  it("POST rejects an uppercase address, a short signature and an unknown invoice 404s", async () => {
    const inv = signedInvoice("98", "ORDER-SERVER-2");
    const badAddr = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: { ...inv.body, payee: "0xABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD" }, signature: inv.signature, publicKey: inv.publicKey }),
    });
    expect(badAddr.status).toBe(400);
    const badSig = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: inv.body, signature: "0xabcd", publicKey: inv.publicKey }),
    });
    expect(badSig.status).toBe(400);
    const missing = await fetch(`${BASE}/i/0000000000000000`);
    expect(missing.status).toBe(404);
  }, 30_000);

  it("POST refuses storage without a verifiable signature (422) and stores nothing", async () => {
    const inv = signedInvoice("96", "ORDER-SERVER-4");
    const digest = invoiceDigest(inv.body);
    const id = digest.slice(2, 18);

    // (a) no publicKey and merchant not registered on chain: unverifiable.
    const noKey = await postInvoice(BASE, { body: inv.body, signature: inv.signature });
    expect(noKey.status).toBe(422);

    // (b) forged signature: right length, wrong bytes.
    const forged = toHex(mldsa87.sign(mldsa87.keygen().secretKey, invoiceSignedMessageBytes(inv.body)));
    const badSig = await postInvoice(BASE, {
      body: inv.body,
      signature: forged,
      publicKey: inv.publicKey,
    });
    expect(badSig.status).toBe(422);

    // (c) tampered body: signature is over the original payee, not this one.
    const tampered = await postInvoice(BASE, {
      body: { ...inv.body, payee: "0x4444444444444444444444444444444444444444" },
      signature: inv.signature,
      publicKey: inv.publicKey,
    });
    expect(tampered.status).toBe(422);

    // (d) wrong publicKey: signature is valid, but not under this key.
    const otherKey = toHex(mldsa87.keygen().publicKey);
    const wrongKey = await postInvoice(BASE, {
      body: inv.body,
      signature: inv.signature,
      publicKey: otherKey,
    });
    expect(wrongKey.status).toBe(422);

    // Nothing was stored by any of the rejected attempts.
    expect((await fetch(`${BASE}/i/${id}`)).status).toBe(404);
  }, 120_000);

  it("POST rejects an oversized body with 413", async () => {
    const inv = signedInvoice("95", "ORDER-SERVER-5");
    const res = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: inv.body, signature: inv.signature, publicKey: inv.publicKey, pad: "x".repeat(70_000) }),
    });
    expect(res.status).toBe(413);
  }, 30_000);

  it("GET /api/invoices/<id>/status reports not-paid honestly when the indexer is down", async () => {
    const inv = signedInvoice("97", "ORDER-SERVER-3");
    const created = (await (
      await fetch(`${BASE}/invoices`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: inv.body, signature: inv.signature, publicKey: inv.publicKey }),
      })
    ).json()) as { id: string };
    const res = await fetch(`${BASE}/api/invoices/${created.id}/status`);
    expect(res.status).toBe(200);
    const status = (await res.json()) as { paid: boolean; source: string };
    expect(status.paid).toBe(false);
    expect(status.source).toMatch(/unknown/);
  }, 30_000);

  it("GET /api/merchant/<address> and POST /api/merchant/register answer 503 when the relayer is not configured", async () => {
    const get = await fetch(`${BASE}/api/merchant/0x2222222222222222222222222222222222222222`);
    expect(get.status).toBe(503);
    const post = await fetch(`${BASE}/api/merchant/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        merchant: "0x2222222222222222222222222222222222222222",
        name: "My Shop",
        payout: "0x3333333333333333333333333333333333333333",
        signature: `0x${"ab".repeat(4627)}`,
      }),
    });
    expect(post.status).toBe(503);
    const json = (await post.json()) as { error: string };
    expect(json.error).toMatch(/not configured/);
  }, 30_000);

  it("GET /rest/* proxies to the Cosmos REST endpoint", async () => {
    const res = await fetch(`${BASE}/rest/cosmos/evm/vm/v1/params`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { params?: { active_static_precompiles?: string[] } };
    expect(json.params).toBeDefined();
  }, 30_000);

  it("/rest/* is GET-only and allow-listed: POST -> 405, off-list path -> 403", async () => {
    const post = await fetch(`${BASE}/rest/cosmos/evm/vm/v1/params`, { method: "POST" });
    expect(post.status).toBe(405);
    const offList = await fetch(`${BASE}/rest/admin/secret`);
    expect(offList.status).toBe(403);
    const del = await fetch(`${BASE}/rest/qorechain/pqc/v1/account/qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2rq70q`, { method: "DELETE" });
    expect(del.status).toBe(405);
  }, 30_000);
});

describe("rate limiting", () => {
  const RL_PORT = 35000 + Math.floor(Math.random() * 1000);
  const RL_BASE = `http://localhost:${RL_PORT}`;
  let rlProc: ChildProcess;
  beforeAll(async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "tillmark-server-rl-"));
    rlProc = spawn("npx", ["tsx", SERVER], {
      env: {
        ...process.env,
        PORT: String(RL_PORT),
        PUBLIC_URL: RL_BASE,
        TILLMARK_DATA_DIR: dataDir,
        INDEXER_URL: "http://localhost:9",
        RATE_LIMIT_PER_MINUTE: "5",
      },
      stdio: "pipe",
    });
    await waitForHealth(RL_BASE);
  }, 120_000);
  afterAll(() => {
    rlProc?.kill();
  });

  it("allows 5 requests per minute, then answers 429 with Retry-After", async () => {
    // waitForHealth's single successful /health poll already consumed 1 of
    // the 5, so 4 more succeed and the 5th is limited.
    for (let i = 0; i < 4; i++) {
      expect((await fetch(`${RL_BASE}/health`)).status).toBe(200);
    }
    const limited = await fetch(`${RL_BASE}/health`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
  });
});

describe("chain-authoritative signature verification (stub RPC)", () => {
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

  // Mutable stub chain state: merchant address -> registered pubkey hex.
  const chainKeys = new Map<string, string>();
  let stub: HttpServer;
  const STUB_PORT = 36000 + Math.floor(Math.random() * 1000);
  const CHAIN_PORT = 37000 + Math.floor(Math.random() * 1000);
  const CHAIN_BASE = `http://localhost:${CHAIN_PORT}`;
  let chainProc: ChildProcess;

  beforeAll(async () => {
    stub = createServer(async (req, res) => {
      let text = "";
      for await (const c of req) text += c;
      const payload = JSON.parse(text) as { method?: string; params?: unknown[]; id?: number };
      let result = "0x";
      if (payload.method === "eth_call") {
        const params = payload.params as [{ to: string; data: string }];
        const data = params[0].data as string;
        // Decode the address argument from the calldata: 4-byte selector,
        // then a 32-byte word whose last 20 bytes are the address.
        const addr = `0x${data.slice(10 + 24, 10 + 64)}`.toLowerCase();
        const pubkey = chainKeys.get(addr);
        result = encodeFunctionResult({
          abi: KEY_STATUS_ABI,
          functionName: "pqcKeyStatus",
          result: pubkey
            ? [true, 1, pubkey as `0x${string}`, true]
            : [false, 0, "0x" as `0x${string}`, false],
        });
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id ?? 1, result }));
    });
    await new Promise<void>((resolve) => stub.listen(STUB_PORT, resolve));

    const dataDir = mkdtempSync(join(tmpdir(), "tillmark-server-chain-"));
    chainProc = spawn("npx", ["tsx", SERVER], {
      env: {
        ...process.env,
        PORT: String(CHAIN_PORT),
        PUBLIC_URL: CHAIN_BASE,
        TILLMARK_DATA_DIR: dataDir,
        INDEXER_URL: "http://localhost:9",
        EVM_RPC_URL: `http://localhost:${STUB_PORT}`,
        // Dummy relayer key (test-only, never a real key): verification
        // fails before any broadcast in these tests, so it is never used
        // to sign. CHECKOUT_ADDRESS only gates the endpoint on.
        RELAYER_PRIVATE_KEY: "0x1111111111111111111111111111111111111111111111111111111111111111",
        CHECKOUT_ADDRESS: "0x1111111111111111111111111111111111111111",
      },
      stdio: "pipe",
    });
    await waitForHealth(CHAIN_BASE);
  }, 120_000);

  afterAll(() => {
    chainProc?.kill();
    stub?.close();
  });

  it("rejects a squat signed under an attacker's key when the merchant is registered on chain, accepts the real key, and the real key replaces a provided-only entry", async () => {
    const merchant = "0x5555555555555555555555555555555555555555";
    const body = {
      version: "tillmark-invoice-v1" as const,
      chainId: 9800 as const,
      contract: "0x1111111111111111111111111111111111111111",
      merchant,
      payee: "0x3333333333333333333333333333333333333333",
      amount: "1000000000000000000",
      denom: "uqor",
      orderId: "ORDER-CHAIN-1",
      orderIdHash: orderIdHash("ORDER-CHAIN-1"),
      expiryBlock: 99999999,
      nonce: "42",
    };
    const real = mldsa87.keygen();
    const attacker = mldsa87.keygen();

    // Phase 1: merchant not registered yet — a provided-key entry stores.
    const attackerSig = toHex(mldsa87.sign(attacker.secretKey, invoiceSignedMessageBytes(body)));
    const squat = await postInvoice(CHAIN_BASE, {
      body,
      signature: attackerSig,
      publicKey: toHex(attacker.publicKey),
    });
    expect(squat.status).toBe(201);
    expect(squat.json.keySource).toBe("provided");
    const id = squat.json.id as string;

    // Phase 2: merchant registers the REAL key on chain.
    chainKeys.set(merchant, toHex(real.publicKey).toLowerCase());

    // The attacker's signature no longer verifies against the chain key.
    const squatAgain = await postInvoice(CHAIN_BASE, {
      body,
      signature: attackerSig,
      publicKey: toHex(attacker.publicKey),
    });
    expect(squatAgain.status).toBe(422);

    // The real merchant's signature verifies against the chain key and
    // replaces the unverifiable provided-only entry.
    const realSig = toHex(mldsa87.sign(real.secretKey, invoiceSignedMessageBytes(body)));
    const realPost = await postInvoice(CHAIN_BASE, { body, signature: realSig });
    expect(realPost.status).toBe(200);
    expect(realPost.json.keySource).toBe("chain");
    expect(realPost.json.replacedUnverifiableEntry).toBe(true);
    expect(realPost.json.id).toBe(id);

    const got = await fetch(`${CHAIN_BASE}/i/${id}`);
    expect(got.status).toBe(200);
    const envelope = (await got.json()) as { signature: string };
    expect(envelope.signature).toBe(realSig);
  }, 120_000);

  it("POST /api/merchant/register refuses an unregistered merchant and a bad signature for a registered one (422, nothing broadcast)", async () => {
    const merchant = "0x6666666666666666666666666666666666666666";
    const payout = "0x3333333333333333333333333333333333333333";
    const key = mldsa87.keygen();
    const sig = toHex(
      mldsa87.sign(key.secretKey, merchantRegistrationSignedBytes("My Shop", payout)),
    );

    // (a) Merchant not registered on chain: the relayer cannot verify.
    const unregistered = await fetch(`${CHAIN_BASE}/api/merchant/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ merchant, name: "My Shop", payout, signature: sig }),
    });
    expect(unregistered.status).toBe(422);

    // (b) Merchant registers the key on chain, but the signature is forged
    // (signed by a different key): refused before any broadcast.
    chainKeys.set(merchant, toHex(mldsa87.keygen().publicKey).toLowerCase());
    const forged = await fetch(`${CHAIN_BASE}/api/merchant/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ merchant, name: "My Shop", payout, signature: sig }),
    });
    expect(forged.status).toBe(422);

    // (c) A pipe in the name fails validation (400), not verification.
    const badName = await fetch(`${CHAIN_BASE}/api/merchant/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ merchant, name: "A|B", payout, signature: sig }),
    });
    expect(badName.status).toBe(400);
  }, 120_000);
});
