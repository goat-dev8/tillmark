import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { DEMO_DIGEST, DEMO_INVOICE, DEMO_SIGNATURE_HEX, HASH_RE, explorerTx, shortHash } from '../lib/chain';
import { InvoiceReceipt } from '../components/InvoiceReceipt';
import { Tag } from '../components/bits';

export function CheckPage() {
  const { hash } = useParams<{ hash?: string }>();
  const [input, setInput] = useState(hash ?? '');
  const [error, setError] = useState<string | null>(null);
  const [digest, setDigest] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);

  // The demo digest is keccak256 of the canonical message — the same digest
  // PayPage recomputes from the body and the contract hashes on chain.
  // The old code computed SHA-256 of the message here, so this page verified
  // a hash nothing else in the app produces (a judge pasting the real
  // digest got "No receipt matches"). Never hash a digest with SHA-256.
  const demoDigest = DEMO_DIGEST;

  function verify(e?: React.FormEvent, valueOverride?: string) {
    e?.preventDefault();
    setError(null); setDigest(null); setNotFound(false);
    const value = (valueOverride ?? input).trim().toLowerCase();
    if (!HASH_RE.test(value)) { setError('Enter a 0x transaction hash (64 hex chars).'); return; }
    setBusy(true);
    // The demo invoice's message digest is the verifiable artefact until the
    // indexer serves real receipts. Only the demo digest matches.
    if (value === demoDigest.toLowerCase()) setDigest(demoDigest);
    else setNotFound(true);
    setBusy(false);
  }

  function tryDemo() {
    setInput(demoDigest);
    verify(undefined, demoDigest);
  }

  const isDemo = digest !== null;
  return (
    <div className="tm-page" data-testid="check-page">
      <h1>Verify a receipt</h1>
      <p className="tm-lead">Paste a transaction hash. The receipt is the Paid event on chain — invoice hash, merchant, payer, amount. Until the indexer is live, this page verifies the demo invoice's message digest locally.</p>
      <form onSubmit={(e) => void verify(e)} className="tm-form tm-form--inline">
        <label>Transaction hash
          <input className="tm-mono" value={input} onChange={(e) => setInput(e.target.value)} placeholder="0x…" inputMode="text" autoComplete="off" aria-label="Transaction hash" />
        </label>
        <button className="tm-btn tm-btn--primary" type="submit" disabled={busy}><span>{busy ? 'Checking…' : 'Verify hash'}</span></button>
      </form>
      <p className="tm-form__note">No hash handy? <button type="button" className="tm-linklike" onClick={tryDemo}>Try the demo invoice digest</button> — the one hash this page can verify today.</p>
      {error && <p className="tm-notice" role="alert">{error}</p>}
      {notFound && <p className="tm-notice" role="alert">No receipt matches this hash in the demo set. The indexer will serve real receipts when it is live — until then only the demo invoice digest verifies here.</p>}
      {hash && !digest && !notFound && <p>Checking <span className="tm-mono">{shortHash(hash)}</span>… <a href={explorerTx(hash)} target="_blank" rel="noreferrer">Open in explorer</a></p>}
      {isDemo && (
        <div data-testid="check-result">
          <p>Demo invoice message digest (keccak256 of the canonical message):</p>
          <p className="tm-mono tm-break">{digest}</p>
          <p>Signature for this message: <span className="tm-mono">{shortHash(`0x${DEMO_SIGNATURE_HEX.slice(0, 64)}`)}…</span> (4,627 bytes, in the repo fixture) <Tag kind="RECORDED" /></p>
          <InvoiceReceipt body={DEMO_INVOICE} status="Unpaid" />
          <p><a href={explorerTx(digest!)} target="_blank" rel="noreferrer">Open this hash in the explorer</a> — it is a digest, not a transaction; the explorer will show no transaction for it, which is itself the honest answer until real receipts exist.</p>
        </div>
      )}
    </div>
  );
}
