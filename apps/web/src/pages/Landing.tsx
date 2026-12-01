import { Suspense, lazy, useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { Count, Rise, Tag, TmIcon } from '../components/bits';
import { ByteField } from '../components/ByteField';
import { HeroDiagram } from '../components/HeroDiagram';
import { SignatureLandscape } from '../components/SignatureLandscape';
import { QrCode } from '../components/QrCode';
import { Nav } from '../components/Nav';
import { useChainStatus, useStats } from '../lib/api';
import { CONTRACT_DEPLOYED, DEMO_INVOICE, DEMO_SIGNATURE_HEX, LIVE_MERCHANT, explorerAddress, explorerTx, fromWei, shortAddr, shortHash } from '../lib/chain';

/** Below-fold closing section, code-split out of the first paint. */
const ExpandingCtaLazy = lazy(() => import('../components/BelowFold').then((m) => ({ default: m.ExpandingCta })));

/** One reveal rule for the whole receipt: fade + rise, once, transform/opacity only. */
function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const still = useReducedMotion();
  return (
    <motion.div className={className}
      initial={still ? false : { opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay }}>
      {children}
    </motion.div>
  );
}

/** Wax-seal SVG drawn from the Tillmark artefacts: ring text + check.
 *  Own code — circle, textPath and check, no stock. */
function Seal() {
  return (
    <motion.svg viewBox="0 0 120 120" className="tm-receipt__seal" aria-hidden="true"
      initial={{ opacity: 0, scale: 0.7, rotate: -14 }}
      whileInView={{ opacity: 1, scale: 1, rotate: -8 }}
      viewport={{ once: true, amount: 0.6 }}
      transition={{ type: 'spring', stiffness: 260, damping: 16 }}>
      <defs>
        <path id="tm-seal-ring" d="M60,60 m-45,0 a45,45 0 1,1 90,0 a45,45 0 1,1 -90,0" fill="none" />
      </defs>
      <circle cx="60" cy="60" r="58" fill="#0B6B4B" />
      <circle cx="60" cy="60" r="47" fill="none" stroke="#FFFDF6" strokeWidth="1" strokeDasharray="2 3" />
      <text fill="#FFFDF6" fontSize="10" fontWeight="700" letterSpacing="2.6">
        <textPath href="#tm-seal-ring">TILLMARK · ML-DSA-87 · SIGNED ·</textPath>
      </text>
      <motion.path d="M48 61 l8 8 l16 -18" fill="none" stroke="#FFFDF6" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"
        pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} whileInView={{ strokeDashoffset: 0 }} viewport={{ once: true }} transition={{ duration: 0.45, delay: 0.35 }} />
    </motion.svg>
  );
}

/**
 * The landing is one long receipt, revealed scroll by scroll.
 * Act one: the invoice is signed (real demo body, real 4,627-byte
 * signature, wax seal, QR). Act two, past the tear line: the same
 * invoice with one address changed — struck through, stamped
 * REVERTED, refused on chain. The honest counts close the receipt
 * as its footer ledger.
 */
function Receipt() {
  const { data } = useStats();
  const stats = data?.data;
  const source = data?.source ?? 'snapshot';
  const chain = useChainStatus();
  // The demo QR must open the signed demo, not a legacy body link
  // (PayPage refuses legacy links: no orderId, no digest).
  const demoUrl = `${location.origin}/pay/demo`;
  return (
    <section className="tm-receipt-scroll" id="receipt">
      <div className="tm-wrap tm-receipt__head">
        <p className="tm-receipt__kicker">Malware swapped the address on my invoice — and I paid a scammer.</p>
        <Rise as="h1" className="tm-receipt__h" text="Pay only the signed invoice." />
        <p className="tm-lead">A merchant signs every invoice with a post-quantum ML-DSA-87 key. The checkout verifies the signature on chain before paying. A swapped payee reverts — the money never moves.</p>
        <div className="tm-receipt__ctas">
          <Link className="tm-btn tm-btn--primary" to="/app"><span>Open the app</span></Link>
          <Link className="tm-btn tm-btn--ghost" to="/pay/demo"><span>Try the demo invoice</span></Link>
        </div>
        <p className="tm-receipt__status">
          <Tag kind={CONTRACT_DEPLOYED ? 'LIVE' : 'RECORDED'} title={CONTRACT_DEPLOYED ? 'Contract live on Diana' : 'Demo invoice, recorded fixture'} />
          <span>Testnet only · qorechain-diana · chain 9800 · testnet QOR is not money.</span>
        </p>
      </div>
      <div className="tm-wrap">
        <SignatureLandscape />
      </div>
      <div className="tm-wrap">
        <div className="tm-browser">
          <div className="tm-browser__bar" aria-hidden="true">
            <span className="tm-browser__dot" /><span className="tm-browser__dot" /><span className="tm-browser__dot" />
            <span className="tm-browser__url">{location.host} — the checkout, live on this page</span>
          </div>
          <HeroDiagram />
        </div>
        <p className="tm-proofstrip" data-testid="proof-strip">
          A paid receipt on Diana — the previous demo invoice (demo-005) was paid live 1 Dec 2026: 0.01 QOR · tx <a className="tm-mono" href={explorerTx('0xff3a3957638fc51ba9febaa339a1dbac2c1c0bbbb83f8eeb4fa10c3455c95903')} target="_blank" rel="noreferrer">0xff3a3957…</a> · block 11,108,747 · Paid-event digest 0x4688a70d… — that invoice is paid, so it can never be paid again. This demo invoice (demo-006) is fresh and unpaid — the button below pays it.
        </p>
      </div>
      <div className="tm-wrap">
        <div className="tm-receipt-paper" data-testid="receipt">
          <Reveal>
            <p className="tm-receipt__title">TILLMARK · SIGNED INVOICE</p>
            <dl className="tm-kv">
              <div><dt>Merchant</dt><dd className="tm-mono">{shortAddr(DEMO_INVOICE.merchant)}</dd></div>
              <div><dt>Payee</dt><dd className="tm-mono">{shortAddr(DEMO_INVOICE.payee)}</dd></div>
              <div><dt>Amount</dt><dd>{fromWei(BigInt(DEMO_INVOICE.amountWei))} QOR · testnet</dd></div>
              <div><dt>Order</dt><dd className="tm-mono">{shortHash(`0x${DEMO_INVOICE.orderIdHash}`)}</dd></div>
              <div><dt>Expiry</dt><dd>block {DEMO_INVOICE.expiryBlock.toLocaleString()}</dd></div>
            </dl>
            <p className="tm-receipt__note">Demo fixture: merchant and payee are the same address — a self-pay test invoice, so anyone can try the flow without a second account. A real invoice pays a different address.</p>
          </Reveal>
          <Reveal className="tm-receipt__sig">
            <Seal />
            <ByteField className="tm-receipt__bytes" />
          </Reveal>
          <Reveal className="tm-receipt__qr">
            <QrCode value={demoUrl} scale={2} />
            <div>
              <p><strong>{fromWei(BigInt(DEMO_INVOICE.amountWei))} QOR</strong> · testnet</p>
              <p className="tm-mono">order {shortHash(`0x${DEMO_INVOICE.orderIdHash}`)}</p>
              <p>Scan it. The QR carries the invoice body — the signature travels by link.</p>
            </div>
          </Reveal>
          <div className="tm-receipt__tear" aria-hidden="true"><span>THE SAME INVOICE — ONE ADDRESS CHANGED</span></div>
          <Reveal className="tm-receipt__tampered">
            <p className="tm-receipt__title tm-receipt__title--bad">TILLMARK · TAMPERED</p>
            <span className="tm-receipt__stamp" aria-hidden="true">REVERTED</span>
            <dl className="tm-kv">
              <div><dt>Payee</dt><dd className="tm-mono tm-receipt__dead"><s>{shortAddr(DEMO_INVOICE.payee)}</s> → 0xdead…beef</dd></div>
              <div><dt>Amount</dt><dd>{fromWei(BigInt(DEMO_INVOICE.amountWei))} QOR · testnet</dd></div>
              <div><dt>Order</dt><dd className="tm-mono">{shortHash(`0x${DEMO_INVOICE.orderIdHash}`)}</dd></div>
            </dl>
            <div className="tm-terminal" data-testid="stage-terminal">
              <p><span>$</span> tillmark pay --invoice demo --tampered</p>
              <p>message rebuilt from invoice body… ok</p>
              <p>pqcKeyStatus(merchant)… possessionProven: true</p>
              <p>pqcVerify(pubkey, sig, message)… <b className="tm-terminal__bad">false</b></p>
              <p className="tm-terminal__bad">revert: BadMerchantSignature()</p>
              <p>transfer: never reached · paid: 0</p>
              <p className="tm-terminal__note">Demo pre-flight log — the same refusal a live call returns. <Tag kind="ILLUSTRATION" title="Pre-flight check output, not a mined transaction" /></p>
            </div>
          </Reveal>
          <Reveal className="tm-receipt__foot">
            <div className="tm-ledger">
              {/* Fallbacks mirror public/snapshot.json (9/18/9 at capture) so
                  even the pre-fetch paint shows the recorded counts; the
                  live snapshot replaces them on load, and Count now tracks
                  it before the ledger scrolls into view (N-2). */}
              <div><span>Invoices paid</span><strong><Count to={stats?.paid ?? 9} /></strong></div>
              <div><span>Swapped invoices refused</span><strong><Count to={stats?.refusals ?? 18} /></strong></div>
              <div><span>Invoices signed</span><strong><Count to={stats?.invoices ?? 9} /></strong></div>
              <div className="tm-ledger__block"><span>Latest Diana block</span><strong>{chain.data ? <Count to={chain.data.block} /> : '—'}</strong>{chain.data ? <span className="tm-ledger__note">live from Diana RPC</span> : <Tag kind="RECORDED" title="RPC unreachable right now" />}</div>
              <div className="tm-ledger__src"><Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={stats?.source} /></div>
            </div>
            <p className="tm-receipt__note">Counts are from team test runs on Diana testnet, 29 Nov–1 Dec 2026 — not outside users. They are read from the live indexer when it answers fresh (v2 pays), combined with the recorded v1 counts, and fall back to the recorded snapshot; the snapshot file is <span className="tm-mono">public/snapshot.json</span>.</p>
          </Reveal>
        </div>
        <p className="tm-receipt__cta"><Link className="tm-btn tm-btn--primary" to="/pay/demo"><span>Try the swap yourself</span></Link></p>
      </div>
    </section>
  );
}

/** Horizontal checkout flow — four tickets on a dark band, arrows
 *  between them. The four moves from scan to receipt, as a conveyor,
 *  not a rail of cards: no dashed connector, no receipt strip below. */
const FLOW: { icon: 'invoice' | 'scan' | 'shield' | 'receipt'; title: string; text: string }[] = [
  { icon: 'invoice', title: 'Merchant signs', text: 'The merchant signs the invoice body — payee, amount, order, expiry — with the ML-DSA-87 key.' },
  { icon: 'scan', title: 'Payer scans', text: 'The payer opens the link or scans the QR and sees the payee and amount first.' },
  { icon: 'shield', title: 'Chain verifies', text: 'The checkout rebuilds the message and checks the signature against the merchant key on chain.' },
  { icon: 'receipt', title: 'Paid receipt', text: 'Only then does the transfer happen. The Paid event is the receipt.' },
];

function CheckoutFlow() {
  const still = useReducedMotion();
  return (
    <section className="tm-flow" id="flow" data-dark>
      <div className="tm-wrap">
        <Rise as="h2" className="tm-h2 tm-h2--light" text="From scan to receipt in four moves." />
        <p className="tm-lead tm-lead--light">No wallet needed to follow it. Each move leaves something you can read back.</p>
        <p className="tm-lead tm-lead--light">With a funded wallet whose key is already registered, it takes about a minute: connect QoreX → sign one free proof → pay or verify. A brand-new wallet first needs its key registered (QoreX does that on its first send) and funds. <Link to="/judges">The sixty-second path →</Link></p>
        <ol className="tm-flow__tickets">
          {FLOW.map((s, i) => (
            <motion.li key={s.title} className="tm-flow__ticket"
              initial={still ? false : { opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: i * 0.12 }}>
              <span className="tm-flow__num" aria-hidden>{i + 1}</span>
              <span className="tm-flow__icon"><TmIcon kind={s.icon} /></span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
              {i < FLOW.length - 1 && <span className="tm-flow__arrow" aria-hidden="true">→</span>}
            </motion.li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function ProofWall() {
  const frags = Array.from({ length: 8 }, (_, i) => DEMO_SIGNATURE_HEX.slice(i * 64, i * 64 + 64));
  return (
    <section className="tm-proof" id="proof">
      <div className="tm-wrap">
        <Rise as="h2" className="tm-h2" text="Receipts, not promises." />
        <p className="tm-lead">Every fragment below is a slice of the real 4,627-byte demo signature in the repo. Click one to open the verifier. The live merchant key is on chain at <a className="tm-mono" href={explorerAddress(LIVE_MERCHANT)} target="_blank" rel="noreferrer">{LIVE_MERCHANT.slice(0, 10)}…</a>.</p>
      </div>
      <div className="tm-wrap tm-proof__wall">
        {frags.map((h, i) => (
          <Link key={h} to="/check" className="tm-proof__chip tm-mono" title="Open the verifier">{shortHash(`0x${h}`)} · sig bytes {i * 32}–{(i + 1) * 32}</Link>
        ))}
      </div>
      <p className="tm-wrap tm-proof__note">Signature fixture:{' '}<span className="tm-mono">apps/web/src/lib/signatureFixture.json</span> <Tag kind="RECORDED" title="Generated 29 Nov 2026 with Node 24 crypto, ML-DSA-87, with the live test merchant's key" /> · signed with the live test merchant's ML-DSA-87 key — the same key registered on chain (its public key matches the on-chain key byte for byte) · 1 keypair, 1 signature, verified in Node before commit.</p>
    </section>
  );
}

/** What the payer sees — two phone frames, same invoice: the genuine
 *  pay screen next to the swapped one. Composition: twin devices, not
 *  another card row. */
function PayerView() {
  const still = useReducedMotion();
  return (
    <section className="tm-payer" id="payer">
      <div className="tm-wrap">
        <Rise as="h2" className="tm-h2" text="What the payer sees before paying." />
        <p className="tm-lead">The pay screen shows the merchant's verified key first — then the payee and the amount. If the address was swapped, the same screen says so and refuses a normal payment. The demo below lets you broadcast the swapped invoice on purpose, so you can watch the chain refuse it with BadMerchantSignature — that broadcast still costs gas. The phones below show the genuine pay by the live test merchant on Diana (0.01 QOR, tx 0xc66d…, block 10,954,820) — a different invoice from the demo fixture above, signed by the same merchant key.</p>
        <div className="tm-payer__pair">
          <motion.div className="tm-phone" data-testid="phone-genuine"
            initial={still ? false : { opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }} transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}>
            <span className="tm-phone__notch" aria-hidden="true" />
            <span className="tm-phone__side tm-phone__side--l" aria-hidden="true" />
            <span className="tm-phone__side tm-phone__side--r" aria-hidden="true" />
            <p className="tm-phone__status"><span>09:41</span><span className="tm-phone__status-icons" aria-hidden="true"><svg viewBox="0 0 18 12" width="18" height="12"><path d="M1 11V8M6 11V5M11 11V2M16 11V7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg><svg viewBox="0 0 24 12" width="24" height="12"><rect x="0.5" y="0.5" width="20" height="11" rx="3" fill="none" stroke="currentColor" /><rect x="2.5" y="2.5" width="14" height="7" rx="1.5" fill="currentColor" /><path d="M22.5 4v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></span></p>
            <p className="tm-phone__bar">Tillmark Pay · Diana testnet</p>
            <p className="tm-phone__ok">✓ Merchant key verified · possessionProven</p>
            <dl className="tm-kv">
              <div><dt>Payee</dt><dd className="tm-mono">{shortAddr(LIVE_MERCHANT)}</dd></div>
              <div><dt>Amount</dt><dd>0.01 QOR · testnet</dd></div>
              <div><dt>Invoice</dt><dd className="tm-mono">942e…2cf0</dd></div>
            </dl>
            <span className="tm-phone__btn">Pay 0.01 QOR</span>
            <p className="tm-phone__foot">Paid event · tx <a className="tm-mono" href={explorerTx('0xc66d90a035076a4b092a260879a6d846a71b5a01d9e7f96014e0c4f585319267')} target="_blank" rel="noreferrer">0xc66d…</a> · block 10,954,820 · <span className="tm-tag tm-tag--recorded">Recorded · 29 Nov 2026</span></p>
            <span className="tm-phone__home" aria-hidden="true" />
          </motion.div>
          <motion.div className="tm-phone tm-phone--bad" data-testid="phone-swapped"
            initial={still ? false : { opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }} transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}>
            <span className="tm-phone__notch" aria-hidden="true" />
            <span className="tm-phone__side tm-phone__side--l" aria-hidden="true" />
            <span className="tm-phone__side tm-phone__side--r" aria-hidden="true" />
            <p className="tm-phone__status"><span>09:41</span><span className="tm-phone__status-icons" aria-hidden="true"><svg viewBox="0 0 18 12" width="18" height="12"><path d="M1 11V8M6 11V5M11 11V2M16 11V7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg><svg viewBox="0 0 24 12" width="24" height="12"><rect x="0.5" y="0.5" width="20" height="11" rx="3" fill="none" stroke="currentColor" /><rect x="2.5" y="2.5" width="14" height="7" rx="1.5" fill="currentColor" /><path d="M22.5 4v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></span></p>
            <p className="tm-phone__bar">Tillmark Pay · Diana testnet</p>
            <p className="tm-phone__bad">✕ Signature does not match payee</p>
            <dl className="tm-kv">
              <div><dt>Payee</dt><dd className="tm-mono"><s>{shortAddr(LIVE_MERCHANT)}</s> → 0xdead…beef</dd></div>
              <div><dt>Amount</dt><dd>0.01 QOR · testnet</dd></div>
              <div><dt>Invoice</dt><dd className="tm-mono">942e…2cf0</dd></div>
            </dl>
            <span className="tm-phone__btn tm-phone__btn--off">Pay — disabled</span>
            <p className="tm-phone__foot">Refused on screen · on-chain proof: tx <a className="tm-mono" href={explorerTx('0xa5770b4515b5d1b2669477743cf43438d6b6525a7d0c97532707167700161b16')} target="_blank" rel="noreferrer">0xa577…</a> reverted · block 10,964,547 · paid: 0</p>
            <span className="tm-phone__home" aria-hidden="true" />
          </motion.div>
        </div>
      </div>
    </section>
  );
}

/** A signature, not a link — comparison table. Composition: a ruled
 *  ledger table, not cards. */
function SignedVsLink() {
  const rows: [string, string, string][] = [
    ['Payee', 'Locked inside the signed message', 'Anyone can rewrite the link'],
    ['Verification', 'Checked on chain before paying', 'You trust whoever sent it'],
    ['On a swap', 'Reverts — money never moves', 'Money moves to the scammer'],
    ['Receipt', 'A Paid event on Diana', 'A screenshot, if you took one'],
  ];
  return (
    <section className="tm-compare" id="compare">
      <div className="tm-wrap">
        <Rise as="h2" className="tm-h2" text="A signature, not a link." />
        <p className="tm-lead">QoreX pay links are signed secp256k1-only — the format is undocumented, so a dApp cannot verify one itself. Tillmark signs the whole invoice with the merchant's ML-DSA-87 key and the checkout verifies it on chain.</p>
        <table className="tm-compare__table">
          <thead><tr><th scope="col"></th><th scope="col">Tillmark signed invoice</th><th scope="col">Plain pay link</th></tr></thead>
          <tbody>
            {rows.map(([k, good, bad]) => (
              <tr key={k}><th scope="row">{k}</th><td><span className="tm-compare__yes" aria-hidden>✓</span> {good}</td><td><span className="tm-compare__no" aria-hidden>✕</span> {bad}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Landing() {
  // L5: every page gets its own title (bookmarks, history, tabs).
  useEffect(() => { document.title = 'Tillmark — Pay only the signed invoice'; }, []);
  // Deep links (/#proof etc.) arrive before React mounts the section, so the
  // browser's first anchor jump finds nothing — scroll once mounted.
  useEffect(() => {
    if (!location.hash) return;
    const t = setTimeout(() => document.querySelector(location.hash)?.scrollIntoView(), 150);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="tm-landing">
      <Nav />
      <main>
        <Receipt />
        <CheckoutFlow />
        <PayerView />
        <SignedVsLink />
        <ProofWall />
        <Suspense fallback={<div aria-hidden style={{ minHeight: 320 }} />}>
          <ExpandingCtaLazy />
        </Suspense>
      </main>
      <footer className="tm-footer">
        <div className="tm-wrap tm-footer__grid">
          <div><p><strong>TILLMARK</strong></p><p>Pay only the signed invoice.</p></div>
          <nav aria-label="Footer"><Link to="/app">Merchant app</Link><Link to="/pay/demo">Demo invoice</Link><Link to="/check">Verify a hash</Link><Link to="/judges">Judges</Link></nav>
          <div><p>Testnet only · qorechain-diana · chain 9800</p><p>Testnet QOR is not money. No key or secret is ever typed into this site.</p></div>
        </div>
      </footer>
    </div>
  );
}
