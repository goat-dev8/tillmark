/**
 * Poller: fetches Paid events from the checkout contract in 5000-block
 * ranges (eth_getLogs range guidance from the plan) and persists them.
 * Everything is EVM-only: eth_getLogs misses cross-VM calls, so the
 * checkout contract must keep all state on the EVM lane.
 */
import { hexToBigInt, toHex } from "viem";
import { EVM_RPC_URL, LOG_QUERY_BLOCK_RANGE, PAID_EVENT_TOPIC0 } from "@tillmark/shared";
import { decodePaidLog, isPaidLog, type PaidRecord } from "./decode.js";

export interface PollerState {
  lastScannedBlock: number;
  paid: Record<string, PaidRecord>;
}

async function rpcCall(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`EVM RPC ${method} failed: HTTP ${res.status}`);
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(`EVM RPC ${method} failed: ${json.error.message}`);
  return json.result;
}

export async function getBlockNumber(rpcUrl: string): Promise<number> {
  const hex = (await rpcCall(rpcUrl, "eth_blockNumber", [])) as string;
  return Number(hexToBigInt(hex as `0x${string}`));
}

/** One eth_getLogs call over a bounded range. Returns decoded Paid records. */
export async function fetchPaidInRange(args: {
  rpcUrl: string;
  checkoutAddress: string;
  fromBlock: number;
  toBlock: number;
}): Promise<PaidRecord[]> {
  const result = (await rpcCall(args.rpcUrl, "eth_getLogs", [
    {
      address: args.checkoutAddress,
      fromBlock: toHex(BigInt(args.fromBlock)),
      toBlock: toHex(BigInt(args.toBlock)),
      topics: [PAID_EVENT_TOPIC0],
    },
  ])) as Array<{
    topics: (string | null)[];
    data: string;
    transactionHash: string;
    blockNumber: string;
    logIndex: string;
  }>;
  const records: PaidRecord[] = [];
  for (const log of result ?? []) {
    if (!isPaidLog(log as never)) continue;
    records.push(decodePaidLog(log));
  }
  return records;
}

/**
 * Scan forward from `state.lastScannedBlock` to `headBlock` in
 * LOG_QUERY_BLOCK_RANGE-sized chunks, merging new Paid records.
 * Returns the number of new records found.
 */
export async function scanToHead(args: {
  rpcUrl: string;
  checkoutAddress: string;
  state: PollerState;
  headBlock: number;
}): Promise<number> {
  let found = 0;
  let from = args.state.lastScannedBlock + 1;
  while (from <= args.headBlock) {
    const to = Math.min(from + LOG_QUERY_BLOCK_RANGE - 1, args.headBlock);
    const records = await fetchPaidInRange({
      rpcUrl: args.rpcUrl,
      checkoutAddress: args.checkoutAddress,
      fromBlock: from,
      toBlock: to,
    });
    for (const r of records) {
      if (!args.state.paid[r.invoiceHash]) found++;
      args.state.paid[r.invoiceHash] = r;
    }
    args.state.lastScannedBlock = to;
    from = to + 1;
  }
  return found;
}

export const DEFAULT_RPC_URL = EVM_RPC_URL;
