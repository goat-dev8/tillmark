import { animate, motion, useInView, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type FactChipTone = 'live' | 'recorded' | 'ok' | 'bad' | 'warn' | 'muted';
export type FactRowDef = {
  label: string;
  value: ReactNode;
  chip?: { text: string; tone: FactChipTone } | null;
  testId?: string;
};

/**
 * FactList — the one structured-facts card used by every /app page.
 * Label → value → status chip in a fixed right column. The chip never
 * sits inside a sentence, and the value wraps inside its own column, so
 * no word, dot or badge can strand on a line of its own.
 */
export function FactList({ title, rows }: { title?: string; rows: FactRowDef[] }) {
  return (
    <section className="tm-facts" aria-label={title ?? 'Details'}>
      {title ? <h2 className="tm-facts__title">{title}</h2> : null}
      <dl className="tm-facts__rows">
        {rows.map((r) => (
          <div key={r.label} className="tm-facts__row" data-testid={r.testId}>
            <dt className="tm-facts__label">{r.label}</dt>
            <dd className="tm-facts__value">{r.value}</dd>
            <dd className="tm-facts__chip">
              {r.chip ? (
                <span className={`tm-tag tm-tag--${r.chip.tone}`}>
                  {r.chip.tone === 'live' && <i className="tm-dot" aria-hidden />}
                  {r.chip.text}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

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
  // The real value from the first paint — never a 0 flash while the
  // snapshot loads. Count-up runs only when the value itself changes
  // (live chain updates), from the previous value, not from 0.
  // N-2 (29 Nov 2026): the value MUST track `to` even before the
  // element scrolls into view. Previously this effect returned early
  // while `!seen`, so the ledger sat on its first-paint fallback
  // (3/7/3) until the user scrolled to it — a judge who never scrolled
  // saw stale numbers while the live snapshot (6/14/6) was already
  // loaded. Now an off-screen value snaps to the live value on load,
  // and the count-up only animates a change that arrives while the
  // element is visible.
  const [val, setVal] = useState(to);
  const prev = useRef(to);
  useEffect(() => {
    if (!seen) { setVal(to); prev.current = to; return; }
    if (still || prev.current === to) { setVal(to); prev.current = to; return; }
    const controls = animate(prev.current, to, { duration: 1.2, ease: [0.16, 1, 0.3, 1], onUpdate: setVal });
    prev.current = to;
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

const DRAW = { off: { strokeDashoffset: 1 }, on: { strokeDashoffset: 0 } };

/** Flat Tillmark icons — drawn from the product artefacts (receipt, QR,
 *  stamp seal, chain check). Stroke-only, currentColor, no 3D stock. */
export function TmIcon({ kind }: { kind: 'invoice' | 'scan' | 'shield' | 'receipt' }) {
  const common = { viewBox: '0 0 24 24', className: 'tm-icon', 'aria-hidden': true } as const;
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  if (kind === 'invoice') return (
    <svg {...common}><g {...stroke}><path d="M6 3h9l4 4v14H6z" /><path d="M14.5 3v4.5H19" /><path d="M9 12h6M9 15.5h4" /></g></svg>
  );
  if (kind === 'scan') return (
    <svg {...common}><g {...stroke}><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" /><path d="M4 12h16" /></g></svg>
  );
  if (kind === 'shield') return (
    <svg {...common}><g {...stroke}><path d="M12 3l7 2.6v5.2c0 4.6-3 8.4-7 9.7-4-1.3-7-5.1-7-9.7V5.6z" /><path d="M8.8 11.8l2.3 2.3 4.2-4.6" /></g></svg>
  );
  return (
    <svg {...common}><g {...stroke}><path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4L10 21l-2-1.4L6 21z" /><path d="M9 8h6M9 11.5h6" /><circle cx="16.8" cy="15.5" r="2.6" fill="currentColor" stroke="none" /><path d="M15.8 15.5l.7.7 1.2-1.4" stroke="#FFFDF6" strokeWidth="1.4" /></g></svg>
  );
}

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
