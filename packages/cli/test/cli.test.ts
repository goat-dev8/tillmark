import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mldsa87 } from "@qorechain/pqc";
import { isDegeneratePqPublicKey } from "@qorechain/qoresign";
import { toHex } from "viem";
import {
  buildInvoiceMessage,
  hexToBytes,
  invoiceMessageBytes,
  invoiceSignedMessageBytes,
  merchantRegistrationSignedBytes,
  orderIdHash,
  ML_DSA_87_SECRET_KEY_LENGTH,
} from "@tillmark/shared";
import { generateKeyFile, loadKeyFile } from "../src/keyfile.js";

const CLI = join(import.meta.dirname, "..", "src", "index.ts");

function runCli(args: string[], env: Record<string, string> = {}): string {
  return execFileSync("npx", ["tsx", CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 120_000,
  });
}

const CONTRACT = "0x1111111111111111111111111111111111111111";
const MERCHANT = "0x2222222222222222222222222222222222222222";
const PAYEE = "0x3333333333333333333333333333333333333333";

describe("key files", () => {
  it("generates a 0600 key file whose secret matches the public key", () => {
    const dir = mkdtempSync(join(tmpdir(), "tillmark-key-"));
    const path = join(dir, "merchant.key.json");
    const file = generateKeyFile(path, false);
    expect((statSync(path).mode & 0o777)).toBe(0o600);
    expect(file.publicKey).toMatch(/^0x[0-9a-f]{5184}$/);
    expect(file.secretKey).toMatch(/^0x[0-9a-f]{9792}$/);
    const loaded = loadKeyFile(path);
    expect(loaded.publicKeyHex).toBe(file.publicKey);
    // The secret key's private parts (past the first 32 bytes, which ML-DSA
    // shares with the public key as the seed rho) never appear in public output.
    expect(JSON.stringify({ publicKey: file.publicKey })).not.toContain(file.secretKey.slice(2 + 200, 2 + 264));
  });

  it("refuses to overwrite without --force and refuses a loose-permission file", () => {
    const dir = mkdtempSync(join(tmpdir(), "tillmark-key-"));
    const path = join(dir, "merchant.key.json");
    generateKeyFile(path, false);
    expect(() => generateKeyFile(path, false)).toThrow(/already exists/);
    chmodSync(path, 0o644); // writeFileSync mode only applies on creation
    expect(() => loadKeyFile(path)).toThrow(/mode 644/);
  });

  it("refuses a degenerate public key", () => {
    const degenerate = new Uint8Array(2592); // all-zero t1 part
    expect(isDegeneratePqPublicKey(degenerate)).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "tillmark-key-"));
    const path = join(dir, "bad.key.json");
    const { secretKey } = mldsa87.keygen();
    writeFileSync(
      path,
      JSON.stringify({ version: 1, algorithm: "ml-dsa-87", publicKey: toHex(degenerate), secretKey: toHex(secretKey) }),
      { mode: 0o600 },
    );
    expect(() => loadKeyFile(path)).toThrow(/degenerate/);
  });
});

describe("sign / verify round-trip with a real ML-DSA-87 keypair", () => {
  it("signs the prefixed canonical message bytes and verifies with the public key", () => {
    const { publicKey, secretKey } = mldsa87.keygen();
    expect(secretKey.length).toBe(ML_DSA_87_SECRET_KEY_LENGTH);
    const body = {
      chainId: 9800 as const,
      contract: CONTRACT,
      merchant: MERCHANT,
      payee: PAYEE,
      amount: "1000000000000000000",
      denom: "uqor",
      orderIdHash: orderIdHash("ORDER-1"),
      expiryBlock: 11000000,
      nonce: "1",
    };
    const message = buildInvoiceMessage(body);
    // The key signs PREFIX + canonical message (what QoreX signArbitrary
    // produces and the contract verifies); a raw-message signature must
    // NOT verify against the signed bytes.
    const sig = mldsa87.sign(secretKey, invoiceSignedMessageBytes(body));
    expect(sig.length).toBe(4627);
    expect(mldsa87.verify(publicKey, invoiceSignedMessageBytes(body), sig)).toBe(true);
    expect(mldsa87.verify(publicKey, invoiceMessageBytes(body), sig)).toBe(false);
    // a swapped payee breaks the signature — the exact attack the contract refuses
    const tampered = buildInvoiceMessage({ ...body, payee: "0x4444444444444444444444444444444444444444" });
    expect(tampered).not.toBe(message);
    expect(mldsa87.verify(publicKey, new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|${tampered}`), sig)).toBe(false);
  });
});

describe("CLI end to end (spawned)", () => {
  it("keygen -> sign-invoice -> verify-invoice, secret never in stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "tillmark-cli-"));
    const ledger = join(dir, "nonces.json");
    const keyPath = join(dir, "merchant.key.json");
    const keygenOut = JSON.parse(runCli(["keygen", "--out", keyPath]));
    expect(keygenOut.publicKey).toMatch(/^0x[0-9a-f]{5184}$/);
    const secretHex = (JSON.parse(readFileSync(keyPath, "utf8")) as { secretKey: string }).secretKey;
    expect(keygenOut).not.toBeNull();
    // check a private slice of the secret (past the shared seed prefix)
    expect(JSON.stringify(keygenOut)).not.toContain(secretHex.slice(2 + 200, 2 + 264));

    const signed = JSON.parse(
      runCli(
        [
          "sign-invoice",
          "--merchant-key", keyPath,
          "--contract", CONTRACT,
          "--merchant", MERCHANT,
          "--payee", PAYEE,
          "--amount-qor", "1.5",
          "--order-id", "ORDER-CLI-1",
          "--expiry-block", "99999999",
          "--nonce", "42",
          "--no-registration-check",
        ],
        { TILLMARK_NONCE_LEDGER: ledger },
      ),
    );
    expect(signed.body.amount).toBe("1500000000000000000");
    expect(signed.signature).toMatch(/^0x[0-9a-f]{9254}$/);
    expect(signed.digest).toMatch(/^0x[0-9a-f]{64}$/);
    expect(signed.message).toContain("tillmark-invoice-v1|qorechain-diana|9800|");
    expect(signed.signedMessage).toBe(`qorechain-msg-v1|qorechain-diana|${signed.message}`);
    expect(signed.qr).not.toContain(signed.signature.slice(2, 100));
    expect(JSON.stringify(signed)).not.toContain(secretHex.slice(2 + 200, 2 + 264));

    const invoicePath = join(dir, "invoice.json");
    writeFileSync(invoicePath, JSON.stringify(signed));
    const verified = JSON.parse(runCli(["verify-invoice", "--invoice", invoicePath, "--pubkey", keygenOut.publicKey]));
    expect(verified.valid).toBe(true);
    expect(verified.digest).toBe(signed.digest);
  }, 120_000);

  it("sign-registration signs PREFIX + tillmark:merchant data (Pattern A)", () => {
    const dir = mkdtempSync(join(tmpdir(), "tillmark-cli-"));
    const keyPath = join(dir, "merchant.key.json");
    const keygenOut = JSON.parse(runCli(["keygen", "--out", keyPath]));
    const reg = JSON.parse(
      runCli([
        "sign-registration",
        "--merchant-key", keyPath,
        "--merchant", MERCHANT,
        "--name", "My Shop",
        "--payout", PAYEE,
        "--no-registration-check",
      ]),
    );
    expect(reg.merchant).toBe(MERCHANT);
    expect(reg.name).toBe("My Shop");
    expect(reg.payout).toBe(PAYEE);
    expect(reg.data).toBe(`tillmark:merchant|My Shop|${PAYEE}`);
    expect(reg.signedMessage).toBe(`qorechain-msg-v1|qorechain-diana|${reg.data}`);
    expect(reg.signature).toMatch(/^0x[0-9a-f]{9254}$/);
    // The signature verifies against the key file public key over the
    // prefixed bytes — and NOT over the raw data.
    expect(
      mldsa87.verify(
        hexToBytes(keygenOut.publicKey as `0x${string}`),
        merchantRegistrationSignedBytes("My Shop", PAYEE),
        hexToBytes(reg.signature as `0x${string}`),
      ),
    ).toBe(true);
    expect(
      mldsa87.verify(
        hexToBytes(keygenOut.publicKey as `0x${string}`),
        new TextEncoder().encode(reg.data as string),
        hexToBytes(reg.signature as `0x${string}`),
      ),
    ).toBe(false);
  }, 120_000);

  it("sign-registration refuses a pipe in the shop name", () => {
    const dir = mkdtempSync(join(tmpdir(), "tillmark-cli-"));
    const keyPath = join(dir, "merchant.key.json");
    runCli(["keygen", "--out", keyPath]);
    expect(() =>
      runCli([
        "sign-registration",
        "--merchant-key", keyPath,
        "--merchant", MERCHANT,
        "--name", "A|B",
        "--payout", PAYEE,
        "--no-registration-check",
      ]),
    ).toThrow(/\| or control/);
  }, 120_000);

  it("refuses to re-sign the same (merchant, nonce) twice", () => {
    const dir = mkdtempSync(join(tmpdir(), "tillmark-cli-"));
    const ledger = join(dir, "nonces.json");
    const env = { TILLMARK_NONCE_LEDGER: ledger };
    const keyPath = join(dir, "merchant.key.json");
    runCli(["keygen", "--out", keyPath]);
    const args = [
      "sign-invoice",
      "--merchant-key", keyPath,
      "--contract", CONTRACT,
      "--merchant", MERCHANT,
      "--payee", PAYEE,
      "--amount", "1000",
      "--order-id", "ORDER-REPLAY",
      "--expiry-block", "99999999",
      "--nonce", "7",
      "--no-registration-check",
    ];
    runCli(args, env);
    expect(() => runCli(args, env)).toThrow(/already used/);
  }, 120_000);
});

describe("status against live Diana (read-only)", () => {
  it("reports an unregistered address as not ready", async () => {
    const out = JSON.parse(runCli(["status", "0x0000000000000000000000000000000000000001", "--json"]));
    expect(out.address).toBe("0x0000000000000000000000000000000000000001");
    expect(out.readyToReceive).toBe(false);
  }, 60_000);
});
