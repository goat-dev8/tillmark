/**
 * Minimal EVM JSON-RPC + REST helpers for the CLI.
 * Uses plain fetch + viem ABI helpers (no wallet, no signing here).
 */
import { bech32 } from "bech32";
import { decodeFunctionResult, encodeFunctionData, hexToBytes } from "viem";
import { EVM_RPC_URL, PQC_KEY_STATUS_ADDRESS, REST_URL } from "@tillmark/shared";

export const KEY_STATUS_ABI = [
  {
    inputs: [{ internalType: "address", name: "account", type: "address" }],
    name: "pqcKeyStatus",
    outputs: [
      { internalType: "bool", name: "registered", type: "bool" },
      { internalType: "uint8", name: "algorithmId", type: "uint8" },
      { internalType: "bytes", name: "pubkey", type: "bytes" },
      { internalType: "bool", name: "possessionProven", type: "bool" },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

export interface KeyStatus {
  registered: boolean;
  algorithmId: number;
  pubkey: string; // 0x hex, "" when unregistered
  possessionProven: boolean;
}

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(EVM_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`EVM RPC ${method} failed: HTTP ${res.status}`);
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(`EVM RPC ${method} failed: ${json.error.message}`);
  return json.result;
}

/** Current EVM block number. */
export async function getBlockNumber(): Promise<number> {
  const hex = (await rpcCall("eth_blockNumber", [])) as string;
  return Number.parseInt(hex, 16);
}

/**
 * Read pqcKeyStatus(address) via eth_call on the 0x…0a02 precompile.
 * Returns null when the precompile returns no data (not active).
 */
export async function readKeyStatusOnChain(address: string): Promise<KeyStatus | null> {
  const data = encodeFunctionData({
    abi: KEY_STATUS_ABI,
    functionName: "pqcKeyStatus",
    args: [address as `0x${string}`],
  });
  const result = (await rpcCall("eth_call", [{ to: PQC_KEY_STATUS_ADDRESS, data }, "latest"])) as string;
  if (!result || result === "0x" || result.length < 10) return null;
  const [registered, algorithmId, pubkey, possessionProven] = decodeFunctionResult({
    abi: KEY_STATUS_ABI,
    functionName: "pqcKeyStatus",
    data: result as `0x${string}`,
  }) as [boolean, number, string, boolean];
  return { registered, algorithmId, pubkey, possessionProven };
}

/** Convert an EVM 0x address to its bech32 qor1… form (20-byte address bytes). */
export function evmAddressToBech32(address: string): string {
  const bytes = hexToBytes(address as `0x${string}`);
  const words = bech32.toWords(bytes);
  return bech32.encode("qor", words);
}

/** GET a Cosmos REST path, returning parsed JSON (or null on 404). */
export async function restGet(path: string): Promise<unknown | null> {
  const res = await fetch(`${REST_URL}${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`REST ${path} failed: HTTP ${res.status}`);
  return res.json();
}
