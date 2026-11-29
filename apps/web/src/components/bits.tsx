import { animate, motion, useInView, useReducedMotion, useSpring, useMotionValue } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Tag({ kind, title }: { kind: 'LIVE' | 'RECORDED' | 'ILLUSTRATION' | 'SNAPSHOT'; title?: string }) {
  return (
    <span className={`tm-tag tm-tag--${kind.toLowerCase()}`} title={title}>
      {kind === 'LIVE' && <i className="tm-dot" aria-hidden />}
      {kind === 'SNAPSHOT' ? 'Recorded snapshot' : kind[0] + kind.slice(1).toLowerCase()}
    </span>
  );
}

export function Count({ to, className, format = (n: number) => Math.round(n).toLocaleString('en-US') }: {
  to: number; className?: string; format?: (n: number) => string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.6 });
  const still = useReducedMotion();
  const [val, setVal] = useState(still ? to : 0);
  useEffect(() => {
    if (!seen) return;
    if (still) { setVal(to); return; }
    const controls = animate(0, to, { duration: 1.6, ease: [0.16, 1, 0.3, 1], onUpdate: setVal });
    return () => controls.stop();
  }, [seen, to, still]);
  return <span ref={ref} className={className}>{format(val)}</span>;
}

export function Rise({ text, as = 'h2', className, delay = 0 }: {
  text: string; as?: 'h1' | 'h2' | 'h3' | 'p'; className?: string; delay?: number;
}) {
  const still = useReducedMotion();
  const TagEl = motion[as] as typeof motion.h2;
  return (
    <TagEl className={className} initial={still ? 'show' : 'hide'} whileInView="show"
      viewport={{ once: true, amount: 0.4 }} aria-label={text}>
      <span aria-hidden>
        {text.split(' ').map((word, i) => (
          <span key={i} className="tm-rise-mask">
            <motion.span style={{ display: 'inline-block' }} variants={{
              hide: { y: '105%' },
              show: { y: '0%', transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1], delay: delay + i * 0.045 } },
            }}>{word}</motion.span>
          </span>
        ))}
      </span>
    </TagEl>
  );
}

export function Magnetic({ children, strength = 0.28 }: { children: ReactNode; strength?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  const [pos, setPos] = useState({ x: 0, y: 0 });
  return (
    <motion.span ref={ref} className="tm-magnet" animate={pos}
      transition={{ type: 'spring', stiffness: 220, damping: 16, mass: 0.4 }}
      onPointerMove={(e) => {
        if (still || e.pointerType !== 'mouse' || !ref.current) return;
        const r = ref.current.getBoundingClientRect();
        setPos({ x: (e.clientX - r.left - r.width / 2) * strength, y: (e.clientY - r.top - r.height / 2) * strength });
      }}
      onPointerLeave={() => setPos({ x: 0, y: 0 })}>
      {children}
    </motion.span>
  );
}

export function Cursor() {
  const x = useMotionValue(-100), y = useMotionValue(-100);
  const sx = useSpring(x, { stiffness: 500, damping: 40, mass: 0.5 });
  const sy = useSpring(y, { stiffness: 500, damping: 40, mass: 0.5 });
  const [big, setBig] = useState(false);
  const [on, setOn] = useState(false);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    if (!matchMedia('(pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setOn(true);
    const mv = (e: PointerEvent) => {
      x.set(e.clientX); y.set(e.clientY);
      const t = e.target as HTMLElement;
      setBig(!!t.closest('a,button,[data-cursor]'));
      setDark(!!t.closest('[data-dark]'));
    };
    addEventListener('pointermove', mv, { passive: true });
    return () => removeEventListener('pointermove', mv);
  }, [x, y]);
  if (!on) return null;
  return <motion.div className={`tm-cursor ${dark ? 'is-dark' : ''}`} style={{ x: sx, y: sy }}
    animate={{ scale: big ? 1.9 : 1 }} transition={{ type: 'spring', stiffness: 300, damping: 22 }} aria-hidden />;
}

const DRAW = { off: { strokeDashoffset: 1 }, on: { strokeDashoffset: 0 } };
export function SvgCheck({ on }: { on: boolean }) {
  const still = useReducedMotion();
  const v = on || still;
  return (
    <svg viewBox="0 0 40 40" className="tm-check" aria-hidden>
      <circle cx="20" cy="20" r="17" className="tm-check__track" />
      <motion.circle cx="20" cy="20" r="17" className="tm-check__ring" pathLength={1} strokeDasharray="1 1"
        variants={DRAW} initial={still ? 'on' : 'off'} animate={v ? 'on' : 'off'}
        transition={{ duration: 0.7, ease: [0.65, 0, 0.35, 1] }} style={{ rotate: -90, transformOrigin: '50% 50%' }} />
      <motion.path d="M12.5 20.5 18 26l10-11" className="tm-check__tick" pathLength={1} strokeDasharray="1 1"
        variants={DRAW} initial={still ? 'on' : 'off'} animate={v ? 'on' : 'off'}
        transition={{ duration: 0.4, delay: v && !still ? 0.55 : 0 }} />
    </svg>
  );
}
