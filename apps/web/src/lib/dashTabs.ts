/**
 * /app dashboard tabs. One flow per tab — the dashboard is never one
 * long scrolling page (user rule, 30 Nov 2026). Three tabs, each with
 * its own deep-linkable #anchor:
 *
 *   overview (#overview) — wallet connect + flow stepper + start here
 *   create   (#create)   — invoice form + signed demo panel + your invoices
 *   proof    (#proof)    — dark proof band: live numbers + tx chips
 *
 * The flow stepper's legacy section anchors (#wallet-section,
 * #create-invoice, #demo-panel, #proof-band) map to the tab that now
 * holds that section, so old links keep landing in the right place.
 * Pure — unit-tested in lib/__tests__/dashTabs.test.ts.
 */

export type DashTabId = 'overview' | 'create' | 'proof';

export interface DashTab {
  id: DashTabId;
  /** The one label, rendered in a single span. Two spans (full + short)
   *  doubled the tab's textContent ("OverviewOverview") — one label,
   *  sized down by CSS on phones, is the whole fix. */
  label: string;
}

export const DASH_TABS: DashTab[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'create', label: 'Create invoice' },
  { id: 'proof', label: 'Proof' },
];

/** Resolve a URL hash (with or without the leading #) to a tab.
 *  Unknown or empty hashes fall back to Overview. */
export function tabForHash(hash: string): DashTabId {
  const h = hash.replace(/^#/, '');
  switch (h) {
    case 'create':
    case 'create-invoice':
    case 'demo-panel':
      return 'create';
    case 'proof':
    case 'proof-band':
      return 'proof';
    case 'overview':
    case 'wallet-section':
      return 'overview';
    default:
      return 'overview';
  }
}
