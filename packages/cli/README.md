# tillmark — merchant signer CLI

The merchant signer. Builds the canonical Tillmark invoice message and signs
it **locally** with the merchant's ML-DSA-87 secret key.

**The web app never holds a merchant secret — this CLI is the signing path.**
The secret key lives in one file on the merchant's own machine (mode `0600`)
and never appears in stdout, logs, or any file this CLI writes.

Testnet only: QoreChain Diana, EVM chain id 9800.
**Testnet QOR is not money.**

## Install

```sh
npm install
npm run build
# then either:
npx tsx src/index.ts <command> …
# or link the binary:
npm link   # provides `tillmark` on your PATH
```

## Commands

### `tillmark keygen --out <file> [--force]`

Generate a fresh ML-DSA-87 keypair. The file is written mode `0600` and
looks like:

```json
{ "version": 1, "algorithm": "ml-dsa-87",
  "publicKey": "0x…(2592 bytes)…",
  "secretKey": "0x…(4896 bytes)…" }
```

Only the public key is printed. The file is refused if it already exists
(unless `--force`), if its permissions are looser than `0600`, if the public
key is degenerate, or if the secret does not match the public key.

### `tillmark status <0x-address> [--json]`

Reads the merchant's on-chain PQ key status three ways and reports whether
the account is ready to receive signed invoices:

- `pqcKeyStatus` via `eth_call` to the `0x…0a02` precompile
  (registered, algorithmId, pubkey, possessionProven);
- REST `GET /qorechain/pqc/v1/account/<qor1…>` (possession_proven, key type);
- REST `GET /qorechain/pqc/v1/evm_window/<qor1…>` (open EVM window);
- plus authz grants and the current block.

Ready means: registered **and** `possessionProven=true` on chain and via REST.
A key registered without proof of possession is rejected by the checkout
contract.

### `tillmark sign-invoice …`

```sh
tillmark sign-invoice \
  --merchant-key ./merchant.key.json \
  --contract 0x<checkout contract> \
  --merchant 0x<merchant EVM address> \
  --payee 0x<payout address> \
  --amount-qor 1.5 \
  --order-id ORDER-2026-001 \
  --expiry-in-blocks 7200 \
  [--nonce 42] [--denom uqor] \
  [--server http://localhost:3000] [--out ./invoice.json] \
  [--no-registration-check]
```

Amount is one of `--amount <wei>`, `--amount-uqor <n>`, `--amount-qor <n>`
(the uqor/wei conversion lives in exactly one function in `@tillmark/shared`).
Expiry is one of `--expiry-block <n>` or `--expiry-in-blocks <n>` (block
numbers — `BLOCKHASH` returns 0 on Diana, so expiry is never a block hash).
`--nonce` defaults to a random 64-bit decimal; the CLI keeps a local ledger
(`~/.tillmark/nonces.json`, overridable with `TILLMARK_NONCE_LEDGER`) and
refuses to sign the same `(merchant, nonce)` twice.

Before signing it checks, via REST, that the key file's public key is the key
registered for the merchant — a mismatch refuses to sign. If the network
cannot be reached the check warns and signing proceeds (offline signing must
still work); pass `--no-registration-check` to skip it entirely.

Output (JSON on stdout) is the invoice envelope plus the short URL and the
QR payload:

```json
{
  "id": "34670b5d0142ccc4",
  "body": { "version": "tillmark-invoice-v1", "chainId": 9800,
    "contract": "0x…", "merchant": "0x…", "payee": "0x…",
    "amount": "1500000000000000000", "denom": "uqor",
    "orderId": "ORDER-2026-001",
    "orderIdHash": "0x…", "expiryBlock": 11007200, "nonce": "42" },
  "signature": "0x…(4627 bytes)…",
  "message": "tillmark-invoice-v1|qorechain-diana|9800|0x…|…|42",
  "digest": "0x…",
  "url": "http://localhost:3000/i/34670b5d0142ccc4",
  "qr": "{\"v\":1,\"id\":\"34670b5d0142ccc4\",\"url\":\"…\",\"digest\":\"0x…\",\"body\":{…}}"
}
```

The QR payload carries the body + digest + short URL — **never the raw
signature** (4,627 bytes does not fit in one QR; QR v40/L holds ~2,953 bytes).
The payer's checkout fetches the signature from the URL.

With `--server <url>` the invoice is also POSTed to the invoice server, which
returns the short id and URL.

### `tillmark verify-invoice --invoice <envelope.json> [--pubkey <0x…> | --merchant <0x…>]`

Rebuilds the canonical message from the body, checks the envelope's stored
message matches, and verifies the ML-DSA-87 signature — against an explicit
public key, or against the key the chain reports for `--merchant`
(`pqcKeyStatus` via `eth_call`). Prints `{ valid, digest, … }` and exits
non-zero when the signature is invalid.

## Worked example (testnet, end to end)

```sh
# 1. Merchant key (once). Keep merchant.key.json private, mode 0600.
tillmark keygen --out ./merchant.key.json
# {"keyFile":"./merchant.key.json","algorithm":"ml-dsa-87",
#  "publicKey":"0x2db2…","note":"Secret key saved to the key file (mode 0600) and never printed."}

# 2. Register that key on chain with proof of possession (native lane,
#    V2 registration + PoP — see the repo docs for the registration flow),
#    then check readiness:
tillmark status 0x2222222222222222222222222222222222222222
#   on-chain pqcKeyStatus: registered=true algorithmId=1 possessionProven=true …
#   ready to receive signed invoices: YES (registered + PoP proven)

# 3. Sign an invoice for a 1.5 QOR coffee, order ORDER-2026-001,
#    expiring in ~7200 blocks, served by the local invoice server:
tillmark sign-invoice \
  --merchant-key ./merchant.key.json \
  --contract 0x1111111111111111111111111111111111111111 \
  --merchant 0x2222222222222222222222222222222222222222 \
  --payee 0x3333333333333333333333333333333333333333 \
  --amount-qor 1.5 --order-id ORDER-2026-001 \
  --expiry-in-blocks 7200 \
  --server http://localhost:3000 \
  --out ./invoice.json

# 4. Anyone can verify the invoice without the secret:
tillmark verify-invoice --invoice ./invoice.json \
  --merchant 0x2222222222222222222222222222222222222222
# {"valid":true,"digest":"0x…","merchant":"0x2222…","payee":"0x3333…",
#  "amountWei":"1500000000000000000","expiryBlock":11007200,"nonce":"…"}
```

## Safety rules enforced by the CLI

- No `--mnemonic` flag exists. A key file containing a mnemonic/seed field is
  refused.
- Key files must be mode `0600`; looser permissions are refused.
- Degenerate public keys (all-zero t1 part — forgeable) are refused.
- A secret that does not match its public key is refused.
- A `(merchant, nonce)` pair already signed by this CLI is refused.
- A key file whose public key is not the merchant's registered key is
  refused (unless `--no-registration-check`).
- The secret is never printed. The only place it exists is the `0600` key file.

## Tests

```sh
npm test   # 7 tests: key files, real ML-DSA-87 sign/verify round-trip,
           # spawned CLI end-to-end, live Diana status read (read-only)
```
