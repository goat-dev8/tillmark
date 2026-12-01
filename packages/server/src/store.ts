/**
 * Invoice store: Postgres when DATABASE_URL is set, JSON file on disk
 * otherwise (./data by default, TILLMARK_DATA_DIR).
 *
 * Postgres is the durable store (paid Render DB, 1 Dec 2026): invoice
 * bodies + merchant signatures are off-chain and irreplaceable — the
 * disk file was wiped twice by Render restarts before a disk existed.
 * The disk store is the fallback so current deploys keep working
 * unchanged when DATABASE_URL is unset; it is NOT a silent fallback
 * when DATABASE_URL is set but the DB is unreachable — that throws at
 * boot, because silently writing to disk while Postgres is down would
 * split the data (disk writes the DB never sees).
 *
 * No secrets are ever stored here. Signatures are public by design.
 *
 * Disk durability (audit §2 flaw, fixed 1 Dec 2026): writes go through
 * a temp file + fsync + rename, so a crash mid-write can never tear the
 * live file. A corrupt existing file is quarantined aside
 * (invoices.json.corrupt-<timestamp>) and boot REFUSES to start empty:
 * silently resetting to {} destroyed data before; now it logs loudly
 * and throws, and an operator restores from the quarantine file or
 * from Postgres.
 */
import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import pg from "pg";
import type { InvoiceEnvelope } from "@tillmark/shared";

const { Pool } = pg;

export type StoreBackend = "postgres" | "disk";

export interface Store {
  backend: StoreBackend;
  get(id: string): Promise<InvoiceEnvelope | undefined>;
  put(envelope: InvoiceEnvelope): Promise<void>;
  list(): Promise<InvoiceEnvelope[]>;
  count(): Promise<number>;
  /** Release resources (ends the Postgres pool; no-op on disk). */
  close(): Promise<void>;
}

/** Keep in sync with scripts/migrate-invoices-to-postgres.mjs. */
export const INVOICES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  digest TEXT UNIQUE NOT NULL,
  body JSONB NOT NULL,
  signature TEXT NOT NULL,
  message TEXT NOT NULL,
  signed_message TEXT,
  created_at TIMESTAMPTZ NOT NULL
)`;

function corruptSuffix(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

/** Write `content` to `file` atomically: temp file + fsync + rename. */
function atomicWriteFileSync(file: string, content: string): void {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(tmp, content);
    const fd = openSync(tmp, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (e) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // best effort cleanup only
    }
    throw e;
  }
}

function rowToEnvelope(row: {
  id: string;
  digest: string;
  body: InvoiceEnvelope["body"];
  signature: string;
  message: string;
  signed_message: string | null;
  created_at: Date | string;
}): InvoiceEnvelope {
  return {
    id: row.id,
    body: row.body,
    signature: row.signature,
    message: row.message,
    ...(row.signed_message ? { signedMessage: row.signed_message } : {}),
    digest: row.digest,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

function createPostgresStore(databaseUrl: string): { store: Store; ready: Promise<void> } {
  // Render Postgres requires SSL for external connections; its
  // DATABASE_URL carries ?sslmode=require. Local/test URLs do not.
  const needsSsl = /[?&]sslmode=require/i.test(databaseUrl);
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 5,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  pool.on("error", (err) => {
    console.error(`[invoice-store] Postgres pool error: ${err instanceof Error ? err.message : String(err)}`);
  });
  const ready = (async () => {
    try {
      await pool.query(INVOICES_TABLE_SQL);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error(
        `[invoice-store] FATAL: DATABASE_URL is set but Postgres is unreachable or the invoices table could not be created: ${message}. ` +
          `Refusing to fall back to disk (that would split invoice data between disk and Postgres). ` +
          `Fix DATABASE_URL / the database and restart.`,
      );
      await pool.end().catch(() => undefined);
      throw e;
    }
  })();
  const store: Store = {
    backend: "postgres",
    get: async (id) => {
      await ready;
      const { rows } = await pool.query(
        "SELECT id, digest, body, signature, message, signed_message, created_at FROM invoices WHERE id = $1",
        [id],
      );
      return rows.length === 0 ? undefined : rowToEnvelope(rows[0]);
    },
    put: async (envelope) => {
      await ready;
      // Upsert: same id, new signature is the anti-squat replace
      // (index.ts only calls put after verifying the new signature).
      await pool.query(
        `INSERT INTO invoices (id, digest, body, signature, message, signed_message, created_at)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET
           digest = EXCLUDED.digest, body = EXCLUDED.body, signature = EXCLUDED.signature,
           message = EXCLUDED.message, signed_message = EXCLUDED.signed_message,
           created_at = EXCLUDED.created_at`,
        [
          envelope.id,
          envelope.digest,
          JSON.stringify(envelope.body),
          envelope.signature,
          envelope.message,
          envelope.signedMessage ?? null,
          envelope.createdAt,
        ],
      );
    },
    list: async () => {
      await ready;
      const { rows } = await pool.query(
        "SELECT id, digest, body, signature, message, signed_message, created_at FROM invoices ORDER BY created_at ASC, id ASC",
      );
      return rows.map(rowToEnvelope);
    },
    count: async () => {
      await ready;
      const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM invoices");
      return rows[0].n as number;
    },
    close: async () => {
      await pool.end();
    },
  };
  return { store, ready };
}

function createDiskStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "invoices.json");
  let map: Record<string, InvoiceEnvelope> = {};
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("invoices.json is not a JSON object");
      }
      map = parsed as Record<string, InvoiceEnvelope>;
    } catch (e) {
      const quarantine = `${file}.corrupt-${corruptSuffix()}`;
      try {
        renameSync(file, quarantine);
      } catch {
        // If even the quarantine rename fails, the corrupt file stays
        // in place — still refuse to start empty.
      }
      const message = e instanceof Error ? e.message : String(e);
      console.error(
        `[invoice-store] FATAL: ${file} is corrupt (${message}). ` +
          `Quarantined as ${quarantine}. Refusing to start with an empty invoice store — ` +
          `restore the file (or migrate from Postgres) and restart.`,
      );
      throw new Error(`corrupt invoice store ${file} quarantined as ${quarantine}: ${message}`);
    }
  }
  const persist = () => atomicWriteFileSync(file, JSON.stringify(map, null, 2) + "\n");
  return {
    backend: "disk",
    get: async (id) => map[id],
    put: async (envelope) => {
      map[envelope.id] = envelope;
      persist();
    },
    list: async () => Object.values(map).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    count: async () => Object.keys(map).length,
    close: async () => undefined,
  };
}

/**
 * DATABASE_URL set → Postgres (table created on boot if missing).
 * DATABASE_URL unset → the existing disk store, behaviour unchanged.
 * DATABASE_URL set but DB unreachable → throws at boot (no silent
 * disk fallback; see the header comment).
 */
export async function createStore(dataDir: string): Promise<Store> {
  const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
  if (databaseUrl) {
    const { store, ready } = createPostgresStore(databaseUrl);
    await ready;
    console.log("[invoice-store] backend: postgres (DATABASE_URL)");
    return store;
  }
  console.log("[invoice-store] backend: disk (DATABASE_URL unset)");
  return createDiskStore(dataDir);
}
