import { describe, expect, it } from "vitest";
import { encodeAbiParameters, pad, toHex } from "viem";
import { PAID_EVENT_TOPIC0 } from "@tillmark/shared";
import { decodePaidLog, isPaidLog } from "../src/decode.js";
import { fetchPaidInRange, getBlockNumber, scanToHead, type PollerState } from "../src/poller.js";

const RPC = "https://evm-testnet.qore.host";
const DUMMY_CHECKOUT = "0x0000000000000000000000000000000000000001";

describe("Paid log decoding (synthetic log)", () => {
  it("decodes topics + data into a PaidRecord", () => {
    const invoiceHash = "0x" + "11".repeat(32);
    const merchant = "0x2222222222222222222222222222222222222222";
    const payer = "0x3333333333333333333333333333333333333333";
    const log = {
      topics: [
        PAID_EVENT_TOPIC0,
        pad(invoiceHash as `0x${string}`, { size: 32 }),
        pad(merchant as `0x${string}`, { size: 32 }),
        pad(payer as `0x${string}`, { size: 32 }),
      ],
      data: encodeAbiParameters([{ type: "uint256" }], [1500000000000000000n]),
      transactionHash: "0x" + "ab".repeat(32),
      blockNumber: "0xa6ed5f",
      logIndex: "0x0",
    };
    expect(isPaidLog(log as never)).toBe(true);
    const rec = decodePaidLog(log);
    expect(rec.invoiceHash).toBe(invoiceHash);
    expect(rec.merchant).toBe(merchant);
    expect(rec.payer).toBe(payer);
    expect(rec.amount).toBe("1500000000000000000");
    expect(rec.blockNumber).toBe(0xa6ed5f);
  });

  it("rejects a log with a different topic0", () => {
    expect(isPaidLog({ topics: ["0x" + "00".repeat(32)] } as never)).toBe(false);
  });

  it("topic0 is the fixed keccak256 of the Paid event signature", () => {
    expect(PAID_EVENT_TOPIC0).toBe("0x37db9851b6c9a32f8ddcf4734e6526de7c85268ef735f7883ea70dc8a39c9c85");
  });
});

describe("live Diana eth_getLogs (read-only)", () => {
  it("reads the current block number", async () => {
    const head = await getBlockNumber(RPC);
    expect(head).toBeGreaterThan(10_000_000);
  }, 30_000);

  it("fetchPaidInRange over the last 100 blocks returns no Paid events for a dummy address", async () => {
    const head = await getBlockNumber(RPC);
    const records = await fetchPaidInRange({
      rpcUrl: RPC,
      checkoutAddress: DUMMY_CHECKOUT,
      fromBlock: head - 100,
      toBlock: head,
    });
    expect(records).toEqual([]);
  }, 30_000);

  it("scanToHead advances lastScannedBlock across a 5000-block range with no events", async () => {
    const head = await getBlockNumber(RPC);
    const state: PollerState = { lastScannedBlock: head - 5000, paid: {} };
    const found = await scanToHead({ rpcUrl: RPC, checkoutAddress: DUMMY_CHECKOUT, state, headBlock: head });
    expect(found).toBe(0);
    expect(state.lastScannedBlock).toBe(head);
    expect(Object.keys(state.paid)).toHaveLength(0);
  }, 60_000);
});
