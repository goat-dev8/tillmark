# @tillmark/shared — canonical invoice library

The ONE place the Tillmark invoice format lives. The CLI signs exactly these
bytes, the server serves them, the frontend recomputes them, and the
`TillmarkCheckout` contract rebuilds them and passes them raw to `pqcVerify`.

Testnet only: QoreChain Diana, EVM chain id 9800.
**Testnet QOR is not money.**

## Canonical message format

```
"tillmark-invoice-v1|qorechain-diana|" + chainId + "|" +
contract(lowercase) + "|" + merchant(lowercase) + "|" + payee(lowercase) + "|" +
amount + "|" + denom + "|" + orderIdHash + "|" + expiryBlock + "|" + nonce
```

- `chainId`: EVM chain id, decimal (9800 on Diana).
- `contract` / `merchant` / `payee`: lowercase `0x` hex EVM addresses.
- `amount`: decimal string of wei (uint256, 18 decimals on the EVM lane).
- `denom`: native denom, `"uqor"`.
- `orderIdHash`: `keccak256(utf8(orderId))`, lowercase `0x` hex.
- `expiryBlock`: block number (decimal). `BLOCKHASH` returns 0 on Diana, so
  expiry is a block number, never a block hash.
- `nonce`: decimal string; unique per merchant (the contract enforces single
  use via `paid[invoiceHash]`).

`invoiceDigest` = `keccak256(message bytes)`; it is the invoice id and the
`invoiceHash` the contract emits in the `Paid` event.

## What is in here

- `message.ts` — `buildInvoiceMessage`, `orderIdHash`, `invoiceDigest`.
- `schemas.ts` — zod schemas: lowercase addresses, 2592-byte pubkey,
  4627-byte signature, expiry check against a live block number.
- `units.ts` — **the one** uqor (6 decimals) ↔ wei (18 decimals) conversion:
  `uqorToWei`, `weiToUqor`, `formatQorFromWei`, `qorToUqor`.
- `qr.ts` — QR payload: body + digest + short URL. Never the raw signature
  (4,627 bytes does not fit in one QR; QR v40/L holds ~2,953 bytes).
- `encode.ts` — canonical JSON invoice-body bytes + `pay(bytes,bytes)`
  calldata builder. Confirmed byte-identical to the parsing in
  `contracts/TillmarkCheckout.sol` (same fixed key order, same message rebuild).
- `constants.ts` — chain ids, endpoints, precompile addresses, key/signature
  sizes, the 5000-block log range.

## Tests

```sh
npm test   # 31 tests: fixed message/digest fixtures, schema rejections
           # (uppercase addresses, wrong sizes, expired), units conversion,
           # QR payload size + no-signature, pay calldata selector
```
