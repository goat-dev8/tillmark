import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { explorerAddress, fetchBalance, fetchKeyStatus, fromWei } from '../lib/chain';
import {
  BROWSER_WALLET_LIMITS,
  MIN_PASSWORD_LENGTH,
  PAYER_ONLY_TAG,
  clearVault,
  createBrowserProvider,
  createMnemonic,
  decryptVault,
  deriveAddresses,
  encryptVault,
  isValidMnemonic,
  loadStoredAddresses,
  loadVault,
  parseVaultFile,
  saveStoredAddresses,
  saveVault,
  type DerivedAddresses,
  type VaultFile,
} from '../lib/browserWallet';
import type { EIP1193Provider } from '../lib/wallet';
import { Tag } from './bits';

/**
 * The in-browser payer wallet (see lib/browserWallet.ts for the rules).
 * PAYER ONLY: it pays invoices with a plain EVM transaction. It never signs
 * merchant invoices — there is no such button, function, or prop anywhere.
 */
export type BrowserWalletStatus = 'none' | 'locked' | 'unlocked';
/** Which payer case this wallet's account is in (plan §2 caveat). */
export type BrowserPayerCase = 'plain' | 'window-needed' | 'unknown';

export interface BrowserWalletState {
  status: BrowserWalletStatus;
  addresses: DerivedAddresses | null;
  /** The EIP-1193 provider, live only while unlocked. Null otherwise. */
  provider: EIP1193Provider | null;
  balanceWei: bigint | null;
  payerCase: BrowserPayerCase;
  /** The seed, shown exactly once right after creation, then wiped. */
  justCreatedMnemonic: string | null;
  error: string | null;
  busy: boolean;
  create: (password: string) => Promise<boolean>;
  unlock: (password: string) => Promise<boolean>;
  lock: () => void;
  confirmBackup: () => void;
  restoreFromMnemonic: (mnemonic: string, password: string) => Promise<boolean>;
  importVaultText: (text: string) => boolean;
  exportVault: () => void;
  deleteWallet: () => void;
  refreshBalance: () => Promise<void>;
}

const BrowserWalletContext = createContext<BrowserWalletState | null>(null);

export function useBrowserWallet(): BrowserWalletState {
  const ctx = useContext(BrowserWalletContext);
  if (!ctx) throw new Error('useBrowserWallet must be used inside <BrowserWalletProvider>');
  return ctx;
}

export function BrowserWalletProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<BrowserWalletStatus>('none');
  const [addresses, setAddresses] = useState<DerivedAddresses | null>(() => loadStoredAddresses());
  const [provider, setProvider] = useState<EIP1193Provider | null>(null);
  const [balanceWei, setBalanceWei] = useState<bigint | null>(null);
  const [payerCase, setPayerCase] = useState<BrowserPayerCase>('unknown');
  const [justCreatedMnemonic, setJustCreatedMnemonic] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    setStatus(loadVault() ? 'locked' : 'none');
    return () => { mounted.current = false; };
  }, []);

  const checkPayerCase = useCallback(async (evmAddress: string) => {
    try {
      const ks = await fetchKeyStatus(evmAddress);
      if (mounted.current) setPayerCase(ks.registered ? 'window-needed' : 'plain');
    } catch {
      if (mounted.current) setPayerCase('unknown');
    }
  }, []);

  const addressesRef = useRef(addresses);
  addressesRef.current = addresses;

  const refreshBalance = useCallback(async () => {
    const addr = addressesRef.current?.evmAddress;
    if (!addr) return;
    const b = await fetchBalance(addr);
    if (mounted.current) setBalanceWei(b);
  }, []);

  const openWithMnemonic = useCallback(async (mnemonic: string, showSeedOnce: boolean) => {
    const derived = deriveAddresses(mnemonic);
    saveStoredAddresses(derived);
    setAddresses(derived);
    setProvider(createBrowserProvider(mnemonic, derived));
    setJustCreatedMnemonic(showSeedOnce ? mnemonic : null);
    setStatus('unlocked');
    setError(null);
    void checkPayerCase(derived.evmAddress);
    const b = await fetchBalance(derived.evmAddress);
    if (mounted.current) setBalanceWei(b);
  }, [checkPayerCase]);

  const create = useCallback(async (password: string): Promise<boolean> => {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters — it is the only thing protecting this wallet on this device.`);
      return false;
    }
    setBusy(true);
    try {
      const mnemonic = createMnemonic();
      saveVault(await encryptVault(mnemonic, password));
      await openWithMnemonic(mnemonic, true);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the wallet.');
      return false;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [openWithMnemonic]);

  const unlock = useCallback(async (password: string): Promise<boolean> => {
    const vault = loadVault();
    if (!vault) {
      setError('No browser wallet on this device.');
      return false;
    }
    setBusy(true);
    try {
      const mnemonic = await decryptVault(vault, password);
      await openWithMnemonic(mnemonic, false);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not unlock the wallet.');
      return false;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [openWithMnemonic]);

  const lock = useCallback(() => {
    setProvider(null);
    setBalanceWei(null);
    setPayerCase('unknown');
    setJustCreatedMnemonic(null);
    setError(null);
    setStatus(loadVault() ? 'locked' : 'none');
  }, []);

  const confirmBackup = useCallback(() => {
    // The seed leaves memory here: it was shown once, and the encrypted
    // vault (plus the export file) is the backup from now on.
    setJustCreatedMnemonic(null);
  }, []);

  const restoreFromMnemonic = useCallback(async (mnemonic: string, password: string): Promise<boolean> => {
    if (!isValidMnemonic(mnemonic)) {
      setError('That seed phrase is not a valid BIP-39 mnemonic (12 or 24 words).');
      return false;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
      return false;
    }
    setBusy(true);
    try {
      saveVault(await encryptVault(mnemonic, password));
      await openWithMnemonic(mnemonic, false);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not restore the wallet.');
      return false;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [openWithMnemonic]);

  const importVaultText = useCallback((text: string): boolean => {
    try {
      const vault = parseVaultFile(text);
      saveVault(vault);
      try {
        localStorage.removeItem('tm-browser-wallet-addresses');
      } catch {
        // Addresses are re-derived on unlock.
      }
      setAddresses(null);
      setProvider(null);
      setBalanceWei(null);
      setPayerCase('unknown');
      setJustCreatedMnemonic(null);
      setError(null);
      setStatus('locked');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not import that key file.');
      return false;
    }
  }, []);

  const exportVault = useCallback(() => {
    const vault: VaultFile | null = loadVault();
    if (!vault) {
      setError('No browser wallet on this device to export.');
      return;
    }
    const blob = new Blob([JSON.stringify(vault, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tillmark-browser-wallet.json';
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const deleteWallet = useCallback(() => {
    clearVault();
    setProvider(null);
    setAddresses(null);
    setBalanceWei(null);
    setPayerCase('unknown');
    setJustCreatedMnemonic(null);
    setError(null);
    setStatus('none');
  }, []);

  const value: BrowserWalletState = {
    status, addresses, provider, balanceWei, payerCase, justCreatedMnemonic,
    error, busy, create, unlock, lock, confirmBackup, restoreFromMnemonic,
    importVaultText, exportVault, deleteWallet, refreshBalance,
  };
  return <BrowserWalletContext.Provider value={value}>{children}</BrowserWalletContext.Provider>;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="tm-btn tm-btn--sm tm-btn--ghost"
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

function PasswordForm({
  submitLabel, onSubmit, busy, testId, confirmPassword = true,
}: {
  submitLabel: string;
  onSubmit: (password: string) => void;
  busy: boolean;
  testId: string;
  /** Create/restore ask twice; unlock asks once. */
  confirmPassword?: boolean;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const mismatch = confirmPassword && confirm.length > 0 && password !== confirm;
  return (
    <form
      className="tm-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!mismatch) onSubmit(password);
      }}
    >
      <label>Password for this wallet<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={confirmPassword ? 'new-password' : 'current-password'} minLength={MIN_PASSWORD_LENGTH} /><span>{confirmPassword ? `At least ${MIN_PASSWORD_LENGTH} characters. Tillmark never stores it — forget it and the wallet cannot be opened.` : ''}</span></label>
      {confirmPassword && (
        <label>Repeat the password<input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /><span>{mismatch ? 'The passwords do not match.' : ''}</span></label>
      )}
      <button className="tm-btn tm-btn--primary" type="submit" data-testid={testId} disabled={busy || password.length < MIN_PASSWORD_LENGTH || mismatch}>
        <span>{busy ? 'Working…' : submitLabel}</span>
      </button>
    </form>
  );
}

/**
 * The payer-only browser wallet panel. Rendered on the Pay page next to
 * "Connect QoreX" — never on the merchant page, and never as a way to sign
 * an invoice.
 */
export function BrowserWalletPanel() {
  const wallet = useBrowserWallet();
  const [mode, setMode] = useState<'idle' | 'creating' | 'restoring'>('idle');
  const [seed, setSeed] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <section className="tm-bwallet" data-testid="browser-wallet" aria-label="Browser wallet (payer only)">
      <p className="tm-bwallet__title">
        <strong>Pay with a wallet in this browser</strong>{' '}
        <Tag kind="RECORDED" title="Payer only: this wallet pays invoices, it never signs them" />
      </p>
      <p className="tm-bwallet__tag">{PAYER_ONLY_TAG}</p>
      <p className="tm-form__note">{BROWSER_WALLET_LIMITS}</p>

      {wallet.error && <p className="tm-notice" role="alert">{wallet.error}</p>}

      {wallet.status === 'unlocked' && wallet.justCreatedMnemonic && (
        <div data-testid="browser-wallet-seed">
          <p className="tm-notice" role="alert">
            <strong>Write these 24 words down now — this is the only time Tillmark shows them.</strong>{' '}
            Anyone with these words owns this wallet. Tillmark never stores them unencrypted, and they cannot be shown again.
          </p>
          <ol className="tm-bwallet__seed">
            {wallet.justCreatedMnemonic.split(' ').map((word, i) => (
              <li key={i}><span>{i + 1}</span> {word}</li>
            ))}
          </ol>
          <button className="tm-btn tm-btn--primary" type="button" data-testid="browser-wallet-backup-done" onClick={wallet.confirmBackup}>
            <span>I&rsquo;ve written them down</span>
          </button>
        </div>
      )}

      {wallet.status === 'unlocked' && !wallet.justCreatedMnemonic && wallet.addresses && (
        <div data-testid="browser-wallet-unlocked">
          <dl className="tm-kv">
            <div>
              <dt>Payer address (EVM)</dt>
              <dd>
                <span className="tm-mono">{wallet.addresses.evmAddress}</span>{' '}
                <a href={explorerAddress(wallet.addresses.evmAddress)} target="_blank" rel="noreferrer">Explorer →</a>{' '}
                <CopyButton text={wallet.addresses.evmAddress} label="Copy" />
              </dd>
            </div>
            <div>
              <dt>QoreChain address</dt>
              <dd>
                <span className="tm-mono">{wallet.addresses.qorAddress}</span>{' '}
                <CopyButton text={wallet.addresses.qorAddress} label="Copy" />
              </dd>
            </div>
            <div>
              <dt>Balance</dt>
              <dd>
                {wallet.balanceWei === null
                  ? 'could not be read — check the RPC and refresh'
                  : `${fromWei(wallet.balanceWei)} QOR (live)`}{' '}
                <button className="tm-linklike" type="button" onClick={() => void wallet.refreshBalance()}>Refresh</button>
              </dd>
            </div>
          </dl>
          {wallet.payerCase === 'plain' && (
            <p className="tm-form__note">Plain EVM payment — this account has no registered PQ key, so no EVM window is needed. <Tag kind="LIVE" title="pqcKeyStatus read live for this address" /></p>
          )}
          {wallet.payerCase === 'window-needed' && (
            <p className="tm-notice" role="alert">
              This account holds a registered PQ key, so it cannot pay with a plain transaction — the chain needs an open EVM window for it.
              Pay from QoreX instead — connect QoreX here and pay with any funded account whose key is already registered.
            </p>
          )}
          {wallet.balanceWei !== null && wallet.balanceWei === 0n && (
            <p className="tm-notice" role="alert">
              This address holds no testnet QOR yet — the testnet dashboard faucet needs an email sign-in, and there is no in-app faucet. Ask the merchant (or anyone holding testnet QOR) to send a little QOR here before you can pay.
            </p>
          )}
          <div className="tm-wallet__row">
            <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="browser-wallet-export-button" onClick={wallet.exportVault}>
              <span>Export key file</span>
            </button>
            <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="browser-wallet-lock-button" onClick={wallet.lock}>
              <span>Lock</span>
            </button>
            {confirmDelete ? (
              <button className="tm-btn tm-btn--sm tm-btn--danger" type="button" data-testid="browser-wallet-delete-confirm" onClick={() => { wallet.deleteWallet(); setConfirmDelete(false); }}>
                <span>Yes, delete this wallet</span>
              </button>
            ) : (
              <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="browser-wallet-delete-button" onClick={() => setConfirmDelete(true)}>
                <span>Delete this wallet</span>
              </button>
            )}
          </div>
        </div>
      )}

      {wallet.status === 'locked' && (
        <div data-testid="browser-wallet-locked">
          <p>A browser wallet exists on this device — unlock it to pay.</p>
          {wallet.addresses && (
            <p className="tm-form__note">
              Fund this address to pay: <span className="tm-mono">{wallet.addresses.evmAddress}</span>{' '}
              <CopyButton text={wallet.addresses.evmAddress} label="Copy address" />
            </p>
          )}
          <PasswordForm
            submitLabel="Unlock wallet"
            busy={wallet.busy}
            testId="browser-wallet-unlock-button"
            confirmPassword={false}
            onSubmit={(password) => void wallet.unlock(password)}
          />
          <div className="tm-wallet__row">
            <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="browser-wallet-export-button" onClick={wallet.exportVault}>
              <span>Export key file</span>
            </button>
            {confirmDelete ? (
              <button className="tm-btn tm-btn--sm tm-btn--danger" type="button" data-testid="browser-wallet-delete-confirm" onClick={() => { wallet.deleteWallet(); setConfirmDelete(false); }}>
                <span>Yes, delete this wallet</span>
              </button>
            ) : (
              <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="browser-wallet-delete-button" onClick={() => setConfirmDelete(true)}>
                <span>Delete this wallet</span>
              </button>
            )}
          </div>
        </div>
      )}

      {wallet.status === 'none' && (
        <div data-testid="browser-wallet-none">
          {mode === 'idle' && (
            <div className="tm-wallet__row">
              <button className="tm-btn tm-btn--ghost" type="button" data-testid="browser-wallet-create-button" onClick={() => setMode('creating')}>
                <span>Create a wallet in this browser</span>
              </button>
              <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" data-testid="browser-wallet-restore-button" onClick={() => setMode('restoring')}>
                <span>Restore from seed phrase</span>
              </button>
              <label className="tm-btn tm-btn--sm tm-btn--ghost" htmlFor="browser-wallet-import">
                <span>Import key file</span>
                <input
                  id="browser-wallet-import"
                  data-testid="browser-wallet-import-input"
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void file.text().then((text) => {
                      if (wallet.importVaultText(text)) setMode('idle');
                    });
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          )}
          {mode === 'creating' && (
            <div>
              <p className="tm-form__note">A 24-word seed phrase is generated in this browser and stored encrypted with your password. Nothing leaves this device.</p>
              <PasswordForm
                submitLabel="Create wallet"
                busy={wallet.busy}
                testId="browser-wallet-create-submit"
                onSubmit={(password) => { void wallet.create(password).then((ok) => { if (ok) setMode('idle'); }); }}
              />
              <button className="tm-linklike" type="button" onClick={() => setMode('idle')}>Cancel</button>
            </div>
          )}
          {mode === 'restoring' && (
            <div>
              <p className="tm-form__note">Restore a wallet you created here (or anywhere) from its 12- or 24-word seed phrase. The seed is encrypted with your new password and stored on this device only.</p>
              <form
                className="tm-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const password = (form.elements.namedItem('restore-password') as HTMLInputElement).value;
                  const confirm = (form.elements.namedItem('restore-confirm') as HTMLInputElement).value;
                  if (password !== confirm) return;
                  void wallet.restoreFromMnemonic(seed, password).then((ok) => { if (ok) setMode('idle'); });
                }}
              >
                <label>Seed phrase<textarea value={seed} onChange={(e) => setSeed(e.target.value)} rows={3} autoComplete="off" /></label>
                <label>Password for this wallet<input name="restore-password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} /><span>At least {MIN_PASSWORD_LENGTH} characters.</span></label>
                <label>Repeat the password<input name="restore-confirm" type="password" autoComplete="new-password" /></label>
                <button className="tm-btn tm-btn--primary" type="submit" data-testid="browser-wallet-restore-submit" disabled={wallet.busy}>
                  <span>{wallet.busy ? 'Working…' : 'Restore wallet'}</span>
                </button>
              </form>
              <button className="tm-linklike" type="button" onClick={() => setMode('idle')}>Cancel</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
