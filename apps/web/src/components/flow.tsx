import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { explorerTx, shortHash } from '../lib/chain';

/**
 * The visible flow — the merchant's path from invoice to paid receipt,
 * as numbered steps with REAL states. Every state is computed from live
 * page state (wallet connected? invoice created? demo signature
 * verifies on chain? indexer paid count?), never hardcoded: the line
 * fills as the visitor actually progresses, and steps 3–4 are done
 * because the proof is on chain, not because the visitor did anything.
 *
 * Tillmark's flow identity: a receipt tape. The steps are stubs on one
 * perforated receipt roll — a dashed tear line above and below — and
 * the connector between them is a dashed SVG line that fills till-green
 * as steps complete; the current step pulses (live only, never when
 * reduced motion is on). Nothing here is copied from the other
 * projects: no claw, no lattice, just the receipt.
 */

export type FlowStepState = 'done' | 'current' | 'next';

export interface FlowStep {
  id: string;
  title: string;
  sub: string;
  state: FlowStepState;
  href: string;
  /** LIVE when the state was read from the chain/indexer this visit,
   *  RECORDED when it rests on the committed fixture/snapshot. */
  tag?: 'LIVE' | 'RECORDED';
}

export interface FlowInput {
  /** Wallet connected on this visit. */
  connected: boolean;
  /** An invoice was created/saved on this device. */
  created: boolean;
  /** Live Checkout.verify() for the demo invoice; null = verify()
   *  unavailable, so the recorded fixture signature is the proof. */
  demoVerified: boolean | null;
  /** Indexer LIVE v2 paid count; null = indexer down, snapshot is the proof. */
  paidCount: number | null;
  /** Short hash of the latest v2 payment, for the proof step's sub line. */
  latestPaidTx: string | null;
}

/** Pure step computation — unit-tested in lib/__tests__/flow.test.ts. */
export function computeFlowSteps({ connected, created, demoVerified, paidCount, latestPaidTx }: FlowInput): FlowStep[] {
  return [
    {
      id: 'connect',
      title: 'Connect wallet',
      sub: connected ? 'Wallet connected' : 'QoreX or any EVM wallet · Diana 9800',
      state: connected ? 'done' : 'current',
      href: '#wallet-section',
    },
    {
      id: 'create',
      title: 'Create an invoice',
      sub: created ? 'Invoice saved on this device' : 'Fill the form on the Create invoice tab — no secret leaves your device',
      state: created ? 'done' : connected ? 'current' : 'next',
      href: '#create-invoice',
    },
    {
      id: 'sign',
      title: 'Sign & publish',
      sub:
        demoVerified === true
          ? 'Demo signature verifies on chain · pqcVerify'
          : demoVerified === false
            ? 'Demo signature does not verify — see /check'
            : 'Demo invoice signed · 4,627-byte ML-DSA-87 sig · 29 Nov 2026',
      state: demoVerified === false ? (created ? 'current' : 'next') : 'done',
      tag: demoVerified === true ? 'LIVE' : 'RECORDED',
      href: '#demo-panel',
    },
    {
      id: 'proof',
      title: 'Get paid on chain',
      sub:
        paidCount !== null && paidCount > 0
          ? `${paidCount} paid on v2 · latest ${latestPaidTx ?? ''}`
          : paidCount === 0
            ? 'No v2 payment on chain yet'
            : '7 paid · recorded snapshot 29 Nov 2026',
      state: paidCount === 0 ? 'current' : 'done',
      tag: paidCount === null ? 'RECORDED' : 'LIVE',
      href: '#proof-band',
    },
  ];
}

/** Connector segments between steps: segment i (between step i and
 *  step i+1) is filled when the step AFTER it is done. The tail of the
 *  journey (sign, proof) is already proven on chain, so a fresh visitor
 *  sees the right-hand segments filled, not the left — the line never
 *  claims progress the visitor has not made. Pure — unit-tested. */
export function flowSegments(steps: FlowStep[]): boolean[] {
  return steps.slice(0, -1).map((_, i) => steps[i + 1].state === 'done');
}

function CheckMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
      <path d="M4 10.5 8.5 15 16 5.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The receipt-tape connector: a dashed perforation track with solid
 *  till-green fills on the completed segments. Horizontal on desktop,
 *  vertical on phones (two SVGs, one per breakpoint, same segments).
 *  Each fill fades in (framer-motion animates opacity); under reduced
 *  motion it renders at its final state immediately. */
function FlowLine({ steps }: { steps: FlowStep[] }) {
  const still = useReducedMotion();
  const n = steps.length;
  const segs = flowSegments(steps);
  const transition = (i: number) =>
    still ? { duration: 0 } : { duration: 0.6, delay: i * 0.15, ease: [0.16, 1, 0.3, 1] };
  return (
    <>
      <svg className="tm-flowstep__line tm-flowstep__line--h" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden focusable="false">
        <line x1="0" y1="2" x2="100" y2="2" className="tm-flowstep__track" />
        {segs.map((filled, i) => (
          <motion.line key={i} x1={(i / (n - 1)) * 100} y1="2" x2={((i + 1) / (n - 1)) * 100} y2="2" className="tm-flowstep__fill" initial={false} animate={{ opacity: filled ? 1 : 0 }} transition={transition(i)} />
        ))}
      </svg>
      <svg className="tm-flowstep__line tm-flowstep__line--v" viewBox="0 0 4 100" preserveAspectRatio="none" aria-hidden focusable="false">
        <line x1="2" y1="0" x2="2" y2="100" className="tm-flowstep__track" />
        {segs.map((filled, i) => (
          <motion.line key={i} x1="2" y1={(i / (n - 1)) * 100} x2="2" y2={((i + 1) / (n - 1)) * 100} className="tm-flowstep__fill" initial={false} animate={{ opacity: filled ? 1 : 0 }} transition={transition(i)} />
        ))}
      </svg>
    </>
  );
}

export function FlowStepper({ steps, onStepClick }: { steps: FlowStep[]; onStepClick?: (href: string) => void }) {
  const doneCount = steps.filter((s) => s.state === 'done').length;
  const current = steps.find((s) => s.state === 'current');
  return (
    <nav aria-label="Your path from invoice to paid receipt" data-testid="flow-stepper" className="tm-flowstep">
      <p className="tm-flowstep__status" role="status">
        {current
          ? `Step ${steps.indexOf(current) + 1} of ${steps.length} — ${current.title}. ${doneCount} of ${steps.length} done.`
          : `All ${steps.length} steps done — your invoice is created and the payment proof is on chain.`}
      </p>
      <div className="tm-flowstep__tape">
        <FlowLine steps={steps} />
        <ol className="tm-flowstep__steps">
          {steps.map((step, i) => (
            <li key={step.id} className={`tm-flowstep__step ${step.state === 'done' ? 'is-done' : step.state === 'current' ? 'is-current' : 'is-next'}`}>
              <a
                href={step.href}
                aria-current={step.state === 'current' ? 'step' : undefined}
                className="tm-flowstep__link"
                data-testid={`flow-step-${step.id}`}
                onClick={onStepClick ? (e) => { e.preventDefault(); onStepClick(step.href); } : undefined}
              >
                <span
                  className={`tm-flowstep__node ${step.state === 'done' ? 'tm-flowstep__node--done' : step.state === 'current' ? 'tm-flowstep__node--current' : 'tm-flowstep__node--next'}`}
                  aria-hidden
                >
                  {step.state === 'done' ? <CheckMark /> : <span>{i + 1}</span>}
                </span>
                <span className="tm-flowstep__body">
                  <span className="tm-flowstep__title">
                    {step.title}
                    {step.tag ? <span className={`tm-tag ${step.tag === 'LIVE' ? 'tm-tag--live' : 'tm-tag--recorded'}`}>{step.tag === 'LIVE' ? <><i className="tm-dot" aria-hidden />Live</> : 'Recorded'}</span> : null}
                  </span>
                  <span className="tm-flowstep__sub">{step.sub}</span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      </div>
      <p className="tm-flowstep__note">Steps 3–4 are already proven on chain — the demo signature verifies and invoices are paid. Steps 1–2 are yours.</p>
    </nav>
  );
}

/**
 * One proven payment, shown as a copyable chip: short hash links to the
 * explorer, the full hash copies on tap, block and outcome printed next
 * to it. Nothing here is typed in by hand — callers pass hashes read
 * live from the indexer (or, on fallback, verbatim from the recorded
 * snapshot). See lib/live.ts.
 */
export function TxChip({ hash, height, label, outcome, outcomeTone = 'live' }: { hash: string; height?: number; label?: string; outcome: string; outcomeTone?: 'live' | 'recorded' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the hash is still visible and linkable.
    }
  };
  return (
    <div className="tm-txchip" data-testid="tx-chip">
      {label && <span className="tm-txchip__label">{label}</span>}
      <a href={explorerTx(hash)} target="_blank" rel="noreferrer" className="tm-mono tm-txchip__hash" title={hash}>
        {shortHash(hash)}
      </a>
      {typeof height === 'number' && <span className="tm-txchip__meta">block {height.toLocaleString('en-US')}</span>}
      <span className={`tm-tag ${outcomeTone === 'live' ? 'tm-tag--live' : 'tm-tag--recorded'} tm-txchip__outcome`}>{outcome}</span>
      <button type="button" onClick={() => void copy()} className="tm-txchip__copy" data-testid="tx-copy">
        {copied ? 'Copied' : 'Copy hash'}
      </button>
    </div>
  );
}
