import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Lenis from 'lenis';
import { Cursor } from './components/bits';
import { AppShell } from './components/AppShell';
import { SignReviewHost } from './components/SignReviewHost';
import { Landing } from './pages/Landing';

const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const PayPage = lazy(() => import('./pages/PayPage').then((m) => ({ default: m.PayPage })));
const CheckPage = lazy(() => import('./pages/CheckPage').then((m) => ({ default: m.CheckPage })));
const JudgesPage = lazy(() => import('./pages/JudgesPage').then((m) => ({ default: m.JudgesPage })));

export default function App() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('nolenis')) return;
    const lenis = new Lenis({ lerp: 0.1 });
    let r = 0;
    const raf = (t: number) => { lenis.raf(t); r = requestAnimationFrame(raf); };
    r = requestAnimationFrame(raf);
    return () => { cancelAnimationFrame(r); lenis.destroy(); };
  }, []);

  return (
    <BrowserRouter>
      <SignReviewHost>
        <Cursor />
        <Suspense fallback={<main className="tm-page"><p>Loading…</p></main>}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/about" element={<Navigate to="/" replace />} />
            <Route element={<AppShell />}>
              <Route path="/app" element={<Dashboard />} />
              <Route path="/pay" element={<PayPage />} />
              <Route path="/pay/:id" element={<PayPage />} />
              <Route path="/check" element={<CheckPage />} />
              <Route path="/check/:hash" element={<CheckPage />} />
              <Route path="/judges" element={<JudgesPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </SignReviewHost>
    </BrowserRouter>
  );
}
