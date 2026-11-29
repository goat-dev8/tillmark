import { useQuery } from '@tanstack/react-query';
import { fetchBlockNumber, fetchChainId, fetchSnapshot, type Stats } from './chain';

export function useStats() {
  return useQuery({
    queryKey: ['tillmark-stats'],
    queryFn: async (): Promise<{ data: Stats; source: 'live' | 'snapshot' }> => {
      const snap = await fetchSnapshot();
      // Live upgrade path: when Agent 2's server is configured (VITE_API_BASE),
      // its /stats replaces the snapshot. Until then the snapshot stands,
      // honestly labelled — never 0, never a spinner. The fetch is gated so
      // an unconfigured backend never produces a failed request.
      const base = import.meta.env.VITE_API_BASE as string | undefined;
      if (base) {
        try {
          const res = await fetch(`${base}/stats`);
          if (res.ok) {
            const live = (await res.json()) as Stats;
            return { data: live, source: 'live' };
          }
        } catch { /* keep snapshot */ }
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
