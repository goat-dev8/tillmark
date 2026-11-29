import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useScroll, useTransform } from 'framer-motion';
import { Count, Magnetic, Rise, Tag } from '../components/bits';
import { ByteField } from '../components/ByteField';
import { QrCode } from '../components/QrCode';
import { Lattice } from '../components/Lattice';
import { Nav } from '../components/Nav';
import { Story, Shatter, ExpandingCta, JudgeChecklist } from '../components/Sections';
import { InvoiceReceipt } from '../components/InvoiceReceipt';
import { useChainStatus, useStats } from '../lib/api';
import { CONTRACT_DEPLOYED, DEMO_INVOICE, DEMO_SIGNATURE_HEX, ML_DSA_87_SIG_BYTES, encodeInvoiceId, explorerAddress, shortHash } from '../lib/chain';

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
            <Magnetic><Link className="tm-btn tm-btn--primary" to="/app"><span>Open the app</span></Link></Magnetic>
            <Magnetic><Link className="tm-btn tm-btn--ghost" to="/pay/demo"><span>Try the demo invoice</span></Link></Magnetic>
          </div>
          <p className="tm-hero__status">
            <Tag kind={CONTRACT_DEPLOYED ? 'LIVE' : 'RECORDED'} title={CONTRACT_DEPLOYED ? 'Contract live on Diana' : 'Demo invoice, recorded fixture'} />
            <span>Testnet only · qorechain-diana · chain 9800 · testnet QOR is not money.</span>
          </p>
        </div>
        <div className="tm-hero__artefact" data-testid="hero-artefact">
          <div className="tm-receipt-card">
            <p className="tm-receipt__head">TILLMARK · SIGNED INVOICE</p>
            <ByteField scatter={scatterV} className="tm-hero__bytes" />
            <p className="tm-mono tm-hero__sig">sig {ML_DSA_87_SIG_BYTES.toLocaleString()} bytes · ML-DSA-87</p>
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

function Strip() {
  const { data } = useStats();
  const stats = data?.data;
  const source = data?.source ?? 'snapshot';
  const chain = useChainStatus();
  return (
    <section className="tm-strip" aria-label="Counts">
      <div className="tm-wrap tm-strip__grid">
        <div><p className="tm-strip__n"><Count to={stats?.paid ?? 3} /></p><p>Invoices paid <Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={stats?.source} /></p></div>
        <div><p className="tm-strip__n"><Count to={stats?.refusals ?? 2} /></p><p>Swapped invoices refused <Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} /></p></div>
        <div><p className="tm-strip__n"><Count to={stats?.invoices ?? 5} /></p><p>Invoices signed <Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} /></p></div>
        <div><p className="tm-strip__n">{chain.data ? <Count to={chain.data.block} /> : '—'}</p><p>Latest Diana block {chain.data ? <Tag kind="LIVE" /> : <Tag kind="RECORDED" title="RPC unreachable right now" />}</p></div>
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
          <svg viewBox="0 0 520 220" className="tm-stage__svg" aria-label="Attack path diagram: merchant signs, malware swaps the payee, chain refuses">
            <motion.path d="M20 40 H200 L260 110 L200 180 H20" fill="none" stroke="#12805C" strokeWidth="2" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} whileInView={{ strokeDashoffset: 0 }} viewport={{ once: true }} transition={{ duration: 1.2, ease: [0.65, 0, 0.35, 1] }} />
            <motion.path d="M260 110 H500" fill="none" stroke="#B3261E" strokeWidth="2" strokeDashDasharray="6 6" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} whileInView={{ strokeDashoffset: 0 }} viewport={{ once: true }} transition={{ duration: 0.9, delay: 0.9 }} />
            <text x="24" y="30" fill="#FFFDF6" fontSize="13">Merchant signs</text>
            <text x="270" y="100" fill="#FFFDF6" fontSize="13">Malware swaps payee</text>
            <text x="330" y="150" fill="#E8B4B0" fontSize="13">Revert: signature does</text>
            <text x="330" y="168" fill="#E8B4B0" fontSize="13">not match payee</text>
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
        <p className="tm-lead">Every fragment below is a slice of the real 4,627-byte demo signature in the repo. Click one to open the verifier. The merchant key is on chain at <a className="tm-mono" href={explorerAddress(DEMO_INVOICE.merchant)} target="_blank" rel="noreferrer">{DEMO_INVOICE.merchant.slice(0, 10)}…</a>.</p>
      </div>
      {row(frags, 'a')}
      {row([...frags].reverse(), 'b')}
      <p className="tm-wrap tm-proof__note">Signature fixture: <span className="tm-mono">apps/web/src/lib/signatureFixture.json</span> <Tag kind="RECORDED" title="Generated 29 Nov 2026 with Node 24 crypto, ML-DSA-87" /> · 1 keypair, 1 signature, verified in Node before commit.</p>
    </section>
  );
}

export function Landing() {
  return (
    <div className="tm-landing">
      <Nav />
      <main>
        <Hero />
        <Strip />
        <Story steps={[
          ['Merchant signs', 'The merchant signs the invoice body — payee, amount, order, expiry — with the ML-DSA-87 key.'],
          ['Payer scans', 'The payer opens the link or scans the QR and sees the payee and amount first.'],
          ['Chain verifies', 'The checkout rebuilds the message and checks the signature against the merchant key on chain.'],
          ['Paid receipt', 'Only then does the transfer happen. The Paid event is the receipt.'],
        ]} />
        <Shatter />
        <DarkStage />
        <ProofWall />
        <section className="tm-verify" id="verify">
          <div className="tm-wrap tm-verify__grid">
            <div>
              <Rise as="h2" className="tm-h2" text="Verify it in sixty seconds." />
              <JudgeChecklist />
              <Link className="tm-btn tm-btn--primary" to="/judges"><span>Open the judges page</span></Link>
            </div>
            <InvoiceReceipt body={DEMO_INVOICE} status="Unpaid" />
          </div>
        </section>
        <ExpandingCta />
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
