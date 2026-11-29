import { useEffect, useState } from 'react';
import { z } from 'zod';
import { WalletConnect, useWallet } from '../components/WalletConnect';
import { QrCode } from '../components/QrCode';
import { FactList } from '../components/bits';
import {
  CHAIN_ID,
  CONTRACT_ADDRESS,
  CanonicalInvoiceBodySchema,
  apiBase,
  buildCanonicalMessage,
  buildMerchantRegistrationData,
  buildQrPayload,
  canonicalInvoiceDigest,
  canonicalOrderIdHash,
  encodeCanonicalInvoiceBody,
  encodePayLink,
  explorerTx,
  fetchBlockNumber,
  fetchInvoiceVerification,
  fetchKeyStatus,
  fetchMerchantRecord,
  merchantNameError,
  randomInvoiceNonce,
  shortAddr,
  toWei,
  type CanonicalInvoiceBody,
  type InvoiceVerification,
  type KeyStatus,
  type MerchantRecord,
} from '../lib/chain';
import {
  SIGN_ARBITRARY_LIVE_NOTE,
  getQorexSigner,
  signArbitraryWithQorex,
} from '../lib/qorexNative';

/**
 * Merchant page — Pattern A (QoreX signs, the chain verifies).
 *
 * 1. Register shop: QoreX signArbitrary("tillmark:merchant|<name>|<payout>")
 *    → the relayer broadcasts TillmarkCheckout.registerMerchant (it pays the
 *    gas; it can censor but never forge). The shop name is then readable
 *    from the chain (merchants()).
 * 2. New invoice: QoreX signArbitrary over the canonical invoice message →
 *    the signature is published to the invoice server (which verifies it
 *    over the prefixed bytes before storing) → QR with the short URL.
 *
 * D8 (29 Nov 2026): a fresh QoreX wallet has TWO accounts — the native
 * coin-118 account that signs, and the EVM coin-60 account the site
 * connects to. The merchant is the SIGNER account (its on-chain PQ key
 * is what the contract verifies), never the connected EVM account; the
 * old "signed as X but connected as Y" refusal is gone. A fresh signer's
 * PQ key is unregistered until its first send from QoreX, so the page
 * gates on the signer's key status and says how to fix it.
 * D9 (29 Nov 2026): the invoice server base defaults to the production
 * Render URL (lib/chain apiBase), so signing publishes a real pay link.
 */

const RegisterSchema = z.object({
  name: z.string().min(1, 'Shop name is required').max(64),
  payout: z.string().regex(/^0x[0-9a-f]{40}$/, 'Lowercase 0x address, 40 hex chars'),
});

const InvoiceSchema = z.object({
  payee: z.string().regex(/^0x[0-9a-f]{40}$/, 'Lowercase 0x address, 40 hex chars'),
  amount: z.string().regex(/^\d+(\.\d{1,6})?$/, 'Amount in QOR, up to 6 decimals'),
  orderId: z.string().min(1, 'Order id is required').max(64),
  expiryBlocks: z.coerce.number().int().min(1).max(100000),
});

const RECORDED_BLOCK = 10948073;

export function MerchantPage() {
  useEffect(() => { document.title = 'Tillmark — Register shop & sign invoices'; }, []);
  const wallet = useWallet();
  const [regForm, setRegForm] = useState({ name: '', payout: '' });
  const [regErrors, setRegErrors] = useState<Record<string, string>>({});
  const [regBusy, setRegBusy] = useState(false);
  const [regResult, setRegResult] = useState<{ kind: 'done' | 'error'; text: string; txHash?: string; signature?: string; data?: string } | null>(null);
  const [record, setRecord] = useState<MerchantRecord | null>(null);
  const [copiedReg, setCopiedReg] = useState(false);
  // D8 — the signing account (QoreX native lane) and its on-chain PQ key
  // status. The shop is registered under this account, and the contract
  // only verifies signatures from its registered, PoP-proven key.
  const [signerKey, setSignerKey] = useState<KeyStatus | null>(null);
  const [signerKeyError, setSignerKeyError] = useState<string | null>(null);
  const [checkingSignerKey, setCheckingSignerKey] = useState(false);

  const signerAddress = wallet.signer?.evmAddress?.toLowerCase() ?? null;
  const signerQor = wallet.signer?.qorAddress ?? null;
  const signerKeyGood =
    signerKey !== null && !signerKey.pending && !signerKey.error &&
    signerKey.registered && signerKey.algorithmId === 1 && signerKey.possessionProven === true;

  const [invForm, setInvForm] = useState({ payee: '', amount: '0.01', orderId: 'ORDER-1042', expiryBlocks: 500 });
  const [invErrors, setInvErrors] = useState<Record<string, string>>({});
  const [invBusy, setInvBusy] = useState(false);
  const [invResult, setInvResult] = useState<{ kind: 'done' | 'error'; text: string; body?: CanonicalInvoiceBody; digest?: string; url?: string; verify?: InvoiceVerification; signature?: string } | null>(null);
  const [blockNow, setBlockNow] = useState<number | null>(null);
  const [copiedInvSig, setCopiedInvSig] = useState(false);
  const [copiedInvEnv, setCopiedInvEnv] = useState(false);

  useEffect(() => {
    fetchBlockNumber().then((b) => setBlockNow(b)).catch(() => undefined);
  }, []);

  // Prefill payout/payee with the connected EVM address (where the money
  // goes). The SHOP record and the key gate follow the SIGNER account
  // (D8), not the connected address.
  useEffect(() => {
    if (!wallet.address) return;
    const lower = wallet.address.toLowerCase();
    setRegForm((f) => ({ ...f, payout: f.payout || lower }));
    setInvForm((f) => ({ ...f, payee: f.payee || lower }));
  }, [wallet.address]);

  useEffect(() => {
    if (!signerAddress) {
      setRecord(null);
      setSignerKey(null);
      return;
    }
    let cancelled = false;
    setSignerKey({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: true });
    fetchMerchantRecord(signerAddress)
      .then((r) => { if (!cancelled) setRecord(r); })
      .catch(() => { if (!cancelled) setRecord(null); });
    fetchKeyStatus(signerAddress)
      .then((k) => { if (!cancelled) setSignerKey(k); })
      .catch(() => { if (!cancelled) setSignerKey({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: false, error: 'key status read failed' }); });
    return () => { cancelled = true; };
  }, [signerAddress]);

  /** Re-read the signer's key status + shop record (after the user sent
   *  the first transaction from the signing account in QoreX). */
  async function recheckSignerKey() {
    if (!signerAddress) return;
    setCheckingSignerKey(true);
    setSignerKeyError(null);
    try {
      const [k, r] = await Promise.all([fetchKeyStatus(signerAddress), fetchMerchantRecord(signerAddress)]);
      setSignerKey(k);
      setRecord(r);
    } catch {
      setSignerKeyError('Could not read the chain — check the connection and try again.');
    } finally {
      setCheckingSignerKey(false);
    }
  }

  /**
   * The merchant address for a signature: the signer account. Prefers the
   * signer the wallet already read at connect; reads it from the native
   * lane on demand when that is missing (no signature yet — just enable
   * + getKey). Never the connected EVM address (D8).
   */
  async function ensureMerchantAddress(): Promise<string> {
    if (signerAddress) return signerAddress;
    const signer = await getQorexSigner({ evmChainId: wallet.chainId });
    return signer.evmAddress.toLowerCase();
  }

  /**
   * Fresh read of the signer's key status, right before asking QoreX to
   * sign: a signature from an unregistered key can never verify on chain
   * (the relayer and the invoice server both refuse it with 422), so the
   * user is told the fix instead of signing for nothing. Returns the
   * human blocker text, or null when the key is good.
   */
  async function signerKeyBlocker(merchant: string): Promise<string | null> {
    let key: KeyStatus;
    try {
      key = await fetchKeyStatus(merchant);
    } catch {
      return 'Could not read your signing key from the chain — check the connection and try again.';
    }
    setSignerKey(key);
    if (key.error) return `Could not read your signing key from the chain — ${key.error}.`;
    if (!key.registered) {
      return (
        'This QoreX signing account has no PQ key registered on chain yet, so no signature from it can verify. ' +
        'In QoreX, send any small transaction from this signing account first (even 0.001 QOR to yourself) — QoreX registers its ML-DSA-87 key on the first send. ' +
        'Then press “Check again” below.'
      );
    }
    if (key.algorithmId !== 1 || key.pubkeyBytes !== 2592) {
      return 'This signing account’s on-chain key is not an ML-DSA-87 key (2,592 bytes), so its signatures cannot verify for Tillmark.';
    }
    if (key.possessionProven !== true) {
      return 'This signing account’s on-chain key has no proof of possession, so the checkout contract will not accept its signatures. Re-register the key with proof of possession (QoreX does this on the first send from a fresh account).';
    }
    return null;
  }

  const serverBase = apiBase();

  async function registerShop(e: React.FormEvent) {
    e.preventDefault();
    setRegResult(null);
    const parsed = RegisterSchema.safeParse(regForm);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) errs[String(issue.path[0])] = issue.message;
      setRegErrors(errs);
      return;
    }
    const nameErr = merchantNameError(parsed.data.name);
    if (nameErr) {
      setRegErrors({ name: nameErr });
      return;
    }
    setRegErrors({});
    if (!wallet.address || !wallet.isQoreX) {
      setRegResult({ kind: 'error', text: 'Merchant registration needs QoreX — connect QoreX first. A general EVM wallet cannot signArbitrary.' });
      return;
    }
    if (!wallet.chainOk) {
      setRegResult({ kind: 'error', text: 'QoreX is on the wrong network for this testnet page. Switch QoreX to the Diana testnet first.' });
      return;
    }
    const data = buildMerchantRegistrationData(parsed.data.name, parsed.data.payout);
    setRegBusy(true);
    try {
      // D8: the merchant is the SIGNER account, resolved before signing
      // (its key must be registered + PoP-proven, or the signature can
      // never verify — checked fresh here so no approval is wasted).
      const merchant = await ensureMerchantAddress();
      const blocker = await signerKeyBlocker(merchant);
      if (blocker) {
        setRegResult({ kind: 'error', text: blocker, data });
        return;
      }
      const signed = await signArbitraryWithQorex({ evmChainId: wallet.chainId, data });
      if (signed.evmAddress.toLowerCase() !== merchant) {
        setRegResult({ kind: 'error', text: 'QoreX signed with a different account than the one this page read — reconnect QoreX and try again.', signature: signed.signatureHex, data });
        return;
      }
      const pubKeyWarning =
        signed.pubKeyEvmAddress && signed.pubKeyEvmAddress.toLowerCase() !== signed.evmAddress.toLowerCase()
          ? ' Note: the signing key’s public key derives to a different EVM address than the account QoreX reports — the registration below uses the reported signing account.'
          : '';
      // Same shape as the invoice flow: a network failure posting to the
      // server is a human message with the signature kept, never the raw
      // fetch error ("Failed to fetch") and never a dropped signature.
      let res: Response;
      try {
        res = await fetch(`${serverBase}/api/merchant/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            merchant,
            name: parsed.data.name,
            payout: parsed.data.payout,
            signature: signed.signatureHex,
          }),
        });
      } catch {
        setRegResult({ kind: 'error', text: `Invoice server unreachable at ${serverBase} — the signature is kept below, so you can publish it with the CLI instead.`, signature: signed.signatureHex, data });
        return;
      }
      const json = (await res.json().catch(() => ({}))) as { txHash?: string; blockNumber?: number; status?: string; error?: string };
      if (!res.ok) {
        setRegResult({ kind: 'error', text: `Relayer refused: ${json.error ?? `HTTP ${res.status}`}${pubKeyWarning}`, signature: signed.signatureHex, data });
        return;
      }
      setRegResult({
        kind: 'done',
        text: `Registered on chain — “${parsed.data.name}” now reads from the merchant registry (block ${json.blockNumber ?? '—'}) under the signing account ${shortAddr(merchant)}. The relayer paid the gas; it could stop a registration but never forge one.${pubKeyWarning}`,
        txHash: json.txHash,
        signature: signed.signatureHex,
        data,
      });
      setRecord({ state: 'found', name: parsed.data.name, payout: parsed.data.payout, registeredAt: null });
    } catch (err) {
      setRegResult({ kind: 'error', text: err instanceof Error ? err.message : 'Registration failed.', data });
    } finally {
      setRegBusy(false);
    }
  }

  async function createInvoice(e: React.FormEvent) {
    e.preventDefault();
    setInvResult(null);
    setCopiedInvSig(false);
    setCopiedInvEnv(false);
    const parsed = InvoiceSchema.safeParse(invForm);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) errs[String(issue.path[0])] = issue.message;
      setInvErrors(errs);
      return;
    }
    setInvErrors({});
    if (!wallet.address || !wallet.isQoreX) {
      setInvResult({ kind: 'error', text: 'Invoice signing through QoreX needs QoreX — connect QoreX first. The CLI signer (tillmark sign-invoice) signs the same bytes today.' });
      return;
    }
    if (!wallet.chainOk) {
      setInvResult({ kind: 'error', text: 'QoreX is on the wrong network for this testnet page. Switch QoreX to the Diana testnet first.' });
      return;
    }
    const f = parsed.data;
    setInvBusy(true);
    // The body is built inside the try (its merchant is the signer,
    // resolved there) so a failure before signing still lands in the
    // result instead of an uncaught rejection.
    let body: CanonicalInvoiceBody | null = null;
    try {
      // D8: the invoice's merchant is the SIGNER account — it is inside
      // the signed message, so it must be resolved BEFORE the body is
      // built. Its key is checked fresh here: an unregistered key can
      // never verify, so no QoreX approval is spent on a dead signature.
      const merchant = await ensureMerchantAddress();
      const blocker = await signerKeyBlocker(merchant);
      if (blocker) {
        setInvResult({ kind: 'error', text: blocker });
        return;
      }
      body = CanonicalInvoiceBodySchema.parse({
        version: 'tillmark-invoice-v1',
        chainId: CHAIN_ID,
        contract: CONTRACT_ADDRESS.toLowerCase(),
        merchant,
        payee: f.payee,
        amount: toWei(f.amount, 18).toString(),
        denom: 'uqor',
        orderId: f.orderId,
        orderIdHash: canonicalOrderIdHash(f.orderId),
        expiryBlock: (blockNow ?? RECORDED_BLOCK) + f.expiryBlocks,
        nonce: randomInvoiceNonce(),
      });
      const message = buildCanonicalMessage(body);
      const signed = await signArbitraryWithQorex({ evmChainId: wallet.chainId, data: message });
      if (signed.evmAddress.toLowerCase() !== merchant) {
        setInvResult({ kind: 'error', text: 'QoreX signed with a different account than the one this invoice was built for — reconnect QoreX and try again.', body, digest: canonicalInvoiceDigest(body), signature: signed.signatureHex });
        return;
      }
      const digest = canonicalInvoiceDigest(body);
      let res: Response;
      try {
        res = await fetch(`${serverBase}/invoices`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body, signature: signed.signatureHex }),
        });
      } catch {
        setInvResult({ kind: 'error', text: `Invoice server unreachable at ${serverBase} — the signature is kept below, so you can publish it with the CLI instead.`, body, digest, signature: signed.signatureHex });
        return;
      }
      const json = (await res.json().catch(() => ({}))) as { id?: string; url?: string; digest?: string; error?: string; keySource?: string };
      if (!res.ok) {
        setInvResult({ kind: 'error', text: `Invoice server refused: ${json.error ?? `HTTP ${res.status}`} — the signature is kept below, so you can publish it with the CLI instead.`, body, digest, signature: signed.signatureHex });
        return;
      }
      const url = json.url ?? `${location.origin}/pay/${digest.slice(2, 18)}`;
      const verify = await fetchInvoiceVerification(encodeCanonicalInvoiceBody(body), signed.signatureHex);
      setInvResult({
        kind: 'done',
        text: `Invoice signed and published (${json.keySource === 'chain' ? 'signature verified against your on-chain key' : 'signature verified against the published key'}). The QR carries the short URL — never the 4,627-byte signature.`,
        body,
        digest,
        url,
        verify,
        signature: signed.signatureHex,
      });
    } catch (err) {
      setInvResult({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Invoice signing failed.',
        ...(body ? { body, digest: canonicalInvoiceDigest(body) } : {}),
      });
    } finally {
      setInvBusy(false);
    }
  }

  const regCli = `tillmark sign-registration --merchant-key <file> --merchant ${signerAddress ?? wallet.address?.toLowerCase() ?? '<0x..>'} --name "${regForm.name || '<shop>'}" --payout ${regForm.payout || '<0x..>'} --server ${serverBase}`;
  const invSigBytes = invResult?.signature ? (invResult.signature.length - 2) / 2 : 0;
  // The envelope is the format `tillmark publish-invoice` reads: body +
  // signature + digest, so the signed invoice can leave this page even
  // if the invoice server is unreachable (N-1).
  const invEnvelope = invResult?.body && invResult?.digest && invResult?.signature
    ? JSON.stringify({ id: invResult.digest.slice(2, 18), body: invResult.body, signature: invResult.signature, message: buildCanonicalMessage(invResult.body), digest: invResult.digest }, null, 2)
    : '';
  const invPublishCli = invResult?.digest
    ? `tillmark publish-invoice --invoice invoice-${invResult.digest.slice(2, 18)}.json --server ${serverBase}`
    : '';
  const invPayUrl = invResult?.body && invResult?.digest
    ? encodePayLink(buildQrPayload({ id: invResult.digest.slice(2, 18), url: invResult.url ?? `${location.origin}/pay/${invResult.digest.slice(2, 18)}`, digest: invResult.digest, body: invResult.body }))
    : '';

  return (
    <div className="tm-page" data-testid="merchant-page">
      <h1>Merchant — register your shop, sign invoices</h1>
      <p className="tm-lead">QoreX signs, the chain verifies. No secret ever touches this page.</p>
      <p className="tm-notice" role="status" data-testid="probe-gated-banner">
        <strong>LIVE.</strong> {SIGN_ARBITRARY_LIVE_NOTE}
      </p>
      <WalletConnect variant="full" />

      <section aria-label="Register shop">
        <h2>1 · Register shop</h2>
        <p className="tm-form__note">QoreX shows you the exact text — <span className="tm-mono">tillmark:merchant|&lt;name&gt;|&lt;payout&gt;</span> — before you approve. The relayer submits it and pays the gas.</p>
        <FactList
          rows={[
            {
              label: 'Signing account',
              value: !wallet.isQoreX
                ? 'Connect QoreX to read the account that signs.'
                : !signerAddress
                  ? 'Reading the signing account from QoreX…'
                  : (
                    <>
                      <span className="tm-mono">{shortAddr(signerAddress)}</span>
                      {signerQor && <> (<span className="tm-mono">{signerQor}</span>)</>}
                      {wallet.address && signerAddress !== wallet.address.toLowerCase() && (
                        <> — the connected EVM account is <span className="tm-mono">{shortAddr(wallet.address)}</span>; one QoreX wallet holds both, and the shop is registered under the signing account.</>
                      )}
                    </>
                  ),
              chip: !wallet.isQoreX || !signerAddress
                ? { text: 'Waiting', tone: 'muted' }
                : { text: 'Signer', tone: 'recorded' },
            },
            {
              label: 'Signing key',
              value: !signerAddress
                ? 'No signing account yet.'
                : signerKey === null || signerKey.pending
                  ? 'Reading the key status from the chain…'
                  : signerKey.error
                    ? `Could not be read from the chain — ${signerKey.error}.`
                    : signerKeyGood
                      ? 'Registered · ML-DSA-87 · proof of possession proven — signatures from this account verify on chain.'
                      : !signerKey.registered
                        ? 'No PQ key registered on chain for this signing account yet — send any small transaction from this account in QoreX first (even 0.001 QOR to yourself); QoreX registers its ML-DSA-87 key on the first send. Then press “Check again”.'
                        : 'Key registered, but it is not a PoP-proven ML-DSA-87 key — signatures from it will not verify.',
              chip: !signerAddress || signerKey === null || signerKey.pending
                ? { text: 'Checking', tone: 'muted' }
                : signerKey.error
                  ? { text: 'Unavailable', tone: 'warn' }
                  : signerKeyGood
                    ? { text: 'Ready', tone: 'ok' }
                    : { text: 'Not ready', tone: 'bad' },
            },
            {
              label: 'Shop on chain',
              value: !signerAddress
                ? 'Connect QoreX to see your on-chain record.'
                : record === null
                  ? 'Loading from the chain…'
                  : record.state === 'found'
                    ? <>“{record.name}” — payout <span className="tm-mono">{shortAddr(record.payout!)}</span></>
                    : record.state === 'not-registered'
                      ? 'No shop registered for this address yet.'
                      : `Registry read unavailable — ${record.note}`,
              chip: !signerAddress
                ? { text: 'Waiting', tone: 'muted' }
                : record === null
                  ? { text: 'Checking', tone: 'muted' }
                  : record.state === 'found'
                    ? { text: 'Live', tone: 'live' }
                    : record.state === 'not-registered'
                      ? { text: 'Not registered', tone: 'muted' }
                      : { text: 'Unavailable', tone: 'warn' },
            },
          ]}
        />
        {signerAddress && !signerKeyGood && signerKey !== null && !signerKey.pending && (
          <p>
            <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" disabled={checkingSignerKey} onClick={() => void recheckSignerKey()}>
              <span>{checkingSignerKey ? 'Checking…' : 'Check again'}</span>
            </button>
            {signerKeyError && <> <span className="tm-form__note">{signerKeyError}</span></>}
          </p>
        )}
        <form onSubmit={(e) => void registerShop(e)} className="tm-form" aria-label="Register shop">
          <label>Shop name<input value={regForm.name} onChange={(e) => setRegForm({ ...regForm, name: e.target.value })} maxLength={64} autoComplete="off" /><span>{regErrors.name}</span></label>
          <label>Payout address (lowercase)<input value={regForm.payout} onChange={(e) => setRegForm({ ...regForm, payout: e.target.value.toLowerCase() })} inputMode="text" autoComplete="off" /><span>{regErrors.payout}</span></label>
          <button className="tm-btn tm-btn--primary" type="submit" disabled={regBusy}><span>{regBusy ? 'Waiting for QoreX…' : 'Register shop'}</span></button>
        </form>
        {regResult && (
          <p className={`tm-notice ${regResult.kind === 'error' ? 'tm-notice--bad' : ''}`} role="alert" data-testid="register-result">
            {regResult.text}
            {regResult.txHash && (
              <> Tx: <a className="tm-mono" href={explorerTx(regResult.txHash)} target="_blank" rel="noreferrer">{regResult.txHash.slice(0, 10)}…{regResult.txHash.slice(-4)}</a></>
            )}
            {regResult.signature && (
              <> <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" onClick={() => { void navigator.clipboard?.writeText(regResult.signature!); setCopiedReg(true); }}>{copiedReg ? 'Signature copied' : 'Copy signature (4,627 bytes)'}</button></>
            )}
          </p>
        )}
        <p className="tm-form__note">Prefer the CLI? The same signature is available as <span className="tm-mono">tillmark sign-registration</span> — no QoreX needed. The full command is below.</p>
        <details>
          <summary>CLI fallback — same signature, no QoreX needed</summary>
          <pre className="tm-mono tm-raw">{regCli}</pre>
          <p className="tm-form__note">The CLI signs the same prefixed bytes with your key file. With --server it posts straight to the relayer. This fallback is for CLI/SDK merchants who have a key file — a merchant who only has QoreX has no key file to point --merchant-key at, so for them the QoreX signing above is the only path.</p>
        </details>
      </section>

      <section aria-label="New invoice">
        <h2>2 · New invoice</h2>
        <p className="tm-form__note">QoreX signs the canonical invoice message. The QR carries the short URL only — never the 4,627-byte signature.</p>
        <form onSubmit={(e) => void createInvoice(e)} className="tm-form" aria-label="New invoice">
          <label>Payee address (who gets paid)<input value={invForm.payee} onChange={(e) => setInvForm({ ...invForm, payee: e.target.value.toLowerCase() })} inputMode="text" autoComplete="off" /><span>{invErrors.payee}</span></label>
          <label>Amount (QOR, testnet)<input value={invForm.amount} onChange={(e) => setInvForm({ ...invForm, amount: e.target.value })} inputMode="decimal" /><span>{invErrors.amount}</span></label>
          <label>Order id<input value={invForm.orderId} onChange={(e) => setInvForm({ ...invForm, orderId: e.target.value })} /><span>{invErrors.orderId}</span></label>
          <label>Expiry (blocks from now)<input type="number" value={invForm.expiryBlocks} onChange={(e) => setInvForm({ ...invForm, expiryBlocks: Number(e.target.value) })} min={1} /><span>{invErrors.expiryBlocks}</span></label>
          <button className="tm-btn tm-btn--primary" type="submit" disabled={invBusy}><span>{invBusy ? 'Waiting for QoreX…' : 'Sign invoice with QoreX'}</span></button>
          <p className="tm-form__note">Current Diana block: {blockNow?.toLocaleString() ?? 'unreachable — using recorded block'}</p>
        </form>
        {invResult && (
          <div data-testid="invoice-result">
            <p className={`tm-notice ${invResult.kind === 'error' ? 'tm-notice--bad' : ''}`} role="alert">{invResult.text}</p>
            {invResult.kind === 'done' && invResult.body && invResult.digest && (
              <div>
                <QrCode value={invPayUrl} scale={2} />
                <p className="tm-pay__qr-cap">Scan to open this invoice — the QR carries the invoice body only, never the signature.</p>
                <p className="tm-mono tm-break">{invPayUrl}</p>
                {invResult.verify && (
                  <FactList
                    rows={[
                      {
                        label: 'On-chain check',
                        value: invResult.verify.state === 'verified'
                          ? 'Signature verified on chain — Checkout.verify returned valid=true.'
                          : invResult.verify.state === 'invalid'
                            ? 'Signature does NOT verify on chain (valid=false) — do not share this link.'
                            : `On-chain verification unavailable — ${invResult.verify.note}`,
                        chip: invResult.verify.state === 'verified'
                          ? { text: 'Verified', tone: 'ok' }
                          : invResult.verify.state === 'invalid'
                            ? { text: 'Failed', tone: 'bad' }
                            : { text: 'Unavailable', tone: 'warn' },
                      },
                    ]}
                  />
                )}
              </div>
            )}
            {invResult.body && (
              <details>
                <summary>Canonical message signed</summary>
                <pre className="tm-mono tm-raw">{buildCanonicalMessage(invResult.body)}</pre>
                <p className="tm-form__note">QoreX signed this data with the wallet prefix — the contract verifies the prefixed bytes.</p>
              </details>
            )}
            {invResult.signature && (
              <div data-testid="invoice-signature">
                <p>
                  <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" onClick={() => { void navigator.clipboard?.writeText(invResult.signature!); setCopiedInvSig(true); }}>{copiedInvSig ? 'Signature copied' : `Copy signature (${invSigBytes.toLocaleString()} bytes)`}</button>
                  {' '}
                  <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" onClick={() => { void navigator.clipboard?.writeText(invEnvelope); setCopiedInvEnv(true); }}>{copiedInvEnv ? 'Envelope copied' : 'Copy invoice envelope'}</button>
                </p>
                <p className="tm-form__note">The envelope holds the body, signature and digest in the format the CLI reads.</p>
                {invResult.kind !== 'done' && (
                  <details>
                    <summary>Publish it with the CLI</summary>
                    <p className="tm-form__note">Save the copied envelope to <span className="tm-mono">invoice-{invResult.digest?.slice(2, 18)}.json</span>, then run:</p>
                    <pre className="tm-mono tm-raw">{invPublishCli}</pre>
                  </details>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
