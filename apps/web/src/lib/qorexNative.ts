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
 */
import { getQorexNative, type QorexNativeProvider } from '@qorechain/qorex-types';

export const NATIVE_POLL_TIMEOUT_MS = 1500;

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
