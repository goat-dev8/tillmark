/**
 * Invoice store: JSON file on disk (./data by default, TILLMARK_DATA_DIR).
 * No database, no secrets. Signatures are public by design.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InvoiceEnvelope } from "@tillmark/shared";

export interface Store {
  get(id: string): InvoiceEnvelope | undefined;
  put(envelope: InvoiceEnvelope): void;
  list(): InvoiceEnvelope[];
  count(): number;
}

export function createStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "invoices.json");
  let map: Record<string, InvoiceEnvelope> = {};
  if (existsSync(file)) {
    try {
      map = JSON.parse(readFileSync(file, "utf8")) as Record<string, InvoiceEnvelope>;
    } catch {
      map = {};
    }
  }
  const persist = () => writeFileSync(file, JSON.stringify(map, null, 2) + "\n");
  return {
    get: (id) => map[id],
    put: (envelope) => {
      map[envelope.id] = envelope;
      persist();
    },
    list: () => Object.values(map).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    count: () => Object.keys(map).length,
  };
}
