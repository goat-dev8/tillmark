/**
 * QoreX native lane (`window.qorex.native`), through the official
 * `@qorechain/qorex-types` helper `getQorexNative()`.
 *
 * The native lane is where the free proof lives: `signArbitrary` signs one
 * short message with the account's classical key plus its ML-DSA-87 half —
 * no transaction, no fee — and QoreX shows the user exactly what they sign
 * before they approve. Verification of that signature belongs on a server,
 * never in the page, so Tillmark shows the signed message and the account
 * it was signed as, and verifies nothing in the browser.
 *
 * LIVE (29 Nov 2026, day-1 probe A + real-wallet test loop 1): signArbitrary
 * WORKS from QoreX. It returns the hybrid object
 *   { signatureType: 'ml-dsa-87-hybrid',
 *     classical: { keyType, publicKey, signature: base64, 64 bytes },
 *     pq: { algorithmId: 1, signature: base64, 4627 bytes },
 *     pub_key: {...}, signature: base64, 64 bytes }
 * The ML-DSA-87 half is `pq.signature`. The top-level `signature` is the
 * CLASSICAL 64-byte half — taking it as the invoice signature was the
 * test-loop-1 merchant-signing failure ("QoreX returned a 64-byte
 * signature"). `normalizeQorexSignature` below takes `pq.signature` first
 * and only falls back to a top-level signature when it is itself 4627
 * bytes. The coin-60 (Ethereum) account returns the same hybrid shape:
 * verified live for qor1h8zf7… (the deployer account) — pqcVerify over the
 * prefixed message is TRUE for the pq half, FALSE for the classical half
 * and FALSE for a tampered message.
 *
 * One honest limit remains: the signature only pays when the merchant key
 * is PoP-proven on chain (the contract requires it). A merchant whose key
 * is registered without proof of possession gets a valid pqcVerify but a
 * `verify()` of valid=false — the merchant page shows that plainly.
 * The extension can also inject a few moments after the page loads, so the
 * native provider is polled for ~1.5s instead of read once.
 */
import { bech32 } from '@scure/base';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { getQorexNative, type QorexNativeProvider } from '@qorechain/qorex-types';

export const NATIVE_POLL_TIMEOUT_MS = 1500;

/** The signArbitrary prefix QoreX applies: "qorechain-msg-v1|<chainId>|". */
export const SIGN_ARBITRARY_PREFIX = 'qorechain-msg-v1|qorechain-diana|';
/** ML-DSA-87 signature length in bytes (4627). */
export const ML_DSA_87_SIGNATURE_BYTES = 4627;

/** Shown wherever a flow needs signArbitrary and this QoreX build refuses it.
 *  Some older builds refuse with "QoreX: signArbitrary not yet supported";
 *  the current build signs (see the header note) — this message is only for
 *  a build that still refuses. */
export const SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE =
  'This QoreX build doesn\u2019t offer message signing yet — it refuses with \u2018QoreX: signArbitrary not yet supported\u2019. ' +
  'Merchant registration and invoice signing through QoreX are not available in this build. ' +
  'Everything else on this page still works, and the CLI signer (tillmark sign-invoice / sign-registration) signs the same bytes today. ' +
  'day-1 probe A verified that a QoreX build which offers signArbitrary returns a 4,627-byte ML-DSA-87 signature — this build is an older one.';

/** Live-note for every flow that depends on signArbitrary: probe A passed
 *  29 Nov 2026 (4,627-byte ML-DSA-87 signature, verified on chain with
 *  pqcVerify), and the merchant flow was re-verified live in real-wallet
 *  test loop 1 the same day. */
export const SIGN_ARBITRARY_LIVE_NOTE =
  'QoreX signArbitrary verified 29 Nov 2026 (day-1 probe A): a 4,627-byte ML-DSA-87 signature, ' +
  'verified on chain with pqcVerify.';

/** True when an error is QoreX refusing signArbitrary in this build. */
export function isSignArbitraryNotSupportedError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /signArbitrary not yet supported/i.test(msg);
}

/**
 * D8 (29 Nov 2026, outside-user simulator, fresh QoreX wallet): the site
 * connected EVM account 0x014A…42D6, but signArbitrary signed as
 * 0x4799…f36c — and the page refused the registration as a mismatch.
 *
 * ROOT CAUSE — QoreX is TWO accounts in one wallet, and the page equated
 * them. A fresh QoreX wallet starts with ONE native account (coin 118,
 * the `getKey` / signArbitrary account). The EVM lane is a SECOND account
 * (coin 60, added via "Add an Ethereum account (coin 60)" in the popup,
 * day-1 probe EVM): a different key, a different address, its own
 * ML-DSA-87 key. The contract's merchant identity is the account whose
 * PQ key signed — `pqcKeyStatus(merchant)` must return that account's
 * key — so the merchant is the SIGNER, never the EVM connected account.
 *
 * Why it ever worked: for every SDK-derived single-key account the two
 * lanes coincide — the bech32 bytes ARE the EVM address (verified by
 * decoding for the test merchant qor1yp0056… → 0x205e…, the day-1 probe
 * wallet qor1utrce3… → 0xe2c78c…, member2 qor1xcex7… → 0x36326f…,
 * the probe coin-60 twin qor1fy6d2… → 0x4934…, and the deployer
 * qor1h8zf7… → 0xB9c4…). Those accounts were created/imported with one
 * key, so `qorBech32ToEvmAddress(getKey)` happened to equal
 * `eth_requestAccounts`. A fresh QoreX wallet breaks the coincidence:
 * its native account and its EVM account are different keys.
 *
 * FIX: the merchant flow uses the SIGNER account (this file's
 * `getQorexSigner()` / the `evmAddress` signArbitrary returns) as the
 * merchant identity everywhere — registration POST, invoice body,
 * registry + key-status reads. The EVM connected account stays only as
 * the default payout/payee (where the money goes). The old mismatch
 * refusal is gone: a signer that differs from the EVM account is the
 * normal fresh-wallet case, shown in the UI instead of rejected.
 *
 * Second half of D8: a fresh signer's PQ key is NOT registered on chain
 * yet (fresh wallet qor1aczdc7…: pqcKeyStatus registered=false) — QoreX
 * registers an account's ML-DSA-87 key on its FIRST send (day-1 probe
 * A1: first MsgSend registered it, PoP-proven; probe EVM: first EVM
 * send registered the coin-60 key). Until then the relayer and the
 * invoice server both refuse (422, "merchant key is not registered").
 * The merchant page therefore gates on the signer's key status and
 * tells the user the one step that fixes it (send any small transaction
 * from the signing account in QoreX first), instead of letting them
 * sign something that can never verify.
 */
export interface QorexSigner {
  /** The native lane's active account, bech32. */
  qorAddress: string;
  /** That account as an EVM address (bech32 bytes — see the D8 note). */
  evmAddress: string;
  /**
   * The EVM address derived from the account's classical secp256k1 pubkey
   * (keccak256, last 20 bytes). For a chain account this equals
   * `evmAddress`; if it ever differs, the bech32 bytes are NOT the
   * account's EVM address and the page must not use them as one.
   * Null when getKey gave no usable pubkey.
   */
  pubKeyEvmAddress: string | null;
}

/**
 * The EVM address for a secp256k1 public key: keccak256 of the 64-byte
 * uncompressed point (no 0x04 prefix), last 20 bytes. Accepts a 33-byte
 * compressed key (the QoreX getKey shape) or a 65-byte uncompressed one.
 */
export function evmAddressFromSecp256k1PubKey(pubKey: Uint8Array | number[]): string {
  const bytes = pubKey instanceof Uint8Array ? pubKey : new Uint8Array(pubKey);
  let uncompressed: Uint8Array;
  if (bytes.length === 65 && bytes[0] === 0x04) {
    uncompressed = bytes;
  } else if (bytes.length === 33) {
    // @noble/curves 2.x: Point.fromHex takes a hex string, not bytes.
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    uncompressed = secp256k1.Point.fromHex(hex).toBytes(false);
  } else {
    throw new Error(`Expected a 33- or 65-byte secp256k1 public key, got ${bytes.length} bytes.`);
  }
  const hash = keccak_256(uncompressed.slice(1));
  return `0x${[...hash.slice(-20)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Read the native lane's active signing account WITHOUT signing: enable
 * the site, read getKey, derive both address forms. No prompt beyond the
 * one enable the site already needs; throws a human error when the lane
 * is missing or the wallet is on an unknown network.
 */
export async function getQorexSigner(args: {
  evmChainId: number | null;
}): Promise<QorexSigner> {
  const native = await findQorexNative();
  if (!native) {
    throw new Error('QoreX native lane not found in this browser. Merchant signing needs QoreX — connect QoreX first.');
  }
  const chainId = nativeChainId(args.evmChainId);
  if (!chainId) {
    throw new Error('Switch QoreX to the Diana testnet first — the signature is bound to the wallet\u2019s active network.');
  }
  await native.enable(chainId);
  const key = await native.getKey(chainId);
  const evmAddress = qorBech32ToEvmAddress(key.bech32Address);
  let pubKeyEvmAddress: string | null = null;
  try {
    if (key.pubKey) pubKeyEvmAddress = evmAddressFromSecp256k1PubKey(key.pubKey as Uint8Array | number[]);
  } catch {
    pubKeyEvmAddress = null;
  }
  return { qorAddress: key.bech32Address, evmAddress, pubKeyEvmAddress };
}

/**
 * Decode a `qor1…` address to its EVM address: the bech32 words are the 20
 * address bytes (the test merchant qor1yp0056… decodes to
 * 0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f). Throws on a bad prefix or a
 * length other than 20 bytes — a wrong mapping here would register the
 * wrong shop, so it fails loudly instead of guessing.
 *
 * D8 caveat: this mapping is right for the account the bech32 names — it
 * does NOT make that account the EVM connected account. A fresh QoreX
 * wallet has two accounts (native coin-118 vs EVM coin-60); decoding the
 * native bech32 gives the NATIVE account's EVM form, which differs from
 * the connected EVM account. Callers must use the result as the signer
 * identity, never as proof it equals the connected wallet.
 */
export function qorBech32ToEvmAddress(bech32Address: string): string {
  const decoded = bech32.decode(bech32Address);
  if (decoded.prefix !== 'qor') {
    throw new Error(`Expected a qor1 address, got prefix ${decoded.prefix}.`);
  }
  const bytes = bech32.fromWords(decoded.words);
  if (bytes.length !== 20) {
    throw new Error(`Expected 20 address bytes, got ${bytes.length}.`);
  }
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Normalize whatever a QoreX build returns from signArbitrary to 0x hex.
 *  The return shape is the hybrid object proven live by probe A
 *  (29 Nov 2026) and re-proven for the coin-60 account in test loop 1:
 *    { signatureType: 'ml-dsa-87-hybrid',
 *      classical: { signature: base64, 64 bytes },
 *      pq: { algorithmId: 1, signature: base64, 4627 bytes },
 *      pub_key: {...}, signature: base64, 64 bytes }
 *  The ML-DSA-87 half is `pq.signature` — it is what the contract verifies.
 *  The top-level `signature` is the CLASSICAL 64-byte half: taking it as
 *  the invoice signature is the test-loop-1 failure, so it is only used
 *  when it is itself 4627 bytes. A bare 0x hex string, base64 string,
 *  Uint8Array / number[] of 4627 bytes, or { signature } in any of those
 *  are still accepted; anything else (or a wrong length) is rejected with
 *  a human error instead of passing a bad signature on.
 */
export function normalizeQorexSignature(value: unknown): string {
  // The hybrid object: prefer the ML-DSA-87 half, never the classical one.
  const hybridPq =
    value != null && typeof value === 'object'
      ? (value as Record<string, unknown>).pq
      : undefined;
  const pqSignature =
    hybridPq != null && typeof hybridPq === 'object'
      ? (hybridPq as Record<string, unknown>).signature
      : undefined;
  const raw: unknown =
    pqSignature !== undefined
      ? pqSignature
      : value != null && typeof value === 'object' && 'signature' in (value as Record<string, unknown>)
        ? (value as Record<string, unknown>).signature
        : value;
  let bytes: Uint8Array;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (/^0x[0-9a-fA-F]+$/.test(s)) {
      const hex = s.slice(2);
      if (hex.length % 2 !== 0) throw new Error('QoreX returned a signature with an odd hex length.');
      bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    } else if (/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
      // Base64 (the StdSignature / hybrid shape): atob works in browsers
      // and in the vitest node environment; Buffer does not exist in browsers.
      let bin: string;
      try {
        bin = atob(s);
      } catch {
        throw new Error('QoreX returned a signature in a shape this page does not recognise.');
      }
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      throw new Error('QoreX returned a signature in a shape this page does not recognise.');
    }
  } else if (raw instanceof Uint8Array) {
    bytes = raw;
  } else if (Array.isArray(raw) && raw.every((n) => typeof n === 'number')) {
    bytes = new Uint8Array(raw as number[]);
  } else {
    throw new Error('QoreX returned a signature in a shape this page does not recognise.');
  }
  if (bytes.length !== ML_DSA_87_SIGNATURE_BYTES) {
    // A 64-byte answer is usually the classical half of the hybrid
    // object, not a broken ML-DSA-87 signature — say so when the return
    // object carries a classical half of the same bytes, so the next
    // reader does not "fix" it by taking the top-level field again.
    let classicalHint = '';
    try {
      const classicalSig =
        value != null && typeof value === 'object'
          ? (value as Record<string, unknown>).classical
          : undefined;
      const classicalRaw =
        classicalSig != null && typeof classicalSig === 'object'
          ? (classicalSig as Record<string, unknown>).signature
          : undefined;
      if (bytes.length === 64 && typeof classicalRaw === 'string' && pqSignature === undefined) {
        classicalHint =
          ' That is the classical half of QoreX\u2019s hybrid signature — the ML-DSA-87 half lives in pq.signature.';
      }
    } catch {
      // The hint is best-effort; the length error is the answer.
    }
    throw new Error(
      `QoreX returned a ${bytes.length}-byte signature, expected ${ML_DSA_87_SIGNATURE_BYTES} bytes (ML-DSA-87). The signature was not used.${classicalHint}`,
    );
  }
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export interface QorexArbitrarySignature {
  /** The data passed to signArbitrary (before the wallet's prefix). */
  data: string;
  /** The exact bytes signed: prefix + data. */
  signedMessage: string;
  /** 0x hex, 4627 bytes. */
  signatureHex: string;
  qorAddress: string;
  /**
   * The SIGNER account as an EVM address (D8: this is the merchant
   * identity — the account whose on-chain PQ key verifies the signature).
   * It is NOT necessarily the connected EVM wallet account.
   */
  evmAddress: string;
  /**
   * The EVM address derived from the signer's classical pubkey (null when
   * getKey gave no usable pubkey). Diagnostics for D8: equals evmAddress
   * for a chain account.
   */
  pubKeyEvmAddress: string | null;
}

/**
 * Sign `data` with QoreX signArbitrary (Pattern A). QoreX itself prefixes
 * the signed bytes with "qorechain-msg-v1|qorechain-diana|" — the page
 * passes the data only, and the contract verifies prefix + data.
 *
 * The call already uses the native lane with the active account's bech32
 * signer (the ML-DSA-87 lane): `enable` + `getKey` return the account
 * QoreX signs as, and its ML-DSA-87 half is what `normalizeQorexSignature`
 * extracts from the hybrid return object. A build that still refuses
 * answers "QoreX: signArbitrary not yet supported" and the error is the
 * human SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE, not a raw code, and the
 * caller shows it while the rest of the app keeps working. A missing
 * native lane, a user-closed prompt, and an unrecognised signature shape
 * are human errors too. Nothing here ever claims the signature worked
 * when it did not.
 */
export async function signArbitraryWithQorex(args: {
  evmChainId: number | null;
  data: string;
}): Promise<QorexArbitrarySignature> {
  const native = await findQorexNative();
  if (!native) {
    throw new Error('QoreX native lane not found in this browser. Merchant signing needs QoreX — connect QoreX first.');
  }
  const chainId = nativeChainId(args.evmChainId);
  if (!chainId) {
    throw new Error('Switch QoreX to the Diana testnet first — the signature is bound to the wallet\u2019s active network.');
  }
  // The signer is the native lane's own account (getQorexSigner) — D8:
  // never the EVM connected account, which is a different account in a
  // fresh QoreX wallet (coin-60 vs the native coin-118 account).
  // getQorexSigner also enables the site and reads the key.
  const signer = await getQorexSigner({ evmChainId: args.evmChainId });
  const key = { bech32Address: signer.qorAddress };
  const evmAddress = signer.evmAddress;
  let result: unknown;
  try {
    // Typed Promise<never> in @qorechain/qorex-types 0.1.0 — call through
    // a cast. The live build returns the hybrid object
    // { signatureType, classical, pq, pub_key, signature }; see
    // normalizeQorexSignature for how the ML-DSA-87 half is extracted.
    result = await (
      native.signArbitrary as unknown as (
        chainId: string,
        signer: string,
        data: string,
      ) => Promise<unknown>
    )(chainId, key.bech32Address, args.data);
  } catch (e) {
    if (isSignArbitraryNotSupportedError(e)) {
      throw new Error(SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE);
    }
    const err = e as { code?: number; message?: string };
    if (err?.code === 4001) throw new Error('You closed QoreX without signing. Nothing changed.');
    throw e;
  }
  const signatureHex = normalizeQorexSignature(result);
  return {
    data: args.data,
    signedMessage: SIGN_ARBITRARY_PREFIX + args.data,
    signatureHex,
    qorAddress: key.bech32Address,
    evmAddress,
    pubKeyEvmAddress: signer.pubKeyEvmAddress,
  };
}

/** Poll for the native provider — the extension may inject after load. */
export async function findQorexNative(timeoutMs = NATIVE_POLL_TIMEOUT_MS): Promise<QorexNativeProvider | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let native: QorexNativeProvider | undefined;
    try {
      native = getQorexNative();
    } catch {
      native = undefined;
    }
    if (native) return native;
    if (Date.now() >= deadline) return undefined;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** The native chain id for an EVM chain id: Diana 9800, mainnet 9801. */
export function nativeChainId(evmChainId: number | null): 'qorechain-diana' | 'qorechain-vladi' | null {
  if (evmChainId === 9800) return 'qorechain-diana';
  if (evmChainId === 9801) return 'qorechain-vladi';
  return null;
}

export interface FreeProof {
  message: string;
  chainId: 'qorechain-diana' | 'qorechain-vladi';
  qorAddress: string;
}

/**
 * Sign one free proof with QoreX's native lane: enable the site, read the
 * active account, and sign a short message. No transaction is built and no
 * fee is paid. Throws a human-readable error when the lane is missing, the
 * wallet is on an unknown network, or this QoreX build refuses the call.
 */
export async function signFreeProof(args: { evmChainId: number | null }): Promise<FreeProof> {
  const native = await findQorexNative();
  if (!native) {
    throw new Error('QoreX native lane not found in this browser. The free proof needs QoreX — connect QoreX first.');
  }
  const chainId = nativeChainId(args.evmChainId);
  if (!chainId) {
    throw new Error('Switch QoreX to the Diana testnet first — the free proof is signed for the wallet\u2019s active network.');
  }
  await native.enable(chainId);
  const key = await native.getKey(chainId);
  const nonce = [...crypto.getRandomValues(new Uint8Array(8))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  // D2b (1 Dec 2026): the domain in the signed message must be the site
  // the user is actually on — the old hard-coded domain named a previous
  // deployment while the live site is served from another host. No
  // server in this repo verifies this message against a fixed domain
  // (the proof is a UX step: QoreX shows the message, the user
  // approves it); location.host is correct on every deployment. The
  // fallback only fires outside a browser (unit tests); it names the
  // live host.
  const host = typeof location !== 'undefined' && location.host ? location.host : 'tillmark-app.vercel.app';
  const message = [
    'Tillmark free proof',
    `Sign in to ${host}`,
    `Address: ${key.bech32Address}`,
    `Nonce: ${nonce}`,
  ].join('\n');
  // The return value is not used: the signature is verified on a server,
  // never in the page. What matters here is that QoreX showed the message
  // and the user approved it — with no transaction and no fee.
  await native.signArbitrary(chainId, key.bech32Address, message);
  return { message, chainId, qorAddress: key.bech32Address };
}
