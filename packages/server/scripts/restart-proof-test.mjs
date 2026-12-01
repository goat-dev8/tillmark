#!/usr/bin/env node
/**
 * Restart-proof test for the Tillmark invoice server on Postgres.
 *
 *   DATABASE_URL=postgres://user:pass@host:5432/db \
 *     npx tsx scripts/restart-proof-test.mjs
 *
 * (Run with tsx: the signed-invoice fixture imports @tillmark/shared.)
 *
 * What it proves, end to end over HTTP against the real server:
 *  1. Server #1 boots against DATABASE_URL (/health reports
 *     storeBackend "postgres") and stores a signed invoice via
 *     POST /invoices; GET /i/<id> returns it.
 *  2. Server #1 is killed (SIGTERM).
 *  3. Server #2 boots against the SAME DATABASE_URL but a DIFFERENT,
 *     EMPTY disk data dir — so anything it serves can only have come
 *     from Postgres, not from a disk file.
 *  4. GET /i/<id> on server #2 still returns the invoice, byte-equal,
 *     and /health reports the same invoice count.
 *
 * Exit 0 + "RESTART-PROOF PASS" on success, exit 1 + "RESTART-PROOF
 * FAIL" otherwise. Requires DATABASE_URL; refuses to run without it
 * (a disk-only run would prove nothing about Postgres).
 * No secrets are involved; the invoice key is freshly generated.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mldsa87 } from "@qorechain/pqc";
import { toHex } from "viem";
import {
  invoiceDigest,
  invoiceSignedMessageBytes,
  orderIdHash,
} from "@tillmark/shared";

const serverDir = join(fileURLToPath(import.meta.url), "..", "..");
const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
if (!databaseUrl) {
  console.error("restart-proof-test: DATABASE_URL is not set — refusing to run (a disk-only run proves nothing).");
  process.exit(2);
}

const runId = randomBytes(4).toString("hex");
const PORT = 34100 + Math.floor(Math.random() * 800);
const BASE = `http://localhost:${PORT}`;
let failures = 0;
function check(ok, label, extra = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failures++;
}

async function waitForHealth(timeoutMs = 90_000) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(5_000) });
      if (res.ok) return await res.json();
    } catch {
      // not up yet
    }
    if (Date.now() - start > timeoutMs) throw new Error(`server ${BASE} did not come up`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function startServer(dataDir) {
  // Spawn tsx directly (not via npx): SIGTERM must reach the server
  // process itself, or a killed npx can orphan the server on the port.
  const tsxBin = join(serverDir, "..", "..", "node_modules", ".bin", "tsx");
  const proc = spawn(process.execPath, [tsxBin, "src/index.ts"], {
    cwd: serverDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      PORT: String(PORT),
      PUBLIC_URL: BASE,
      TILLMARK_DATA_DIR: dataDir,
      INDEXER_URL: "http://localhost:9", // unreachable: status must degrade honestly
    },
    stdio: "pipe",
  });
  proc.stdout?.on("data", (d) => process.stdout.write(`[server] ${d}`));
  proc.stderr?.on("data", (d) => process.stderr.write(`[server] ${d}`));
  return proc;
}

async function waitExit(proc, timeoutMs = 10_000) {
  if (proc.exitCode !== null) return true;
  return await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function stopServer(proc) {
  if (!proc || proc.exitCode !== null) return;
  proc.kill("SIGTERM");
  const exited = await waitExit(proc);
  if (!exited) proc.kill("SIGKILL");
  await waitExit(proc);
}

function signedInvoice() {
  const { publicKey, secretKey } = mldsa87.keygen();
  const orderId = `ORDER-RESTART-${runId}`;
  const body = {
    version: "tillmark-invoice-v1",
    chainId: 9800,
    contract: "0x1111111111111111111111111111111111111111",
    merchant: "0x2222222222222222222222222222222222222222",
    payee: "0x3333333333333333333333333333333333333333",
    amount: "1000000000000000000",
    denom: "uqor",
    orderId,
    orderIdHash: orderIdHash(orderId),
    expiryBlock: 99999999,
    nonce: "77",
  };
  const signature = toHex(mldsa87.sign(secretKey, invoiceSignedMessageBytes(body)));
  return { body, signature, publicKey: toHex(publicKey) };
}

const dirA = mkdtempSync(join(tmpdir(), "tillmark-restart-a-"));
const dirB = mkdtempSync(join(tmpdir(), "tillmark-restart-b-"));
let proc = null;
try {
  // --- server #1: write via HTTP -------------------------------------
  proc = startServer(dirA);
  const health1 = await waitForHealth();
  check(health1.storeBackend === "postgres", "server #1 reports storeBackend postgres", JSON.stringify(health1));
  const countBefore = health1.invoices ?? -1;

  const inv = signedInvoice();
  const createdRes = await fetch(`${BASE}/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body: inv.body, signature: inv.signature, publicKey: inv.publicKey }),
    signal: AbortSignal.timeout(60_000),
  });
  const created = await createdRes.json();
  check(createdRes.status === 201, "POST /invoices stores the invoice (201)", `status=${createdRes.status}`);
  check(created.digest === invoiceDigest(inv.body), "created digest matches the signed body");
  const id = created.id;
  const get1 = await fetch(`${BASE}/i/${id}`);
  const env1 = (await get1.json());
  check(get1.status === 200 && env1.digest === created.digest && env1.signature === inv.signature, "GET /i/<id> returns the invoice on server #1");
  const healthAfterPost = (await (await fetch(`${BASE}/health`)).json());
  check(healthAfterPost.invoices === countBefore + 1, "health invoice count grew by 1", `before=${countBefore} after=${healthAfterPost.invoices}`);

  // --- kill + restart with an EMPTY disk dir --------------------------
  await stopServer(proc);
  proc = null;
  console.log("server #1 killed; restarting with a fresh empty data dir (Postgres must be the only source) …");
  proc = startServer(dirB);
  const health2 = await waitForHealth();
  check(health2.storeBackend === "postgres", "server #2 reports storeBackend postgres");
  check(health2.startedAt !== health1.startedAt, "server #2 is a genuinely new process (startedAt changed)", `before=${health1.startedAt} after=${health2.startedAt}`);
  check(health2.invoices === countBefore + 1, "health invoice count survived the restart", `count=${health2.invoices}`);
  const get2 = await fetch(`${BASE}/i/${id}`);
  const env2 = await get2.json();
  check(get2.status === 200, "GET /i/<id> returns the invoice on server #2 after restart", `status=${get2.status}`);
  // Compare canonically (sorted keys): Postgres JSONB normalises key
  // order on write, so a raw JSON.stringify comparison would fail on
  // ordering alone even when the content is identical.
  const canonical = (v) => {
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  };
  check(
    env2.digest === created.digest && env2.signature === inv.signature && canonical(env2.body) === canonical(inv.body),
    "invoice is byte-equal after restart (digest + signature + body)",
  );
} catch (e) {
  console.error(`RESTART-PROOF FAIL: ${e instanceof Error ? e.message : String(e)}`);
  failures++;
} finally {
  if (proc) await stopServer(proc);
  rmSync(dirA, { recursive: true, force: true });
  rmSync(dirB, { recursive: true, force: true });
}

if (failures === 0) {
  console.log("RESTART-PROOF PASS: invoice survived a server kill + restart from Postgres alone.");
  process.exit(0);
}
console.error(`RESTART-PROOF FAIL: ${failures} check(s) failed.`);
process.exit(1);
