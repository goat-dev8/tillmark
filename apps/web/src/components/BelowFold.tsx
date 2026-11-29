// Below-fold landing sections, code-split out of the first paint.
// Loaded lazily by Landing.tsx; kept in their own module so the dynamic
// import actually splits the chunk (a module that is also statically
// imported elsewhere would not split).
import { motion, useMotionValueEvent, useScroll, useTransform, useReducedMotion } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Rise } from './bits';
import { Lattice } from './Lattice';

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
