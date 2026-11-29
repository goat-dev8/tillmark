import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { InvoiceReceipt } from '../components/InvoiceReceipt';
import { QrCode } from '../components/QrCode';
import { useReview } from '../components/SignReviewHost';
import { Tag } from '../components/bits';
import {
  CONTRACT_DEPLOYED,
  DEMO_CANONICAL,
  DEMO_DIGEST,
  DEMO_SIGNATURE_HEX,
  ML_DSA_87_PUBKEY_BYTES,
  broadcastPay,
  buildCanonicalMessage,
  buildQrPayload,
  canonicalInvoiceDigest,
  decodeInvoiceId,
  decodePayLink,
  encodeCanonicalInvoiceBody,
  encodePayLink,
  explorerTx,
  fetchBlockNumber,
  fetchInvoiceEnvelope,
  fetchKeyStatus,
  fetchPaidOnChain,
  fetchSignature,
  fromWei,
  shortAddr,
  shortHash,
  toLegacyBody,
  verifyQrPayload,
  type CanonicalInvoiceBody,
  type KeyStatus,
  type QrPayload,
} from '../lib/chain';

type Wallet = { address: string } | null;

type PaySource =
  | { kind: 'demo'; body: CanonicalInvoiceBody; digest: string; signature: string; qr: QrPayload }
  | { kind: 'qr'; body: CanonicalInvoiceBody; digest: string; signature: string | null; qr: QrPayload }
  | { kind: 'legacy'; body: CanonicalInvoiceBody | null; legacyId: string }
  | { kind: 'invalid'; reason: string };

function parsePayId(id: string | undefined): PaySource {
  if (!id) return { kind: 'invalid', reason: 'No invoice in this link.' };
  if (id === 'demo') {
    const qr = buildQrPayload({ id: DEMO_DIGEST.slice(2, 18), url: `${location.origin}/pay/demo`, digest: DEMO_DIGEST, body: DEMO_CANONICAL });
    return { kind: 'demo', body: DEMO_CANONICAL, digest: DEMO_DIGEST, signature: DEMO_SIGNATURE_HEX, qr };
  }
  // Canonical QR/link payload first: { v, id, url, digest, body }.
  try {
    const qr = decodePayLink(id);
    const check = verifyQrPayload(qr);
    if (!check.ok) return { kind: 'invalid', reason: check.reason };
    return { kind: 'qr', body: qr.body, digest: qr.digest, signature: null, qr };
  } catch {
    // Not a QR payload — fall through to the legacy body-in-link format.
  }
  try {
    decodeInvoiceId(id);
    // A legacy link carries no orderId, so the contract cannot verify it
    // (it needs keccak256(orderId) == orderIdHash). Show it, refuse to pay.
    return { kind: 'legacy', body: null, legacyId: id };
  } catch {
    return { kind: 'invalid', reason: 'This pay link does not decode to a valid invoice body. Check the link or ask the merchant to send a fresh one.' };
  }
}

export function PayPage() {
  const { id } = useParams<{ id: string }>();
  const { requestReview } = useReview();
  const [tampered, setTampered] = useState(false);
  const [wallet, setWallet] = useState<Wallet>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [sigState, setSigState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [signature, setSignature] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: true });
  const [blockNow, setBlockNow] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: 'paid' | 'refused'; text: string; txHash?: string } | null>(null);

  const source = useMemo(() => parsePayId(id), [id]);
  const body: CanonicalInvoiceBody | null = source.kind === 'demo' || source.kind === 'qr' ? source.body : null;
  const digest = source.kind === 'demo' || source.kind === 'qr' ? source.digest : null;

  // The DEMO malware swap: visibly rewrites the payee before paying.
  // The swapped body is what gets broadcast — the contract reverts it.
  const shownBody = useMemo(() => {
    if (!body || !tampered) return body;
    return { ...body, payee: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' };
  }, [body, tampered]);
  const shownDigest = useMemo(() => (shownBody ? canonicalInvoiceDigest(shownBody) : null), [shownBody]);

  useEffect(() => {
    if (source.kind === 'demo') {
      setSignature(DEMO_SIGNATURE_HEX);
      setSigState('ready');
    } else if (source.kind === 'qr') {
      setSigState('loading');
      setSignature(null);
      // The QR carries the short URL the signature is fetched from.
      fetchInvoiceEnvelope(source.qr.url)
        .then((env) => {
          if (env && env.digest.toLowerCase() === source.qr.digest.toLowerCase()) {
            setSignature(env.signature);
            setSigState('ready');
          } else {
            return fetchSignature(source.qr.id).then((s) => {
              setSignature(s);
              setSigState(s ? 'ready' : 'missing');
            });
          }
        })
        .catch(() => setSigState('missing'));
    } else {
      setSigState('missing');
      setSignature(null);
    }
    if (body) {
      setKeyStatus({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: true });
      fetchKeyStatus(body.merchant)
        .then((k) => setKeyStatus(k))
        .catch(() => setKeyStatus({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: false, error: 'key status read failed' }));
    }
    fetchBlockNumber().then((b) => setBlockNow(b)).catch(() => undefined);
  }, [source, body, id]);

  const keyGood = keyStatus.registered && keyStatus.algorithmId === 1 && keyStatus.possessionProven === true && keyStatus.pubkeyBytes === ML_DSA_87_PUBKEY_BYTES;
  // A failed READ must never be reported as "no registered key" — that is
  // a false negative (the merchant IS registered; the RPC just did not
  // answer). Surface the read failure honestly instead.
  const keyProblem = !keyStatus.pending && !keyGood
    ? keyStatus.error
      ? `key status could not be read from the chain — ${keyStatus.error}`
      : !keyStatus.registered
        ? 'merchant has no registered PQ key'
        : keyStatus.algorithmId !== 1
          ? 'merchant key is not ML-DSA-87'
          : keyStatus.possessionProven !== true
            ? 'merchant key has no proof of possession'
            : keyStatus.pubkeyBytes !== ML_DSA_87_PUBKEY_BYTES
              ? 'merchant key length is not 2592'
              : 'key status unknown'
    : null;
  const expired = body !== null && blockNow !== null && blockNow >= body.expiryBlock;

  async function connect() {
    setWalletError(null);
    const eth = (window as unknown as { ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
    if (!eth) { setWalletError('No EVM wallet found in this browser. Install a wallet to send the on-chain payment.'); return; }
    try {
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      setWallet({ address: accounts[0] });
    } catch (e) { setWalletError(e instanceof Error ? e.message : 'Wallet connection was refused.'); }
  }

  async function pay() {
    if (!shownBody || !digest) return;
    if (source.kind === 'legacy') return; // unreachable: no pay button for legacy
    setWalletError(null);
    setResult(null);

    // Local gates that need no gas: digest already verified against the QR
    // at parse time; now the merchant key and the signature presence.
    if (sigState !== 'ready' || !signature) {
      setResult({ kind: 'refused', text: 'Not sent: no signature was found for this invoice. The merchant must publish the signature at the invoice URL before anyone can pay it.' });
      return;
    }
    if (keyStatus.pending) {
      setResult({ kind: 'refused', text: 'Not sent: the merchant key status has not loaded yet. Wait a moment and try again.' });
      return;
    }
    if (!keyGood) {
      setResult({ kind: 'refused', text: `Not sent: the merchant key fails the on-chain check — ${keyProblem}. The checkout contract would revert before any transfer.` });
      return;
    }
    if (expired) {
      setResult({ kind: 'refused', text: `Not sent: this invoice expired at block ${shownBody.expiryBlock} (chain is at ${blockNow}). The checkout contract would revert with "invoice expired".` });
      return;
    }

    const ok = await requestReview({
      title: 'Check before you pay',
      rows: [
        ['Payee', shortAddr(shownBody.payee)],
        ['Amount', `${fromWei(BigInt(shownBody.amount))} QOR (testnet)`],
        ['Merchant', shortAddr(shownBody.merchant)],
        ['Merchant key', keyGood ? 'registered · ML-DSA-87 · PoP-proven on chain' : `check failed — ${keyProblem}`],
        ['Signature', 'fetched for this invoice (4,627 bytes)'],
        ['Digest', shortHash(tampered ? shownDigest! : digest)],
        ...(tampered ? [['Warning', 'PAYEE SWAPPED — this broadcast WILL revert on chain and still cost gas. That is the point: the refusal happens on chain, with a real failing tx hash.']] as [string, string][] : []),
      ],
      raw: buildCanonicalMessage(shownBody),
      confirmLabel: tampered ? 'Broadcast anyway — it will revert' : 'Confirm and pay',
    });
    if (!ok) return;

    if (!CONTRACT_DEPLOYED) {
      setResult({ kind: 'refused', text: 'Not sent: the checkout contract is not deployed yet, so there is no on-chain call to make.' });
      return;
    }
    setBusy(true);
    try {
      const invoiceJson = encodeCanonicalInvoiceBody(shownBody);
      const out = await broadcastPay({
        invoiceJson,
        signatureHex: signature,
        valueWei: BigInt(shownBody.amount),
        digest: tampered ? shownDigest! : digest,
        broadcastEvenIfReverting: tampered,
      });
      localStorage.setItem('tm-tried-demo', '1');
      if (out.status === 1) {
        const paidOnChain = await fetchPaidOnChain(digest);
        setResult({
          kind: 'paid',
          text: `Paid on chain — Paid event emitted for invoice ${shortHash(digest)}${paidOnChain ? '; paid() confirmed on chain' : ''} (block ${out.blockNumber}). The merchant received ${fromWei(BigInt(shownBody.amount))} QOR (testnet).`,
          txHash: out.hash,
        });
      } else if (out.status === 0) {
        setResult({
          kind: 'refused',
          text: `Refused on chain — the transaction was mined and reverted: ${out.revertReason ?? 'unknown reason'} (block ${out.blockNumber}). No funds moved.`,
          txHash: out.hash,
        });
      } else {
        setResult({
          kind: 'refused',
          text: 'Sent, but no receipt arrived within 3 minutes. The transaction may still confirm — check the explorer link before retrying.',
          txHash: out.hash,
        });
      }
    } catch (e) {
      const err = e as Error & { revertReason?: string };
      if (err.revertReason) {
        // Preflight refusal: the chain would revert, so nothing was sent.
        setResult({ kind: 'refused', text: `Refused — ${err.revertReason}. Nothing was broadcast, so no gas was spent.` });
      } else {
        setWalletError(err instanceof Error ? err.message : 'Payment failed.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (source.kind === 'invalid') {
    return (
      <div className="tm-page" data-testid="pay-page">
        <h1>Invoice not found</h1>
        <p className="tm-notice" role="alert">{source.reason}</p>
        <Link className="tm-btn tm-btn--primary" to="/app"><span>Create an invoice</span></Link>
      </div>
    );
  }

  if (source.kind === 'legacy') {
    return (
      <div className="tm-page" data-testid="pay-page">
        <h1>Pay this invoice</h1>
        <p className="tm-notice" role="alert">This is a legacy pay link: it carries the invoice body but no order id and no digest, so the checkout contract cannot verify it (it needs keccak256(orderId) == orderIdHash). Ask the merchant for a fresh QR/link — the signed invoice URL carries the digest and the order id.</p>
        <Link className="tm-btn tm-btn--primary" to="/app"><span>Create an invoice</span></Link>
      </div>
    );
  }

  const displayBody = toLegacyBody(shownBody!);
  const payUrl = source.kind === 'demo'
    ? `${location.origin}/pay/demo`
    : encodePayLink(source.qr);
  return (
    <div className="tm-page" data-testid="pay-page">
      <h1>Pay this invoice</h1>
      <p className="tm-lead">Read everything below before you pay. If any line is wrong, do not pay.</p>
      <div className="tm-pay__grid">
        <div>
          <InvoiceReceipt body={displayBody} status={result?.kind === 'paid' ? 'Paid' : result?.kind === 'refused' ? 'Refused' : 'Unpaid'} />
          {source.kind === 'demo' && <p className="tm-pay__demo-note">Demo fixture: merchant and payee are the same address — this is a self-pay test invoice, so anyone can try the flow without a second account. A real invoice pays a different address.</p>}
          <p>Digest: <span className="tm-mono">{shortHash(digest!)}</span> — recomputed from the received body and matched against the QR before any payment. <Tag kind="RECORDED" title="Digest of the recorded demo invoice" /></p>
          <p className="tm-pay__keyline">Merchant key: {keyStatus.pending ? <>loading from the chain…</> : keyStatus.error ? <>could not be read from the chain — {keyStatus.error}. The pay stays blocked until the chain answers. <Tag kind="RECORDED" /></> : keyGood ? <>registered · ML-DSA-87 · PoP-proven <Tag kind="LIVE" /></> : <>{keyProblem} <Tag kind="RECORDED" /></>}.</p>
          <p>Signature: {sigState === 'ready' ? <>fetched · 4,627 bytes <Tag kind="RECORDED" title="Signature bytes fetched for this invoice" /></> : sigState === 'missing' ? <>not found for this invoice <Tag kind="RECORDED" /></> : <>loading…</>}</p>
          {expired && <p className="tm-notice" role="alert">This invoice expired at block {body!.expiryBlock} (chain is at {blockNow}).</p>}
          {result && (
            <p className={`tm-notice ${result.kind === 'refused' ? 'tm-notice--bad' : ''}`} role="alert">
              {result.text}
              {result.txHash && (
                <> Tx: <a className="tm-mono" href={explorerTx(result.txHash)} target="_blank" rel="noreferrer">{shortHash(result.txHash)}</a></>
              )}
            </p>
          )}
          {walletError && <p className="tm-notice" role="alert">{walletError}</p>}
        </div>
        <div>
          <div className="tm-pay__qr">
            <QrCode value={payUrl} scale={2} />
            <p className="tm-pay__qr-cap">Scan to open this invoice — the QR carries the invoice body only, never the signature.</p>
          </div>
          <div className="tm-pay__actions">
            {!wallet ? (
              <button className="tm-btn tm-btn--ghost" onClick={() => void connect()}><span>Connect wallet</span></button>
            ) : (
              <p>Connected: <span className="tm-mono">{shortAddr(wallet.address)}</span></p>
            )}
            <button className="tm-btn tm-btn--primary" data-testid="pay-button" disabled={busy} onClick={() => void pay()}><span>{busy ? 'Waiting for the chain…' : `Pay ${fromWei(BigInt(shownBody!.amount))} QOR`}</span></button>
            <button
              className="tm-btn tm-btn--danger"
              data-testid="demo-malware-button"
              onClick={() => { setTampered(!tampered); localStorage.setItem('tm-tried-demo', '1'); setResult(null); }}
              aria-pressed={tampered}
            >
              <span>{tampered ? 'DEMO: restore real payee' : 'DEMO malware: swap the payee'}</span>
            </button>
            <p className="tm-pay__demo-note">DEMO button — it rewrites the payee in this page only. Paying with the swapped payee really broadcasts a transaction that really reverts on chain (“invoice signature does not match”); the failing tx hash is shown above. The swapped address is shown in the receipt above.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
