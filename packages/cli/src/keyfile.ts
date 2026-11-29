/**
 * Merchant key files.
 *
 * A key file is JSON: { version: 1, algorithm: "ml-dsa-87",
 *   publicKey: "0x…", secretKey: "0x…" }.
 * The secret key is 4,896 bytes (ML-DSA-87). The file is created with mode
 * 0600 and loading refuses a file that is readable by anyone else.
 * The secret is NEVER printed, logged, or included in any output.
 * No mnemonic is ever read: there is no --mnemonic flag anywhere in this CLI.
 */
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mldsa87 } from "@qorechain/pqc";
import { isDegeneratePqPublicKey } from "@qorechain/qoresign";
import { hexToBytes, isHex, toHex } from "viem";
import {
  ML_DSA_87_PUBLIC_KEY_LENGTH,
  ML_DSA_87_SECRET_KEY_LENGTH,
} from "@tillmark/shared";

export interface MerchantKeyFile {
  version: 1;
  algorithm: "ml-dsa-87";
  publicKey: string;
  secretKey: string;
}

export interface LoadedMerchantKey {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  publicKeyHex: string;
}

function assertHexLength(hex: string, bytes: number, what: string): void {
  if (!isHex(hex) || hex.length !== 2 + bytes * 2) {
    throw new Error(`${what} must be lowercase 0x hex of exactly ${bytes} bytes`);
  }
  if (hex !== hex.toLowerCase()) throw new Error(`${what} must be lowercase hex`);
}

/** Generate a fresh ML-DSA-87 keypair and write it with mode 0600. */
export function generateKeyFile(path: string, force: boolean): MerchantKeyFile {
  if (existsSync(path) && !force) {
    throw new Error(`key file already exists: ${path} (pass --force to overwrite)`);
  }
  const { publicKey, secretKey } = mldsa87.keygen();
  if (isDegeneratePqPublicKey(publicKey)) {
    // Astronomically unlikely from a random keygen; refuse anyway.
    throw new Error("generated key is degenerate; refusing to save it");
  }
  const file: MerchantKeyFile = {
    version: 1,
    algorithm: "ml-dsa-87",
    publicKey: toHex(publicKey),
    secretKey: toHex(secretKey),
  };
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
  return file;
}

/** Load and validate a merchant key file. Never returns anything printable as a secret. */
export function loadKeyFile(path: string): LoadedMerchantKey {
  const st = statSync(path);
  const mode = st.mode & 0o777;
  if (mode & 0o077) {
    throw new Error(
      `refusing to load key file with loose permissions: ${path} is mode ${mode.toString(8)} (must be 0600). Run: chmod 600 ${path}`,
    );
  }
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof raw !== "object" || raw === null) throw new Error("key file is not a JSON object");
  const obj = raw as Record<string, unknown>;
  if ("mnemonic" in obj || "seedPhrase" in obj || "seed" in obj) {
    throw new Error("key file looks like it contains a mnemonic/seed — refusing to load it");
  }
  if (obj.version !== 1 || obj.algorithm !== "ml-dsa-87") {
    throw new Error("key file must have version 1 and algorithm ml-dsa-87");
  }
  if (typeof obj.publicKey !== "string" || typeof obj.secretKey !== "string") {
    throw new Error("key file must contain publicKey and secretKey hex strings");
  }
  assertHexLength(obj.publicKey, ML_DSA_87_PUBLIC_KEY_LENGTH, "publicKey");
  assertHexLength(obj.secretKey, ML_DSA_87_SECRET_KEY_LENGTH, "secretKey");
  const publicKey = hexToBytes(obj.publicKey as `0x${string}`);
  const secretKey = hexToBytes(obj.secretKey as `0x${string}`);
  if (isDegeneratePqPublicKey(publicKey)) {
    throw new Error("refusing degenerate ML-DSA-87 public key (t1 part is all zero — forgeable)");
  }
  if (secretKey.every((b) => b === 0)) {
    throw new Error("refusing all-zero secret key");
  }
  // The secret key must actually match the public key.
  const check = mldsa87.sign(secretKey, new TextEncoder().encode("tillmark-key-check"));
  if (!mldsa87.verify(publicKey, new TextEncoder().encode("tillmark-key-check"), check)) {
    throw new Error("secret key does not match the public key in this key file");
  }
  return { publicKey, secretKey, publicKeyHex: (obj.publicKey as string).toLowerCase() };
}
