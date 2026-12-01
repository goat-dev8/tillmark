# Tillmark — Pay only the signed invoice.

![How Tillmark works](docs/hero.svg)

Malware swapped the address on an invoice and the payer paid a scammer.
Tillmark fixes that at the contract: a merchant with a proof-of-possession-proven
ML-DSA-87 key signs every invoice, and `TillmarkCheckout` verifies the signature
**on chain** before paying. A swapped payee reverts — the money never moves.

**Testnet only** — QoreChain Diana, EVM chain id 9800. Testnet QOR is not money.

- **Live site:** <https://tillmark-app.vercel.app> — landing, `/pay/demo` (demo-006),
- **Featured image (project page):** [`docs/cover.webp`](docs/cover.webp) — 2048×1152, the cover uploaded to build.qorechain.io.
  `/check` (verify a receipt), `/judges` (verify in sixty seconds)
- **Live contract:** [`0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e`](https://explore.qore.network/address/0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e)
- **QCAI Stage 1 audit:** **75/100, MEDIUM** (0 Critical, 2 High, 2 Medium, 2 Low) —
  <https://dashboard.qorechain.io/audits/QCAIA-1795976622010-1A4CCE5F>
  (dashboard link; the report page is a signed-in app — see [QCAI](#qcai-stage-1--75100-medium))
- **QCAI Stage 2 audit:** **85/100, MEDIUM** (0 Critical, 1 High, 2 Medium, 2 Low) —
  same unchanged source, re-run 29 Nov 2026 — **0 real findings**, verdicts in
  `docs/AUDIT.md`; authentic dashboard PDF in `docs/audit/stage-2-2026-11-29.pdf`
  ([report](https://dashboard.qorechain.io/audits/QCAIA-1795979882507-28A3B891),
  profile short ID #B891)
- **Identity:** cream paper ground `#F7F3E9`, till-green `#0B6B4B`, stamp-red `#B3261E`
  for refusals only. The long receipt is the brand. See `design/IDENTITY_BRIEF.md`.

> **Last verified: 1 Dec 2026** (chain head 11,109,276 at verification time).
> Re-check everything with `node scripts/verify-readme.mjs` — it re-reads the
> contract, every receipt, `paid()` state, the merchant key, both back ends and
> every link in this file, and exits 1 if anything drifted.
> **Rule: any deploy or fix updates this README in the same commit.**

## How it works

![Architecture](docs/architecture.svg)

1. **Merchant signs.** The merchant's ML-DSA-87 key (2,592-byte public key,
   4,627-byte signature) is registered on chain with proof of possession
   (`registerMerchant`). The merchant signs the canonical invoice message with
   QoreX `signArbitrary`.
2. **Chain verifies.** `pay()` rebuilds the message, checks the merchant key
   with `pqcKeyStatus` (`0x…0a02`), then verifies the signature with
   `pqcVerify` (`0x…0a01`) — before any value moves.
3. **Money moves — or not.** A valid invoice pays exactly the signed payee
   exactly the signed amount, once (`paid[]`). Anything else reverts with
   `BadMerchantSignature()` (or the specific check that failed) and **0 funds move**.

The payer needs no account with Tillmark and no new trust in the merchant's
website: the invoice body and signature are public by design, and the contract
— not the website — decides whether the payment happens.

## The post-quantum part, precisely

Tillmark's quantum resistance is one mechanism, not a label: the **merchant's
invoice signature is ML-DSA-87**, verified on chain by QoreChain's PQC precompiles.
Everything else in the flow (the payer's EVM wallet key, the transport) is
classical — see [Limits](#limits--what-tillmark-does-not-do).

| Item | Value (verified) |
|---|---|
| Signature algorithm | ML-DSA-87 (`algorithmId == 1`) |
| Public key | 2,592 bytes |
| Signature | 4,627 bytes |
| `pqcVerify` precompile | `0x0000000000000000000000000000000000000a01` |
| `pqcKeyStatus` precompile | `0x0000000000000000000000000000000000000a02` |
| Signed bytes | `PREFIX + canonical message`, where `PREFIX = "qorechain-msg-v1\|qorechain-diana\|"` (QoreX `signArbitrary` format) |
| Canonical message | `tillmark-invoice-v1\|qorechain-diana\|<chainId>\|<contract>\|<merchant>\|<payee>\|<amount>\|<denom>\|<orderIdHash>\|<expiryBlock>\|<nonce>` (all addresses lowercase) |
| Invoice digest | `keccak256(canonical message)` — the `paid[]` key and the `Paid` event's invoice hash |
| `orderId` binding | the merchant signs `keccak256(utf8(orderId))` as `orderIdHash`; `_parseInvoice` recomputes it, so a tampered link cannot show the payer one order while paying for another |

The live demo invoice (**demo-006**, the current fixture in
`apps/web/src/lib/signatureFixture.json`) — every value below was recomputed
by hand during this README's verification. demo-005 was paid live (tx
`0xff3a3957…`, block 11108747, 1 Dec 2026) and now reads as paid/receipt — it is history,
not the current demo. demo-004 was paid live (tx
`0x2c42bb7d…`, block 11010821) before it.

| Field | Value |
|---|---|
| Order / nonce / expiry block | `demo-006` / `2212181670` / `13109113` |
| `orderIdHash` | `0xcaa32af26ed173e44a2a7b7e264f6be882c1a37adbb7a9c82fa6faf107ce1a24` — equals `keccak256("demo-006")` |
| Digest | `0xedef466c58b7a2ef87c12494a8474fd4422b0e0d290e07dbbc7971c6141dc404` — equals `keccak256(canonical message)` |
| Merchant = payee | `0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f` (`qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q`) — a self-pay test invoice |
| Amount | `10000000000000000` wei = 0.01 QOR, denom `uqor` |
| Status | **UNPAID** — `paid(digest)` is `false`, verified on chain at generation (head 11109113, 1 Dec 2026): `Checkout.verify` valid=true, merchant registered + possession-proven. The fixture is signed over the prefixed bytes, so `/pay/demo` pays it live. |

What `pay()` checks, in order (`contracts/TillmarkCheckout.sol`):

1. `signature.length == 4627`
2. Strict sequential parse of the canonical JSON invoice (fixed key order,
   lowercase hex, decimal numbers; the `orderId` scanner honours backslash
   escapes, so a quote inside `orderId` cannot inject a fake field)
3. `chainId == block.chainid`, `contract == address(this)`, `denom == "uqor"`,
   `version == "tillmark-invoice-v1"`
4. `block.number < expiryBlock`
5. `!paid[invoiceHash]` (single use)
6. `msg.value == amount`
7. Merchant key: registered, ML-DSA-87, 2,592 bytes, possession-proven
   (`pqcKeyStatus`, with a length check on the precompile return so an inactive
   precompile fails closed with `"pqcKeyStatus precompile not active"`)
8. `pqcVerify(pubkey, signature, PREFIX + message)` — a raw-message signature
   (the old v1 format) does **not** verify here
9. `paid[invoiceHash] = true` **before** the transfer (checks-effects-interactions),
   plus a reentrancy guard
10. `(bool sent, ) = payee.call{value: amount}(""); require(sent, "transfer to payee failed");`
    — **the return value is checked** (see the QCAI finding below)

`verify()` is the same signature check as a read-only `eth_call`: it verifies
the signature without checking expiry, paid state, or value.

## Proof — deployment

| Item | Value | Evidence |
|---|---|---|
| Network | QoreChain Diana, EVM chain id 9800 | `eth_chainId` returns `0x2648` |
| Contract (v2, current) | `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e` | [explorer](https://explore.qore.network/address/0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e) |
| Deploy tx | `0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c` | [explorer](https://explore.qore.network/tx/0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c), status 1, block **10954801** |
| Deployer | `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` | deploy tx sender |
| Code | 12,160 bytes, `keccak256(eth_getCode)` = `0xd1276827492feb1d73c3b805cce5340578937f930e4e94ec99555d91e9fefd3d` | equals `keccak256` of the `TillmarkCheckout.sol` build artifact (forge, solc 0.8.24, optimizer 200 runs, via_ir) — **byte-identical to source** |
| Contract (v1, superseded 29 Nov 2026) | `0x404d346148ca754257F6c24e673afA4bd32617B9`, 7,516 bytes | [deploy tx](https://explore.qore.network/tx/0xd90c7c7ff79bba42c1d3b7c2e1fc45667a93216497c709e05e0f33a384f34dc9), status 1, block **10940770**. v1 verified signatures over the raw message, had no `verify()`/registry, and is kept only for the audit trail. |
| Merchant key | `0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f` | `pqcKeyStatus` live read: `registered=true, algorithmId=1, pubkey=2592 bytes, possessionProven=true` |
| Merchant registration | `MsgRegisterPQCKeyV2` from `qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q` | native-chain tx `7EEC9D45CB5DAC729787078D3B3FFD1778B48932CDA029D096E81A728397DE3C`, code 0, height **10946947** |
| Merchant funding | 2 QOR (`2,000,000 uqor`) `MsgSend` to the merchant | native-chain tx `8778F849325D6E5DBDD1B75BF71E147369B282BC55F430250B45AD612D127D7F`, code 0, height **10946942** |

The first test merchant (`0x074aF037910ae6Cd708781DF7efcD84D4ED1Fd07`) was **retired**
29 Nov 2026 after its key file was found in the shared workspace; its invoices
are no longer trusted. The current merchant key lives only in the operator's
environment, never in the repo. Full record: `docs/DEPLOY.md`.

## Proof — genuine pays: 10

Every genuine pay moved exactly 0.01 QOR, emitted one `Paid` event, and left
`paid(invoiceHash) == true`. All ten were re-checked from receipts and
`eth_call` during this README's verification (chain head 11,109,199).

| # | Invoice | Tx | Block | Contract | `Paid` event invoiceHash |
|---|---|---|---|---|---|
| 1 | (v1 run 1) | [`0x7d8a79af…`](https://explore.qore.network/tx/0x7d8a79afc9fc7e89a59af5709efd7cfafea6aa97321eb31104c67cb36088b239) | 10940837 | v1 | `0x407867f299d93d77bd90a003de2b013239970a638d7716d61a36f870141bb2e0` |
| 2 | (v1 run 2) | [`0x99b1b7ba…`](https://explore.qore.network/tx/0x99b1b7bae13c1ba433f52c05c74f321f8aa399193e2e3393b7383aa55ae15aa1) | 10940869 | v1 | `0x905f8c4eaf6c2fc38edbc97149b52a85bd62ce5cf02a0b3252640a4d2090058a` |
| 3 | (v1 run 3) | [`0xfb22ad17…`](https://explore.qore.network/tx/0xfb22ad17d89329af8ddc49fca5ee3a11315d64c36b3a1481cfe8b52836f01655) | 10943163 | v1 | `0xf50b100e4f1f3f7f67516d1412d67c4f98e584cc87cbda7e7df9bdc21e643ee1` |
| 4 | (v1 run 4) | [`0x56059b10…`](https://explore.qore.network/tx/0x56059b109452df926be48c3d696852dc1435ee531dffa1cefd31237ac6f7e3db) | 10947271 | v1 | `0x171291dc011b6309427841a7be6cba0d05924696106f379b31f923aad808d670` |
| 5 | (v2 run 1) | [`0xc66d90a0…`](https://explore.qore.network/tx/0xc66d90a035076a4b092a260879a6d846a71b5a01d9e7f96014e0c4f585319267) | 10954820 | v2 | `0x942ebc2cb7a62b341545b090945f68c1b680a461453ce8e7da1b153df6722cf0` |
| 6 | demo-001 | [`0x604b6dbd…`](https://explore.qore.network/tx/0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e) | 10960770 | v2 | `0x8dc0ffd431da630230c71ab5adb3a863356fbcb2ca667be9964b06863e1bce1e` |
| 7 | demo-002 | [`0xe3e6689c…`](https://explore.qore.network/tx/0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a) | 10964508 | v2 | `0xa6e9d42fbeca239f01a94f7a0f76921c74ba530c24376fbce7424b2581afb635` |
| 8 | demo-003 | [`0x2df33274…`](https://explore.qore.network/tx/0x2df332747fc085665c61259ea2e9da9aebef040c232972aeeb24d72f1d5b7af9) | 10988242 | v2 | `0x8096087d0785eadcbe7ca32e7687b3186e4c6795d40e9240a811f0b5403ce6f6` |
| 9 | demo-004 | [`0x2c42bb7d…`](https://explore.qore.network/tx/0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d) | 11010821 | v2 | `0xfe6da5727fd7258a14f316818b28a05a84cda1c0da04b27d0aee8c72f44ab138` |
| 10 | demo-005 | [`0xff3a3957…`](https://explore.qore.network/tx/0xff3a3957638fc51ba9febaa339a1dbac2c1c0bbbb83f8eeb4fa10c3455c95903) | 11108747 | v2 | `0x4688a70dfed64bc84fa290f6b567983152651d1881d4429dc0780646d0ee5781` |

Full hashes: `0x7d8a79afc9fc7e89a59af5709efd7cfafea6aa97321eb31104c67cb36088b239`,
`0x99b1b7bae13c1ba433f52c05c74f321f8aa399193e2e3393b7383aa55ae15aa1`,
`0xfb22ad17d89329af8ddc49fca5ee3a11315d64c36b3a1481cfe8b52836f01655`,
`0x56059b109452df926be48c3d696852dc1435ee531dffa1cefd31237ac6f7e3db`,
`0xc66d90a035076a4b092a260879a6d846a71b5a01d9e7f96014e0c4f585319267`,
`0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e`,
`0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a`,
`0x2df332747fc085665c61259ea2e9da9aebef040c232972aeeb24d72f1d5b7af9`,
`0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d`,
`0xff3a3957638fc51ba9febaa339a1dbac2c1c0bbbb83f8eeb4fa10c3455c95903`.

**Counts, stated exactly.** The live snapshot (`apps/web/public/snapshot.json`,
captured 1 Dec 2026 17:40 UTC) records **9 paid / 18 refused / 9 signed** —
that is 4 v1 pays + 5 v2 pays in `paid_txs`, including demo-001's v2 pay (tx `0x604b6dbd…`,
block 10960770) and demo-004's v2 pay (tx `0x2c42bb7d…`, block 11010821, 30 Nov 2026),
both receipts re-verified live 1 Dec 2026 (status 1). demo-005's v2 pay
(tx `0xff3a3957…`, block 11108747, 1 Dec 2026) is the 10th genuine pay: it
post-dates the 17:40 UTC snapshot, so the snapshot still records 9, but it
is in the table above and in the indexer's `/api/paid`. All 10 payers and merchants are
team test runs (demo merchant + demo payer), **not outside users**. The
indexer's `/api/paid` lists the 6 v2 pays (`paidCount: 6` at the last check,
1 Dec 2026, `lastScannedBlock` 11109195); the landing page reads the live
indexer count when it answers fresh and falls back to the snapshot otherwise.

Gas note (recorded, from the live runs in `docs/DEPLOY.md`): a `pay` call on
the live v2 contract costs ~611k gas (`eth_estimateGas` 611,067; receipt
`gasUsed` 606,066 with a tight limit, ~617k with a loose limit). Diana receipt
`gasUsed` is floored at 50% of the gas limit, so receipt gas figures are upper
bounds when the limit was loose; the estimate is the tighter number. The
superseded v1 contract cost ~590k (`eth_estimateGas` 590,512–590,800).

## Proof — refusals: 18

Every refusal below was re-checked from its receipt during this README's
verification: **status 0, 0 logs, 0 funds moved**. The four v2 tampers on
demo-002 all reverted with `BadMerchantSignature`.

| Attack | Tx | Block | Contract |
|---|---|---|---|
| Swapped payee | [`0x3ccc3ba8…`](https://explore.qore.network/tx/0x3ccc3ba8f19428b944bd7ef8e728ec730055a5a5b3597f766228a4a78f39c376) | 10940871 | v1 |
| Replay (already paid) | [`0x780ce4c9…`](https://explore.qore.network/tx/0x780ce4c96753f4353c9d9f557f95eb67ab4b7767358bb659fc89109129bd9f62) | 10940873 | v1 |
| Expired invoice | [`0x25212df7…`](https://explore.qore.network/tx/0x25212df77fdb4990221ed01e26ef32aea3cb4388694dbcd6ebe03fb065bf5d7d) | 10940875 | v1 |
| Out of gas (500k limit, pay costs ~590k) — not a revert, a budgeting miss | [`0x28fe60a2…`](https://explore.qore.network/tx/0x28fe60a21c24b6337d97cdede780a6d12885668cf01ff71e39853052837b0f97) | 10940840 | v1 |
| Swapped payee | [`0x0188252b…`](https://explore.qore.network/tx/0x0188252b35c53602466c2c4e39a2fb39fc41721cb8ee8437a126c8e65c6f3689) | 10943168 | v1 |
| Replay | [`0xc80ceb75…`](https://explore.qore.network/tx/0xc80ceb75c18e33b72bf0159379455970ed58d26c85e4bce2a08ed43cd8f5de0b) | 10943170 | v1 |
| Expired | [`0x663847ea…`](https://explore.qore.network/tx/0x663847ea3a4444028c5def63eafb706317d33378ad57e4abcbeac74d27b03dc7) | 10943172 | v1 |
| Swapped payee | [`0x7df77df3…`](https://explore.qore.network/tx/0x7df77df3e1102812471a8c961359b4cf1a69a7e29e550cb9091c43e8fafd8fe2) | 10947273 | v1 |
| Replay | [`0x6c6dd9dc…`](https://explore.qore.network/tx/0x6c6dd9dcbf8a9b662bcf86860b47571c2613a692669d249f4f24307e7b219163) | 10947277 | v1 |
| Expired | [`0xf1b113ea…`](https://explore.qore.network/tx/0xf1b113ea1b30ce4d956c94a371ed988a5e7cece37a3130191df4c4492da97573) | 10947278 | v1 |
| Swapped payee | [`0x88d1cc81…`](https://explore.qore.network/tx/0x88d1cc813518b44b682e65e6e110aaad3dd9f8b69ddc07625b4b415eebf12a1b) | 10954822 | v2 |
| Replay | [`0x6efb4003…`](https://explore.qore.network/tx/0x6efb4003870b6804e2ce190a1a6a39189d5c4bd38fd84aa940a3a6152b0de492) | 10954826 | v2 |
| Expired | [`0xcd88f8b5…`](https://explore.qore.network/tx/0xcd88f8b51022450fb51589f6d46e847d5bb38422568b829ac3df25451b171ac8) | 10954829 | v2 |
| SHA-256 `orderIdHash` binding (order label tampered) | [`0x9e306615…`](https://explore.qore.network/tx/0x9e306615049a0c3d17b6b90756015e3490b86e20aa8ebd463cabe946a2065d28) | 10954831 | v2 |
| Swapped payee on demo-002 | [`0x290fd036…`](https://explore.qore.network/tx/0x290fd036d5000854e7681eb076f69f66138f44a49b38e192fa7fe3d13412c7f5) | 10964471 | v2 |
| Swapped payee on the paid demo-002 fixture | [`0xa5770b45…`](https://explore.qore.network/tx/0xa5770b4515b5d1b2669477743cf43438d6b6525a7d0c97532707167700161b16) | 10964547 | v2 |
| Tampered invoice body (demo-002) | [`0x37854d82…`](https://explore.qore.network/tx/0x37854d82abf85df00dc6b3a73aa1918bef8e1600f37b692dfb3b3f7031d1b1b3) | 10965631 | v2 |
| Tampered invoice body, re-run (demo-002) | [`0x8ca24062…`](https://explore.qore.network/tx/0x8ca240626563a13fa6b09bb3a9240a88a1d4489b8d73fc1d5e6023a39c79df9a) | 10966891 | v2 |

Full hashes for the four named v2 attacks:
`0x88d1cc813518b44b682e65e6e110aaad3dd9f8b69ddc07625b4b415eebf12a1b`,
`0x6efb4003870b6804e2ce190a1a6a39189d5c4bd38fd84aa940a3a6152b0de492`,
`0xcd88f8b51022450fb51589f6d46e847d5bb38422568b829ac3df25451b171ac8`,
`0x9e306615049a0c3d17b6b90756015e3490b86e20aa8ebd463cabe946a2065d28`.
Try it yourself without a wallet: `/pay/demo` → **DEMO malware: swap the payee**
shows the refusal on screen; with a wallet you can broadcast it and watch the
chain revert (the broadcast still costs gas).

## QCAI Stage 1 — 75/100 MEDIUM

Run 29 Nov 2026 from the signed-in dashboard, "Ethereum (EVM/Solidity)"
setting, contract submitted as a flattened single file.
Report: <https://dashboard.qorechain.io/audits/QCAIA-1795976622010-1A4CCE5F>
— **75/100, MEDIUM, 0 Critical, 2 High, 2 Medium, 2 Low, 0 Info**, 150 QOR.
"Quantum Safe: Not scored" on the report (expected on the EVM setting).
The full report is in the repo: `docs/audit/stage-1-2026-11-29.json` (raw
dashboard API response) and `docs/audit/stage-1-2026-11-29.pdf` (generated
from that API data — the dashboard's own "Export PDF" button only appears in
a signed-in session). The report page itself is a signed-in JavaScript app, so
a public fetch returns only its loading shell; the JSON in the repo is the
verifiable copy.
**Verdict after first-hand code review: 0 real findings.** Two of the six
(ETH-001, ETH-004) are factually wrong about the code; the rest are by-design
properties. No code changed, no redeploy. Full notes: `docs/AUDIT.md`.
Stage 2 (a second run on the same source, same setting) is **DONE: 85/100,
MEDIUM** (0 Critical, 1 High, 2 Medium, 2 Low), 29 Nov 2026 21:19 EET — up
from 75 on the same unchanged source (the auditor is LLM-based, so scores
move between runs). **0 real findings** — the same five Stage 1 themes,
reworded; full per-finding verdicts in `docs/AUDIT.md`. Authentic
dashboard-exported PDF: `docs/audit/stage-2-2026-11-29.pdf` (full report:
<https://dashboard.qorechain.io/audits/QCAIA-1795979882507-28A3B891>, profile
short ID #B891).

| ID | Severity | Finding | Verdict + evidence |
|---|---|---|---|
| ETH-001 | HIGH | "Potential Reentrancy Vulnerability" — simple `_locked` guard, no cross-function protection | **False positive.** `pay()` carries `nonReentrant` with a contract-wide `_locked` (the OpenZeppelin pattern, hand-rolled, no dependency) and marks `paid[invoiceHash] = true` **before** the external call (checks-effects-interactions). The only external call in the whole contract is the final transfer in `pay()`; the only other state-changing function, `registerMerchant`, makes no external calls at all (only `staticcall`s to the precompiles, which cannot reenter). There is no reentrancy vector, cross-function or otherwise. |
| ETH-004 | HIGH | "Unchecked Return Value from External Call" — transfer does not check the return value | **Factually wrong.** The code is `(bool sent, ) = inv.payee.call{value: inv.amount}(""); require(sent, "transfer to payee failed");` — the return value **is** checked and the transaction reverts if the transfer fails. |
| ETH-002 | MEDIUM | "Missing Access Control" — `registerMerchant` callable by anyone | **By design (documented in the contract).** The `@dev` comment states it: "Anyone may submit (typically the relayer, from a funded account, paying the gas): the signature can only come from the merchant's key, so a submitter can censor but never forge." Re-registration also requires a fresh merchant signature over the new name/payout. |
| ETH-005 | MEDIUM | "Potential Front-Running Vulnerability" — `pay` can be front-run | **By design / no exploit.** `pay()` is permissionless: a front-runner pays the invoice with **their own funds** to the merchant-signed payee, and the victim's transaction then reverts ("invoice already paid"). Amount and payee are signed, `msg.value` must equal the amount — nothing can be stolen. The worst case is griefing that costs the attacker the full invoice amount. |
| ETH-003 | LOW | "Potential Overflow in Invoice Parsing" — unchecked arithmetic in `_parseNumber` / `_parseDecimalString` | **False positive.** Solidity 0.8.24 has checked arithmetic by default and there is **no `unchecked` block anywhere in the file** (verified by grep). `value = value * 10 + digit` **reverts** on overflow (panic) and fails closed — it never wraps silently. |
| ETH-006 | LOW | "Unbounded Loop in String Parsing" — `_parseStringUnescaped` iterates the whole string | **False positive.** The loops are bounded by the calldata length and the gas limit, and the caller pays the gas — an oversized string only makes the caller's own transaction run out of gas and revert. There is no victim and no DoS on anyone else. |

## Tests — re-run for this README, 30 Nov 2026

Every suite below was executed by hand for this README (not copied from an
earlier report). Counts changed slightly from the previous run because the
working tree has since changed — the numbers here are the ones that actually
came out.

| Suite | Command | Result |
|---|---|---|
| Forge (contract, mock PQC precompiles) | `forge test` | **44/44 passed** |
| Web (vitest) | `cd apps/web && npm run test` | **137/137 passed** (9 files) |
| Shared | `cd packages/shared && npm test` | **37/37 passed** |
| Invoice server | `cd packages/server && npm test` | **14/14 passed** |
| Indexer | `cd packages/indexer && npm test` | **6/6 passed** |
| Playwright e2e | `cd apps/web && npx playwright test tests/e2e.spec.ts` | **31/31 passed** |
| Playwright merchant | `cd apps/web && npx playwright test tests/merchant.spec.ts` | **6/6 passed** |
| CLI | `cd packages/cli && npm test` | **12/12 passed** — re-run 30 Nov 2026; the suite no longer hangs (earlier 6+ minute hang was the live-network `status` check against a cold Render server). |

**The 2 Playwright failures from the 29 Nov round are FIXED (re-run 30 Nov 2026, 31/31 green):**

1. `N-5: a stored failing broadcast still shows its full tx hash on a fresh load` — fixed.
2. `dashboard sidebar is fixed: it never scrolls away and never covers content` — fixed by the tabbed-dashboard rebuild (the sidebar layout is gone; the suite grew from 25 to 31 tests with the dashboard-tab specs).

The Forge mocks deserve one line: they accept **only** exact
(pubkey, signature, message) triples from real ML-DSA-87 fixtures generated
with `@qorechain/pqc` 0.2.3 — the mock never accepts an arbitrary signature
(`test_mockRejectsNonRegisteredTriple`). The on-chain precompiles are the real
check; the mocks only let the suite run off chain.

## Honesty — what is live, recorded, or a demo

| Claim | Status | Meaning |
|---|---|---|
| Contract on Diana, pays + refusals | **LIVE** | Re-checked from RPC receipts and `eth_call` for this README. |
| Invoice server + indexer on Render | **LIVE** | `/health` checked: server `relayerConfigured: true`, checkout = v2 address; indexer `paidCount: 5`, `lastError: null`, `lastScannedBlock: 11010848` (30 Nov 2026, 05:26 UTC). |
| Counts 9 paid / 18 refused | **LIVE + RECORDED** | `apps/web/public/snapshot.json` (1 Dec 2026 17:40 UTC, 9 pays: 4 v1 + 5 v2) + live indexer (`paidCount: 6` v2 after demo-005's pay, 1 Dec 2026). Landing reads the indexer live when fresh, snapshot otherwise. |
| demo-006 invoice | **UNPAID** | The current fixture in `apps/web/src/lib/signatureFixture.json` (order `demo-006`, digest `0xedef466c…`); `paid(digest)` is `false`, verified on chain at generation (head 11109113, 1 Dec 2026), `Checkout.verify` valid=true. demo-005 was paid live 1 Dec 2026 (tx `0xff3a3957…`, block 11108747); `paid(digest)` is now `true` for it. demo-004 was paid live 30 Nov 2026 (tx `0x2c42bb7d…`, block 11010821) and is history. |
| demo-005 invoice | **PAID** | The previous fixture, paid live 1 Dec 2026 (tx `0xff3a3957638fc51ba9febaa339a1dbac2c1c0bbbb83f8eeb4fa10c3455c95903`, block 11108747, `Paid`-event digest `0x4688a70d…`, payer `0x62730609…`, gasUsed 616,454); `paid(digest)` is now `true`. It was paid by the funding executor's MetaMask-import proof run — the pay that proved an imported MetaMask-origin account can send EVM txs via QoreX. History, not the current demo. |
| QCAI 75/100 | **RECORDED** | Dashboard report (signed-in page); full report JSON + PDF in `docs/audit/`, all 6 findings judged first-hand in `docs/AUDIT.md` — 0 real findings. |
| Harsh QA defects, 29 Nov 2026 (VM) | **17/21 FIXED, LIVE** | 21 defects counted (M13's "wall" does not exist in the shipped build — the Judges facts are labelled rows, not one paragraph). 17 fixed in the round and live on Vercel: H1+H2, M4, M6–M12, M14, L1–L6 (fix commits `3340bdf`, `bc625b4`, `78ed670`, `3609083`, `cc7a05d`). M2 judged a false positive (the phone mockup is illustrative, not a payment record); M1, M3, M5 were already fixed before the round. Suites re-run 29 Nov 2026: forge 44/44, web vitest 120/120. Full report: `~/workspace/qorechain-friend/harsh-qa-vm-2026-11-29-tillmark.md` (outside this repo). |
| Outside users | **NONE YET** | All pays and refusals are team test runs. No outside payer or merchant has used Tillmark. |
| MetaMask flag | **KNOWN ISSUE** | MetaMask's scanner currently flags the domain as "malicious" (a false positive; the site never asks for token approvals or unlimited spending). Reports filed; see `docs/METAMASK_FLAG.md`. The pay page says so on screen before you connect. |

## Threat model

**Attacker capabilities assumed:** malware on the payer's machine that can
rewrite invoice links, QR codes, and addresses on screen; a compromised invoice
server; a payer who pastes an address from an untrusted chat message.

| Threat | Covered? | How |
|---|---|---|
| Payee swapped in the link/QR | Yes | Payee is inside the signed canonical message; `pqcVerify` fails → `BadMerchantSignature()`. 6 swapped-payee reverts on chain. |
| Amount changed | Yes | Amount is signed; `msg.value == amount` is also enforced. |
| Order label swapped (pay for a different order) | Yes | `orderId` is bound to the signed `orderIdHash`; tampering reverts (tx `0x9e306615…`). |
| Invoice replayed | Yes | `paid[invoiceHash]` single-use; 4 replay reverts on chain. |
| Expired invoice paid late | Yes | `block.number < expiryBlock`; 4 expired reverts on chain. |
| Reentrancy by a malicious payee | Yes | `paid` set before the transfer + `nonReentrant`; covered by `test_reentrancyAttemptFails` (payee paid exactly once). |
| Compromised invoice server | Partially — theft: no; availability: yes | Server serves body + signature, both public and verified on chain; it cannot forge a signature or redirect a payment. It *can* withhold an invoice. |
| Merchant key stolen | No — out of scope | A stolen merchant key can sign real invoices until the key is rotated. Rotation closes the key's windows and invalidates its invoices (they fail `pqcKeyStatus`/`pqcVerify` against the new key); old-key invoices are not grandfathered. Merchant keys must never leave the merchant's device/CLI. |
| Payer's wallet compromised | No — out of scope | The contract cannot protect a payer whose own wallet is controlled by malware. The pay page shows every row before paying so a careful payer can spot a wrong payee — but the on-chain check is the real defence, and it assumes the *invoice* is the attack surface, not the wallet. |
| Network liveness / RPC down | No | If Diana or the RPC is unreachable, the site fails closed ("Could not be read from the chain — pay stays blocked"). |

## Limits — what Tillmark does not do

- **The payer's side is classical.** The PQC protection covers the merchant's
  invoice signature (ML-DSA-87). The payer authenticates with their EVM wallet
  key and Diana's registered-key + open-EVM-window mechanism; the contract
  cannot open a window for the payer, and the frontend must guide the payer to
  register a key and open a window covering this contract first.
- **No refunds, no partial pays, no multi-payee invoices.** `pay()` moves
  exactly `amount` to exactly `payee`, once. An expired invoice simply never
  pays. Zero-amount invoices are allowed by the schema (no value moves, still
  marked paid).
- **Testnet only.** Diana is a testnet; QOR here is not money, and testnet
  state can be reset.
- **The demo fixture is a self-pay.** demo-006's merchant and payee are the
  same address; a real invoice pays a different address. The mechanism is
  identical — the pay page says so on screen.
- **No privacy.** Invoice bodies, signatures, and payments are public on chain
  by design.
- **QoreX `signArbitrary` is the signing path.** Merchant signing goes through
  QoreX (Pattern A) with the CLI as fallback; if QoreX changes its signing
  format, the `PREFIX` in the contract must match it or signatures stop
  verifying.
- **v1 → v2 migration: `paid[]` did not migrate.** The v2 contract started
  with an empty paid set, so a v1 invoice re-signed with its old nonce could
  be paid a second time on v2. The mitigation is procedural, not on chain:
  merchants must use fresh nonces for every invoice issued after the
  redeploy, and the CLI's nonce ledger refuses to reuse a nonce on the same
  machine. Full runbook: `docs/REDEPLOY_AND_RELAYER.md` §2.
- **The merchant registry is naming-only.** `pay()` does not require registry
  membership — the registry binds a shop name and payout to a merchant key so
  the payer sees who they are paying, but it adds no protection to `pay()`
  itself; the signature check is the protection.

## Screenshots

Captured 30 Nov 2026 ~03:40 EET from the live site at capture time
(`https://tillmark.vercel.app`) — no wallet was connected for any shot (nothing was approved or paid).
1440×900 viewports, each tile one real screen, tightly cropped (the pay tile
is cropped to the receipt itself). The landing's Diana block reads live from
the RPC (block 11,001,468 at capture); the pay page's below-the-fold
verification strip reads `paid()` live (demo-004 unpaid at capture — it has
since been paid, tx `0x2c42bb7d…`, block 11010821) and the check page's
demo digest resolves to "Unpaid on chain." live — both verified during
capture. The `/app` tile shows the build live at capture (sidebar layout; the
tabbed rebuild had not deployed yet — it is now live on the main domain,
see the live-site link above). Re-capture: `node apps/web/shot-live.mjs`
(Chrome-for-Testing over CDP :9226, with live gates that fail the run if a
read falls back to the snapshot), then convert the PNG tiles to WebP under
180 KB each — see the script header — and remove the PNGs.

| Screenshot | What it proves |
|---|---|
| ![Landing hero](docs/screenshots/tile-hero.webp) | "Pay only the signed invoice." — the 4,627-byte ML-DSA-87 signature landscape, live from the Diana RPC |
| ![demo-004 receipt](docs/screenshots/tile-pay.webp) | demo-004 receipt: ML-DSA-87 signed, 0.01 QOR, unpaid on chain at capture (03:40 EET — since paid live, tx `0x2c42bb7d…`, block 11010821) |
| ![Verify a receipt](docs/screenshots/tile-check.webp) | `/check`: verify a receipt by tx hash, with the on-chain receipts list (2 pays · 18 refusals) |
| ![Judges](docs/screenshots/tile-judges.webp) | `/judges`: verify in sixty seconds — five timed steps, no setup |
| ![Merchant app](docs/screenshots/tile-app.webp) | `/app`: sign an invoice — checkout contract live, Diana block live, demo invoice signed |

## Run it yourself

```bash
# Contract tests (Foundry; --ffi via foundry.toml)
forge test

# Web app (Vite + React 18 + TypeScript + Tailwind)
cd apps/web && npm install && npm run dev        # or npm run build && npm run preview

# Invoice server / indexer / shared (each has npm test; see the table above)
cd packages/server && npm test
```

Deploy: `vercel.json` is included for the web app; see `apps/web/DEPLOY.md`.
Render services are declared in `render.yaml` (invoice server + indexer).
Contract API for integrators: `CONTRACT_API.md`. Full deploy log:
`docs/DEPLOY.md`. Audit notes: `docs/AUDIT.md`. Live probes: `probes/PROBES.md`.

## Known corrections (found while verifying this README)

1. **Pay #1's invoice hash was wrong in the record.** `docs/DEPLOY.md` and
   `apps/web/public/snapshot.json` listed `0x5599f710…` for pay
   `0x7d8a79af…`. The on-chain `Paid` event and `paid()` both give
   **`0x407867f299d93d77bd90a003de2b013239970a638d7716d61a36f870141bb2e0`**
   (`paid()` returned `false` for `0x5599…`, `true` for `0x4078…`). Both files
   are corrected in this commit; `scripts/verify-readme.mjs` now checks every
   snapshot invoice hash against the `Paid` events so this cannot recur silently.
2. **Snapshot vs indexer counts — RESOLVED 1 Dec 2026.** The snapshot now
   says 9 paid (4 v1 + 5 v2, refreshed 1 Dec 2026 17:40 UTC); the indexer
   says `paidCount: 5` (v2 only); the true total is 9 pays. The landing
   page reads the indexer live when it answers fresh and falls back to
   the snapshot otherwise, so the two can no longer disagree on the page.
   Update, later 1 Dec 2026: demo-005 was paid after the 17:40 UTC
   snapshot (tx `0xff3a3957…`, block 11108747), so the true total is now
   **10 pays** (4 v1 + 6 v2) and the indexer says `paidCount: 6`; the
   snapshot still records 9 as a dated capture, and the landing still
   reads the live indexer first.
3. **The `/check` page copy said "until the indexer is live" — FIXED
   1 Dec 2026.** The indexer *is* live (`/health` verified 1 Dec 2026:
   `paidCount: 5`, `lastScannedBlock` 11099803). The copy now states
   that, and the landing footer says the same.
4. **demo-004 was paid after the 29 Nov snapshot — RESOLVED 1 Dec 2026.**
   The snapshot is refreshed to 9 paid (demo-004's pay, tx `0x2c42bb7d…`,
   block 11010821, and demo-001's pay, tx `0x604b6dbd…`, block 10960770,
   are now in `paid_txs` with both receipts re-verified live 1 Dec 2026);
   `scripts/verify-readme.mjs` still checks the demo-004 receipt and
   `paid()` state directly, so the drift cannot recur silently.

## Repo map

- `design/IDENTITY_BRIEF.md` — identity brief (read first)
- `apps/web/` — landing + app
- `contracts/` — `TillmarkCheckout.sol`
- `packages/server|cli|indexer|shared` — invoice server, CLI, paid-event indexer, shared message builders
- `scripts/verify-readme.mjs` — the always-fresh checker for this README
- `docs/` — `DEPLOY.md` (live log), `AUDIT.md` (audit notes), `REDEPLOY_AND_RELAYER.md`,
  `METAMASK_FLAG.md`, `hero.svg`, `architecture.svg`, `screenshots/`
