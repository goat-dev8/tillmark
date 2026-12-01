import { motion, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { QrCode } from './QrCode';
import { DEMO_CANONICAL, DEMO_SIGNATURE_HEX, fromWei, shortAddr, shortHash } from '../lib/chain';

/**
 * HeroDiagram — the Tillmark mechanism as a living node-and-line diagram,
 * built from the real artefacts (not a stock illustration):
 *   Invoice → Sign (ML-DSA-87 + wax seal) → Verify (pqcVerify) → Paid,
 * plus the tampered branch where a swapped payee is stamped REVERTED.
 * Own code: HTML nodes + SVG connectors with marching dashes, transform /
 * opacity only for motion, static final state under reduced motion.
 * Taste/Hallmark: one hero moment, real product UI, no empty frames.
 */
function NodeCard({ n, title, sub, children }: {
  n: number; title: string; sub: string; children: React.ReactNode;
}) {
  const still = useReducedMotion();
  return (
    <motion.div className="tm-hero-node" data-testid={`hero-node-${n}`}
      initial={still ? false : { opacity: 0, y: 26 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay: 0.15 + n * 0.16 }}>
      <span className="tm-hero-node__num" aria-hidden>{n}</span>
      <h3>{title}</h3>
      <p className="tm-hero-node__sub">{sub}</p>
      <div className="tm-hero-node__body">{children}</div>
    </motion.div>
  );
}

function MarchingConnector({ label, sub }: { label: string; sub: string }) {
  const still = useReducedMotion();
  return (
    <div className="tm-hero-flow__link" aria-hidden="true">
      <svg viewBox="0 0 96 24" preserveAspectRatio="none" className="tm-hero-flow__line">
        <line x1="2" y1="12" x2="94" y2="12" className={still ? 'tm-hero-flow__dash tm-hero-flow__dash--still' : 'tm-hero-flow__dash'} />
        {still ? (
          <circle cx="48" cy="12" r="4" fill="#7CF2B8" />
        ) : (
          <circle r="4.5" fill="#7CF2B8">
            <animateMotion dur="1.8s" repeatCount="indefinite" path="M2,12 L94,12" />
          </circle>
        )}
      </svg>
      <span className="tm-hero-flow__label">{label}<em>{sub}</em></span>
    </div>
  );
}

function MiniSeal() {
  const still = useReducedMotion();
  const seal = (
    <motion.svg viewBox="0 0 120 120" className="tm-hero-seal" aria-hidden="true"
      initial={still ? false : { opacity: 0, scale: 0.6, rotate: -16 }}
      animate={{ opacity: 1, scale: 1, rotate: -8 }}
      transition={{ type: 'spring', stiffness: 260, damping: 15, delay: 0.75 }}>
      <defs>
        <path id="tm-hero-seal-ring" d="M60,60 m-45,0 a45,45 0 1,1 90,0 a45,45 0 1,1 -90,0" fill="none" />
      </defs>
      <circle cx="60" cy="60" r="58" fill="#0B6B4B" />
      <circle cx="60" cy="60" r="47" fill="none" stroke="#FFFDF6" strokeWidth="1" strokeDasharray="2 3" />
      <text fill="#FFFDF6" fontSize="10" fontWeight="700" letterSpacing="2.6">
        <textPath href="#tm-hero-seal-ring">TILLMARK · ML-DSA-87 · SIGNED ·</textPath>
      </text>
      <motion.path d="M48 61 l8 8 l16 -18" fill="none" stroke="#FFFDF6" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"
        pathLength={1} strokeDasharray="1 1" initial={still ? false : { strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }}
        transition={{ duration: 0.45, delay: 1.05 }} />
    </motion.svg>
  );
  // The breathe loop lives on the wrapper so it never fights the
  // framer-motion stamp entrance on the svg itself.
  return still ? seal : <span className="tm-hero-seal--live">{seal}</span>;
}

export function HeroDiagram() {
  const still = useReducedMotion();
  // The demo QR must open the signed demo, not a legacy body link
  // (PayPage refuses legacy links: no orderId, no digest).
  const demoUrl = `${location.origin}/pay/demo`;
  return (
    <div className="tm-hero-stage" data-testid="hero-diagram">
      <p className="tm-hero-stage__caption">The whole mechanism, live on the page — no stock art.</p>
      <div className="tm-hero-flow" role="img" aria-label="Invoice, signed with an ML-DSA-87 key, verified on chain by pqcVerify, then paid. A tampered invoice with a swapped payee is reverted.">
        <NodeCard n={1} title="Invoice" sub="Merchant writes the body">
          <dl className="tm-hero-mini">
            <div><dt>Payee</dt><dd className="tm-mono">{shortAddr(DEMO_CANONICAL.payee)}</dd></div>
            <div><dt>Amount</dt><dd>{fromWei(BigInt(DEMO_CANONICAL.amount))} QOR</dd></div>
            <div><dt>Order</dt><dd className="tm-mono">{shortHash(DEMO_CANONICAL.orderIdHash)}</dd></div>
          </dl>
          <QrCode value={demoUrl} scale={2} />
          <p className="tm-hero-qr-cap">Scan to open the demo invoice</p>
        </NodeCard>
        <MarchingConnector label="4,627-byte sig" sub="ML-DSA-87" />
        <NodeCard n={2} title="Sign" sub="ML-DSA-87 key, PoP-proven">
          <MiniSeal />
          {/* Short fragment on purpose: 26 hex chars wrapped mid-token
           * ("…784c / b55…") in the 214px node (nightly T-6). 18 chars
           * fits the node on one line. */}
          <p className="tm-mono tm-hero-sig">sig {DEMO_SIGNATURE_HEX.slice(0, 18)}…<br /><span style={{ fontSize: 10 }}>4,627 bytes · demo signature</span></p>
          <dl className="tm-hero-mini">
            <div><dt>Algorithm</dt><dd>ML-DSA-87</dd></div>
            <div><dt>Public key</dt><dd>2,592 bytes</dd></div>
            <div><dt>possessionProven</dt><dd><b>true</b></dd></div>
          </dl>
        </NodeCard>
        <MarchingConnector label="pqcVerify" sub="on chain · 0x0A01" />
        <NodeCard n={3} title="Verify" sub="Checkout rebuilds the message">
          <svg viewBox="0 0 40 40" className="tm-hero-check" aria-hidden="true">
            <circle cx="20" cy="20" r="17" className="tm-check__track" />
            <motion.circle cx="20" cy="20" r="17" className="tm-check__ring" pathLength={1} strokeDasharray="1 1"
              initial={still ? false : { strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }}
              transition={{ duration: 0.7, delay: 1.15, ease: [0.65, 0, 0.35, 1] }} style={{ rotate: -90, transformOrigin: '50% 50%' }} />
            <motion.path d="M12.5 20.5 18 26l10-11" className="tm-check__tick" pathLength={1} strokeDasharray="1 1"
              initial={still ? false : { strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }}
              transition={{ duration: 0.4, delay: 1.7 }} />
          </svg>
          <dl className="tm-hero-mini">
            <div><dt>Message</dt><dd>rebuilt</dd></div>
            <div><dt>Expiry</dt><dd>block {DEMO_CANONICAL.expiryBlock.toLocaleString()}</dd></div>
            <div><dt>Nonce</dt><dd>single-use</dd></div>
          </dl>
          <p className="tm-mono tm-hero-mini__note">pqcVerify(pk, sig, msg)<br />→ <b>true</b></p>
        </NodeCard>
        <MarchingConnector label="signature valid" sub="transfer runs" />
        <NodeCard n={4} title="Pay" sub="You pay 0.01 QOR on Diana">
          <Link className="tm-btn tm-btn--primary tm-btn--sm" to="/pay/demo"><span>Pay 0.01 QOR</span></Link>
          <dl className="tm-hero-mini">
            <div><dt>Amount</dt><dd>0.01 QOR</dd></div>
            <div><dt>Gas est.</dt><dd>~611k</dd></div>
            <div><dt>Receipt</dt><dd>Paid event</dd></div>
          </dl>
          <p className="tm-hero-mini__note">After you pay, the Paid event is the receipt. The last demo invoice (demo-002) was paid live: 0.01 QOR · receipt gasUsed 616,730 · tx <a className="tm-mono" href="https://explore.qore.network/tx/0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a" target="_blank" rel="noreferrer">0xe3e668…</a> · block 10,964,508 — and demo-003 was paid live too: 0.01 QOR · tx <a className="tm-mono" href="https://explore.qore.network/tx/0x2df332747fc085665c61259ea2e9da9aebef040c232972aeeb24d72f1d5b7af9" target="_blank" rel="noreferrer">0x2df33274…</a> · block 10,988,242 — and demo-004 was paid live 30 Nov 2026: 0.01 QOR · tx <a className="tm-mono" href="https://explore.qore.network/tx/0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d" target="_blank" rel="noreferrer">0x2c42bb7d…</a> · block 11,010,821 — and demo-005 was paid live 1 Dec 2026: 0.01 QOR · tx <a className="tm-mono" href="https://explore.qore.network/tx/0xff3a3957638fc51ba9febaa339a1dbac2c1c0bbbb83f8eeb4fa10c3455c95903" target="_blank" rel="noreferrer">0xff3a3957…</a> · block 11,108,747 — this demo (demo-006) is unpaid, so the button above pays it.<br /><span className="tm-tag tm-tag--recorded">Recorded · 1 Dec 2026</span></p>
        </NodeCard>
      </div>
      <motion.div className="tm-hero-tamper"
        initial={still ? false : { opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}>
        <div className="tm-hero-tamper__card">
          <p><strong>Same invoice — one address changed</strong></p>
          <p className="tm-mono">Payee <s>{shortAddr(DEMO_CANONICAL.payee)}</s> → <span className="tm-hero-tamper__dead">0xdead…beef</span></p>
          <p className="tm-mono tm-hero-tamper__log">pqcVerify(pk, sig, msg) → <b>false</b><br />revert: invoice signature does not match payee<br />transfer: never reached · paid: 0</p>
        </div>
        <motion.span className="tm-hero-tamper__stamp" aria-hidden="true"
          initial={still ? false : { opacity: 0, scale: 1.15, rotate: 10 }}
          whileInView={{ opacity: 1, scale: 1, rotate: 6 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ type: 'spring', stiffness: 300, damping: 14, delay: 0.25 }}>REVERTED</motion.span>
        <Link className="tm-btn tm-btn--light tm-btn--sm" to="/pay/demo"><span>Try the swap yourself</span></Link>
      </motion.div>
    </div>
  );
}
