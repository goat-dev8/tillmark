import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'framer-motion';
import { useState } from 'react';
import { Link } from 'react-router-dom';

const LINKS: [string, string][] = [
  ['How it works', '#story'],
  ['Threat', '#threat'],
  ['Proof', '#proof'],
  ['Judges', '/judges'],
];

export function Nav() {
  const { scrollY } = useScroll();
  const [pill, setPill] = useState(false);
  const [open, setOpen] = useState(false);
  useMotionValueEvent(scrollY, 'change', (y) => setPill(y > 40));
  return (
    <>
      <motion.header className={`tm-nav ${pill ? 'is-pill' : ''}`} layout transition={{ type: 'spring', stiffness: 300, damping: 34 }}>
        <Link to="/" className="tm-nav__brand" aria-label="Tillmark home">
          <span className="tm-nav__mark" aria-hidden>▦</span> TILLMARK
        </Link>
        <nav className="tm-nav__links" aria-label="Sections">
          {LINKS.map(([label, href]) =>
            href.startsWith('#') ? <a key={href} href={href}>{label}</a> : <Link key={href} to={href}>{label}</Link>,
          )}
        </nav>
        <div className="tm-nav__end">
          <span className="tm-nav__net"><i className="tm-dot" />Diana testnet · 9800</span>
          <Link className="tm-btn tm-btn--primary tm-btn--sm" to="/app"><span>Open the app</span></Link>
          <button className="tm-nav__menu" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}><i /><i /></button>
        </div>
      </motion.header>
      <AnimatePresence>
        {open && (
          <motion.div className="tm-sheet" data-dark
            initial={{ clipPath: 'circle(0% at 92% 4%)' }}
            animate={{ clipPath: 'circle(150% at 92% 4%)' }}
            exit={{ clipPath: 'circle(0% at 92% 4%)' }}
            transition={{ duration: 0.55, ease: [0.65, 0, 0.35, 1] }}>
            <button className="tm-sheet__close" onClick={() => setOpen(false)}>Close</button>
            {LINKS.map(([label, href], i) => (
              <motion.a key={href} href={href} onClick={() => setOpen(false)}
                initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 + i * 0.06 }}>
                {label}
              </motion.a>
            ))}
            <Link className="tm-btn tm-btn--light" to="/app" onClick={() => setOpen(false)}><span>Open the app</span></Link>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
