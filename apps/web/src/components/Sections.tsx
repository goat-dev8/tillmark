import { motion, useMotionValueEvent, useScroll, useTransform, useReducedMotion } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Rise, TmIcon } from './bits';
import { InvoiceReceipt } from './InvoiceReceipt';
import type { InvoiceBody } from '../lib/chain';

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

/**
 * Verify rail — the one section built as a centred single column: a
 * horizontal 4-step rail (flat Tillmark icons, dashed connector) with the
 * demo receipt stretched full-width underneath. Deliberately unlike the
 * hero's split grid, the story's pinned rail, the shatter's two-card
 * compare, the dark stage's diagram+terminal and the proof wall's
 * marquees: no other section is a centred rail + wide receipt strip.
 */
export function VerifyRail({ body }: { body: InvoiceBody }) {
  const still = useReducedMotion();
  const steps: { icon: 'invoice' | 'scan' | 'shield' | 'receipt'; title: string; text: string }[] = [
    { icon: 'invoice', title: 'Open the demo invoice', text: 'Read the payee, amount and merchant before anything moves.' },
    { icon: 'scan', title: 'Scan the QR', text: 'The QR carries the invoice body. The signature travels by link.' },
    { icon: 'shield', title: 'Press DEMO malware', text: 'Watch the payee change — then read the refusal reason.' },
    { icon: 'receipt', title: 'Read the receipt back', text: 'The Paid event is the receipt: hash, merchant, payer, amount.' },
  ];
  return (
    <section className="tm-verify" id="verify">
      <div className="tm-wrap">
        <div className="tm-verify__head">
          <Rise as="h2" className="tm-h2" text="Verify it in sixty seconds." />
          <p className="tm-lead">Four moves, one minute, no wallet needed. The receipt below is the real demo invoice — the same body the QR and the signature carry.</p>
        </div>
        <div className="tm-verify__rail">
          {steps.map((s, i) => (
            <motion.div key={s.title} className="tm-verify__step"
              initial={still ? false : { opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: i * 0.12 }}>
              <span className="tm-verify__n" aria-hidden>{i + 1}</span>
              <span className="tm-verify__icon"><TmIcon kind={s.icon} /></span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </motion.div>
          ))}
        </div>
        <div className="tm-verify__receipt">
          <InvoiceReceipt body={body} status="Unpaid" />
        </div>
        <p className="tm-verify__cta"><Link className="tm-btn tm-btn--primary" to="/judges"><span>Open the judges page</span></Link></p>
      </div>
    </section>
  );
}
