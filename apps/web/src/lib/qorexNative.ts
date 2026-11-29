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
 * Honest limits, from the helper's own types: `signArbitrary` is "present
 * but refused in current builds" of QoreX, so the call can answer
 * "QoreX: signArbitrary not yet supported" before any prompt. The UI treats
 * that as "this build doesn't offer it yet", not as a failure of the page.
 * The extension can also inject a few moments after the page loads, so the
 * native provider is polled for ~1.5s instead of read once.
 *
 * PROBE-GATED: every flow that needs signArbitrary (merchant registration,
 * invoice signing through QoreX) is gated on the live day-1 probe A
 * (probes/day1-probe.html + ProbeVerifier 0xd54575191095b863459119E7b853Dad50E569241).
 * Until probe A passes from the real QoreX extension, `signArbitraryWithQorex`
 * below turns the refusal into a human message, the rest of the app keeps
 * working, and nothing claims the QoreX signing flow works.
 */
import { bech32 } from '@scure/base';
import { getQorexNative, type QorexNativeProvider } from '@qorechain/qorex-types';

export const NATIVE_POLL_TIMEOUT_MS = 1500;

/** The signArbitrary prefix QoreX applies: "qorechain-msg-v1|<chainId>|". */
export const SIGN_ARBITRARY_PREFIX = 'qorechain-msg-v1|qorechain-diana|';
/** ML-DSA-87 signature length in bytes (4627). */
export const ML_DSA_87_SIGNATURE_BYTES = 4627;

/** Shown wherever a flow needs signArbitrary and this QoreX build refuses it. */
export const SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE =
  'This QoreX build doesn\u2019t offer message signing yet — it refuses with \u2018QoreX: signArbitrary not yet supported\u2019. ' +
  'Merchant registration and invoice signing through QoreX are waiting on the live day-1 probe, so they are not available right now. ' +
  'Everything else on this page still works, and the CLI signer (tillmark sign-invoice / sign-registration) signs the same bytes today.';

/** PROBE-GATED banner text for every flow that depends on signArbitrary. */
export const PROBE_GATED_NOTE =
  'PROBE-GATED — this step needs QoreX signArbitrary, and the live day-1 probe has not passed yet. ' +
  'If QoreX refuses, that is the expected result for now: the page stays usable and the CLI signer covers the same step. ' +
  'Nothing here claims the QoreX signing flow works until probe A passes.';

/** True when an error is QoreX refusing signArbitrary in this build. */
export function isSignArbitraryNotSupportedError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /signArbitrary not yet supported/i.test(msg);
}

/**
 * Decode a `qor1…` address to its EVM address: the bech32 words are the 20
 * address bytes (the test merchant qor1yp0056… decodes to
 * 0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f). Throws on a bad prefix or a
 * length other than 20 bytes — a wrong mapping here would register the
 * wrong shop, so it fails loudly instead of guessing.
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
 *  The return shape is NOT in the published types (signArbitrary is typed
 *  Promise<never>) and can only be known once probe A passes, so this
 *  accepts the plausible shapes — a 0x hex string, a base64 string, a
 *  Uint8Array / number[] of 4627 bytes, or { signature } in any of those —
 *  and rejects anything else (or a wrong length) with a human error instead
 *  of passing a bad signature on.
 */
export function normalizeQorexSignature(value: unknown): string {
  const raw: unknown =
    value != null && typeof value === 'object' && 'signature' in (value as Record<string, unknown>)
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
      // Base64 (the StdSignature shape): atob works in browsers and in
      // the vitest node environment; Buffer does not exist in browsers.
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
    throw new Error(
      `QoreX returned a ${bytes.length}-byte signature, expected ${ML_DSA_87_SIGNATURE_BYTES} bytes (ML-DSA-87). The signature was not used.`,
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
  evmAddress: string;
}

/**
 * Sign `data` with QoreX signArbitrary (Pattern A). QoreX itself prefixes
 * the signed bytes with "qorechain-msg-v1|qorechain-diana|" — the page
 * passes the data only, and the contract verifies prefix + data.
 *
 * Defensive by design: when this QoreX build refuses (the documented
 * conflict — docs say the capability exists, the installed types say it
 * rejects with "signArbitrary not yet supported"), the error is the human
 * SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE, not a raw code, and the caller
 * shows it while the rest of the app keeps working. A missing native lane,
 * a user-closed prompt, and an unrecognised signature shape are human
 * errors too. Nothing here ever claims the signature worked when it did not.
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
  await native.enable(chainId);
  const key = await native.getKey(chainId);
  const evmAddress = qorBech32ToEvmAddress(key.bech32Address);
  let result: unknown;
  try {
    // Typed Promise<never> in @qorechain/qorex-types 0.1.0 ("present but
    // refused in current builds") — call through a cast; a future build
    // that supports it returns the signature instead of throwing.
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
  const message = [
    'Tillmark free proof',
    'Sign in to tillmark.vercel.app',
    `Address: ${key.bech32Address}`,
    `Nonce: ${nonce}`,
  ].join('\n');
  // The return value is not used: the signature is verified on a server,
  // never in the page. What matters here is that QoreX showed the message
  // and the user approved it — with no transaction and no fee.
  await native.signArbitrary(chainId, key.bech32Address, message);
  return { message, chainId, qorAddress: key.bech32Address };
}
