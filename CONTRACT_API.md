# Tillmark — contract API (for the signer + frontend integrators)

Testnet only: **qorechain-diana, EVM chain id 9800**. Testnet QOR is not money.

## Deployed contract

- Address: `0x404d346148ca754257F6c24e673afA4bd32617B9`
- Deploy tx: `0xd90c7c7ff79bba42c1d3b7c2e1fc45667a93216497c709e05e0f33a384f34dc9`
  (block 10940770, `eth_getCode` 7516 bytes)
- Deployer / payer for live tests: `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`
- Test merchant (PoP-proven): `0x205efa6971F1FcB6403a65EdC1f6CAFB9BCb826f`
  (`qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q`) — rotated 29 Nov 2026;
  the previous test merchant (`0x074aF037…`) was retired when its key file
  was found in the shared workspace. Its key lives only in
  `~/workspace/user/files/env.txt` as `TILLMARK_MERCHANT_MNEMONIC`.
- Explorer: https://explore.qore.network
- Full deploy + live-test record: `docs/DEPLOY.md`; probes: `probes/PROBES.md`

## ABI summary

```solidity
function pay(bytes invoice, bytes signature) external payable;
function paid(bytes32 invoiceHash) external view returns (bool);
event Paid(bytes32 indexed invoiceHash, address indexed merchant, address indexed payer, uint256 amount);
```

- `pay` reverts with a plain reason string (no custom errors): `bad
  signature length`, `malformed invoice`, `bad invoice version`,
  `bad denom`, `wrong chain`, `wrong contract`, `invoice expired`,
  `invoice already paid`, `value must equal invoice amount`,
  `merchant has no registered PQ key`, `merchant key is not ML-DSA-87`,
  `merchant key length is not 2592`,
  `merchant key has no proof of possession`,
  `pqcKeyStatus precompile not active`, `pqcVerify precompile not active`,
  `invoice signature does not match`, `transfer to payee failed`,
  `reentrancy`.
- `invoiceHash` = `keccak256` of the canonical message bytes (see below).

## Invoice body (what `pay` receives as `invoice`)

Canonical JSON, **fixed key order**, UTF-8, no whitespace:

```json
{"version":"tillmark-invoice-v1","chainId":9800,"contract":"0x404d346148ca754257f6c24e673afa4bd32617b9","merchant":"0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f","payee":"0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f","amount":"10000000000000000","denom":"uqor","orderId":"coffee-001","orderIdHash":"0x7c3e81d32e2aedb946f95e2964110d928def636a69e654d056fa97b59430a2ec","expiryBlock":10941817,"nonce":"1"}
```

- `contract` / `merchant` / `payee`: lowercase `0x` hex (40 chars).
- `amount`: decimal string of **wei** (uint256, 18 decimals on the EVM lane).
  1 QOR = 1,000,000 uqor = 10^18 wei, so 1 uqor = 10^12 wei — convert in
  exactly one place (`packages/shared/src/units.ts`), never inline.
- `denom`: `"uqor"`. `orderIdHash`: `keccak256(utf8(orderId))`, lowercase
  `0x` hex. `expiryBlock`: block number (decimal JSON number); the invoice
  is valid while `block.number < expiryBlock`. `nonce`: decimal string,
  unique per merchant (single-use is enforced via `paid[invoiceHash]`).

## Invoice message (what the merchant signs)

Exact byte format — the contract rebuilds this from the parsed body and
passes the raw bytes to `pqcVerify(pubkey, signature, message)`:

```
tillmark-invoice-v1|qorechain-diana|9800|<contract>|<merchant>|<payee>|<amount>|uqor|<orderIdHash>|<expiryBlock>|<nonce>
```

All addresses lowercase hex; amount / expiryBlock / nonce decimal.
Do NOT hash the message before signing — the precompile verifies the raw
message bytes. The shared library (`packages/shared/src/message.ts`,
`buildInvoiceMessage` / `invoiceMessageBytes`) is the single source of
truth for this format; the contract's rebuild is byte-identical to it
(proven by the live pays: a real merchant signature verified on chain).

## How the signer (Agent 2) calls `pay()`

1. Build the body with the shared lib (`encodeInvoiceBody`), build the
   message with `invoiceMessageBytes`.
2. Sign the **message bytes** with the merchant's ML-DSA-87 secret
   (`@qorechain/pqc` 0.2.3, `mldsa87.sign`). Signature must be exactly
   4627 bytes; public key 2592 bytes, algorithm id 1, PoP-proven on chain.
3. Send `pay(invoiceBytes, signature)` with `value == amount` (wei).
   The test merchant key lives ONLY in `~/workspace/user/files/env.txt` as
   `TILLMARK_MERCHANT_MNEMONIC` (testnet only, never in a repo file).
4. Gas: call `eth_estimateGas` first, then send with **estimate + 10%
   headroom (≈650,000 gas)**. Measured: estimate 590,512–590,800,
   receipt gasUsed 585,511–585,799. **Do NOT use a 500k limit** — the call
   runs out of gas before reaching the revert reason (observed live).
   Diana receipt `gasUsed` is floored at 50% of the gas limit, so keep
   the limit tight.
5. Confirm `paid(invoiceHash)` is true and read the `Paid` event for the
   receipt. A second call with the same invoice reverts
   (`invoice already paid`).

## How the frontend (Agent 3) calls `pay()`

1. The QR carries the invoice body + digest + short URL — never the
   4627-byte signature (it does not fit in a QR; see `probes/PROBES.md`
   P0.5). Fetch body + signature from the URL, recompute the message
   locally, and show merchant / payee / amount from the body before paying.
2. Read `pqcKeyStatus(merchant)` (`0x…0a02`) and show the merchant
   identity; refuse to pay unless `registered && algorithmId == 1 &&
   possessionProven && pubkey.length == 2592`.
3. **Payer window (important, corrected finding):** on current Diana
   EVERY EVM sender needs a registered PQ key **and** an open EVM window
   covering the checkout contract — an account with no PQ key cannot send
   an EVM transaction at all (P0.4). Before paying, check
   `GET /qorechain/pqc/v1/evm_window/<payer qor1>`; if `live` is false,
   guide the payer to register a key and open a window
   (`MsgOpenEVMWindow`, Cosmos lane, hybrid-signed) with this contract in
   `allowed_targets`. Window limits: max 16 targets, max 17,280 blocks.
   Without a window the send fails at broadcast with
   `no open EVM authorisation window` and no tx hash is produced.
4. Send `pay()` as above (value = amount, gas ≈650k). On revert, surface
   the revert reason — a swapped payee/amount reverts with
   `invoice signature does not match`.
5. Read receipts from the `Paid` event via `eth_getLogs` (EVM-only; the
   contract keeps all state on the EVM lane).

## Live evidence (Diana)

- Genuine pay #1: `0x7d8a79afc9fc7e89a59af5709efd7cfafea6aa97321eb31104c67cb36088b239`
  (block 10940837, status 1, `Paid` emitted, merchant +0.01 QOR).
- Genuine pay #2: `0x99b1b7bae13c1ba433f52c05c74f321f8aa399193e2e3393b7383aa55ae15aa1`
  (block 10940869, status 1).
- Swapped-payee revert: `0x3ccc3ba8f19428b944bd7ef8e728ec730055a5a5b3597f766228a4a78f39c376`
  (status 0, reason `invoice signature does not match`).
- Replay revert: `0x780ce4c96753f4353c9d9f557f95eb67ab4b7767358bb659fc89109129bd9f62`
  (status 0, reason `invoice already paid`).
- Expired revert: `0x25212df77fdb4990221ed01e26ef32aea3cb4388694dbcd6ebe03fb065bf5d7d`
  (status 0, reason `invoice expired`).
