import { useQuery } from '@tanstack/react-query';
import { apiBase, fetchBlockNumber, fetchChainId, fetchSnapshot, type Stats } from './chain';

export function useStats() {
  return useQuery({
    queryKey: ['tillmark-stats'],
    queryFn: async (): Promise<{ data: Stats; source: 'live' | 'snapshot' }> => {
      const snap = await fetchSnapshot();
      // Live upgrade path: the invoice server's /stats (apiBase() — D9:
      // the production server by default) replaces the snapshot when it
      // answers. Until then the snapshot stands, honestly labelled —
      // never 0, never a spinner.
      const base = apiBase();
      try {
        const res = await fetch(`${base}/stats`);
        if (res.ok) {
          const live = (await res.json()) as Stats;
          return { data: live, source: 'live' };
        }
      } catch { /* keep snapshot */ }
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
