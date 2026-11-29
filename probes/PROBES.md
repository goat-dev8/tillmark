# Tillmark — Phase 0 probes (Diana testnet, chain id 9800)

Date: 29 Nov 2026. All reads against `https://evm-testnet.qore.host` /
`https://api-testnet.qore.host`. Testnet only; testnet QOR is not money.

Tooling: Foundry 1.10.1 (direct tarball download — `foundryup` download failed
twice in this VM, see below), `@qorechain/pqc` 0.2.3, `@qorechain/qoresign`
0.2.0, ethers 6.17.0. EVM RPC answered first try (`eth_chainId` → `0x2648` =
9800); one earlier direct curl to evm-testnet returned 000 — retried, then
worked consistently via cast/ethers/node (no proxy needed).

Active precompiles (read live from
`/cosmos/evm/vm/v1/params`, 29 Nov 2026):
`0x…0901`, `0x…0c01`, `0x…0a01` (pqcVerify), `0x…0a02` (pqcKeyStatus).
Docs gas: pqcVerify 25,000 + 8/byte input (~85,000–90,000 for ML-DSA-87);
pqcKeyStatus 2,500 flat.

## P0.1 — pqcKeyStatus for a PoP-proven merchant

Deployer (from the test seed in `env.txt`, standard ETH path):
- EVM `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`
- bech32 `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`
- Balance at probe time: 99.055 QOR, EVM nonce 2, account 20678.
- `pqcKeyStatus` (cast + ethers): `registered=true, algorithmId=1,
  pubkey=2592 bytes, possessionProven=false` — a LEGACY registration (no PoP).
  The canonical PQ derivation from the seed mnemonic matches the registered
  key exactly (`deriveCanonicalPqKey` → same 2592-byte pubkey), so the
  deployer's PQ secret is recoverable from the seed.

Test merchant (fresh, created 29 Nov 2026):
- EVM `0x074aF037910ae6Cd708781DF7efcD84D4ED1Fd07`
- bech32 `qor1qa90qdu3ptnv6uy8s80halxcf48drlg8262aw6`
- Funded with 2 QOR via Cosmos `MsgSend` (hybrid-signed by deployer):
  tx `DB3BAB2070C03A9A7693814DBC30C1875A6409794BA452B50080A5FF627A8EEC`,
  code 0, gas used 201,021, height 10940366.
- Registered V2 + PoP via `MsgRegisterPQCKeyV2` (classical-signed first
  registration, PoP built by `buildRegisterPqKeyMessage`):
  tx `02E8C4E47AE2F452C78F5A719D5600DB92D1E98FE9B7AF11AEEC3901C1133A8D`,
  code 0, gas used 299,301, height 10940405.
- After registration `pqcKeyStatus` returns `registered=true, algorithmId=1,
  pubkey=2592 bytes, possessionProven=true` (verified via REST
  `/qorechain/pqc/v1/account/<bech32>` and via `eth_call` to `0x…0a02`).
- P0.1 PASS. **ROTATED 29 Nov 2026: this merchant's key was retired** — its
  key file lived in the shared workspace, so a replacement merchant was
  created (`0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f`,
  `qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q`), funded (tx
  `8778F849325D6E5DBDD1B75BF71E147369B282BC55F430250B45AD612D127D7F`) and
  registered + PoP-proven (tx
  `7EEC9D45CB5DAC729787078D3B3FFD1778B48932CDA029D096E81A728397DE3C`).
  The replacement key lives ONLY in `~/workspace/user/files/env.txt` as
  `TILLMARK_MERCHANT_MNEMONIC`; the old key file was deleted. Sections
  above this note that name the old merchant are the pre-rotation record.

Scaling check (same funding tx): merchant Cosmos balance `2,000,000 uqor`
= EVM balance `2,000,000,000,000,000,000 wei` = 2.0 QOR.
So 1 uqor = 10^12 wei; 1 QOR = 1,000,000 uqor = 10^18 wei. (Shared lib
`units.ts` holds the single conversion; never inline the factor.)

## P0.2 — verify one real ML-DSA-87 signature on chain

Fresh keypair from `@qorechain/pqc` 0.2.3 (`mldsa87.keygen`):
pk 2592 bytes, sk 4896 bytes, sig 4627 bytes, message
`tillmark-probe-v1|hello-qorechain` (32 bytes). Local verify: true.
- `eth_call` to `0x…0a01` `pqcVerify(pk, sig, msg)` → **true**.
- Same call with one message byte changed → **false**.
- Same call with a different keypair's pk → **false**.
- `eth_estimateGas` for the bare precompile call: **312,520 gas**
  (call input 7,492 bytes: 25,000 + 8×7,492 ≈ 84,936 precompile gas;
  the rest is calldata + base costs — the precise pay() gas is measured
  live in P0.3 after deploy).
- Fixture (pk + sig only, no secret): `probes/fixture_p02.json`.
- P0.2 PASS.

## P0.3 — gas of a pay call with a 4,627-byte signature in calldata

- Bare `pqcVerify` eth_call estimate: 312,520 gas (see P0.2).
- Precise `TillmarkCheckout.pay()` gas: measured live after deploy
  (see `docs/DEPLOY.md`).

## P0.4 — EVM transfer: no-PQ-key account vs PQ-registered account

CORRECTED FINDING (29 Nov 2026): the plan assumed an account with no PQ key
pays with a plain EVM transaction. That is FALSE on current Diana (v3.2.9):
**every** EVM sender needs a registered PQ key AND an open EVM window.

- (a) No-PQ-key account (merchant `0x074a…`, before registration), sending
  0.01 QOR: **FAILED at broadcast**, JSON-RPC code -32000:
  > `failed to broadcast transaction: account
  > qor1qa90qdu3ptnv6uy8s80halxcf48drlg8262aw6 has no usable registered
  > post-quantum key; the EVM lane requires one, like every other lane: no
  > open EVM authorisation window: no open EVM authorisation window
  > [cosmossdk.io/errors@v1.0.2/errors.go:77]`
  No tx hash, no gas spent.
- (b) PQ-registered account without a window (deployer `0xB9c4…`,
  `registered=true, possessionProven=false`, window `found:false`):
  sending 0.01 QOR **FAILED at broadcast**, code -32000:
  > `failed to broadcast transaction: account
  > qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz has no open EVM
  > authorisation window; open one with MsgOpenEVMWindow, signed on the
  > Cosmos lane with the account's post-quantum key: no open EVM
  > authorisation window: no open EVM authorisation window
  > [cosmossdk.io/errors@v1.0.2/errors.go:77]`
  No tx hash, no gas spent.

Product consequence: the payer flow must guide EVERY payer to (1) register
a PQ key and (2) open an EVM window covering the checkout contract before
paying. There is no plain-EVM path for payers on current Diana.

Window opened for the deployer (hybrid-signed `MsgOpenEVMWindow`,
7200 blocks, 50 txs, 100,000,000 uqor max value):
tx `C4E6C2BF7211FAAB5163D3454C655ED75D548674545CD33DB6C48335CC9FDAAD`,
code 0, gas used 187,185, height 10940401. Read-back: `found:true,
live:true, opened_height:10940401, expiry_height:10947601,
remaining_blocks:7200, remaining_txs:50, remaining_value:100000000,
native_only:false, allowed_targets:[]`.

## P0.5 — QR capacity

Real encoding with the `qrcode` 1.5.4 package (error-correction L unless noted):
- Invoice body JSON (canonical, fixed key order): **398 bytes**.
- Full QR payload (body + digest + short URL, the planned format):
  **567 bytes → encodes OK, QR version 16** (81×81 modules).
  Well under the QR v40/L cap of ~2,953 bytes.
- 4,627-byte signature in one QR: **FAILS in every encoding** —
  raw bytes, base64 (6,172 chars), hex (9,254 chars) all return
  `The amount of data is too big to be stored in a QR Code`.
- Short URL alone (`https://tillmark.example/i/abcdef0123456789`, 43 bytes):
  **encodes OK, QR version 3** (error-correction M).
- Plan CONFIRMED: the QR carries the invoice body + digest + short URL;
  the 4,627-byte signature is fetched from the URL (or sent in chunked
  frames). The signature never goes in the QR.

## Notes / gaps found during probing

- `foundryup` failed twice in this VM (first a `src/download.rs` error,
  then the service restarted mid-download). Foundry 1.10.1 was installed
  from the GitHub release tarball instead
  (`foundry_v1.10.1_linux_amd64.tar.gz`, extracted with
  `tar --no-same-owner`).
- The deployer's Cosmos sequence moved 5 → 9 → 10 → 13 between reads
  (parallel agents share the seed account). All Cosmos txs re-read the
  sequence fresh before signing, so this is harmless, but deployer EVM
  nonces must likewise be re-read before each send.
- Receipt `gasUsed` floor (50% of gas limit) and `BLOCKHASH` returning 0
  were NOT re-probed here; the contract never uses `blockhash` and the
  deploy/live scripts set explicit gas and read the receipt.
