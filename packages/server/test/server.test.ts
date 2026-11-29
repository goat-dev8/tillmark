import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mldsa87 } from "@qorechain/pqc";
import { hexToBytes, toHex } from "viem";
import {
  buildInvoiceMessage,
  invoiceDigest,
  invoiceMessageBytes,
  orderIdHash,
} from "@tillmark/shared";

const SERVER = join(import.meta.dirname, "..", "src", "index.ts");
const PORT = 34000 + Math.floor(Math.random() * 1000); // fresh port per run: no stale server can hold it
const BASE = `http://localhost:${PORT}`;
let proc: ChildProcess;

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > timeoutMs) throw new Error("server did not come up");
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
  const signature = toHex(mldsa87.sign(secretKey, invoiceMessageBytes(body)));
  return { body, signature, publicKey: toHex(publicKey), message: buildInvoiceMessage(body) };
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
  await waitForHealth();
}, 60_000);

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

  it("POST /invoices stores and GET /i/<id> returns body + signature + digest", async () => {
    const inv = signedInvoice();
    const res = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: inv.body, signature: inv.signature }),
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: string; url: string; digest: string };
    expect(created.digest).toBe(invoiceDigest(inv.body));
    expect(created.url).toBe(`${BASE}/i/${created.id}`);

    const got = await fetch(`${BASE}/i/${created.id}`);
    expect(got.status).toBe(200);
    const envelope = (await got.json()) as typeof inv & { id: string; digest: string };
    expect(envelope.body).toEqual(inv.body);
    expect(envelope.signature).toBe(inv.signature);
    expect(envelope.message).toBe(inv.message);
    expect(envelope.digest).toBe(created.digest);
    // the signature verifies against the key that signed it
    expect(
      mldsa87.verify(
        hexToBytes(inv.publicKey as `0x${string}`),
        invoiceMessageBytes(inv.body),
        hexToBytes(envelope.signature as `0x${string}`),
      ),
    ).toBe(true);
  });

  it("POST rejects an uppercase address, a short signature and an unknown invoice 404s", async () => {
    const inv = signedInvoice("98", "ORDER-SERVER-2");
    const badAddr = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: { ...inv.body, payee: "0xABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD" }, signature: inv.signature }),
    });
    expect(badAddr.status).toBe(400);
    const badSig = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: inv.body, signature: "0xabcd" }),
    });
    expect(badSig.status).toBe(400);
    const missing = await fetch(`${BASE}/i/0000000000000000`);
    expect(missing.status).toBe(404);
  });

  it("GET /api/invoices/<id>/status reports not-paid honestly when the indexer is down", async () => {
    const inv = signedInvoice("97", "ORDER-SERVER-3");
    const created = (await (
      await fetch(`${BASE}/invoices`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: inv.body, signature: inv.signature }),
      })
    ).json()) as { id: string };
    const res = await fetch(`${BASE}/api/invoices/${created.id}/status`);
    expect(res.status).toBe(200);
    const status = (await res.json()) as { paid: boolean; source: string };
    expect(status.paid).toBe(false);
    expect(status.source).toMatch(/unknown/);
  });

  it("GET /rest/* proxies to the Cosmos REST endpoint", async () => {
    const res = await fetch(`${BASE}/rest/cosmos/evm/vm/v1/params`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { params?: { active_static_precompiles?: string[] } };
    expect(json.params).toBeDefined();
  }, 30_000);
});
