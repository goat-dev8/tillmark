import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { createStore, type InvoiceEnvelope } from "../src/store.js";

const HAS_PG = Boolean(process.env.DATABASE_URL);

function envelope(id: string): InvoiceEnvelope {
  return {
    id,
    body: {
      version: "tillmark-invoice-v1",
      chainId: 9800,
      contract: "0x1111111111111111111111111111111111111111",
      merchant: "0x2222222222222222222222222222222222222222",
      payee: "0x3333333333333333333333333333333333333333",
      amount: "1000000000000000000",
      denom: "uqor",
      orderId: `ORDER-${id}`,
      orderIdHash: `0x${"ab".repeat(32)}`,
      expiryBlock: 99999999,
      nonce: "1",
    },
    signature: `0x${"cd".repeat(4627)}`,
    message: "pay 1 QOR",
    signedMessage: "signed:pay 1 QOR",
    digest: `0x${id}${"00".repeat(24)}`,
    createdAt: "2026-12-01T23:00:00.000Z",
  };
}

describe("invoice store (disk)", () => {
  // Disk tests must see DATABASE_URL unset even when the suite runs
  // with it set (the PG describe below needs it set).
  const savedDatabaseUrl = process.env.DATABASE_URL;
  beforeEach(() => {
    delete process.env.DATABASE_URL;
  });
  afterEach(() => {
    if (savedDatabaseUrl !== undefined) process.env.DATABASE_URL = savedDatabaseUrl;
  });

  it("round-trips put/get/list/count and leaves no temp files", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tillmark-store-"));
    try {
      const store = await createStore(dir);
      expect(store.backend).toBe("disk");
      expect(await store.count()).toBe(0);
      await store.put(envelope("aabbccddeeff0011"));
      await store.put(envelope("aabbccddeeff0012"));
      expect(await store.count()).toBe(2);
      const got = await store.get("aabbccddeeff0011");
      expect(got?.digest).toBe(envelope("aabbccddeeff0011").digest);
      expect((await store.list()).map((e) => e.id)).toEqual(["aabbccddeeff0011", "aabbccddeeff0012"]);
      expect(await store.get("0000000000000000")).toBeUndefined();
      // The live file is valid JSON and no .tmp-* litter is left behind.
      const raw = await readFile(path.join(dir, "invoices.json"), "utf8");
      expect(JSON.parse(raw)["aabbccddeeff0011"].id).toBe("aabbccddeeff0011");
      const files = await readdir(dir);
      expect(files.filter((f) => f.includes(".tmp-"))).toEqual([]);
      await store.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a corrupt invoices.json is quarantined and boot refuses to start empty", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tillmark-store-corrupt-"));
    try {
      await writeFile(path.join(dir, "invoices.json"), "{ torn json,,,");
      await expect(createStore(dir)).rejects.toThrow(/corrupt invoice store/);
      const files = await readdir(dir);
      expect(files).not.toContain("invoices.json");
      expect(files.filter((f) => f.startsWith("invoices.json.corrupt-"))).toHaveLength(1);
      // The quarantined bytes are the original torn bytes, not a reset.
      const quarantined = files.find((f) => f.startsWith("invoices.json.corrupt-"))!;
      expect(await readFile(path.join(dir, quarantined), "utf8")).toBe("{ torn json,,,");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wrong-shape invoices.json (JSON array) is quarantined, not accepted", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tillmark-store-shape-"));
    try {
      await writeFile(path.join(dir, "invoices.json"), JSON.stringify([envelope("aabbccddeeff0011")]));
      await expect(createStore(dir)).rejects.toThrow(/corrupt invoice store/);
      const files = await readdir(dir);
      expect(files.filter((f) => f.startsWith("invoices.json.corrupt-"))).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("put replaces the same id (anti-squat replace semantics)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tillmark-store-replace-"));
    try {
      const store = await createStore(dir);
      const first = envelope("aabbccddeeff0021");
      await store.put(first);
      const second = { ...first, signature: `0x${"ef".repeat(4627)}` };
      await store.put(second);
      expect(await store.count()).toBe(1);
      expect((await store.get("aabbccddeeff0021"))?.signature).toBe(second.signature);
      await store.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!HAS_PG)("invoice store (postgres)", () => {
  it("round-trips put/get/list/count across two store instances (restart)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tillmark-store-pg-"));
    const suffix = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
    const id = `beef${suffix}cafe`;
    try {
      const s1 = await createStore(dir);
      expect(s1.backend).toBe("postgres");
      const before = await s1.count();
      await s1.put(envelope(id));
      expect(await s1.count()).toBe(before + 1);
      await s1.close();

      // A new instance = a restart: the row must still be there.
      const s2 = await createStore(dir);
      expect(s2.backend).toBe("postgres");
      const got = await s2.get(id);
      expect(got?.digest).toBe(envelope(id).digest);
      expect(got?.signature).toBe(envelope(id).signature);
      expect(got?.createdAt).toBe("2026-12-01T23:00:00.000Z");
      expect((await s2.list()).some((e) => e.id === id)).toBe(true);
      expect(await s2.count()).toBe(before + 1);
      // Re-put of the same envelope is an upsert, not a duplicate.
      await s2.put(envelope(id));
      expect(await s2.count()).toBe(before + 1);
      await s2.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
