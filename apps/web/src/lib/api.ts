import { useQuery } from '@tanstack/react-query';
import { fetchBlockNumber, fetchChainId, fetchSnapshot, type Stats } from './chain';

export function useStats() {
  return useQuery({
    queryKey: ['tillmark-stats'],
    queryFn: async (): Promise<{ data: Stats; source: 'live' | 'snapshot' }> => {
      // M6: the invoice server has no /stats route (verified live: both
      // /stats and /api/stats answer 404; it serves /health plus the
      // invoice/merchant routes), so polling it was a 404 every minute.
      // The recorded snapshot is the honest source of the team-test-run
      // counts — labelled SNAPSHOT on the landing page — until the
      // indexer serves live counts.
      return { data: await fetchSnapshot(), source: 'snapshot' };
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
