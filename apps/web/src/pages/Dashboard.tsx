import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { StartHere, type StartState } from '../components/StartHere';
import { WalletConnect, useWallet } from '../components/WalletConnect';
import { QrCode } from '../components/QrCode';
import { InvoiceReceipt } from '../components/InvoiceReceipt';
import { FlowStepper, TxChip, computeFlowSteps } from '../components/flow';
import { DASH_TABS, tabForHash, type DashTabId } from '../lib/dashTabs';
import { Tag } from '../components/bits';
import { fetchBlockNumberLive, fetchDemoVerified, fetchIndexerPaid, fetchPaidViaProxy, fetchSnapshotData, type IndexerPaid, type SnapshotData } from '../lib/live';
import { CHAIN_ID, CONTRACT_ADDRESS, CONTRACT_DEPLOYED, CanonicalInvoiceBodySchema, buildCanonicalMessage, buildQrPayload, canonicalInvoiceDigest, canonicalOrderIdHash, encodePayLink, explorerAddress, fromWei, randomInvoiceNonce, shortHash, toLegacyBody, toWei, type CanonicalInvoiceBody } from '../lib/chain';
import { DEMO_DIGEST, DEMO_INVOICE, DEMO_MESSAGE } from '../lib/chain';

const FormSchema = z.object({
  merchant: z.string().regex(/^0x[0-9a-f]{40}$/, 'Lowercase 0x address, 40 hex chars'),
  payee: z.string().regex(/^0x[0-9a-f]{40}$/, 'Lowercase 0x address, 40 hex chars'),
  amount: z.string().regex(/^\d+(\.\d{1,6})?$/, 'Amount in QOR, up to 6 decimals'),
  orderId: z.string().min(1, 'Order id is required').max(64),
  expiryBlocks: z.coerce.number().int().min(1).max(100000),
});

/** Diana block read 29 Nov 2026 — fallback only when the RPC is unreachable.
 *  The old fallback (4,823,100) was months stale: any invoice created with
 *  it expired instantly. */
const RECORDED_BLOCK = 10948073;

/** Canonical invoice bodies only. Legacy (SHA-256, no orderId) entries
 *  saved by older dashboard versions are dropped on load: they could
 *  never pay on chain, so keeping them would be a dead link. */
type Saved = { body: CanonicalInvoiceBody; createdAt: string };

function loadSaved(): Saved[] {
  try {
    const raw = JSON.parse(localStorage.getItem('tm-invoices') ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      const entry = item as { body?: unknown; createdAt?: unknown };
      const body = CanonicalInvoiceBodySchema.safeParse(entry.body);
      if (!body.success || typeof entry.createdAt !== 'string') return [];
      return [{ body: body.data, createdAt: entry.createdAt }];
    });
  } catch { return []; }
}

/** Pay link for a canonical body: QR payload (body + digest), the same
 *  link the QR carries. The link opens as an unsigned invoice until the
 *  merchant publishes a signature — the invoice server is configured
 *  by default (apiBase), so signing + publishing from /merchant gives
 *  a working pay link; until signed, the link pays nothing. */
function payLinkFor(body: CanonicalInvoiceBody): string {
  const digest = canonicalInvoiceDigest(body);
  return encodePayLink(buildQrPayload({ id: digest.slice(2, 18), url: `${location.origin}/pay/${digest.slice(2, 18)}`, digest, body }));
}

/** Label for a v2 payment, by tx hash — the five genuine v2 pays, read
 *  live from the indexer 30 Nov 2026 (demo-004 is the latest). Anything
 *  else is labelled by its invoice hash, never guessed. */
const V2_PAY_LABELS: Record<string, string> = {
  '0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d': 'demo-004 · latest',
  '0x2df332747fc085665c61259ea2e9da9aebef040c232972aeeb24d72f1d5b7af9': 'demo-003',
  '0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a': 'demo-002',
  '0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e': 'demo-001',
  '0xc66d90a035076a4b092a260879a6d846a71b5a01d9e7f96014e0c4f585319267': 'first v2 pay',
};

export function Dashboard() {
  useEffect(() => { document.title = 'Tillmark — Merchant app'; }, []);
  // Tabs: one flow per tab, never one long scrolling page. The active tab
  // is driven by the URL hash (#overview / #create / #proof) — loading
  // with a hash opens that tab, switching tabs pushes a history entry
  // (no anchor jump), and back/forward work through hashchange/popstate.
  // Legacy section anchors (#proof-band, #create-invoice, #demo-panel,
  // #wallet-section) map to the tab that now holds that section.
  const [activeTab, setActiveTab] = useState<DashTabId>(() => tabForHash(window.location.hash));
  // Scroll-anchoring yo-yo — measured first-hand 30 Nov 2026 (VM Chrome,
  // 1440px + 390px): switching tabs swaps panels of different heights
  // (docH 1470 → 1148 desktop, 2358 → 1853 mobile), the browser clamps
  // scrollY to the new max (408 → 248 desktop, 1211 → 1009 mobile), and
  // Chrome's scroll anchoring then yanks it back to the old max
  // (248 → 408 / 1009 → 1211) the moment the tall panel returns. That
  // instant 160–202px yank, plus 100% of the content below the sticky
  // tab bar being replaced, is exactly what reads as a page reload —
  // although the document never reloads, nothing remounts, the form
  // state survives, and the only network traffic on a switch is two
  // one-time woff2 font loads (no ledger refetch, no loader). Turning
  // anchoring off while this page is mounted keeps scrollY stable
  // (clamped to the new max at most); it is restored on unmount.
  useEffect(() => {
    const prev = document.documentElement.style.overflowAnchor;
    document.documentElement.style.overflowAnchor = 'none';
    return () => { document.documentElement.style.overflowAnchor = prev; };
  }, []);
  useEffect(() => {
    // A legacy anchor (#proof-band, #create-invoice, #demo-panel,
    // #wallet-section) is normalised to its canonical tab hash, on load
    // and on any later hash change (same-document navigation, back /
    // forward). replaceState edits the current entry in place, so the
    // back button still walks the tab history.
    const onNav = () => {
      setActiveTab(tabForHash(window.location.hash));
      const canonical = `#${tabForHash(window.location.hash)}`;
      if (window.location.hash && window.location.hash !== canonical) {
        history.replaceState(null, '', `${window.location.pathname}${window.location.search}${canonical}`);
      }
    };
    onNav();
    window.addEventListener('hashchange', onNav);
    window.addEventListener('popstate', onNav);
    return () => {
      window.removeEventListener('hashchange', onNav);
      window.removeEventListener('popstate', onNav);
    };
  }, []);
  // Instant client-side switch: setState + a pushState hash entry, and
  // nothing else. The panels stay mounted (hidden, not unmounted), so
  // form state survives and no data is refetched. There is deliberately
  // NO scrollTo here: the old code scrolled to the tab bar on every
  // switch, which — on top of the anchoring yank above — is the reload
  // feel. The bar is sticky, so it is always in view anyway.
  const selectTab = useCallback((id: DashTabId) => {
    setActiveTab(id);
    if (window.location.hash !== `#${id}`) {
      history.pushState(null, '', `${window.location.pathname}${window.location.search}#${id}`);
    }
  }, []);
  // ARIA tabs keyboard pattern: arrows move between tabs (and select),
  // Home/End jump to the first/last tab. Tab/Shift+Tab leave the bar.
  const onTabKeyDown = useCallback((e: React.KeyboardEvent, id: DashTabId) => {
    const ids = DASH_TABS.map((t) => t.id);
    const i = ids.indexOf(id);
    let next: DashTabId | null = null;
    if (e.key === 'ArrowRight') next = ids[(i + 1) % ids.length];
    else if (e.key === 'ArrowLeft') next = ids[(i - 1 + ids.length) % ids.length];
    else if (e.key === 'Home') next = ids[0];
    else if (e.key === 'End') next = ids[ids.length - 1];
    if (next) {
      e.preventDefault();
      selectTab(next);
      document.getElementById(`dash-tab-${next}`)?.focus();
    }
  }, [selectTab]);
  // A flow-step link opens the tab that now holds its section.
  const onStepClick = useCallback((href: string) => selectTab(tabForHash(href)), [selectTab]);
  const wallet = useWallet();
  const [form, setForm] = useState({ merchant: '', payee: '', amount: '0.01', orderId: 'ORDER-1042', expiryBlocks: 500 });
  // D18 / L1: the form used to ship pre-filled with the DEMO merchant/payee,
  // so a merchant who pressed "Create invoice body" without editing created
  // an invoice paying the demo merchant. The fields start empty — the
  // merchant types their own payout account, or connects a wallet and the
  // form fills from it (signing account as merchant, EVM account as payee).
  useEffect(() => {
    if (!wallet.address) return;
    const signer = wallet.signer?.evmAddress ?? wallet.address;
    setForm((f) => ({
      ...f,
      merchant: f.merchant === '' ? signer.toLowerCase() : f.merchant,
      payee: f.payee === '' ? wallet.address!.toLowerCase() : f.payee,
    }));
  }, [wallet.address, wallet.signer]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<CanonicalInvoiceBody | null>(null);
  const [saved, setSaved] = useState<Saved[]>(loadSaved);
  const [copied, setCopied] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [copiedDemo, setCopiedDemo] = useState(false);
  const [copiedDemoMsg, setCopiedDemoMsg] = useState(false);
  // Live reads (all through the same-origin proxies, lib/live.ts):
  // Diana block, indexer paid list, demo verify(), demo paid(), snapshot.
  // Every one is nullable — a failed read degrades to the recorded
  // snapshot, honestly labelled, never to a spinner or a zero.
  const [blockNow, setBlockNow] = useState<number | null>(null);
  const [indexer, setIndexer] = useState<IndexerPaid | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotData | null>(null);
  const [demoVerified, setDemoVerified] = useState<boolean | null>(null);
  const [demoPaid, setDemoPaid] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void Promise.all([
      fetchBlockNumberLive(),
      fetchIndexerPaid(),
      fetchSnapshotData(),
      fetchDemoVerified(),
      fetchPaidViaProxy(DEMO_DIGEST),
    ]).then(([block, idx, snap, verified, paid]) => {
      if (!alive) return;
      setBlockNow(block);
      setIndexer(idx);
      setSnapshot(snap);
      setDemoVerified(verified);
      setDemoPaid(paid);
    });
    return () => { alive = false; };
  }, []);

  const startState: StartState = useMemo(() => ({
    created: saved.length > 0,
    paid: false,
    triedDemo: localStorage.getItem('tm-tried-demo') === '1',
  }), [saved]);

  const latestPaid = indexer && indexer.records.length > 0 ? indexer.records[indexer.records.length - 1] : null;
  const steps = useMemo(() => computeFlowSteps({
    connected: !!wallet.address,
    created: saved.length > 0 || current !== null,
    demoVerified,
    paidCount: indexer ? indexer.paidCount : null,
    latestPaidTx: latestPaid ? shortHash(latestPaid.txHash) : null,
  }), [wallet.address, saved.length, current, demoVerified, indexer, latestPaid]);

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
    // Canonical body — the shape the checkout contract parses and the CLI
    // signs. orderIdHash is keccak256(utf8(orderId)) and the orderId itself
    // travels in the body: the old dashboard hashed with SHA-256 and sent
    // no orderId, so its invoices could never pay (PayPage refused them
    // as legacy links). See probes/verify-dashboard-invoice.mjs.
    const body: CanonicalInvoiceBody = CanonicalInvoiceBodySchema.parse({
      version: 'tillmark-invoice-v1',
      chainId: CHAIN_ID,
      contract: CONTRACT_ADDRESS.toLowerCase(),
      merchant: f.merchant, payee: f.payee,
      amount: toWei(f.amount, 18).toString(),
      denom: 'uqor',
      orderId: f.orderId,
      orderIdHash: canonicalOrderIdHash(f.orderId),
      expiryBlock: (blockNow ?? RECORDED_BLOCK) + f.expiryBlocks,
      nonce: randomInvoiceNonce(),
    });
    setCurrent(body);
    const next = [{ body, createdAt: new Date().toISOString() }, ...saved].slice(0, 20);
    setSaved(next);
    localStorage.setItem('tm-invoices', JSON.stringify(next));
  }

  const payUrl = current ? payLinkFor(current) : '';
  const message = current ? buildCanonicalMessage(current) : '';
  const demoPayUrl = `${location.origin}/pay/demo`;

  return (
    <div className="tm-page" data-testid="dashboard">
      <h1>Merchant — sign an invoice</h1>
      <p className="tm-lead">Create the invoice body here. Signing happens in your own signer — this page never asks for a secret.</p>
      <div className="tm-dash-tabs" role="tablist" aria-label="Merchant flows">
        {DASH_TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`dash-tab-${t.id}`} aria-selected={activeTab === t.id} aria-controls={t.id} tabIndex={activeTab === t.id ? 0 : -1} data-testid={`dash-tab-${t.id}`} onClick={() => selectTab(t.id)} onKeyDown={(e) => onTabKeyDown(e, t.id)}>
            <span>{t.label}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id="overview" aria-labelledby="dash-tab-overview" hidden={activeTab !== 'overview'}>
        <div id="wallet-section">
          <WalletConnect variant="full" />
        </div>
        <FlowStepper steps={steps} onStepClick={onStepClick} />
        <StartHere state={startState} />
      </div>
      <div role="tabpanel" id="proof" aria-labelledby="dash-tab-proof" hidden={activeTab !== 'proof'}>
      <section id="proof-band" className="tm-proofband" data-testid="dash-status" aria-label="Live proof from the chain">
        <div className="tm-proofband__head">
          <h2>Paid receipts, on chain</h2>
          <span className="tm-proofband__stamp" aria-hidden>Paid · on chain</span>
        </div>
        <div className="tm-proofband__nums">
          <div>
            <span>Diana block</span>
            <strong>{(blockNow ?? RECORDED_BLOCK).toLocaleString('en-US')}</strong>
            {blockNow ? <Tag kind="LIVE" title="Read from the Diana RPC on this visit" /> : <Tag kind="RECORDED" title="RPC unreachable right now — recorded block, 29 Nov 2026" />}
          </div>
          <div>
            <span>{indexer ? 'Paid on v2 · live indexer' : 'Paid · all contracts'}</span>
            <strong>{indexer ? indexer.paidCount : (snapshot?.paid ?? 7)}</strong>
            {indexer ? <Tag kind="LIVE" title={`Indexer last scanned block ${indexer.lastScannedBlock.toLocaleString('en-US')}`} /> : <Tag kind="SNAPSHOT" title="Recorded snapshot, captured 29 Nov 2026" />}
          </div>
          <div>
            <span>Swapped invoices refused</span>
            <strong>{snapshot?.refusals ?? 18}</strong>
            <Tag kind="SNAPSHOT" title="Recorded snapshot, captured 29 Nov 2026 — every refusal re-checked on chain (status 0)" />
          </div>
          <div>
            <span>Invoices on this device</span>
            <strong>{saved.length}</strong>
            <span className="tm-proofband__sub">Saved in this browser only</span>
          </div>
        </div>
        <div className="tm-proofband__txs">
          {indexer ? (
            [...indexer.records].reverse().map((r) => (
              <TxChip key={r.txHash} hash={r.txHash} height={r.blockNumber} label={V2_PAY_LABELS[r.txHash.toLowerCase()] ?? `Paid · ${shortHash(r.invoiceHash)}`} outcome="Paid · status 1" />
            ))
          ) : (
            (snapshot?.paid_txs ?? []).map((tx) => (
              <TxChip key={tx} hash={tx} label="Recorded · 29 Nov 2026" outcome="Recorded snapshot" outcomeTone="recorded" />
            ))
          )}
        </div>
        <div className="tm-proofband__foot">
          <p>
            Checkout contract <strong>{CONTRACT_DEPLOYED ? 'Live' : 'Not deployed'}</strong>{' '}
            <a className="tm-mono" href={explorerAddress(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{CONTRACT_ADDRESS.slice(0, 10)}…{CONTRACT_ADDRESS.slice(-4)}</a>
          </p>
          <p>
            Demo invoice <strong>{demoPaid === true ? 'Paid on chain' : demoPaid === false ? 'Signed, unpaid' : 'Signed'}</strong>{' '}
            <Link to="/pay/demo">Open the signed demo →</Link>
          </p>
        </div>
      </section>
        <p className="tm-form__note">Verify any receipt yourself on the <Link to="/check">verifier →</Link></p>
      </div>
      <div role="tabpanel" id="create" aria-labelledby="dash-tab-create" hidden={activeTab !== 'create'}>
      <div className="tm-dash__grid" id="create-invoice">
        <form onSubmit={create} className="tm-form" aria-label="Create invoice">
          <label>Merchant address (your payout account, lowercase)<input value={form.merchant} onChange={(e) => setForm({ ...form, merchant: e.target.value.toLowerCase() })} inputMode="text" autoComplete="off" placeholder="0x… — your payout account" /><span>{errors.merchant}</span></label>
          <label>Payee address (who gets paid)<input value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value.toLowerCase() })} inputMode="text" autoComplete="off" placeholder="0x… — who gets paid" /><span>{errors.payee}</span></label>
          <label>Amount (QOR, testnet)<input value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} inputMode="decimal" /><span>{errors.amount}</span></label>
          <label>Order id<input value={form.orderId} onChange={(e) => setForm({ ...form, orderId: e.target.value })} /><span>{errors.orderId}</span></label>
          <label>Expiry (blocks from now)<input type="number" value={form.expiryBlocks} onChange={(e) => setForm({ ...form, expiryBlocks: Number(e.target.value) })} min={1} /><span>{errors.expiryBlocks}</span></label>
          <button className="tm-btn tm-btn--primary" type="submit"><span>Create invoice body</span></button>
          <p className="tm-form__note">Current Diana block: {blockNow?.toLocaleString() ?? 'unreachable — using recorded block'}{blockNow ? ' — live from Diana RPC' : ''}</p>
        </form>
        <div id="demo-panel">
          {current ? (
            <div data-testid="invoice-created">
              <QrCode value={payUrl} scale={2} />
              <p className="tm-pay__qr-cap">Scan to open this invoice — the QR carries the body and its digest, never a signature.</p>
              <p className="tm-mono tm-break" title={payUrl}>{payUrl.length > 48 ? `${payUrl.slice(0, 48)}…` : payUrl}</p>
              <p><button className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => { void navigator.clipboard?.writeText(payUrl); setCopied(true); }}>{copied ? 'Copied' : 'Copy pay link'}</button>{' '}
                <button className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => { void navigator.clipboard?.writeText(message); setCopiedMsg(true); }}>{copiedMsg ? 'Copied' : 'Copy message to sign'}</button></p>
              <p className="tm-form__note">orderIdHash is keccak256(orderId) — the check the checkout contract runs before paying. Until signed, /pay shows it as unsigned; once signed, this link pays.</p>
              <details>
                <summary>Canonical message to sign</summary>
                <pre className="tm-mono tm-raw">{message}</pre>
                <p>Sign this exact message with your ML-DSA-87 key (CLI), then publish the signature at the invoice URL. Or sign and publish it in QoreX on the <Link to="/merchant">merchant page</Link> — it signs with the connected wallet and publishes to the invoice server, giving you a working pay link.</p>
              </details>
              <InvoiceReceipt body={toLegacyBody(current)} status="Unpaid" />
            </div>
          ) : (
            <div data-testid="demo-invoice-panel">
              <p className="tm-dash__demo-title"><strong>Signed demo invoice</strong> <Tag kind="RECORDED" title="Signed 29 Nov 2026 with the live test merchant's key" /></p>
              <p className="tm-form__note">Already signed — verify it on /check, or open it to pay.</p>
              <QrCode value={demoPayUrl} scale={2} />
              <p className="tm-pay__qr-cap">Scan to open the signed demo invoice.</p>
              <p className="tm-mono tm-break" title={demoPayUrl}>{demoPayUrl.length > 48 ? `${demoPayUrl.slice(0, 48)}…` : demoPayUrl}</p>
              <p><button className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => { void navigator.clipboard?.writeText(demoPayUrl); setCopiedDemo(true); }}>{copiedDemo ? 'Copied' : 'Copy pay link'}</button>{' '}
                <button className="tm-btn tm-btn--sm tm-btn--ghost" data-testid="copy-demo-message" onClick={() => { void navigator.clipboard?.writeText(DEMO_MESSAGE); setCopiedDemoMsg(true); }}>{copiedDemoMsg ? 'Copied' : 'Copy message to sign'}</button></p>
              <details>
                <summary>Canonical message to sign</summary>
                <pre className="tm-mono tm-raw">{DEMO_MESSAGE}</pre>
                <p>Sign this exact message with your ML-DSA-87 key (CLI), then publish the signature at the invoice URL. The demo is already signed — to sign your own invoices in the browser instead, use the <Link to="/merchant">merchant page</Link>, which signs with QoreX and publishes to the invoice server.</p>
              </details>
              <InvoiceReceipt body={DEMO_INVOICE} status="Signed" />
              <p className="tm-form__note">Demo expiry is block {DEMO_INVOICE.expiryBlock.toLocaleString()} — signed 29 Nov 2026 with a long expiry. Invoices you create default to 500 blocks.</p>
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
                  <Link to={payLinkFor(s.body)}>{fromWei(BigInt(s.body.amount))} QOR · {s.body.orderId} · {s.body.orderIdHash.slice(0, 10)}… · expires block {s.body.expiryBlock.toLocaleString()} {expired ? '· expired' : '· live'} · {new Date(s.createdAt).toLocaleString()}</Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      </div>
    </div>
  );
}
