import { useQuery } from '@tanstack/react-query';
import { fetchBlockNumber, fetchChainId, fetchSnapshot, type Stats } from './chain';
import { fetchBlockNumberLive, fetchIndexerPaid } from './live';

/** The v1 contract's 4 genuine pays are recorded only (the indexer
 *  watches the v2 contract only); the v2 count comes from the indexer. */
const V1_PAID = 4;
/** The indexer restarts from its start block on a Render restart and
 *  reports paidCount 0 until it re-scans (observed 1 Dec 2026: 0 at
 *  17:31 UTC, caught up to 5 by 17:32 UTC) — so a live count is only
 *  trusted when it is non-zero AND near the chain head. Otherwise the
 *  recorded snapshot (refreshed 1 Dec 2026 to 9 pays) is the honest
 *  source, labelled SNAPSHOT on the landing page. */
const INDEXER_MAX_LAG_BLOCKS = 5_000;

export function useStats() {
  return useQuery({
    queryKey: ['tillmark-stats'],
    queryFn: async (): Promise<{ data: Stats; source: 'live' | 'snapshot' }> => {
      // M6: the invoice server has no /stats route (verified live: both
      // /stats and /api/stats answer 404; it serves /health plus the
      // invoice/merchant routes), so polling it was a 404 every minute.
      const snap = await fetchSnapshot();
      try {
        const [idx, head] = await Promise.all([fetchIndexerPaid(), fetchBlockNumberLive()]);
        if (
          idx &&
          head !== null &&
          idx.paidCount > 0 &&
          head - idx.lastScannedBlock <= INDEXER_MAX_LAG_BLOCKS
        ) {
          const paid = V1_PAID + idx.paidCount;
          return {
            data: {
              paid,
              refusals: snap.refusals,
              invoices: paid,
              capturedAt: snap.capturedAt,
              source: 'live: indexer v2 paid + recorded v1 (4)',
            },
            source: 'live',
          };
        }
      } catch {
        // Fall through to the recorded snapshot below.
      }
      return { data: snap, source: 'snapshot' };
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

export function useChainStatus() {
  return useQuery({
    queryKey: ['tillmark-chain'],
    queryFn: async () => ({ chainId: await fetchChainId(), block: await fetchBlockNumber() }),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: 1,
  });
}
