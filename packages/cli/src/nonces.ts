/**
 * Local nonce ledger: the CLI refuses to sign a second invoice with the same
 * (merchant, nonce) pair it has already signed on this machine. The contract
 * also enforces single use via paid[invoiceHash]; this ledger is the
 * off-chain guard against accidentally reusing a nonce.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function ledgerPath(): string {
  // Overridable for tests; default is the merchant's home directory.
  return process.env.TILLMARK_NONCE_LEDGER ?? join(homedir(), ".tillmark", "nonces.json");
}

type Ledger = Record<string, string[]>;

function loadLedger(): Ledger {
  const p = ledgerPath();
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Ledger;
  } catch {
    return {};
  }
}

function saveLedger(ledger: Ledger): void {
  const p = ledgerPath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(ledger, null, 2) + "\n", { mode: 0o600 });
}

/** True when this (merchant, nonce) was already signed by this CLI. */
export function nonceAlreadyUsed(merchant: string, nonce: string): boolean {
  const ledger = loadLedger();
  return (ledger[merchant.toLowerCase()] ?? []).includes(nonce);
}

/** Record a (merchant, nonce) pair as used. */
export function recordNonce(merchant: string, nonce: string): void {
  const ledger = loadLedger();
  const key = merchant.toLowerCase();
  const list = ledger[key] ?? [];
  if (!list.includes(nonce)) list.push(nonce);
  ledger[key] = list;
  saveLedger(ledger);
}
