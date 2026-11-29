// Below-fold closing section, code-split out of the first paint.
// Loaded lazily by Landing.tsx; kept in its own module so the dynamic
// import actually splits the chunk (a module that is also statically
// imported elsewhere would not split).
import { motion, useScroll, useTransform } from 'framer-motion';
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { Rise } from './bits';
import { Lattice } from './Lattice';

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
