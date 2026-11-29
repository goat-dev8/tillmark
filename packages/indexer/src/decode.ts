/**
 * Decoding of Paid events from eth_getLogs results.
 * Paid(bytes32 invoiceHash, address merchant, address payer, uint256 amount)
 * — invoiceHash, merchant, payer are indexed topics; amount is in data.
 */
import { decodeAbiParameters, hexToBigInt, type Log } from "viem";
import { PAID_EVENT_TOPIC0 } from "@tillmark/shared";

export interface PaidRecord {
  invoiceHash: string;
  merchant: string;
  payer: string;
  amount: string; // decimal wei
  txHash: string;
  blockNumber: number;
  logIndex: number;
}

export function isPaidLog(log: Log): boolean {
  return log.topics[0]?.toLowerCase() === PAID_EVENT_TOPIC0.toLowerCase();
}

/** Decode one raw log into a PaidRecord. Throws on malformed logs. */
export function decodePaidLog(log: {
  topics: (string | null)[];
  data: string;
  transactionHash: string;
  blockNumber: string | number;
  logIndex: string | number;
}): PaidRecord {
  const [invoiceHash, merchant, payer] = log.topics.slice(1, 4) as string[];
  if (!invoiceHash || !merchant || !payer) {
    throw new Error("Paid log is missing indexed topics");
  }
  const [amount] = decodeAbiParameters([{ type: "uint256", name: "amount" }], log.data as `0x${string}`);
  const toAddress = (topic: string) => `0x${topic.slice(-40)}`.toLowerCase();
  return {
    invoiceHash: invoiceHash.toLowerCase(),
    merchant: toAddress(merchant),
    payer: toAddress(payer),
    amount: amount.toString(),
    txHash: log.transactionHash.toLowerCase(),
    blockNumber:
      typeof log.blockNumber === "number" ? log.blockNumber : Number(hexToBigInt(log.blockNumber as `0x${string}`)),
    logIndex: typeof log.logIndex === "number" ? log.logIndex : Number(hexToBigInt(log.logIndex as `0x${string}`)),
  };
}
