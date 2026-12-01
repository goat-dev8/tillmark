import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Regression for the 14-vs-18 snapshot drift (29 Nov 2026): the ledger
// read 6/14/6 while /check already evidenced more refusals than the
// snapshot counted. The counts must never drift from the hash lists
// again, and every refusal hash in the snapshot must also be listed
// on /check, so the ledger, the snapshot and /check always agree.
const SNAPSHOT_PATH = join(__dirname, '../../../public/snapshot.json');
const CHECK_PAGE_PATH = join(__dirname, '../../pages/CheckPage.tsx');

describe('recorded snapshot consistency', () => {
  it('counts match the hash lists exactly', () => {
    const s = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));
    expect(s.paid).toBe(s.paid_txs.length);
    expect(s.refusals).toBe(s.refusal_txs.length);
    expect(s.invoices).toBe(s.invoice_hashes.length);
    expect(s.refusals).toBe(18);
    expect(s.paid).toBe(9);
    expect(s.invoices).toBe(9);
  });

  it('every hash is a unique 0x 64-hex string', () => {
    const s = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));
    const all: string[] = [...s.paid_txs, ...s.refusal_txs, ...s.invoice_hashes];
    for (const h of all) expect(h).toMatch(/^0x[0-9a-f]{64}$/);
    expect(new Set(all).size).toBe(all.length);
  });

  it('every snapshot refusal hash is listed on /check', () => {
    const s = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));
    const checkPage = readFileSync(CHECK_PAGE_PATH, 'utf8');
    for (const h of s.refusal_txs as string[]) {
      expect(checkPage).toContain(h);
    }
  });

  it('every snapshot paid tx is listed on /check', () => {
    const s = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));
    const checkPage = readFileSync(CHECK_PAGE_PATH, 'utf8');
    // /check lists all five v2 genuine pays: the three in the snapshot
    // plus demo-001 (docs/DEPLOY.md) and demo-004 (paid 30 Nov 2026).
    // The four v1 pays are in the snapshot and docs/DEPLOY.md only.
    // (Snapshot refreshed 1 Dec 2026: all five v2 pays are now in it.)
    const v2Pays = s.paid_txs.filter((h: string) =>
      ['0xc66d90a035076a4b092a260879a6d846a71b5a01d9e7f96014e0c4f585319267', '0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a', '0x2df332747fc085665c61259ea2e9da9aebef040c232972aeeb24d72f1d5b7af9', '0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e', '0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d'].includes(h),
    );
    expect(v2Pays).toHaveLength(5);
    for (const h of v2Pays) expect(checkPage).toContain(h);
    expect(checkPage).toContain('0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e');
    expect(checkPage).toContain('0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d');
  });
});
