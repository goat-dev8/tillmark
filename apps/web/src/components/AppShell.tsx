import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { CONTRACT_DEPLOYED } from '../lib/chain';
import { WalletConnect } from './WalletConnect';

function useBreakpoint(): 'mobile' | 'tablet' | 'desktop' {
  const [bp, setBp] = useState<'mobile' | 'tablet' | 'desktop'>(() =>
    typeof window === 'undefined' ? 'desktop' : window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop');
  useEffect(() => {
    const onResize = () => setBp(window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop');
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, []);
  return bp;
}

const TABS: [string, string][] = [
  ['Merchant', '/app'],
  ['Register', '/merchant'],
  ['Pay', '/pay/demo'],
  ['Verify', '/check'],
  ['Judges', '/judges'],
];

export function AppShell({ children }: { children?: ReactNode }) {
  const bp = useBreakpoint();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('tm-sidebar') === 'collapsed');
  useEffect(() => { localStorage.setItem('tm-sidebar', collapsed ? 'collapsed' : 'open'); }, [collapsed]);
  const content = children ?? <Outlet />;
  return (
    <div className="tm-app" data-testid="app-shell">
      {bp === 'mobile' ? (
        <header className="tm-app__top">
          <Link to="/" className="tm-nav__brand">▦ TILLMARK</Link>
          <span className="tm-nav__net"><i className="tm-dot" />Diana · 9800</span>
          <WalletConnect variant="compact" />
        </header>
      ) : (
        <aside className={`tm-app__side ${collapsed ? 'is-collapsed' : ''}`} aria-label="App navigation">
          <Link to="/" className="tm-nav__brand">▦ {collapsed ? '' : 'TILLMARK'}</Link>
          <nav>
            {TABS.map(([label, href]) => (
              <NavLink key={href} to={href} end={href === '/app'} className={({ isActive }) => (isActive ? 'is-active' : '')} aria-current={loc.pathname === href ? 'page' : undefined}>
                {collapsed ? label[0] : label}
              </NavLink>
            ))}
          </nav>
          <button className="tm-app__collapse" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? '»' : '« Hide'}
          </button>
          <div className="tm-app__status">
            <p>Diana testnet · chain 9800</p>
            <p>{CONTRACT_DEPLOYED ? 'Checkout contract live' : 'Checkout contract: not deployed yet'}</p>
            <p>Testnet QOR is not money.</p>
            <WalletConnect variant="compact" />
          </div>
        </aside>
      )}
      <main className="tm-app__main">{content}</main>
      {bp === 'mobile' && (
        <nav className="tm-app__tabs" aria-label="App sections">
          {TABS.map(([label, href]) => (
            <NavLink key={href} to={href} end={href === '/app'} aria-current={loc.pathname === href ? 'page' : undefined}>{label}</NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
