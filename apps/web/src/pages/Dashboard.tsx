import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { StartHere, type StartState } from '../components/StartHere';
import { QrCode } from '../components/QrCode';
import { InvoiceReceipt } from '../components/InvoiceReceipt';
import { Tag } from '../components/bits';
import { CONTRACT_ADDRESS, CONTRACT_DEPLOYED, InvoiceBodySchema, buildInvoiceMessage, encodeInvoiceId, explorerAddress, fromWei, sha256Hex, toWei, type InvoiceBody } from '../lib/chain';
import { DEMO_INVOICE, DEMO_MESSAGE } from '../lib/chain';

const FormSchema = z.object({
  merchant: z.string().regex(/^0x[0-9a-f]{40}$/, 'Lowercase 0x address, 40 hex chars'),
  payee: z.string().regex(/^0x[0-9a-f]{40}$/, 'Lowercase 0x address, 40 hex chars'),
  amount: z.string().regex(/^\d+(\.\d{1,6})?$/, 'Amount in QOR, up to 6 decimals'),
  orderId: z.string().min(1, 'Order id is required').max(64),
  expiryBlocks: z.coerce.number().int().min(1).max(100000),
});

type Saved = { body: InvoiceBody; createdAt: string };

function loadSaved(): Saved[] {
  try { return JSON.parse(localStorage.getItem('tm-invoices') ?? '[]') as Saved[]; } catch { return []; }
}

export function Dashboard() {
  const [form, setForm] = useState({ merchant: DEMO_INVOICE.merchant, payee: DEMO_INVOICE.payee, amount: '2.50', orderId: 'ORDER-1042', expiryBlocks: 500 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<InvoiceBody | null>(null);
  const [saved, setSaved] = useState<Saved[]>(loadSaved);
  const [copied, setCopied] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [copiedDemo, setCopiedDemo] = useState(false);
  const [copiedDemoMsg, setCopiedDemoMsg] = useState(false);
  const [blockNow, setBlockNow] = useState<number | null>(null);
  useEffect(() => {
    fetch('https://evm-testnet.qore.host', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) })
      .then((r) => r.json()).then((j) => setBlockNow(parseInt((j as { result: string }).result, 16))).catch(() => setBlockNow(null));
  }, []);

  const startState: StartState = useMemo(() => ({
    created: saved.length > 0,
    paid: false,
    triedDemo: localStorage.getItem('tm-tried-demo') === '1',
  }), [saved]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const parsed = FormSchema.safeParse(form);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) errs[String(issue.path[0])] = issue.message;
      setErrors(errs);
      return;
    }
    setErrors({});
    const f = parsed.data;
    const orderIdHash = await sha256Hex(f.orderId);
    const body: InvoiceBody = InvoiceBodySchema.parse({
      merchant: f.merchant, payee: f.payee,
      amountWei: toWei(f.amount, 18).toString(),
      denom: 'uqor', orderIdHash,
      expiryBlock: (blockNow ?? 4823100) + f.expiryBlocks,
      nonce: Date.now() % 100000,
    });
    setCurrent(body);
    const next = [{ body, createdAt: new Date().toISOString() }, ...saved].slice(0, 20);
    setSaved(next);
    localStorage.setItem('tm-invoices', JSON.stringify(next));
  }

  const payUrl = current ? `${location.origin}/pay/${encodeInvoiceId(current)}` : '';
  const message = current ? buildInvoiceMessage(current) : '';
  const demoPayUrl = `${location.origin}/pay/${encodeInvoiceId(DEMO_INVOICE)}`;

  return (
    <div className="tm-page" data-testid="dashboard">
      <h1>Merchant — sign an invoice</h1>
      <p className="tm-lead">Create the invoice body here. Signing happens in your own signer (CLI or companion) — this page never asks for a secret. There is no key input field anywhere in this app, by design.</p>
      <div className="tm-dash-status" data-testid="dash-status" role="status">
        <div><span>Checkout contract</span><strong>{CONTRACT_DEPLOYED ? 'Live' : 'Not deployed'}</strong><p><a className="tm-mono" href={explorerAddress(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{CONTRACT_ADDRESS.slice(0, 10)}…{CONTRACT_ADDRESS.slice(-4)}</a></p></div>
        <div><span>Diana block</span><strong>{blockNow?.toLocaleString() ?? '—'}</strong><p>{blockNow ? 'Live from Diana RPC' : 'RPC unreachable — using recorded block'}</p></div>
        <div><span>Invoices on this device</span><strong>{saved.length}</strong><p>Saved in this browser only</p></div>
        <div><span>Demo invoice</span><strong>Signed</strong><p><Link to="/pay/demo">Open the signed demo →</Link></p></div>
      </div>
      {!CONTRACT_DEPLOYED && (
        <p className="tm-notice" role="status">Checkout contract not deployed yet — invoices below are bodies waiting for Agent 1's deployment. The demo invoice is fully signed with the fixture key and works end to end as a demo.</p>
      )}
      <StartHere state={startState} />
      <div className="tm-dash__grid">
        <form onSubmit={create} className="tm-form" aria-label="Create invoice">
          <label>Merchant address (your payout account, lowercase)<input value={form.merchant} onChange={(e) => setForm({ ...form, merchant: e.target.value.toLowerCase() })} inputMode="text" autoComplete="off" /><span>{errors.merchant}</span></label>
          <label>Payee address (who gets paid)<input value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value.toLowerCase() })} inputMode="text" autoComplete="off" /><span>{errors.payee}</span></label>
          <label>Amount (QOR, testnet)<input value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} inputMode="decimal" /><span>{errors.amount}</span></label>
          <label>Order id<input value={form.orderId} onChange={(e) => setForm({ ...form, orderId: e.target.value })} /><span>{errors.orderId}</span></label>
          <label>Expiry (blocks from now)<input type="number" value={form.expiryBlocks} onChange={(e) => setForm({ ...form, expiryBlocks: Number(e.target.value) })} min={1} /><span>{errors.expiryBlocks}</span></label>
          <button className="tm-btn tm-btn--primary" type="submit"><span>Create invoice body</span></button>
          <p className="tm-form__note">Current Diana block: {blockNow?.toLocaleString() ?? 'unreachable — using recorded block'} <Tag kind={blockNow ? 'LIVE' : 'RECORDED'} /></p>
        </form>
        <div>
          {current ? (
            <div data-testid="invoice-created">
              <QrCode value={payUrl} size={208} />
              <p className="tm-mono tm-break">{payUrl}</p>
              <p><button className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => { void navigator.clipboard?.writeText(payUrl); setCopied(true); }}>{copied ? 'Copied' : 'Copy pay link'}</button>{' '}
                <button className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => { void navigator.clipboard?.writeText(message); setCopiedMsg(true); }}>{copiedMsg ? 'Copied' : 'Copy message to sign'}</button></p>
              <details>
                <summary>Canonical message to sign</summary>
                <pre className="tm-mono tm-raw">{message}</pre>
                <p>Sign this exact message with your ML-DSA-87 key (CLI), then publish the signature at the invoice URL. The QR never carries the signature.</p>
              </details>
              <InvoiceReceipt body={current} status="Unpaid" />
            </div>
          ) : (
            <div data-testid="demo-invoice-panel">
              <p className="tm-dash__demo-title"><strong>Signed demo invoice</strong> <Tag kind="RECORDED" title="Signed 29 Nov 2026 with the demo fixture key" /></p>
              <p className="tm-form__note">The demo is already signed — copy its message and verify it on /check, or open it to pay. Create your own invoice on the left when you are ready.</p>
              <QrCode value={demoPayUrl} size={208} />
              <p className="tm-mono tm-break">{demoPayUrl}</p>
              <p><button className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => { void navigator.clipboard?.writeText(demoPayUrl); setCopiedDemo(true); }}>{copiedDemo ? 'Copied' : 'Copy pay link'}</button>{' '}
                <button className="tm-btn tm-btn--sm tm-btn--ghost" data-testid="copy-demo-message" onClick={() => { void navigator.clipboard?.writeText(DEMO_MESSAGE); setCopiedDemoMsg(true); }}>{copiedDemoMsg ? 'Copied' : 'Copy message to sign'}</button></p>
              <details>
                <summary>Canonical message to sign</summary>
                <pre className="tm-mono tm-raw">{DEMO_MESSAGE}</pre>
                <p>Sign this exact message with your ML-DSA-87 key (CLI), then publish the signature at the invoice URL. The QR never carries the signature.</p>
              </details>
              <InvoiceReceipt body={DEMO_INVOICE} status="Signed" />
            </div>
          )}
        </div>
      </div>
      <section aria-label="Your invoices">
        <h2>Your invoices on this device</h2>
        {saved.length === 0 ? (
          <p className="tm-empty">Nothing here yet — invoices you create are saved in this browser only.</p>
        ) : (
          <ul className="tm-list">
            {saved.map((s) => {
              const expired = blockNow !== null && s.body.expiryBlock <= blockNow;
              return (
                <li key={s.createdAt}>
                  <Link to={`/pay/${encodeInvoiceId(s.body)}`}>{fromWei(BigInt(s.body.amountWei))} QOR · {s.body.orderIdHash.slice(0, 10)}… · expires block {s.body.expiryBlock.toLocaleString()} {expired ? '· expired' : '· live'} · {new Date(s.createdAt).toLocaleString()}</Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
