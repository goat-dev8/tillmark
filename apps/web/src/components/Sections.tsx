import { motion, useMotionValueEvent, useScroll, useTransform, useReducedMotion } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Rise, SvgCheck } from './bits';
import { Lattice } from './Lattice';

export function Story({ steps }: { steps: [string, string][] }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [step, setStep] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (p) =>
    setStep(Math.min(steps.length - 1, Math.floor(p * (steps.length + 0.0001)))));
  const bar = useTransform(scrollYProgress, [0, 1], [0, 1]);
  const previews = [
    'Merchant signs the invoice with the ML-DSA-87 key. The signature is 4,627 bytes — it travels by link, never in the QR.',
    'Payer opens the link or scans the QR. The page shows the payee, the amount, and the merchant — before any money moves.',
    'The checkout contract checks the signature against the merchant key on chain. A swapped payee fails here, on chain.',
    'Paid. The receipt is the Paid event: invoice hash, merchant, payer, amount. Anyone can read it back.',
  ];
  return (
    <section ref={ref} className="tm-story" id="story">
      <div className="tm-story__pin">
        <div className="tm-wrap tm-story__grid">
          <div className="tm-story__copy">
            <Rise as="h2" className="tm-h2" text="Four moves. Then it is paid." />
            <div className="tm-story__track">
              <motion.div className="tm-story__bar" style={{ scaleY: bar }} />
              {steps.map(([h, p], i) => (
                <motion.div key={h} className={`tm-story__step ${i === step ? 'is-on' : ''}`} animate={{ opacity: i === step ? 1 : 0.28 }}>
                  <span className="tm-story__n">{i + 1}</span>
                  <h3>{h}</h3>
                  <motion.p initial={false} animate={{ height: i === step ? 'auto' : 0, opacity: i === step ? 1 : 0 }}
                    transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}>{p}</motion.p>
                </motion.div>
              ))}
            </div>
          </div>
          <div className="tm-story__preview" data-testid="story-preview" aria-live="polite">
            <p className="tm-story__preview-kicker">Step {step + 1} of {steps.length}</p>
            <p className="tm-story__preview-text">{previews[step]}</p>
            <div className="tm-story__dots" aria-hidden>
              {steps.map((_, i) => <span key={i} className={i === step ? 'is-on' : ''} />)}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Threat shatter: tampered invoice disperses on scroll; signed invoice holds. */
export function Shatter() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'center center'] });
  const still = useReducedMotion();
  const [p, setP] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (v) => setP(v));
  const cells = Array.from({ length: 24 }, (_, i) => i);
  const k = still ? 0 : p;
  return (
    <section ref={ref} className="tm-shatter" id="threat">
      <div className="tm-wrap">
        <Rise as="h2" className="tm-h2" text="Swap one letter. Watch it break." />
        <p className="tm-lead">Malware changes the payee address in the invoice link. The signature was made for the real payee — so the tampered invoice no longer matches, and the checkout refuses it.</p>
        <div className="tm-shatter__grid">
          <div className="tm-shatter__card tm-shatter__card--bad" data-dark>
            <p className="tm-shatter__label">Tampered invoice</p>
            <div className="tm-shatter__cells">
              {cells.map((i) => (
                <span key={i} style={{
                  transform: `translate(${((i % 6) - 2.5) * k * 46}px, ${(Math.floor(i / 6) - 1.5) * k * 40}px) rotate(${(i % 2 ? 1 : -1) * k * 38}deg)`,
                  opacity: 1 - k * 0.9,
                }} />
              ))}
            </div>
            <p className="tm-shatter__verdict">Refused on chain — signature does not match payee.</p>
          </div>
          <div className="tm-shatter__card tm-shatter__card--good">
            <p className="tm-shatter__label">Signed invoice</p>
            <div className="tm-shatter__cells tm-shatter__cells--steady">
              {cells.map((i) => <span key={i} />)}
            </div>
            <p className="tm-shatter__verdict">Holds. Same bytes, same payee, same signature.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

export function ExpandingCta() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start start'] });
  const inset = useTransform(scrollYProgress, [0, 0.85], ['5%', '0%']);
  const radius = useTransform(scrollYProgress, [0, 0.85], [40, 0]);
  return (
    <section ref={ref} className="tm-final">
      <motion.div className="tm-final__card" style={{ marginInline: inset, borderRadius: radius }} data-dark>
        <Lattice variant="accent" spacing={30} intensity={0.9} scrollFollow={false} />
        <div className="tm-final__in">
          <Rise as="h2" className="tm-final__h" text="Sign one invoice. Try the swap." />
          <p>Testnet only. Testnet QOR is not money.</p>
          <Link to="/app" className="tm-btn tm-btn--light"><span>Open the app</span></Link>
        </div>
      </motion.div>
    </section>
  );
}

export function JudgeChecklist() {
  const items = [
    'Open /pay for the demo invoice and read the payee, amount and merchant before paying.',
    'Press the DEMO malware button, watch the payee change, and read the refusal reason.',
    'Open /check and paste an invoice hash to read its receipt back.',
    'Read the 4,627-byte signature in the repo: apps/web/src/lib/signatureFixture.json.',
  ];
  return (
    <ol className="tm-checklist">
      {items.map((text, i) => (
        <li key={i}>
          <SvgCheck on />
          <span>{text}</span>
        </li>
      ))}
    </ol>
  );
}
