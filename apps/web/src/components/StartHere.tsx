import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SvgCheck } from './bits';

export type StartState = { created: boolean; paid: boolean; triedDemo: boolean };

export function StartHere({ state }: { state: StartState }) {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('tm-starthere') === 'done');
  useEffect(() => { if (dismissed) localStorage.setItem('tm-starthere', 'done'); }, [dismissed]);
  const steps = [
    { done: state.created, title: 'Create your first invoice', text: 'Fill in the merchant form on the Create invoice tab. No secret leaves your device.', cta: null as { to: string; label: string } | null },
    { done: state.triedDemo, title: 'Try the DEMO swap', text: 'Open the demo invoice and press the DEMO malware button.', cta: { to: '/pay/demo', label: 'Open demo invoice' } },
    { done: state.paid, title: 'Verify a receipt', text: 'Open /check and read a Paid receipt back from the chain.', cta: { to: '/check', label: 'Open the verifier' } },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  if (dismissed || doneCount === 3) return null;
  return (
    <section className="tm-start" aria-label="Start here" data-testid="start-here">
      <div className="tm-start__head">
        <h2>Start here — three steps</h2>
        <button onClick={() => setDismissed(true)} aria-label="Dismiss start here">Dismiss</button>
      </div>
      <div className="tm-start__bar" role="progressbar" aria-valuenow={doneCount} aria-valuemin={0} aria-valuemax={3} aria-label="Steps done">
        <span style={{ width: `${(doneCount / 3) * 100}%` }} />
      </div>
      <ol>
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'is-done' : i === doneCount ? 'is-next' : ''}>
            <SvgCheck on={s.done} />
            <div>
              <p><strong>{i + 1}. {s.title}</strong></p>
              <p>{s.text}</p>
              {s.cta && !s.done && <Link className="tm-btn tm-btn--sm tm-btn--primary" to={s.cta.to}><span>{s.cta.label}</span></Link>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
