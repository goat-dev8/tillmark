import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DASH_TABS, tabForHash } from '../dashTabs';

describe('dashboard tabs', () => {
  it('has at most 5 tabs', () => {
    expect(DASH_TABS.length).toBeGreaterThanOrEqual(2);
    expect(DASH_TABS.length).toBeLessThanOrEqual(5);
    expect(DASH_TABS.map((t) => t.id)).toEqual(['overview', 'create', 'proof']);
  });

  it('one label per tab, rendered in a single span (30 Nov 2026)', () => {
    // The old full+short span pair doubled every tab's textContent
    // ("OverviewOverview", "Create invoiceCreate", "ProofProof").
    for (const t of DASH_TABS) {
      expect(t).not.toHaveProperty('shortLabel');
      expect(t.label.length).toBeGreaterThan(0);
    }
    expect(new Set(DASH_TABS.map((t) => t.label)).size).toBe(DASH_TABS.length);
    const dashboard = readFileSync(join(__dirname, '../../pages/Dashboard.tsx'), 'utf8');
    expect(dashboard).not.toContain('__short');
    expect(dashboard).not.toContain('__full');
    expect(dashboard).not.toContain('shortLabel');
  });

  it('switching tabs never scrolls the page (30 Nov 2026)', () => {
    // The old selectTab scrolled to the tab bar on every switch; with
    // Chrome scroll anchoring that yanked scrollY 160–202px per switch
    // (408→248→408 desktop, 1211→1009→1211 mobile) — the reload feel.
    // The switch is now setState + pushState only, and the page turns
    // scroll anchoring off while mounted.
    const dashboard = readFileSync(join(__dirname, '../../pages/Dashboard.tsx'), 'utf8');
    expect(dashboard).not.toContain('window.scrollTo');
    expect(dashboard).toContain("overflowAnchor = 'none'");
  });

  it('canonical hashes resolve to their tab', () => {
    expect(tabForHash('#overview')).toBe('overview');
    expect(tabForHash('#create')).toBe('create');
    expect(tabForHash('#proof')).toBe('proof');
    expect(tabForHash('create')).toBe('create');
  });

  it('legacy section anchors map to the tab that now holds them', () => {
    expect(tabForHash('#wallet-section')).toBe('overview');
    expect(tabForHash('#create-invoice')).toBe('create');
    expect(tabForHash('#demo-panel')).toBe('create');
    expect(tabForHash('#proof-band')).toBe('proof');
  });

  it('unknown or empty hashes fall back to Overview', () => {
    expect(tabForHash('')).toBe('overview');
    expect(tabForHash('#')).toBe('overview');
    expect(tabForHash('#nonsense')).toBe('overview');
  });
});
