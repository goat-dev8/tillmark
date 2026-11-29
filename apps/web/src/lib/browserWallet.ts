/**
 * In-browser payer wallet — PAYER ONLY.
 *
 * By the Tillmark plan (CHECKOUT_PLAN.md §2): "Payer-side wallet: any EVM
 * wallet, or QoreX" and "Accounts without a PQ key pay with a plain EVM
 * transaction." A fresh browser wallet is a classical-key account with no
 * registered PQ key, so — funded with testnet QOR — it genuinely can pay a
 * real invoice on chain with a plain EVM transaction. That is the one path
 * this wallet offers.
 *
 * What it NEVER does: sign merchant invoices. Merchant invoices are signed
 * with the merchant's ML-DSA-87 secret, which "stays in the merchant's own
 * device (QoreX or the companion), never in the web page" — a browser wallet
 * holds a classical secp256k1 key only and cannot produce an ML-DSA-87
 * signature. There is no "sign invoice with browser wallet" anywhere in the
 * UI, and this module has no invoice-signing function.
 *
 * The payer caveat from the same plan also applies here: an EVM transaction
 * from an account that HOLDS a registered PQ key needs an open EVM window
 * listing the checkout contract — a plain transaction from such an account
 * will not go through. So before this wallet pays, the page reads
 * `pqcKeyStatus` for its address: if a key is registered (for example the
 * user restored a seed that is already PQ-registered), the pay is refused
 * with instructions to import the seed into QoreX instead.
 *
 * Storage: the mnemonic is stored ONLY as an AES-GCM ciphertext under a key
 * derived from the user's password (PBKDF2, 210,000 iterations). Plaintext
 * keys never touch localStorage. The derived addresses are public and are
 * stored in the clear so the locked panel can show the funding address.
 * Keys live in memory only while unlocked, and locking wipes them.
 */
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { HDKey } from '@scure/bip32';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { bech32 } from '@scure/base';
import { CHAIN_ID, rpc } from './chain';
import type { EIP1193Provider } from './wallet';

export const EVM_DERIVATION_PATH = "m/44'/60'/0'/0/0";
export const QOR_DERIVATION_PATH = "m/44'/118'/0'/0/0";
export const BROWSER_WALLET_VAULT_KEY = 'tm-browser-wallet-vault';
export const BROWSER_WALLET_ADDRESSES_KEY = 'tm-browser-wallet-addresses';
export const VAULT_KDF_ITERATIONS = 210_000;
export const MIN_PASSWORD_LENGTH = 8;

/** Shown wherever the browser wallet appears: it is a payer, never a merchant signer. */
export const PAYER_ONLY_TAG = 'Payer only — invoices are signed by the merchant in QoreX/CLI';

export const BROWSER_WALLET_LIMITS =
  'This browser wallet holds a classical key only. It can pay an invoice with a plain EVM transaction ' +
  '(no PQ key, no window needed) — but it cannot sign merchant invoices: those need the merchant\u2019s ' +
  'ML-DSA-87 secret, which never lives in a web page. The same seed phrase can be imported into QoreX ' +
  'later, so the addresses stay the same.';

export interface DerivedAddresses {
  evmAddress: string;
  qorAddress: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length % 2 !== 0) throw new Error('hex string has odd length');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/* ------------------------------------------------------------------ */
/* Seed + derivation (BIP-39 / BIP-32 / BIP-44).                      */
/* ------------------------------------------------------------------ */

/** A fresh 24-word mnemonic, generated locally with the platform RNG. */
export function createMnemonic(): string {
  return generateMnemonic(wordlist, 256);
}

export function isValidMnemonic(mnemonic: string): boolean {
  try {
    return validateMnemonic(mnemonic.trim().toLowerCase().replace(/\s+/g, ' '), wordlist);
  } catch {
    return false;
  }
}

function privateKeyAt(mnemonic: string, path: string): Uint8Array {
  const clean = mnemonic.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!isValidMnemonic(clean)) throw new Error('That seed phrase is not a valid BIP-39 mnemonic.');
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(clean));
  const child = root.derive(path);
  if (!child.privateKey) throw new Error(`Could not derive the key at ${path}.`);
  return child.privateKey;
}

/**
 * Both addresses from one seed: the EVM address (coin 60, the payer address
 * on Diana) and the QoreChain address (coin 118, the native-lane account).
 * The same seed imported into QoreX later gives these same two addresses.
 */
export function deriveAddresses(mnemonic: string): DerivedAddresses {
  const evmKey = privateKeyAt(mnemonic, EVM_DERIVATION_PATH);
  const evmPub = secp256k1.getPublicKey(evmKey, false);
  const evmAddress = `0x${bytesToHex(keccak_256(evmPub.slice(1)).slice(-20))}`;
  const qorKey = privateKeyAt(mnemonic, QOR_DERIVATION_PATH);
  const qorPub = secp256k1.getPublicKey(qorKey, true);
  const qorAddress = bech32.encode('qor', bech32.toWords(ripemd160(sha256(qorPub))));
  return { evmAddress, qorAddress };
}

/* ------------------------------------------------------------------ */
/* Encrypted vault: AES-GCM, key from the password via PBKDF2.        */
/* ------------------------------------------------------------------ */
export interface VaultFile {
  version: 1;
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

function b64encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}
function b64decode(s: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
}

async function vaultKey(password: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: VAULT_KDF_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptVault(mnemonic: string, password: string): Promise<VaultFile> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await vaultKey(password, salt);
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(mnemonic.trim()),
  );
  return {
    version: 1,
    kdf: 'PBKDF2-SHA-256',
    iterations: VAULT_KDF_ITERATIONS,
    salt: b64encode(salt),
    iv: b64encode(iv),
    data: b64encode(new Uint8Array(data)),
  };
}

/** Decrypts the vault. A wrong password and a tampered file fail alike — the
 *  caller must not be able to tell which, and neither is ever shown as a
 *  raw crypto error. */
export async function decryptVault(vault: VaultFile, password: string): Promise<string> {
  try {
    const key = await vaultKey(password, b64decode(vault.salt));
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64decode(vault.iv) as BufferSource },
      key,
      b64decode(vault.data),
    );
    const mnemonic = new TextDecoder().decode(plain);
    if (!isValidMnemonic(mnemonic)) throw new Error('bad vault');
    return mnemonic;
  } catch {
    throw new Error('Wrong password, or this key file is damaged.');
  }
}

/** The vault file as the user exports/imports it. Any shape problem is a
 *  plain-language error, never a stack trace. */
export function parseVaultFile(text: string): VaultFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not a Tillmark key file (not JSON).');
  }
  const v = parsed as Partial<VaultFile>;
  if (
    v.version !== 1 || v.kdf !== 'PBKDF2-SHA-256' ||
    typeof v.iterations !== 'number' || typeof v.salt !== 'string' ||
    typeof v.iv !== 'string' || typeof v.data !== 'string'
  ) {
    throw new Error('That file is not a Tillmark key file (wrong shape).');
  }
  return v as VaultFile;
}

export function loadVault(): VaultFile | null {
  try {
    const raw = localStorage.getItem(BROWSER_WALLET_VAULT_KEY);
    if (!raw) return null;
    return parseVaultFile(raw);
  } catch {
    return null;
  }
}
export function saveVault(vault: VaultFile): void {
  localStorage.setItem(BROWSER_WALLET_VAULT_KEY, JSON.stringify(vault));
}
export function clearVault(): void {
  try {
    localStorage.removeItem(BROWSER_WALLET_VAULT_KEY);
    localStorage.removeItem(BROWSER_WALLET_ADDRESSES_KEY);
  } catch {
    // Nothing to forget.
  }
}
export function loadStoredAddresses(): DerivedAddresses | null {
  try {
    const raw = localStorage.getItem(BROWSER_WALLET_ADDRESSES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DerivedAddresses>;
    if (typeof parsed.evmAddress === 'string' && typeof parsed.qorAddress === 'string') {
      return { evmAddress: parsed.evmAddress, qorAddress: parsed.qorAddress };
    }
    return null;
  } catch {
    return null;
  }
}
/** Addresses are public, not secrets — storing them lets the locked panel
 *  show the funding address without unlocking. */
export function saveStoredAddresses(addresses: DerivedAddresses): void {
  try {
    localStorage.setItem(BROWSER_WALLET_ADDRESSES_KEY, JSON.stringify(addresses));
  } catch {
    // Addresses are re-derived on unlock anyway.
  }
}

/* ------------------------------------------------------------------ */
/* Minimal RLP (Ethereum Yellow Paper) — byte strings and lists only. */
/* ------------------------------------------------------------------ */
function bigintToBytes(value: bigint): Uint8Array {
  if (value === 0n) return new Uint8Array(0);
  let hex = value.toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  return hexToBytes(hex);
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
function encodeLength(len: number, offset: number): Uint8Array {
  if (len < 56) return new Uint8Array([offset + len]);
  const lenBytes = bigintToBytes(BigInt(len));
  return concat(new Uint8Array([offset + 55 + lenBytes.length]), lenBytes);
}
/** RLP-encode a byte string, a bigint, or a list of those. */
export function rlpEncode(input: Uint8Array | bigint | unknown[]): Uint8Array {
  if (typeof input === 'bigint') return rlpEncode(bigintToBytes(input));
  if (Array.isArray(input)) {
    const body = concat(...input.map((item) => rlpEncode(item as Uint8Array | bigint | unknown[])));
    return concat(encodeLength(body.length, 0xc0), body);
  }
  const bytes = input as Uint8Array;
  if (bytes.length === 1 && bytes[0] < 0x80) return bytes;
  return concat(encodeLength(bytes.length, 0x80), bytes);
}
/** Minimal RLP decode — enough to read back a signed transaction. */
export function rlpDecode(input: Uint8Array<ArrayBufferLike>): { value: Uint8Array<ArrayBufferLike> | unknown[]; rest: Uint8Array<ArrayBufferLike> } {
  const b0 = input[0];
  if (b0 < 0x80) return { value: input.slice(0, 1), rest: input.slice(1) };
  if (b0 < 0xb8) {
    const len = b0 - 0x80;
    return { value: input.slice(1, 1 + len), rest: input.slice(1 + len) };
  }
  if (b0 < 0xc0) {
    const lenOfLen = b0 - 0xb7;
    const len = Number(BigInt(`0x${bytesToHex(input.slice(1, 1 + lenOfLen))}`));
    return { value: input.slice(1 + lenOfLen, 1 + lenOfLen + len), rest: input.slice(1 + lenOfLen + len) };
  }
  if (b0 < 0xf8) {
    const len = b0 - 0xc0;
    const body = input.slice(1, 1 + len);
    const items: unknown[] = [];
    let rest: Uint8Array<ArrayBufferLike> = body;
    while (rest.length > 0) {
      const decoded = rlpDecode(rest);
      items.push(decoded.value);
      rest = decoded.rest;
    }
    return { value: items, rest: input.slice(1 + len) };
  }
  const lenOfLen = b0 - 0xf7;
  const len = Number(BigInt(`0x${bytesToHex(input.slice(1, 1 + lenOfLen))}`));
  const body = input.slice(1 + lenOfLen, 1 + lenOfLen + len);
  const items: unknown[] = [];
  let rest: Uint8Array<ArrayBufferLike> = body;
  while (rest.length > 0) {
    const decoded = rlpDecode(rest);
    items.push(decoded.value);
    rest = decoded.rest;
  }
  return { value: items, rest: input.slice(1 + lenOfLen + len) };
}

/* ------------------------------------------------------------------ */
/* Legacy EIP-155 transaction signing (the plain EVM transaction the   */
/* plan describes for accounts without a PQ key).                      */
/* ------------------------------------------------------------------ */
export interface UnsignedTx {
  nonce: bigint;
  gasPrice: bigint;
  gasLimit: bigint;
  to: string;
  value: bigint;
  data: Uint8Array;
}

const SECP256K1_N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');

/** Sign a legacy transaction and return the 0x raw bytes for eth_sendRawTransaction. */
export function signLegacyTx(tx: UnsignedTx, chainId: number, privateKey: Uint8Array): string {
  const toBytes = hexToBytes(tx.to);
  const signing = rlpEncode([tx.nonce, tx.gasPrice, tx.gasLimit, toBytes, tx.value, tx.data, BigInt(chainId), 0n, 0n]);
  const digest = keccak_256(signing);
  // sign() with prehash: false: the digest is already the keccak256 hash
  // the chain checks, so noble must NOT sha256 it again first (its default).
  // Signature.recoverPublicKey takes the hash directly, so both sides agree.
  const sig = secp256k1.Signature.fromBytes(secp256k1.sign(digest, privateKey, { prehash: false }));
  // Enforce low-S (EIP-2).
  const s = sig.s > SECP256K1_N / 2n ? SECP256K1_N - sig.s : sig.s;
  // noble's sign() returns no recovery bit: find it by matching the
  // recovered public key against the signer's own public key.
  const pub = secp256k1.getPublicKey(privateKey, false);
  let recovery = -1;
  for (const bit of [0, 1] as const) {
    const recovered = new secp256k1.Signature(sig.r, s, bit).recoverPublicKey(digest).toBytes(false);
    if (recovered.length === pub.length && recovered.every((b, i) => b === pub[i])) {
      recovery = bit;
      break;
    }
  }
  if (recovery === -1) throw new Error('Could not determine the signature recovery bit.');
  const v = BigInt(chainId) * 2n + 35n + BigInt(recovery);
  const rBytes = bigintToBytes(sig.r);
  const sBytes = bigintToBytes(s);
  const raw = rlpEncode([
    tx.nonce, tx.gasPrice, tx.gasLimit, toBytes, tx.value, tx.data, v,
    rBytes.length === 0 ? new Uint8Array(0) : rBytes,
    sBytes.length === 0 ? new Uint8Array(0) : sBytes,
  ]);
  return `0x${bytesToHex(raw)}`;
}

/** Recover the sender of a signed legacy transaction (used by tests, and to
 *  double-check a signed pay before it is broadcast). */
export function recoverTxSender(rawTxHex: string, chainId: number): string {
  const decoded = rlpDecode(hexToBytes(rawTxHex));
  const fields = decoded.value as Uint8Array[];
  if (!Array.isArray(fields) || fields.length !== 9) throw new Error('not a legacy signed transaction');
  const [nonce, gasPrice, gasLimit, to, value, data, vBytes, rBytes, sBytes] = fields;
  const toBig = (b: Uint8Array): bigint => {
    const h = bytesToHex(b);
    return BigInt(h === '' ? '0' : `0x${h}`);
  };
  const v = toBig(vBytes);
  const recovery = Number(v - (BigInt(chainId) * 2n + 35n));
  if (recovery !== 0 && recovery !== 1) throw new Error('bad v in signed transaction');
  const digest = keccak_256(rlpEncode([nonce, gasPrice, gasLimit, to, value, data, BigInt(chainId), 0n, 0n]));
  const r = toBig(rBytes);
  const s = toBig(sBytes);
  const sig = new secp256k1.Signature(r, s, recovery);
  const pub = sig.recoverPublicKey(digest);
  const uncompressed = pub.toBytes(false);
  return `0x${bytesToHex(keccak_256(uncompressed.slice(1)).slice(-20))}`;
}

/* ------------------------------------------------------------------ */
/* EIP-1193 provider backed by the unlocked browser wallet. This is    */
/* what `broadcastPay` uses when the payer pays from the browser      */
/* wallet: it signs the plain EVM transaction locally and broadcasts  */
/* it with eth_sendRawTransaction. It never signs an invoice — the    */
/* invoice signature is the merchant's ML-DSA-87 signature, fetched   */
/* with the invoice, not made here.                                   */
/* ------------------------------------------------------------------ */
export function createBrowserProvider(mnemonic: string, addresses: DerivedAddresses): EIP1193Provider {
  const privateKey = privateKeyAt(mnemonic, EVM_DERIVATION_PATH);
  const from = addresses.evmAddress;
  const request = async ({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> => {
    switch (method) {
      case 'eth_accounts':
      case 'eth_requestAccounts':
        return [from];
      case 'eth_chainId':
        return `0x${CHAIN_ID.toString(16)}`;
      case 'net_version':
        return String(CHAIN_ID);
      case 'eth_getBalance':
        return rpc('eth_getBalance', [from, 'latest']);
      case 'eth_estimateGas':
        return rpc('eth_estimateGas', (params ?? []) as unknown[]);
      case 'eth_gasPrice':
        return rpc('eth_gasPrice', []);
      case 'eth_getTransactionCount':
        return rpc('eth_getTransactionCount', (params ?? []) as unknown[]);
      case 'wallet_switchEthereumChain': {
        const wanted = (params as { chainId?: string }[] | undefined)?.[0]?.chainId;
        if (wanted && parseInt(wanted, 16) === CHAIN_ID) return null;
        throw Object.assign(new Error('Unknown chain'), { code: 4902 });
      }
      case 'wallet_addEthereumChain':
        return null;
      case 'eth_sendTransaction': {
        const tx = (params as { from?: string; to: string; value?: string; data?: string; gas?: string }[])[0];
        if (!tx?.to) throw new Error('No recipient in this transaction.');
        if (tx.from && tx.from.toLowerCase() !== from.toLowerCase()) {
          throw new Error('This browser wallet can only send from its own address.');
        }
        const [nonceHex, gasPriceHex] = (await Promise.all([
          rpc('eth_getTransactionCount', [from, 'pending']),
          rpc('eth_gasPrice', []),
        ])) as [string, string];
        let gasLimit: bigint;
        if (tx.gas) {
          gasLimit = BigInt(tx.gas);
        } else {
          const est = (await rpc('eth_estimateGas', [{
            from, to: tx.to, value: tx.value ?? '0x0', data: tx.data ?? '0x',
          }])) as string;
          gasLimit = BigInt(est);
        }
        const raw = signLegacyTx(
          {
            nonce: BigInt(nonceHex),
            gasPrice: BigInt(gasPriceHex),
            gasLimit,
            to: tx.to,
            value: BigInt(tx.value ?? '0x0'),
            data: hexToBytes(tx.data ?? '0x'),
          },
          CHAIN_ID,
          privateKey,
        );
        return rpc('eth_sendRawTransaction', [raw]);
      }
      default:
        throw Object.assign(new Error(`This browser wallet does not support ${method}.`), { code: 4200 });
    }
  };
  return { request };
}
