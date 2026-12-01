import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CHAIN_ID,
  explorerAddress,
  fetchKeyStatus,
  shortAddr,
  type KeyStatus,
} from '../lib/chain';
import {
  SIGN_CLOSED_MESSAGE,
  clearStoredConnection,
  connectWallet,
  discoverWalletProvider,
  ensureDianaChain,
  providerErrorMessage,
  readAccounts,
  readChainId,
  readStoredConnection,
  saveStoredConnection,
  type ConnectedWallet,
  type EIP1193Provider,
  type ResolvedWallet,
} from '../lib/wallet';
import { findQorexNative, getQorexSigner, signFreeProof, type FreeProof, type QorexSigner } from '../lib/qorexNative';
import { Tag } from './bits';

/** Which payer case the connected account is in (plan §2 caveat): an
 *  account WITH a registered PQ key needs an open EVM window listing the
 *  checkout contract; an account WITHOUT one pays with a plain EVM tx. */
export type PayerCase = 'plain' | 'window-needed' | 'unknown';

export interface WalletState {
  status: 'idle' | 'connecting' | 'connected';
  provider: EIP1193Provider | null;
  walletName: string | null;
  isQoreX: boolean;
  address: string | null;
  chainId: number | null;
  /** False when connected on the wrong chain (pay is blocked until fixed). */
  chainOk: boolean;
  error: string | null;
  /** Live pqcKeyStatus read for the connected address (precompile 0x…0a02). */
  keyStatus: KeyStatus | null;
  payerCase: PayerCase;
  /** True once the native lane was found (free proof signing available). */
  nativeAvailable: boolean;
  /**
   * D8 — the QoreX NATIVE lane's signing account. A fresh QoreX wallet
   * has two accounts (native coin-118 vs EVM coin-60); the merchant flow
   * signs as this account, so it — not the connected EVM address — is
   * the merchant identity. Null until loaded, or for non-QoreX wallets.
   */
  signer: QorexSigner | null;
  /** D5 — a QoreX provider seen before connect, on the wrong network. */
  preConnectWrongNetwork: boolean;
  proof: FreeProof | null;
  proofError: string | null;
  proofBusy: boolean;
  connect: () => Promise<ConnectedWallet | null>;
  disconnect: () => void;
  signProof: () => Promise<void>;
}

const WalletContext = createContext<WalletState | null>(null);

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside <WalletProvider>');
  return ctx;
}

function applyConnected(
  set: (patch: Partial<WalletState>) => void,
  wallet: ResolvedWallet,
  address: string,
  chainId: number | null,
  chainOk: boolean,
): void {
  set({
    status: 'connected',
    provider: wallet.provider,
    walletName: wallet.name,
    isQoreX: wallet.isQoreX,
    address,
    chainId,
    chainOk,
  });
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<WalletState, 'connect' | 'disconnect' | 'signProof'>>({
    status: 'idle',
    provider: null,
    walletName: null,
    isQoreX: false,
    address: null,
    chainId: null,
    chainOk: false,
    error: null,
    keyStatus: null,
    payerCase: 'unknown',
    nativeAvailable: false,
    signer: null,
    preConnectWrongNetwork: false,
    proof: null,
    proofError: null,
    proofBusy: false,
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  const patch = useCallback((p: Partial<WalletState>) => {
    setState((s) => ({ ...s, ...p }));
  }, []);

  const loadKeyStatus = useCallback(async (address: string, silent = false) => {
    if (!silent) {
      patch({ keyStatus: { raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: true } });
    }
    try {
      const ks = await fetchKeyStatus(address);
      patch({ keyStatus: ks, payerCase: ks.error ? 'unknown' : ks.registered ? 'window-needed' : 'plain' });
    } catch {
      patch({
        keyStatus: { raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: false, error: 'key status read failed' },
        payerCase: 'unknown',
      });
    }
  }, [patch]);

  /**
   * D8 — read the QoreX native lane's signing account (no signature, just
   * enable + getKey). Silent failure: a missing lane leaves signer null
   * and the merchant page explains it; it never blocks connecting.
   * Declared before syncFromProvider: the callback below closes over it.
   */
  const loadSigner = useCallback(async (chainId: number | null): Promise<void> => {
    try {
      const signer = await getQorexSigner({ evmChainId: chainId });
      patch({ signer });
    } catch {
      patch({ signer: null });
    }
  }, [patch]);

  const syncFromProvider = useCallback(async (wallet: ResolvedWallet): Promise<ConnectedWallet | null> => {
    const accounts = await readAccounts(wallet.provider);
    if (accounts.length === 0) return null;
    const address = accounts[0];
    const chainId = await readChainId(wallet.provider);
    const chainOk = chainId === CHAIN_ID;
    applyConnected(patch, wallet, address, chainId, chainOk);
    void loadKeyStatus(address);
    if (wallet.isQoreX) void loadSigner(chainId);
    return { ...wallet, address, chainId };
  }, [loadKeyStatus, loadSigner, patch]);

  // Auto-reconnect on load — but only when the user connected before (the
  // connection kind + address are remembered in localStorage). `eth_accounts`
  // never opens a wallet window, so this reconnects without a prompt.
  useEffect(() => {
    let cancelled = false;
    if (!readStoredConnection()) return;
    void discoverWalletProvider()
      .then(async (wallet) => {
        if (cancelled || !wallet) return;
        const connected = await syncFromProvider(wallet);
        if (!connected) clearStoredConnection();
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [syncFromProvider]);

  // The wallet does not announce account changes, so re-read on focus and
  // when the tab becomes visible again (throttled: at most once per 3s).
  // A key registered in QoreX while the user was away is picked up here.
  const lastRefresh = useRef(0);
  const refresh = useCallback(async () => {
    const now = Date.now();
    if (now - lastRefresh.current < 3000) return;
    lastRefresh.current = now;
    const s = stateRef.current;
    if (s.status !== 'connected' || !s.provider || !s.address) return;
    const accounts = await readAccounts(s.provider);
    if (accounts.length === 0) return;
    const next = accounts[0];
    const chainId = await readChainId(s.provider);
    patch({ chainId, chainOk: chainId === CHAIN_ID });
    if (next.toLowerCase() !== s.address.toLowerCase()) {
      patch({ address: next, proof: null });
    }
    void loadKeyStatus(next, true);
    // The active QoreX account may have changed in the popup (switching
    // between the native and the Ethereum account changes getKey too).
    if (s.isQoreX && !stateRef.current.signer) void loadSigner(chainId);
  }, [loadKeyStatus, loadSigner, patch]);
  useEffect(() => {
    const onFocus = () => void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  // Follow account / network changes in the extension (QoreX fires these
  // in the extension; the in-app browser only fires `connect`).
  useEffect(() => {
    const provider = state.provider;
    if (!provider?.on) return;
    const onAccounts = (...args: unknown[]) => {
      const accounts = args[0] as string[] | undefined;
      const next = Array.isArray(accounts) ? accounts[0] : undefined;
      if (!next) {
        patch({ status: 'idle', provider: null, walletName: null, isQoreX: false, address: null, chainId: null, chainOk: false, keyStatus: null, payerCase: 'unknown', signer: null, proof: null });
        clearStoredConnection();
        return;
      }
      if (next.toLowerCase() !== stateRef.current.address?.toLowerCase()) {
        patch({ address: next, proof: null, signer: null });
        void loadKeyStatus(next);
        if (stateRef.current.isQoreX) void loadSigner(stateRef.current.chainId);
      }
    };
    const onChain = (...args: unknown[]) => {
      const hex = args[0] as string | undefined;
      const chainId = typeof hex === 'string' ? parseInt(hex, 16) : null;
      patch({ chainId, chainOk: chainId === CHAIN_ID, error: chainId === CHAIN_ID ? null : stateRef.current.error });
    };
    provider.on('accountsChanged', onAccounts);
    provider.on('chainChanged', onChain);
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
    };
  }, [state.provider, loadKeyStatus, loadSigner, patch]);

  // D5 — before connect: a fresh QoreX wallet starts on mainnet, and the
  // network switch is hidden (7 taps on the version number). Silently read
  // the chain id (eth_chainId never opens a wallet window) so the switch
  // steps can be shown under the Connect button instead of failing
  // silently after connect. Runs once, while idle.
  useEffect(() => {
    if (state.status !== 'idle') return;
    let cancelled = false;
    void discoverWalletProvider()
      .then(async (wallet) => {
        if (cancelled || !wallet?.isQoreX) return;
        const chainId = await readChainId(wallet.provider);
        if (!cancelled && chainId !== null && chainId !== CHAIN_ID) {
          patch({ preConnectWrongNetwork: true });
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Is the native lane there for the free proof? Polls ~1.5s; no prompt.
  useEffect(() => {
    if (state.status !== 'connected' || !state.isQoreX) return;
    let cancelled = false;
    void findQorexNative().then((native) => {
      if (!cancelled) patch({ nativeAvailable: !!native });
    });
    return () => { cancelled = true; };
  }, [state.status, state.isQoreX, patch]);

  const connect = useCallback(async (): Promise<ConnectedWallet | null> => {
    // M14: a second click while a connect is already waiting must not
    // start a second request — MetaMask refuses it as "already pending"
    // and the button would hang again.
    if (stateRef.current.status === 'connecting') return null;
    patch({ status: 'connecting', error: null });
    try {
      const connected = await connectWallet();
      const check = await ensureDianaChain(connected.provider, connected.isQoreX);
      applyConnected(patch, connected, connected.address, check.chainId, check.ok);
      if (!check.ok) patch({ error: check.message });
      saveStoredConnection(connected, connected.address);
      void loadKeyStatus(connected.address);
      if (connected.isQoreX) void loadSigner(check.chainId);
      return { ...connected, chainId: check.chainId };
    } catch (e) {
      patch({ status: 'idle', error: providerErrorMessage(e) });
      return null;
    }
  }, [loadKeyStatus, loadSigner, patch]);

  const disconnect = useCallback(() => {
    // EIP-1193 has no disconnect: this just forgets the site-side state.
    // The user revokes the site in the wallet itself (QoreX: Connected sites).
    clearStoredConnection();
    patch({ status: 'idle', provider: null, walletName: null, isQoreX: false, address: null, chainId: null, chainOk: false, error: null, keyStatus: null, payerCase: 'unknown', nativeAvailable: false, signer: null, preConnectWrongNetwork: false, proof: null, proofError: null, proofBusy: false });
  }, [patch]);

  const signProof = useCallback(async (): Promise<void> => {
    const s = stateRef.current;
    if (s.status !== 'connected' || !s.isQoreX) return;
    patch({ proofBusy: true, proofError: null });
    try {
      const proof = await signFreeProof({ evmChainId: s.chainId });
      patch({ proof, proofBusy: false });
    } catch (e) {
      const err = e as { code?: number };
      patch({
        proofBusy: false,
        proofError: err?.code === 4001 ? SIGN_CLOSED_MESSAGE : providerErrorMessage(e),
      });
    }
  }, [patch]);

  const value: WalletState = { ...state, connect, disconnect, signProof };
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

function QorexSwitchSteps() {
  return (
    <div className="tm-notice" role="alert" data-testid="wallet-qorex-switch">
      <p><strong>Switch the network in QoreX itself — this page cannot do it.</strong></p>
      <ol className="tm-wallet__steps">
        <li>In QoreX, turn on Developer mode: tap the version number at the bottom of the popup <strong>7 times</strong>.</li>
        <li>Choose <strong>Switch to testnet (diana)</strong>.</li>
        <li>Come back here and reconnect.</li>
      </ol>
      <p className="tm-form__note">QoreX refuses a site-initiated network switch with 4100, so Tillmark never asks for one.</p>
    </div>
  );
}

/** Live PQ key status for the connected address, read from the 0x…0a02 precompile. */
function WalletKeyStatus({ keyStatus, address }: { keyStatus: KeyStatus | null; address: string }) {
  if (!keyStatus) return null;
  return (
    <div className="tm-wallet__key" data-testid="wallet-key-status">
      <p>
        Your wallet key (live, precompile 0x…0a02):{' '}
        {keyStatus.pending ? (
          <>loading from the chain…</>
        ) : keyStatus.error ? (
          <>could not be read from the chain — {keyStatus.error} <Tag kind="RECORDED" /></>
        ) : keyStatus.registered ? (
          <>
            registered · algorithm {keyStatus.algorithmId} {keyStatus.algorithmId === 1 ? '(ML-DSA-87)' : ''} · pubkey{' '}
            {keyStatus.pubkeyBytes?.toLocaleString()} bytes · possession {keyStatus.possessionProven ? 'proven' : 'NOT proven'}{' '}
            <Tag kind="LIVE" title="Read live from the Diana pqcKeyStatus precompile" />
          </>
        ) : (
          <>no PQ key registered for this address yet <Tag kind="LIVE" title="Read live from the Diana pqcKeyStatus precompile" /></>
        )}
      </p>
      <p>
        <a className="tm-mono" href={explorerAddress(address)} target="_blank" rel="noreferrer">
          {address.slice(0, 10)}…{address.slice(-4)} on the explorer →
        </a>
      </p>
    </div>
  );
}

/**
 * The wallet button. `compact` is the AppShell slot (button + address +
 * chain); `full` adds the live PQ key status, the payer-case guidance and
 * the free-proof signing. There is deliberately no in-browser wallet
 * here: no seed phrase is ever typed into or generated by this site, so
 * paying always goes through a real wallet (QoreX, MetaMask or any EVM
 * wallet) the user connects.
 */
export function WalletConnect({ variant = 'full' }: {
  variant?: 'compact' | 'full';
}) {
  const wallet = useWallet();
  const { status, walletName, isQoreX, address, chainId, chainOk, error, keyStatus, payerCase, nativeAvailable, signer, proof, proofError, proofBusy } = wallet;

  if (status !== 'connected' || !address) {
    return (
      <div className="tm-wallet" data-testid="wallet-connect">
        <div className="tm-wallet__row">
          <button
            className="tm-btn tm-btn--ghost tm-btn--sm"
            data-testid="wallet-connect-button"
            disabled={status === 'connecting'}
            onClick={() => void wallet.connect()}
          >
            <span>{status === 'connecting' ? 'Connecting…' : 'Connect wallet'}</span>
          </button>
          <span className="tm-form__note">QoreX, MetaMask or any EVM wallet — Diana testnet (chain 9800).</span>
        </div>
        {status === 'connecting' && (
          <p className="tm-form__note" data-testid="wallet-connect-slow-hint">
            The wallet sheet can take a moment to open the first time — up to 45 seconds on a cold start. Leave this page open; the button stays usable if it times out.
          </p>
        )}
        {variant === 'full' && wallet.preConnectWrongNetwork && <QorexSwitchSteps />}
        {variant === 'full' && (
          <p className="tm-form__note" data-testid="wallet-onboarding">
            First time? Your first signature is a free proof — no transaction, no fee.
          </p>
        )}
        {variant === 'full' && (
          <p className="tm-form__note" data-testid="wallet-metamask-warning-note">
            MetaMask currently flags this testnet deployment as “malicious” — a false positive we cannot clear from the repo (the report path is documented in docs/METAMASK_FLAG.md; filing it needs the site owner in MetaMask’s support chat).
            This site never asks for token approvals or unlimited spending, never requests your accounts until you press Connect, and shows you the exact message before any signature.
            If MetaMask warns you, choose “Continue at your own risk” → “Connect anyway”, then acknowledge the same warning on the Diana network prompt.
          </p>
        )}
        {error && (
          <p className="tm-notice" role="alert">
            {error}{' '}
            <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="wallet-connect-retry-button" onClick={() => void wallet.connect()}>
              <span>Try again</span>
            </button>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="tm-wallet" data-testid="wallet-connect">
      <div className="tm-wallet__row" data-testid="wallet-status" role="status">
        <span>
          <strong>{walletName}</strong> · <span className="tm-mono tm-wallet__addr">{shortAddr(address)}</span>
        </span>
        {chainOk ? (
          <span className="tm-wallet__chain tm-wallet__chain--ok">Diana · 9800 ✓</span>
        ) : (
          <span className="tm-wallet__chain tm-wallet__chain--bad">
            Wrong network{chainId !== null ? ` (chain ${chainId})` : ''} — Diana 9800 needed
          </span>
        )}
        <button className="tm-linklike" data-testid="wallet-disconnect-button" onClick={wallet.disconnect}>
          Disconnect
        </button>
      </div>
      {error && <p className="tm-notice" role="alert">{error}</p>}
      {!chainOk && isQoreX && <QorexSwitchSteps />}
      {variant === 'full' && isQoreX && signer && (
        <p className="tm-form__note" data-testid="wallet-signer">
          Signing account (QoreX native): <span className="tm-mono">{shortAddr(signer.evmAddress)}</span>
          {signer.evmAddress.toLowerCase() !== address.toLowerCase() && (
            <> — not the connected EVM account <span className="tm-mono">{shortAddr(address)}</span>. One QoreX wallet holds two accounts (native coin-118 signs, EVM coin-60 pays); merchant signatures come from the signing account.</>
          )}
        </p>
      )}
      {variant === 'full' && chainOk && payerCase === 'plain' && (
        <p className="tm-form__note" data-testid="wallet-payer-case">
          Plain EVM payment — this account has no registered PQ key, so no EVM window is needed. <Tag kind="LIVE" title="pqcKeyStatus read live for this address" />
        </p>
      )}
      {variant === 'full' && chainOk && payerCase === 'window-needed' && (
        <p className="tm-notice" role="alert" data-testid="wallet-payer-case">
          This account holds a registered PQ key, so paying needs an open EVM window listing the checkout contract.
          QoreX opens one for exactly this payment when you approve — or open one yourself in QoreX first and choose “any contract”.
        </p>
      )}
      {variant === 'full' && <WalletKeyStatus keyStatus={keyStatus} address={address} />}
      {variant === 'full' && isQoreX && chainOk && (
        <div data-testid="wallet-proof">
          {nativeAvailable ? (
            <>
              <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="wallet-sign-proof-button" disabled={proofBusy} onClick={() => void wallet.signProof()}>
                <span>{proofBusy ? 'Waiting for QoreX…' : 'Sign a free proof'}</span>
              </button>
              <p className="tm-form__note">One short message, no transaction, no fee. QoreX shows you exactly what you sign.</p>
            </>
          ) : (
            <p className="tm-form__note">Free proof signing needs QoreX&rsquo;s native lane, which this browser did not expose.</p>
          )}
          {proof && (
            <div className="tm-notice" role="status" data-testid="wallet-proof-done">
              <p><strong>Signed as {proof.qorAddress}.</strong> QoreX showed you the exact message below — no transaction was sent and no fee was paid.</p>
              <pre className="tm-mono tm-raw">{proof.message}</pre>
              <p className="tm-form__note">This proof is not verified in the page — verification happens on a server, never in the browser.</p>
            </div>
          )}
          {proofError && <p className="tm-notice" role="alert">{proofError}</p>}
        </div>
      )}
    </div>
  );
}
