import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useScroll, useTransform } from 'framer-motion';
import { Count, Rise, Tag } from '../components/bits';
import { ByteField } from '../components/ByteField';
import { QrCode } from '../components/QrCode';
import { Lattice } from '../components/Lattice';
import { Nav } from '../components/Nav';
import { Story, VerifyRail } from '../components/Sections';
import { useChainStatus, useStats } from '../lib/api';
import { CONTRACT_DEPLOYED, DEMO_INVOICE, DEMO_SIGNATURE_HEX, LIVE_MERCHANT, encodeInvoiceId, explorerAddress, shortHash } from '../lib/chain';

/** Below-fold sections, code-split out of the first paint. */
const ShatterLazy = lazy(() => import('../components/BelowFold').then((m) => ({ default: m.Shatter })));
const ExpandingCtaLazy = lazy(() => import('../components/BelowFold').then((m) => ({ default: m.ExpandingCta })));

function Hero() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  const scatter = useTransform(scrollYProgress, [0, 1], [0, 1]);
  const [scatterV, setScatterV] = useState(0);
  useEffect(() => scatter.on('change', (v) => setScatterV(v)), [scatter]);
  const demoUrl = `${location.origin}/pay/${encodeInvoiceId(DEMO_INVOICE)}`;
  return (
    <section ref={ref} className="tm-hero" id="top">
      <Lattice variant="paper" intensity={0.7} />
      <div className="tm-wrap tm-hero__grid">
        <div>
          <p className="tm-hero__kicker">Malware swapped the address on my invoice — and I paid a scammer.</p>
          <Rise as="h1" className="tm-hero__h" text="Pay only the signed invoice." />
          <p className="tm-lead">A merchant signs every invoice with a post-quantum ML-DSA-87 key. The checkout verifies the signature on chain before paying. A swapped payee reverts — the money never moves.</p>
          <div className="tm-hero__ctas">
            <Link className="tm-btn tm-btn--primary" to="/app"><span>Open the app</span></Link>
            <Link className="tm-btn tm-btn--ghost" to="/pay/demo"><span>Try the demo invoice</span></Link>
          </div>
          <p className="tm-hero__status">
            <Tag kind={CONTRACT_DEPLOYED ? 'LIVE' : 'RECORDED'} title={CONTRACT_DEPLOYED ? 'Contract live on Diana' : 'Demo invoice, recorded fixture'} />
            <span>Testnet only · qorechain-diana · chain 9800 · testnet QOR is not money.</span>
          </p>
        </div>
        <div className="tm-hero__artefact" data-testid="hero-artefact">
          <div className="tm-receipt-card">
            <p className="tm-receipt__head">TILLMARK · SIGNED INVOICE</p>
            <span className="tm-hero__stamp" aria-hidden>SIGNED</span>
            <ByteField scatter={scatterV} className="tm-hero__bytes" />
            <div className="tm-hero__qr-row">
              <QrCode value={demoUrl} size={132} />
              <div>
                <p><strong>2.50 QOR</strong> · testnet</p>
                <p className="tm-mono">order 9f86d081…0f00a08</p>
                <p>Scan it. The QR carries the invoice body — the signature travels by link.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Till roll — the stats as a cash-register receipt, not a big-number grid:
 * mono labels, tabular counts, dashed tear lines. The numbers are the same
 * honest team test-run counts; only the composition changed.
 */
function Strip() {
  const { data } = useStats();
  const stats = data?.data;
  const source = data?.source ?? 'snapshot';
  const chain = useChainStatus();
  return (
    <section className="tm-strip" aria-label="Counts">
      <div className="tm-wrap">
        <div className="tm-ledger">
          <div><span>Invoices paid</span><strong><Count to={stats?.paid ?? 3} /></strong></div>
          <div><span>Swapped invoices refused</span><strong><Count to={stats?.refusals ?? 2} /></strong></div>
          <div><span>Invoices signed</span><strong><Count to={stats?.invoices ?? 5} /></strong></div>
          <div><span>Latest Diana block</span><strong>{chain.data ? <Count to={chain.data.block} /> : '—'}</strong>{chain.data ? <Tag kind="LIVE" /> : <Tag kind="RECORDED" title="RPC unreachable right now" />}</div>
          <div className="tm-ledger__src"><Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={stats?.source} /></div>
        </div>
      </div>
      <p className="tm-wrap tm-strip__note">Counts are from team test runs on Diana testnet, 29 Nov 2026 — not outside users. They are read from the recorded snapshot until the indexer is live; the snapshot file is <span className="tm-mono">public/snapshot.json</span>.</p>
    </section>
  );
}

function DarkStage() {
  const ref = useRef<HTMLElement>(null);
  return (
    <section className="tm-stage" id="stage" data-dark ref={ref}>
      <div className="tm-wrap">
        <Rise as="h2" className="tm-h2 tm-h2--light" text="The swap, caught on chain." />
        <p className="tm-lead tm-lead--light">Same invoice, one address changed. The contract rebuilds the message, checks it against the merchant key, and the call reverts before any transfer.</p>
        <div className="tm-stage__grid">
          <svg viewBox="0 0 520 220" className="tm-stage__svg" aria-label="Attack path diagram: the signed receipt, malware swaps the payee, the tampered receipt is stamped reverted">
            {/* Signed receipt — the real demo invoice artefact */}
            <motion.rect x="8" y="12" width="206" height="196" rx="10" fill="#FFFDF6" stroke="#1B1815" strokeWidth="1.5"
              pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} whileInView={{ strokeDashoffset: 0 }} viewport={{ once: true }} transition={{ duration: 0.9, ease: [0.65, 0, 0.35, 1] }} />
            <motion.g initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.5 }}>
              <text x="24" y="38" fill="#1B1815" fontSize="11" fontWeight="700" letterSpacing="1.5">TILLMARK · SIGNED</text>
              <line x1="24" y1="48" x2="198" y2="48" stroke="rgba(27,24,21,0.35)" strokeDasharray="3 3" />
              <text x="24" y="72" fill="#1B1815" fontSize="12" fontFamily="IBM Plex Mono, monospace">payee  0x8a1f…2c3d</text>
              <text x="24" y="96" fill="#1B1815" fontSize="12" fontFamily="IBM Plex Mono, monospace">amount  2.50 QOR</text>
              <text x="24" y="120" fill="#1B1815" fontSize="12" fontFamily="IBM Plex Mono, monospace">order  9f86d081…</text>
              <text x="24" y="144" fill="#1B1815" fontSize="12" fontFamily="IBM Plex Mono, monospace">expiry  12,941,959</text>
            </motion.g>
            <motion.g initial={{ opacity: 0, scale: 0.6 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 1.0, ease: [0.16, 1, 0.3, 1] }} style={{ transformOrigin: '182px 176px' }}>
              <circle cx="182" cy="176" r="18" fill="#0B6B4B" />
              <path d="M174 176 l6 6 l11 -12" fill="none" stroke="#FFFDF6" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </motion.g>
            {/* Malware arrow */}
            <motion.path d="M222 108 H290" fill="none" stroke="#E8B4B0" strokeWidth="2" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} whileInView={{ strokeDashoffset: 0 }} viewport={{ once: true }} transition={{ duration: 0.6, delay: 1.1 }} />
            <motion.path d="M290 108 l-9 -5 v10 z" fill="#E8B4B0" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ delay: 1.7 }} />
            <motion.text x="228" y="92" fill="#E8B4B0" fontSize="11" fontStyle="italic" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ delay: 1.2 }}>malware</motion.text>
            {/* Tampered receipt — same body, payee rewritten, stamped REVERTED */}
            <motion.rect x="306" y="12" width="206" height="196" rx="10" fill="#FFFDF6" stroke="#B3261E" strokeWidth="1.5"
              pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} whileInView={{ strokeDashoffset: 0 }} viewport={{ once: true }} transition={{ duration: 0.9, delay: 0.4, ease: [0.65, 0, 0.35, 1] }} />
            <motion.g initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.9 }}>
              <text x="322" y="38" fill="#B3261E" fontSize="11" fontWeight="700" letterSpacing="1.5">TILLMARK · TAMPERED</text>
              <line x1="322" y1="48" x2="496" y2="48" stroke="rgba(179,38,30,0.4)" strokeDasharray="3 3" />
              <text x="322" y="72" fill="#B3261E" fontSize="12" fontFamily="IBM Plex Mono, monospace">payee  0xdead…beef</text>
              <text x="322" y="96" fill="#1B1815" fontSize="12" fontFamily="IBM Plex Mono, monospace">amount  2.50 QOR</text>
              <text x="322" y="120" fill="#1B1815" fontSize="12" fontFamily="IBM Plex Mono, monospace">order  9f86d081…</text>
              <text x="322" y="144" fill="#1B1815" fontSize="12" fontFamily="IBM Plex Mono, monospace">expiry  12,941,959</text>
            </motion.g>
            <motion.line x1="318" y1="68" x2="500" y2="68" stroke="#B3261E" strokeWidth="2" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} whileInView={{ strokeDashoffset: 0 }} viewport={{ once: true }} transition={{ duration: 0.4, delay: 1.4 }} />
            <motion.g initial={{ opacity: 0, scale: 1.8 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ type: 'spring', stiffness: 260, damping: 15, delay: 1.7 }} style={{ transformOrigin: '409px 168px' }}>
              <g transform="rotate(-8 409 168)">
                <rect x="332" y="150" width="154" height="36" rx="4" fill="rgba(179,38,30,0.08)" stroke="#B3261E" strokeWidth="2" />
                <text x="409" y="174" textAnchor="middle" fill="#B3261E" fontSize="16" fontWeight="900" letterSpacing="3">REVERTED</text>
              </g>
            </motion.g>
          </svg>
          <div className="tm-terminal" data-testid="stage-terminal">
            <p><span>$</span> tillmark pay --invoice demo --tampered</p>
            <p>message rebuilt from invoice body… ok</p>
            <p>pqcKeyStatus(merchant)… possessionProven: true</p>
            <p>pqcVerify(pubkey, sig, message)… <b className="tm-terminal__bad">false</b></p>
            <p className="tm-terminal__bad">revert: invoice signature does not match payee</p>
            <p>transfer: never reached · paid: 0</p>
            <p className="tm-terminal__note">Demo pre-flight log — the same refusal a live call returns. <Tag kind="ILLUSTRATION" title="Pre-flight check output, not a mined transaction" /></p>
          </div>
        </div>
        <Link className="tm-btn tm-btn--light" to="/pay/demo"><span>Try the swap yourself</span></Link>
      </div>
    </section>
  );
}

function ProofWall() {
  const frags = Array.from({ length: 8 }, (_, i) => DEMO_SIGNATURE_HEX.slice(i * 64, i * 64 + 64));
  const row = (items: string[], key: string) => (
    <div className="tm-marquee" key={key}>
      <div className="tm-marquee__track">
        {[...items, ...items].map((h, i) => (
          <Link key={i} to="/check" className="tm-marquee__item tm-mono" title="Open the verifier">{shortHash(`0x${h}`)} · sig bytes {i % 8 * 32}–{(i % 8 + 1) * 32}</Link>
        ))}
      </div>
    </div>
  );
  return (
    <section className="tm-proof" id="proof">
      <div className="tm-wrap">
        <Rise as="h2" className="tm-h2" text="Receipts, not promises." />
        <p className="tm-lead">Every fragment below is a slice of the real 4,627-byte demo signature in the repo. Click one to open the verifier. The live merchant key is on chain at <a className="tm-mono" href={explorerAddress(LIVE_MERCHANT)} target="_blank" rel="noreferrer">{LIVE_MERCHANT.slice(0, 10)}…</a>.</p>
      </div>
      {row(frags, 'a')}
      {row([...frags].reverse(), 'b')}
      <p className="tm-wrap tm-proof__note">Signature fixture: <span className="tm-mono">apps/web/src/lib/signatureFixture.json</span> <Tag kind="RECORDED" title="Generated 29 Nov 2026 with Node 24 crypto, ML-DSA-87" /> · 1 keypair, 1 signature, verified in Node before commit.</p>
    </section>
  );
}

export function Landing() {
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
        <Hero />
        <Suspense fallback={<div aria-hidden style={{ minHeight: 480 }} />}>
          <ShatterLazy />
        </Suspense>
        <Story steps={[
          ['Merchant signs', 'The merchant signs the invoice body — payee, amount, order, expiry — with the ML-DSA-87 key.'],
          ['Payer scans', 'The payer opens the link or scans the QR and sees the payee and amount first.'],
          ['Chain verifies', 'The checkout rebuilds the message and checks the signature against the merchant key on chain.'],
          ['Paid receipt', 'Only then does the transfer happen. The Paid event is the receipt.'],
        ]} />
        <DarkStage />
        <ProofWall />
        <Strip />
        <VerifyRail body={DEMO_INVOICE} />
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
