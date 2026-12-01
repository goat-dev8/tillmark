/**
 * Wallet provider resolution for Tillmark.
 *
 * QoreX NEVER sets `window.ethereum` (docs.qorechain.io/qorex/dapp-integration):
 * code that reads `window.ethereum` finds MetaMask (or nothing) and never
 * QoreX. So a provider is resolved in this order, and `window.ethereum` is
 * only ever the last fallback:
 *   1. EIP-6963 announcement with rdns === 'network.qore.qorex'
 *   2. `window.qorex.evm` (the EIP-1193 provider QoreX injects directly)
 *   3. `window.ethereum` (MetaMask and other general wallets)
 *   4. any other EIP-6963-announced provider (last resort)
 *
 * The extension can inject a few moments after the page loads, so discovery
 * polls for ~1.5s and returns the moment QoreX appears, instead of reading
 * once and missing it.
 *
 * A second QoreX rule shapes the chain handling: a site CANNOT switch the
 * network in QoreX. `wallet_switchEthereumChain` to the other QoreChain
 * network answers 4100 ("switch the network in QoreX itself"), so for a
 * QoreX provider we never attempt the switch — we show the user how to do
 * it in QoreX (Developer mode: tap the version number 7 times, then
 * "Switch to testnet (diana)"). General wallets still get the
 * `wallet_switchEthereumChain` / `wallet_addEthereumChain` flow.
 *
 * Nothing here is live-tested against the real QoreX extension: the
 * resolution logic is unit-tested with mocks and the connect button is
 * smoke-tested in Playwright with a fake EIP-6963 provider, but a live
 * check with the extension installed still needs doing.
 */
import { QOREX_RDNS } from '@qorechain/qorex-types';
import { CHAIN_ID, EXPLORER, RPC_URL } from './chain';

export { QOREX_RDNS };
export const QOREX_NAME = 'QoreX';

export const NO_WALLET_ERROR =
  'No EVM wallet found in this browser. Install a wallet to send the on-chain payment.';

/** M14 (29 Nov 2026): a connect whose wallet popup never answers used to
 *  hang on "Connecting…" forever (observed 40+ minutes: the MetaMask
 *  notification popup closed without resolving, leaving the request
 *  pending in the wallet's background; a page reload does not clear
 *  it). The connect call now times out, says so plainly, and leaves the
 *  button usable again — the same button is the retry.
 *  D2b (1 Dec 2026 walkthrough): a FRESH QoreX profile's first connect
 *  timed out at the old 20 s — the approval sheet took >20 s to render
 *  on cold start, then connected in <15 s on retry (warm sheet). 45 s
 *  covers a cold first open while the cap still prevents hanging
 *  forever; the button still shows the "sheet may take a moment" hint
 *  while connecting.
 *  D2b (1 Dec 2026 re-test, main domain): a FIRST connect to a NEW
 *  origin still exceeded 45 s on this cold VM profile — the sheet sat
 *  on "Loading…" past the 45 s cap (the hint stayed visible the whole
 *  time; the error was accurate and a retry connects once warm). 90 s
 *  covers a cold first-origin open; the cap still prevents hanging
 *  forever (the M14 failure it guards against hung for 40+ minutes). */
export const CONNECT_TIMEOUT_MS = 90_000;
export const CONNECT_TIMEOUT_MESSAGE =
  'The wallet did not respond within 90 seconds — check the wallet popup (it may be behind this window), unlock your wallet if it is locked, then try again.';
/** MetaMask code -32002, or the matching message: a request from an
 *  earlier click is still waiting in the wallet, so a new one is
 *  refused at once. The fix is in the wallet, not on this page — the
 *  user answers (or dismisses) the waiting popup, then retries. */
export const CONNECT_ALREADY_PENDING_MESSAGE =
  'A wallet request is already waiting — check the wallet popup and answer it (or close it), then try again. Reloading this page does not clear it: the request lives in the wallet.';

/** Human-language errors — the UI never shows a raw wallet error code. */
export const WALLET_CLOSED_MESSAGE = 'You closed the wallet without connecting. Nothing changed.';
export const PAY_CLOSED_MESSAGE = 'You closed the wallet without paying. Nothing changed.';
export const SIGN_CLOSED_MESSAGE = 'You closed the wallet without signing. Nothing changed.';
export const NOT_SUPPORTED_YET_MESSAGE =
  'This QoreX build doesn\u2019t offer that yet. Connecting and paying still work — the step is optional.';

/** Shown when the connected wallet is QoreX on the wrong network. A site
 *  cannot fix this — only the user, inside QoreX, can. */
export const QOREX_SWITCH_INSTRUCTIONS =
  'QoreX is on the wrong network for this testnet page, and a website cannot switch it — QoreX refuses with 4100. ' +
  'In QoreX, turn on Developer mode by tapping the version number at the bottom of the popup 7 times, ' +
  'then choose "Switch to testnet (diana)". Then reconnect here.';

export const QOREX_COIN60_ERROR =
  'QoreX refused: only accounts imported from MetaMask (coin type 60) can send on QoreChain\u2019s EVM lane. ' +
  'This account uses the QoreChain (coin 118) key — import the account from MetaMask, or pay from a general EVM wallet.';

export interface EIP1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface EIP6963ProviderDetail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: EIP1193Provider;
}

export type WalletSource = 'eip6963-qorex' | 'qorex-evm' | 'window-ethereum' | 'eip6963-other';

export interface ResolvedWallet {
  provider: EIP1193Provider;
  name: string;
  source: WalletSource;
  isQoreX: boolean;
}

function isProvider(value: unknown): value is EIP1193Provider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as EIP1193Provider).request === 'function'
  );
}

/** Display name for a `window.ethereum`-style provider, from its flags. */
export function detectWalletName(eth: unknown): string {
  const e = eth as { isMetaMask?: boolean; isCoinbaseWallet?: boolean; isBraveWallet?: boolean };
  if (e?.isMetaMask) return 'MetaMask';
  if (e?.isCoinbaseWallet) return 'Coinbase Wallet';
  if (e?.isBraveWallet) return 'Brave Wallet';
  return 'Wallet';
}

/**
 * Pure provider selection — the order above, no window access, so it is
 * unit-testable with mocks. `details` are the EIP-6963 announcements seen
 * so far, `qorexEvm` is `window.qorex?.evm`, `ethereum` is
 * `window.ethereum`.
 */
export function pickWalletProvider(
  details: EIP6963ProviderDetail[],
  qorexEvm: unknown,
  ethereum: unknown,
): ResolvedWallet | null {
  const qorex = details.find((d) => d?.info?.rdns === QOREX_RDNS && isProvider(d.provider));
  if (qorex) {
    return { provider: qorex.provider, name: qorex.info.name || QOREX_NAME, source: 'eip6963-qorex', isQoreX: true };
  }
  if (isProvider(qorexEvm)) {
    return { provider: qorexEvm, name: QOREX_NAME, source: 'qorex-evm', isQoreX: true };
  }
  if (isProvider(ethereum)) {
    return { provider: ethereum, name: detectWalletName(ethereum), source: 'window-ethereum', isQoreX: false };
  }
  const other = details.find((d) => isProvider(d?.provider));
  if (other) {
    return { provider: other.provider, name: other.info.name || 'Wallet', source: 'eip6963-other', isQoreX: false };
  }
  return null;
}

export interface WindowLike {
  addEventListener: (type: string, listener: EventListener) => void;
  removeEventListener: (type: string, listener: EventListener) => void;
  dispatchEvent: (event: Event) => boolean;
  qorex?: { evm?: unknown };
  ethereum?: unknown;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Discover the wallet: listen for EIP-6963 announcements, ask wallets to
 * announce themselves, wait briefly for the replies, then pick. Announcements
 * arrive asynchronously, so a synchronous read would miss a wallet that
 * announces after the page loaded.
 */
/**
 * Discover the wallet: listen for EIP-6963 announcements, ask wallets to
 * announce themselves, and poll for ~1.5s — the extension can inject a few
 * moments after the page loads, so a single synchronous read would miss it.
 * Returns the moment QoreX appears; a non-QoreX wallet is returned after a
 * short grace period (500ms) so a plain wallet connect stays fast.
 */
export async function discoverWalletProvider(
  win?: WindowLike,
  timeoutMs = 1500,
): Promise<ResolvedWallet | null> {
  const w: WindowLike | undefined =
    win ?? (typeof window !== 'undefined' ? (window as unknown as WindowLike) : undefined);
  // No window (SSR, Node tests): there is no wallet to discover.
  if (!w) return null;
  const details: EIP6963ProviderDetail[] = [];
  const onAnnounce = (event: Event): void => {
    const detail = (event as CustomEvent<EIP6963ProviderDetail>).detail;
    if (detail?.info?.rdns && isProvider(detail.provider)) details.push(detail);
  };
  w.addEventListener('eip6963:announceProvider', onAnnounce as EventListener);
  const dispatch = (): void => {
    try {
      w.dispatchEvent(new Event('eip6963:requestProvider'));
    } catch {
      // A wallet that never answers is the same as no wallet.
    }
  };
  dispatch();
  const started = Date.now();
  const FALLBACK_GRACE_MS = 500;
  let redispatched = false;
  try {
    for (;;) {
      const picked = pickWalletProvider(details, w.qorex?.evm, w.ethereum);
      if (picked?.isQoreX) return picked;
      const elapsed = Date.now() - started;
      if (elapsed >= timeoutMs) return picked;
      if (picked && elapsed >= FALLBACK_GRACE_MS) return picked;
      if (!redispatched && elapsed >= FALLBACK_GRACE_MS) {
        dispatch();
        redispatched = true;
      }
      await sleep(100);
    }
  } finally {
    w.removeEventListener('eip6963:announceProvider', onAnnounce as EventListener);
  }
}

/* ------------------------------------------------------------------ */
/* Remembered connection: the wallet kind + address are saved in      */
/* localStorage on connect (no secret, just which wallet) so the site */
/* can silently reconnect on the next load — `eth_accounts` never     */
/* opens a wallet window. Cleared on disconnect.                     */
/* ------------------------------------------------------------------ */
export const WALLET_CONNECTION_KEY = 'tm-wallet-connection';
export interface StoredConnection {
  source: 'qorex' | 'generic';
  address: string;
  savedAt: string;
}
export function readStoredConnection(): StoredConnection | null {
  try {
    const raw = localStorage.getItem(WALLET_CONNECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredConnection>;
    if ((parsed.source === 'qorex' || parsed.source === 'generic') && typeof parsed.address === 'string') {
      return { source: parsed.source, address: parsed.address, savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '' };
    }
    return null;
  } catch {
    return null;
  }
}
export function saveStoredConnection(wallet: ResolvedWallet, address: string): void {
  try {
    localStorage.setItem(WALLET_CONNECTION_KEY, JSON.stringify({
      source: wallet.isQoreX ? 'qorex' : 'generic',
      address,
      savedAt: new Date().toISOString(),
    } satisfies StoredConnection));
  } catch {
    // Private mode / blocked storage: connecting still works, it just is not remembered.
  }
}
export function clearStoredConnection(): void {
  try {
    localStorage.removeItem(WALLET_CONNECTION_KEY);
  } catch {
    // Nothing to forget.
  }
}

export interface ConnectedWallet extends ResolvedWallet {
  address: string;
  chainId: number | null;
}

/** `eth_accounts` — a silent read that never opens a wallet window. */
export async function readAccounts(provider: EIP1193Provider): Promise<string[]> {
  try {
    const accounts = (await provider.request({ method: 'eth_accounts' })) as unknown;
    return Array.isArray(accounts) ? (accounts as string[]) : [];
  } catch {
    return [];
  }
}

export async function readChainId(provider: EIP1193Provider): Promise<number | null> {
  try {
    const hex = (await provider.request({ method: 'eth_chainId' })) as string;
    const n = parseInt(hex, 16);
    return Number.isNaN(n) ? null : n;
  } catch {
    return null;
  }
}

/**
 * Connect: resolve the provider (QoreX first), ask for the account — this
 * opens the wallet approval when needed — and read the chain id.
 * The account request races a timeout (M14): a wallet popup that never
 * answers must not leave the page on "Connecting…" forever. The timeout
 * only settles this call — a request that later resolves in the wallet
 * changes nothing on the page, and the user retries with the same button.
 */
export async function connectWallet(provider?: EIP1193Provider, timeoutMs = CONNECT_TIMEOUT_MS): Promise<ConnectedWallet> {
  const wallet = provider
    ? { provider, name: detectWalletName(provider), source: 'window-ethereum' as WalletSource, isQoreX: false }
    : await discoverWalletProvider();
  if (!wallet) throw new Error(NO_WALLET_ERROR);
  const accounts = (await Promise.race([
    wallet.provider.request({ method: 'eth_requestAccounts' }),
    sleep(timeoutMs).then((): never => {
      throw new Error(CONNECT_TIMEOUT_MESSAGE);
    }),
  ])) as string[];
  const address = accounts[0];
  if (!address) throw new Error('No wallet account available.');
  const chainId = await readChainId(wallet.provider);
  return { ...wallet, address, chainId };
}

export type ChainCheck =
  | { ok: true; chainId: number | null }
  | { ok: false; chainId: number | null; code: 'qorex-manual-switch' | 'switch-refused' | 'switch-failed'; message: string };

/**
 * Make sure the provider is on Diana (9800). For QoreX this is read-only:
 * the site must NOT call `wallet_switchEthereumChain` — QoreX answers 4100
 * and the user has to switch in QoreX itself. For general wallets, try the
 * switch, and add the Diana chain (4902) when the wallet does not know it.
 */
export async function ensureDianaChain(
  provider: EIP1193Provider,
  isQoreX: boolean,
): Promise<ChainCheck> {
  const chainId = await readChainId(provider);
  if (chainId === CHAIN_ID) return { ok: true, chainId };
  if (isQoreX) {
    return { ok: false, chainId, code: 'qorex-manual-switch', message: QOREX_SWITCH_INSTRUCTIONS };
  }
  // Computed here, not at module level: wallet.ts and chain.ts import each
  // other, and reading CHAIN_ID during module evaluation would hit the
  // temporal dead zone when chain.ts loads first.
  const dianaHex = `0x${CHAIN_ID.toString(16)}`;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: dianaHex }],
    });
  } catch (e) {
    const err = e as { code?: number; message?: string };
    if (err.code === 4902) {
      try {
        await provider.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: dianaHex,
              chainName: 'QoreChain Diana Testnet',
              nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
              rpcUrls: [RPC_URL],
              blockExplorerUrls: [EXPLORER],
            },
          ],
        });
      } catch (e2) {
        const err2 = e2 as { code?: number };
        if (err2.code === 4001) {
          return { ok: false, chainId, code: 'switch-refused', message: 'You closed the wallet without adding the Diana testnet. Nothing changed.' };
        }
        return { ok: false, chainId, code: 'switch-failed', message: 'Could not add the Diana testnet (chain 9800) to your wallet.' };
      }
    } else if (err.code === 4001) {
      return { ok: false, chainId, code: 'switch-refused', message: 'You closed the wallet without switching to Diana. Nothing changed.' };
    } else {
      return { ok: false, chainId, code: 'switch-failed', message: 'Switch your wallet to the QoreChain Diana testnet (chain id 9800) to pay.' };
    }
  }
  const after = await readChainId(provider);
  if (after === CHAIN_ID) return { ok: true, chainId: after };
  return { ok: false, chainId: after, code: 'switch-failed', message: 'Your wallet is still not on the Diana testnet (chain id 9800).' };
}

/** Turn a provider error into the honest user-facing message — never a raw code. */
export function providerErrorMessage(e: unknown): string {
  const err = e as { code?: number; message?: string };
  if (err?.code === 4001) return WALLET_CLOSED_MESSAGE;
  if (err?.code === 4100) return QOREX_COIN60_ERROR;
  const msg = err?.message ?? '';
  // M14: a request that is already pending in the wallet (-32002, or the
  // matching message) is not a generic failure — say where the wait is.
  if (err?.code === -32002 || /already pending/i.test(msg)) return CONNECT_ALREADY_PENDING_MESSAGE;
  if (msg === CONNECT_TIMEOUT_MESSAGE) return CONNECT_TIMEOUT_MESSAGE;
  if (/not yet supported/i.test(msg)) return NOT_SUPPORTED_YET_MESSAGE;
  if (msg) return msg;
  return 'The wallet request failed.';
}
