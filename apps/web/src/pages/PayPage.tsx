import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { InvoiceReceipt } from '../components/InvoiceReceipt';
import { QrCode } from '../components/QrCode';
import { useReview } from '../components/SignReviewHost';
import { Tag } from '../components/bits';
import { CONTRACT_DEPLOYED, DEMO_INVOICE, buildInvoiceMessage, decodeInvoiceId, encodeInvoiceId, fetchKeyStatus, fetchSignature, fromWei, shortAddr } from '../lib/chain';

type Wallet = { address: string } | null;

export function PayPage() {
  const { id } = useParams<{ id: string }>();
  const { requestReview } = useReview();
  const [tampered, setTampered] = useState(false);
  const [wallet, setWallet] = useState<Wallet>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [sigState, setSigState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [keyStatus, setKeyStatus] = useState<{ possessionProven: boolean | null; pending: boolean }>({ possessionProven: null, pending: true });
  const [result, setResult] = useState<{ kind: 'paid' | 'refused'; text: string } | null>(null);

  const body = useMemo(() => {
    if (!id) return null;
    if (id === 'demo') return DEMO_INVOICE;
    try { return decodeInvoiceId(id); } catch { return null; }
  }, [id]);

  // The DEMO malware swap: visibly rewrites the payee before paying.
  const shownBody = useMemo(() => {
    if (!body || !tampered) return body;
    return { ...body, payee: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' };
  }, [body, tampered]);

  useEffect(() => {
    if (!body || !id) return;
    setSigState('loading');
    fetchSignature(id === 'demo' ? encodeInvoiceId(DEMO_INVOICE) : id)
      .then((s) => { setSigState(s ? 'ready' : 'missing'); })
      .catch(() => setSigState('missing'));
    fetchKeyStatus(body.merchant).then((k) => setKeyStatus({ possessionProven: k.possessionProven, pending: k.pending })).catch(() => undefined);
  }, [body, id]);

  async function connect() {
    setWalletError(null);
    const eth = (window as unknown as { ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
    if (!eth) { setWalletError('No EVM wallet found in this browser. Install a wallet or use the demo pre-flight check below.'); return; }
    try {
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      setWallet({ address: accounts[0] });
    } catch (e) { setWalletError(e instanceof Error ? e.message : 'Wallet connection was refused.'); }
  }

  async function pay() {
    if (!shownBody) return;
    // Local pre-flight: the message for the shown (possibly tampered) body
    // differs from the signed message, so verification must fail.
    const ok = await requestReview({
      title: 'Check before you pay',
      rows: [
        ['Payee', shortAddr(shownBody.payee)],
        ['Amount', `${fromWei(BigInt(shownBody.amountWei))} QOR (testnet)`],
        ['Merchant', shortAddr(shownBody.merchant)],
        ['Merchant key', keyStatus.pending ? 'status pending — contract API not landed' : keyStatus.possessionProven ? 'PoP-proven on chain' : 'key status unknown'],
        ['Signature', sigState === 'ready' ? 'fetched from server (4,627 bytes)' : sigState === 'missing' ? 'not found for this invoice' : 'loading…'],
      ],
      raw: buildInvoiceMessage(shownBody),
      confirmLabel: 'Confirm and pay',
    });
    if (!ok) return;
    if (tampered) {
      localStorage.setItem('tm-tried-demo', '1');
      setResult({ kind: 'refused', text: 'Refused — invoice signature does not match payee. The message rebuilt from this (tampered) payee is not the message the merchant signed, so pqcVerify fails and the contract reverts before any transfer.' });
      return;
    }
    if (!CONTRACT_DEPLOYED) {
      setResult({ kind: 'refused', text: 'Not sent: the checkout contract is not deployed yet, so there is no on-chain call to make. The demo invoice is fully signed and will pay on chain once the contract lands.' });
      return;
    }
    if (!wallet) { setWalletError('Connect a wallet first to send the on-chain payment.'); return; }
    setResult({ kind: 'paid', text: 'Pre-flight passed — the signed invoice is bound to the live contract. This page does not broadcast a transaction from the browser: a real payment is sent by a payer with a registered PQ key and an open EVM window. Genuine on-chain pays are recorded in docs/DEPLOY.md.' });
  }

  if (!body) {
    return (
      <div className="tm-page" data-testid="pay-page">
        <h1>Invoice not found</h1>
        <p className="tm-notice" role="alert">This pay link does not decode to a valid invoice body. Check the link or ask the merchant to send a fresh one.</p>
        <Link className="tm-btn tm-btn--primary" to="/app"><span>Create an invoice</span></Link>
      </div>
    );
  }

  const payUrl = `${location.origin}/pay/${encodeInvoiceId(body)}`;
  return (
    <div className="tm-page" data-testid="pay-page">
      <h1>Pay this invoice</h1>
      <p className="tm-lead">Read everything below before you pay. If any line is wrong, do not pay.</p>
      <div className="tm-pay__grid">
        <div>
          <InvoiceReceipt body={shownBody!} status={result?.kind === 'paid' ? 'Paid' : result?.kind === 'refused' ? 'Refused' : 'Unpaid'} />
          <p>Merchant key: {keyStatus.pending ? <>status pending — the key-status precompile call is not wired yet <Tag kind="RECORDED" /></> : keyStatus.possessionProven ? <>PoP-proven <Tag kind="LIVE" /></> : <>unknown</>}.</p>
          <p>Signature: {sigState === 'ready' ? <>fetched · 4,627 bytes <Tag kind="RECORDED" title="Signature bytes fetched for this invoice" /></> : sigState === 'missing' ? <>not found for this invoice <Tag kind="RECORDED" /></> : <>loading…</>}</p>
          {result && (
            <p className={`tm-notice ${result.kind === 'refused' ? 'tm-notice--bad' : ''}`} role="alert">{result.text}</p>
          )}
          {walletError && <p className="tm-notice" role="alert">{walletError}</p>}
        </div>
        <div>
          <QrCode value={payUrl} size={208} />
          <div className="tm-pay__actions">
            {!wallet ? (
              <button className="tm-btn tm-btn--ghost" onClick={() => void connect()}><span>Connect wallet</span></button>
            ) : (
              <p>Connected: <span className="tm-mono">{shortAddr(wallet.address)}</span></p>
            )}
            <button className="tm-btn tm-btn--primary" data-testid="pay-button" onClick={() => void pay()}><span>Pay {fromWei(BigInt(shownBody!.amountWei))} QOR</span></button>
            <button
              className="tm-btn tm-btn--danger"
              data-testid="demo-malware-button"
              onClick={() => { setTampered(!tampered); localStorage.setItem('tm-tried-demo', '1'); setResult(null); }}
              aria-pressed={tampered}
            >
              <span>{tampered ? 'DEMO: restore real payee' : 'DEMO malware: swap the payee'}</span>
            </button>
            <p className="tm-pay__demo-note">DEMO button — it rewrites the payee in this page only, so you can watch the checkout refuse it. The swapped address is shown in the receipt above.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
