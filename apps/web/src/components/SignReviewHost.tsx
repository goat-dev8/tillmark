import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createContext, useContext } from 'react';

export type ReviewRequest = { title: string; rows: [string, string][]; raw: string; confirmLabel?: string };
type Host = { requestReview: (req: ReviewRequest) => Promise<boolean> };
const Ctx = createContext<Host>({ requestReview: async () => false });
export const useReview = () => useContext(Ctx);

/** Single global promise-based confirm sheet. Every pay goes through it. */
export function SignReviewHost({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<(ReviewRequest & { resolve: (v: boolean) => void }) | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const requestReview = useCallback((r: ReviewRequest) => new Promise<boolean>((resolve) => setReq({ ...r, resolve })), []);
  const close = (v: boolean) => { req?.resolve(v); setReq(null); };
  useEffect(() => {
    if (!req) return;
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req]);
  return (
    <Ctx.Provider value={{ requestReview }}>
      {children}
      {req && (
        <div className="tm-scrim" onClick={() => close(false)}>
          <div className="tm-sheet-card" role="dialog" aria-modal="true" aria-label={req.title} onClick={(e) => e.stopPropagation()}>
            <h2>{req.title}</h2>
            <dl className="tm-kv">
              {req.rows.map(([k, v]) => (
                <div key={k}><dt>{k}</dt><dd className="tm-mono">{v}</dd></div>
              ))}
            </dl>
            <details>
              <summary>Raw payload</summary>
              <pre className="tm-mono tm-raw">{req.raw}</pre>
              <button className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => void navigator.clipboard?.writeText(req.raw)}>Copy raw payload</button>
            </details>
            <div className="tm-sheet-card__actions">
              <button className="tm-btn tm-btn--ghost" onClick={() => close(false)}>Cancel</button>
              <button ref={confirmRef} className="tm-btn tm-btn--primary" data-testid="confirm-approve" onClick={() => close(true)}>
                <span>{req.confirmLabel ?? 'Confirm and pay'}</span>
              </button>
            </div>
            <p className="tm-sheet-card__note">Testnet only. Testnet QOR is not money.</p>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
