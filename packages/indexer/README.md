# tillmark paid-event indexer

Polls `eth_getLogs` for `Paid` events from the `TillmarkCheckout` contract
and serves the paid-invoice list. **The "Paid" count on the frontend comes
from this chain read — never a typed number.**

Testnet only: QoreChain Diana, EVM chain id 9800.
**Testnet QOR is not money.**

## Run locally

```sh
npm install
npm run build --workspace=@tillmark/shared
npm run build --workspace=@tillmark/indexer
CHECKOUT_ADDRESS=0x<contract> PORT=4100 npm start --workspace=@tillmark/indexer
```

Without `CHECKOUT_ADDRESS` the service still runs and reports
`waitingForContract: true` on `/health` — it cannot index what does not
exist yet.

## Endpoints

| Method | Path | What it does |
|---|---|---|
| `GET` | `/health` | `{ ok, checkoutAddress, lastScannedBlock, paidCount, lastScanAt, lastError, waitingForContract }` |
| `GET` | `/api/paid` | All paid invoices, oldest first: `[{ invoiceHash, merchant, payer, amount, txHash, blockNumber, logIndex }]` |
| `GET` | `/api/paid/<invoiceHash>` | One record, or 404 when no `Paid` event exists for that hash |

## How it polls

- `eth_getLogs` with `address` = the checkout contract and `topics` =
  `[keccak256("Paid(bytes32,address,address,uint256)")]`, in **5000-block
  ranges** (the range the plan's research found reliable).
- State (`lastScannedBlock` + the paid map) persists to
  `TILLMARK_DATA_DIR/indexer-state.json`, so a restart resumes where it left
  off instead of re-scanning from genesis.
- First start with no `START_BLOCK` begins at the current head; set
  `START_BLOCK` to the contract's deployment block to index history.
- Everything is EVM-only: `eth_getLogs` misses cross-VM calls, so the
  checkout contract keeps all state on the EVM lane.

## Env

- `PORT` (default 4100), `CHECKOUT_ADDRESS` (`0x…`, required to index)
- `START_BLOCK` (default: current head at first start)
- `EVM_RPC_URL` (default `https://evm-testnet.qore.host`)
- `POLL_INTERVAL_MS` (default 15000)
- `TILLMARK_DATA_DIR` (default `./data`)

## Tests

```sh
npm test   # 6 tests: synthetic Paid-log decoding, topic0 fixture,
           # live Diana eth_getLogs range + scanToHead (read-only)
```
