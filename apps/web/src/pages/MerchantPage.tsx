import { useEffect, useState } from 'react';
import { z } from 'zod';
import { WalletConnect, useWallet } from '../components/WalletConnect';
import { QrCode } from '../components/QrCode';
import { Tag } from '../components/bits';
import {
  CHAIN_ID,
  CONTRACT_ADDRESS,
  CanonicalInvoiceBodySchema,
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
  fetchMerchantRecord,
  merchantNameError,
  shortAddr,
  toWei,
  type CanonicalInvoiceBody,
  type InvoiceVerification,
  type MerchantRecord,
} from '../lib/chain';
import {
  SIGN_ARBITRARY_LIVE_NOTE,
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
 * LIVE: signArbitrary works — day-1 probe A passed 29 Nov 2026 (4,627-byte
 * ML-DSA-87 signature verified on chain with pqcVerify), and the merchant
 * flow was re-verified live with the real QoreX wallet in test loop 1 the
 * same day (the earlier 64-byte failure was the page reading the classical
 * half of QoreX's hybrid return object instead of pq.signature — fixed in
 * lib/qorexNative.ts). A QoreX build that still refuses answers with
 * "signArbitrary not yet supported" and is shown the human message below;
 * the page stays usable, and the CLI signer
 * (tillmark sign-registration / sign-invoice) signs the same bytes today.
 * The merchant page never gets the in-browser payer wallet: it is
 * payer-only, and merchant invoices are signed in QoreX/CLI.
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
  const wallet = useWallet();
  const [regForm, setRegForm] = useState({ name: '', payout: '' });
  const [regErrors, setRegErrors] = useState<Record<string, string>>({});
  const [regBusy, setRegBusy] = useState(false);
  const [regResult, setRegResult] = useState<{ kind: 'done' | 'error'; text: string; txHash?: string; signature?: string; data?: string } | null>(null);
  const [record, setRecord] = useState<MerchantRecord | null>(null);
  const [copiedReg, setCopiedReg] = useState(false);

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

  // Prefill payout/payee with the connected address; reload the chain
  // registry record whenever the connected merchant changes.
  useEffect(() => {
    if (!wallet.address) return;
    const lower = wallet.address.toLowerCase();
    setRegForm((f) => ({ ...f, payout: f.payout || lower }));
    setInvForm((f) => ({ ...f, payee: f.payee || lower }));
    let cancelled = false;
    fetchMerchantRecord(lower)
      .then((r) => { if (!cancelled) setRecord(r); })
      .catch(() => { if (!cancelled) setRecord(null); });
    return () => { cancelled = true; };
  }, [wallet.address]);

  const apiBase = import.meta.env.VITE_API_BASE as string | undefined;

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
      const signed = await signArbitraryWithQorex({ evmChainId: wallet.chainId, data });
      if (signed.evmAddress.toLowerCase() !== wallet.address.toLowerCase()) {
        setRegResult({
          kind: 'error',
          text: `QoreX signed as ${shortAddr(signed.evmAddress)}, but the connected EVM account is ${shortAddr(wallet.address)}. The registration must come from the connected account — reconnect QoreX with the right account and try again.`,
          signature: signed.signatureHex,
          data,
        });
        return;
      }
      if (!apiBase) {
        setRegResult({
          kind: 'error',
          text: 'Signed, but this site has no invoice server configured (VITE_API_BASE unset), so there is no relayer to submit the registration to. Copy the command below and run it against the relayer, or use the CLI.',
          signature: signed.signatureHex,
          data,
        });
        return;
      }
      const res = await fetch(`${apiBase}/api/merchant/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          merchant: wallet.address.toLowerCase(),
          name: parsed.data.name,
          payout: parsed.data.payout,
          signature: signed.signatureHex,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { txHash?: string; blockNumber?: number; status?: string; error?: string };
      if (!res.ok) {
        setRegResult({ kind: 'error', text: `Relayer refused: ${json.error ?? `HTTP ${res.status}`}`, signature: signed.signatureHex, data });
        return;
      }
      setRegResult({
        kind: 'done',
        text: `Registered on chain — “${parsed.data.name}” now reads from the merchant registry (block ${json.blockNumber ?? '—'}). The relayer paid the gas; it could stop a registration but never forge one.`,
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
    const body: CanonicalInvoiceBody = CanonicalInvoiceBodySchema.parse({
      version: 'tillmark-invoice-v1',
      chainId: CHAIN_ID,
      contract: CONTRACT_ADDRESS.toLowerCase(),
      merchant: wallet.address.toLowerCase(),
      payee: f.payee,
      amount: toWei(f.amount, 18).toString(),
      denom: 'uqor',
      orderId: f.orderId,
      orderIdHash: canonicalOrderIdHash(f.orderId),
      expiryBlock: (blockNow ?? RECORDED_BLOCK) + f.expiryBlocks,
      nonce: String(Date.now() % 100000),
    });
    const message = buildCanonicalMessage(body);
    setInvBusy(true);
    try {
      const signed = await signArbitraryWithQorex({ evmChainId: wallet.chainId, data: message });
      const digest = canonicalInvoiceDigest(body);
      if (!apiBase) {
        // N-1 (29 Nov 2026): the signature used to be discarded here — the
        // result stored {body, digest} only, so a merchant who had just
        // signed with QoreX had no way to copy or publish the 4,627-byte
        // signature from the page. Store it, exactly like the register
        // flow does, and render the copy buttons + publish command below.
        setInvResult({
          kind: 'error',
          text: 'Signed, but this site has no invoice server configured (VITE_API_BASE unset), so the signature has nowhere to be published from here. Copy the signature (or the whole invoice envelope) below and publish it with the CLI command underneath, or set VITE_API_BASE to the invoice server.',
          body,
          digest,
          signature: signed.signatureHex,
        });
        return;
      }
      const res = await fetch(`${apiBase}/invoices`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body, signature: signed.signatureHex }),
      });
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
      setInvResult({ kind: 'error', text: err instanceof Error ? err.message : 'Invoice signing failed.', body, digest: canonicalInvoiceDigest(body) });
    } finally {
      setInvBusy(false);
    }
  }

  const regCli = `tillmark sign-registration --merchant-key <file> --merchant ${wallet.address?.toLowerCase() ?? '<0x..>'} --name "${regForm.name || '<shop>'}" --payout ${regForm.payout || '<0x..>'}${apiBase ? ` --server ${apiBase}` : ''}`;
  const invSigBytes = invResult?.signature ? (invResult.signature.length - 2) / 2 : 0;
  // The envelope is the format `tillmark publish-invoice` reads: body +
  // signature + digest, so the signed invoice can leave this page even
  // with no invoice server configured (N-1).
  const invEnvelope = invResult?.body && invResult?.digest && invResult?.signature
    ? JSON.stringify({ id: invResult.digest.slice(2, 18), body: invResult.body, signature: invResult.signature, message: buildCanonicalMessage(invResult.body), digest: invResult.digest }, null, 2)
    : '';
  const invPublishCli = invResult?.digest
    ? `tillmark publish-invoice --invoice invoice-${invResult.digest.slice(2, 18)}.json --server ${apiBase ?? '<invoice-server-url>'}`
    : '';
  const invPayUrl = invResult?.body && invResult?.digest
    ? encodePayLink(buildQrPayload({ id: invResult.digest.slice(2, 18), url: invResult.url ?? `${location.origin}/pay/${invResult.digest.slice(2, 18)}`, digest: invResult.digest, body: invResult.body }))
    : '';

  return (
    <div className="tm-page" data-testid="merchant-page">
      <h1>Merchant — register your shop, sign invoices</h1>
      <p className="tm-lead">QoreX signs, the chain verifies. Your shop name and every invoice are bound to your PQ key with a real ML-DSA-87 signature — nothing is held in this page.</p>
      <p className="tm-notice" role="status" data-testid="probe-gated-banner">
        <strong>LIVE.</strong> {SIGN_ARBITRARY_LIVE_NOTE}
      </p>
      <WalletConnect variant="full" />

      <section aria-label="Register shop">
        <h2>1 · Register shop</h2>
        <p className="tm-form__note">QoreX shows you the exact text — <span className="tm-mono">tillmark:merchant|&lt;name&gt;|&lt;payout&gt;</span> — before you approve. The relayer submits it to <span className="tm-mono">TillmarkCheckout.registerMerchant</span> and pays the gas. The record is readable on chain afterwards.</p>
        <p className="tm-pay__keyline">On-chain record: {record === null ? <>loading from the chain…</> : record.state === 'found' ? <>{`“${record.name}”`} — payout {shortAddr(record.payout!)} <Tag kind="LIVE" /></> : record.state === 'not-registered' ? <>no shop registered for this address yet <Tag kind="RECORDED" /></> : <>registry read unavailable — {record.note} <Tag kind="RECORDED" /></>}.</p>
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
        <details>
          <summary>CLI fallback — same signature, no QoreX needed</summary>
          <pre className="tm-mono tm-raw">{regCli}</pre>
          <p className="tm-form__note">The CLI signs the same prefixed bytes with your key file. With --server it posts straight to the relayer.</p>
        </details>
      </section>

      <section aria-label="New invoice">
        <h2>2 · New invoice</h2>
        <p className="tm-form__note">QoreX signs the canonical invoice message. The signature (4,627 bytes) never goes in the QR — the QR carries the short URL, and the payer fetches the signature from the invoice server.</p>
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
                  <p className="tm-pay__keyline">On-chain check: {invResult.verify.state === 'verified' ? <>signature verified on chain — Checkout.verify returned valid=true <Tag kind="LIVE" /></> : invResult.verify.state === 'invalid' ? <>signature does NOT verify on chain (valid=false) — do not share this link <Tag kind="RECORDED" /></> : <>on-chain verification unavailable — {invResult.verify.note} <Tag kind="RECORDED" /></>}.</p>
                )}
              </div>
            )}
            {invResult.body && (
              <details>
                <summary>Canonical message signed</summary>
                <pre className="tm-mono tm-raw">{buildCanonicalMessage(invResult.body)}</pre>
                <p className="tm-form__note">QoreX signed this data with the prefix “qorechain-msg-v1|qorechain-diana|” applied by the wallet — the contract verifies the prefixed bytes.</p>
              </details>
            )}
            {invResult.signature && (
              <div data-testid="invoice-signature">
                <p>
                  <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" onClick={() => { void navigator.clipboard?.writeText(invResult.signature!); setCopiedInvSig(true); }}>{copiedInvSig ? 'Signature copied' : `Copy signature (${invSigBytes.toLocaleString()} bytes)`}</button>
                  {' '}
                  <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" onClick={() => { void navigator.clipboard?.writeText(invEnvelope); setCopiedInvEnv(true); }}>{copiedInvEnv ? 'Envelope copied' : 'Copy invoice envelope'}</button>
                </p>
                <p className="tm-form__note">The signature is {invSigBytes.toLocaleString()} bytes — far too long for a QR, which is why the QR carries the short URL. The envelope holds the body, signature and digest in the format the CLI reads.</p>
                {invResult.kind !== 'done' && (
                  <details>
                    <summary>Publish it with the CLI</summary>
                    <p className="tm-form__note">Save the copied envelope to <span className="tm-mono">invoice-{invResult.digest?.slice(2, 18)}.json</span>, then run:</p>
                    <pre className="tm-mono tm-raw">{invPublishCli}</pre>
                    <p className="tm-form__note">The command POSTs the body + signature to the invoice server, which verifies the signature over the prefixed bytes before storing it — the same endpoint the page uses when a server is configured.</p>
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
