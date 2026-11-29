import { describe, expect, it } from 'vitest';
import { DASH_TABS, tabForHash } from '../dashTabs';

describe('dashboard tabs', () => {
  it('has at most 5 tabs', () => {
    expect(DASH_TABS.length).toBeGreaterThanOrEqual(2);
    expect(DASH_TABS.length).toBeLessThanOrEqual(5);
    expect(DASH_TABS.map((t) => t.id)).toEqual(['overview', 'create', 'proof']);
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
