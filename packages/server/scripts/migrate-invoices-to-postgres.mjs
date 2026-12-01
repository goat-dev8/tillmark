#!/usr/bin/env node
/**
 * Migrate the Tillmark disk invoice store into Postgres — one-shot,
 * idempotent (safe to re-run).
 *
 *   DATABASE_URL=postgres://user:pass@host:5432/db \
 *     node scripts/migrate-invoices-to-postgres.mjs [--file <path>]
 *
 * --file defaults to $TILLMARK_DATA_DIR/invoices.json, else
 * ./data/invoices.json. The file is only READ (never modified).
 *
 * Behaviour:
 * - Creates the invoices table if missing (same DDL as
 *   src/store.ts INVOICES_TABLE_SQL — keep in sync).
 * - Inserts every envelope; rows already present (same id) are
 *   skipped via ON CONFLICT (id) DO NOTHING, so re-runs are safe.
 * - A row whose digest collides with a different id is skipped and
 *   counted (cannot happen for genuine envelopes: id is derived from
 *   the digest — it would mean a hand-edited file).
 * - If the file does not exist there is nothing to migrate (the live
 *   file was likely already lost to a pre-disk restart — see the audit
 *   §7; the DB then starts empty and fills from new publishes).
 * - If the file is corrupt, the script exits 1 WITHOUT touching it:
 *   restore/quarantine it by hand first (src/store.ts quarantines on
 *   boot, this script never writes the file).
 * - No secrets are involved: invoices carry public signatures only.
 * - Requires DATABASE_URL; refuses to run without it.
 *
 * Exit 0 on success (including "nothing to migrate"). Prints
 * inserted / skipped / total counts.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const { Pool } = pg;

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
if (!databaseUrl) {
  console.error("migrate-invoices-to-postgres: DATABASE_URL is not set — refusing to run.");
  process.exit(2);
}
const file = arg("--file") ?? join(process.env.TILLMARK_DATA_DIR ?? join(process.cwd(), "data"), "invoices.json");
if (!existsSync(file)) {
  console.log(`migrate-invoices-to-postgres: no file at ${file} — nothing to migrate (DB starts empty).`);
  process.exit(0);
}

let map;
try {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("not a JSON object");
  }
  map = parsed;
} catch (e) {
  console.error(
    `migrate-invoices-to-postgres: ${file} is corrupt (${e instanceof Error ? e.message : String(e)}). ` +
      `Not migrating anything — restore or quarantine the file by hand first.`,
  );
  process.exit(1);
}

const entries = Object.values(map);
const needsSsl = /[?&]sslmode=require/i.test(databaseUrl);
const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
  ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
});

let inserted = 0;
let skipped = 0;
try {
  await pool.query(`CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    digest TEXT UNIQUE NOT NULL,
    body JSONB NOT NULL,
    signature TEXT NOT NULL,
    message TEXT NOT NULL,
    signed_message TEXT,
    created_at TIMESTAMPTZ NOT NULL
  )`);
  for (const envelope of entries) {
    try {
      const { rowCount } = await pool.query(
        `INSERT INTO invoices (id, digest, body, signature, message, signed_message, created_at)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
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
      if (rowCount === 1) inserted++;
      else skipped++;
    } catch (e) {
      console.error(
        `migrate-invoices-to-postgres: skipping ${envelope.id} (${e instanceof Error ? e.message : String(e)})`,
      );
      skipped++;
    }
  }
  console.log(
    `migrate-invoices-to-postgres: done — inserted ${inserted}, skipped ${skipped}, total in file ${entries.length}.`,
  );
} finally {
  await pool.end();
}
