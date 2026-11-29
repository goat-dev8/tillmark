# TillmarkCheckout — Diana deployment

- Network: qorechain-diana (EVM chain id 9800). Testnet only; testnet QOR is not money.
- Contract: `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e`
- Deploy tx: `0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c`
- Deploy block: 10954801
- Deploy gas limit: 3245511 — receipt gasUsed: 2704593 (receipt gasUsed is floored at 50% of the gas limit on Diana; see probes)
- Deployer: `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`
- Explorer: https://explore.qore.network/tx/0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c
- Bytecode verified via `eth_getCode`: 12160 bytes at the address above.
- Bytecode match (byte-for-byte): `keccak256(eth_getCode)` =
  `0xd1276827492feb1d73c3b805cce5340578937f930e4e94ec99555d91e9fefd3d` =
  `keccak256(artifact deployedBytecode)` from the current
  `contracts/TillmarkCheckout.sol` build (forge, solc 0.8.24, optimizer
  200 runs, via_ir). Deployed code is identical to the source.

## Live tests

See `script/live_test.mjs` output (recorded at the end of this file,
under "Live tests (29 Nov 2026, Diana, v2 contract)").

---

# Previous deployment — v1 (superseded 29 Nov 2026)

The v1 contract below is the old deployment. It verifies signatures over the RAW canonical message, has no verify()/registry, and reverts with the string "invoice signature does not match". The v2 contract above replaces it; the v1 record is kept verbatim for audit trail.

# TillmarkCheckout — Diana deployment

- Network: qorechain-diana (EVM chain id 9800). Testnet only; testnet QOR is not money.
- Contract: `0x404d346148ca754257F6c24e673afA4bd32617B9`
- Deploy tx: `0xd90c7c7ff79bba42c1d3b7c2e1fc45667a93216497c709e05e0f33a384f34dc9`
- Deploy block: 10940770
- Deploy gas limit: 2040667 — receipt gasUsed: 1700556 (receipt gasUsed is floored at 50% of the gas limit on Diana; see probes)
- Deployer: `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`
- Explorer: https://explore.qore.network/tx/0xd90c7c7ff79bba42c1d3b7c2e1fc45667a93216497c709e05e0f33a384f34dc9
- Bytecode verified via `eth_getCode`: 7516 bytes at the address above.

## Merchant key rotation (29 Nov 2026)

The first test merchant (`0x074aF037910ae6Cd708781DF7efcD84D4ED1Fd07`,
`qor1qa90qdu3ptnv6uy8s80halxcf48drlg8262aw6`) was **retired**: its key file
was found in the shared workspace, so anyone with workspace access could
have signed invoices as that merchant. A replacement merchant was created
and registered PoP on chain the same day:

- New merchant: `0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f`
  (`qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q`)
- Funded with 2 QOR: tx `8778F849325D6E5DBDD1B75BF71E147369B282BC55F430250B45AD612D127D7F`
  (height 10946942)
- Registered + PoP-proven: tx `7EEC9D45CB5DAC729787078D3B3FFD1778B48932CDA029D096E81A728397DE3C`
  (height 10946947); `pqcKeyStatus` returns `registered=true, algorithmId=1,
  pubkey=2592 bytes, possessionProven=true`
- The new key lives ONLY in `~/workspace/user/files/env.txt` as
  `TILLMARK_MERCHANT_MNEMONIC`. The old `script/merchant-test-key.json`
  was deleted from the workspace and never entered any commit
  (verified: `git log --all -- script/merchant-test-key.json` is empty).
- The web demo fixture (`apps/web/src/lib/signatureFixture.json`) is now
  signed by the new merchant, and the live tests below the rotation line
  use it. Sections above this note that name the old merchant are the
  pre-rotation record; the old merchant's invoices can no longer be
  trusted as "the test merchant" — re-issue them under the new merchant.

## Live tests

Two genuine payments succeeded (different invoices — the expiry block moved
between runs, so the message and invoiceHash differ):

- Pay #1: `0x7d8a79afc9fc7e89a59af5709efd7cfafea6aa97321eb31104c67cb36088b239`
  status=1, block 10940837, invoiceHash
  `0x5599f710216bc1feec14f87d3f2922165dcb01ee55ccbfbc139620a92c6ddb66`,
  gasLimit 649563, receipt gasUsed 585511, eth_estimateGas 590512.
  Merchant balance +0.01 QOR exactly; `paid(invoiceHash)` true; `Paid` event
  emitted. Explorer:
  https://explore.qore.network/tx/0x7d8a79afc9fc7e89a59af5709efd7cfafea6aa97321eb31104c67cb36088b239
- Pay #2: see below (0x99b1b7ba…).

Note on the first swapped-payee attempt (before the clean run below): the
send used gasLimit 500,000 and ran OUT OF GAS on chain
(tx `0x28fe60a21c24b6337d97cdede780a6d12885668cf01ff71e39853052837b0f97`,
status 0, block 10940840, receipt gasUsed 499675) because a pay call costs
~590k gas — the plan's ~250k guess was too low. The revert reason
("invoice signature does not match") was confirmed by static call first;
the clean re-run with a 700,000 limit is recorded below.

## Live tests (29 Nov 2026, Diana)

Payer: `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (deployer, open EVM window). Merchant: `0x074af037910ae6cd708781df7efcd84d4ed1fd07`.
Amount per invoice: 0.01 QOR (10,000,000,000,000,000 wei).

- contract: 0x404d346148ca754257f6c24e673afa4bd32617b9
- merchant: 0x074af037910ae6cd708781df7efcd84d4ed1fd07 (payee for the genuine invoice)
- payer: 0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48 block: 10940865
- invoiceHash: 0x905f8c4eaf6c2fc38edbc97149b52a85bd62ce5cf02a0b3252640a4d2090058a
- staticCall genuine: would succeed
- pay eth_estimateGas: 590800
- GENUINE PAY tx: 0x99b1b7bae13c1ba433f52c05c74f321f8aa399193e2e3393b7383aa55ae15aa1 status=1 block=10940869 gasLimit=649880 gasUsed(receipt)=585799
- explorer: https://explore.qore.network/tx/0x99b1b7bae13c1ba433f52c05c74f321f8aa399193e2e3393b7383aa55ae15aa1
- merchant balance change wei: 10000000000000000 (expect 10000000000000000)
- paid(invoiceHash) on chain: true
- Paid event present: true invoiceHash=0x905f8c4eaf6c2fc38edbc97149b52a85bd62ce5cf02a0b3252640a4d2090058a merchant=0x074af037910ae6cd708781df7efcd84d4ed1fd07 payer=0xb9c49f02fbcfad4390a255f5647410e2e38d0d48
- staticCall swapped-payee: invoice signature does not match
- SWAPPED-PAYEE tx: 0x3ccc3ba8f19428b944bd7ef8e728ec730055a5a5b3597f766228a4a78f39c376 status=0 (expect 0) block=10940871 gasUsed(receipt)=556167
- explorer: https://explore.qore.network/tx/0x3ccc3ba8f19428b944bd7ef8e728ec730055a5a5b3597f766228a4a78f39c376
- staticCall replay: invoice already paid
- REPLAY tx: 0x780ce4c96753f4353c9d9f557f95eb67ab4b7767358bb659fc89109129bd9f62 status=0 (expect 0) block=10940873 gasUsed(receipt)=445503
- explorer: https://explore.qore.network/tx/0x780ce4c96753f4353c9d9f557f95eb67ab4b7767358bb659fc89109129bd9f62
- staticCall expired: invoice expired
- EXPIRED tx: 0x25212df77fdb4990221ed01e26ef32aea3cb4388694dbcd6ebe03fb065bf5d7d status=0 (expect 0) block=10940875 gasUsed(receipt)=443123
- explorer: https://explore.qore.network/tx/0x25212df77fdb4990221ed01e26ef32aea3cb4388694dbcd6ebe03fb065bf5d7d

Gas note: Diana receipt `gasUsed` is floored at 50% of the gas limit, so
the receipt numbers above are upper bounds when the limit was loose; the
`eth_estimateGas` figure is the tighter estimate.

## Live tests (29 Nov 2026, Diana)

Payer: `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (deployer, open EVM window). Merchant: `0x074af037910ae6cd708781df7efcd84d4ed1fd07`.
Amount per invoice: 0.01 QOR (10,000,000,000,000,000 wei).

- contract: 0x404d346148ca754257f6c24e673afa4bd32617b9
- merchant: 0x074af037910ae6cd708781df7efcd84d4ed1fd07 (payee for the genuine invoice)
- payer: 0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48 block: 10943160
- invoiceHash: 0xf50b100e4f1f3f7f67516d1412d67c4f98e584cc87cbda7e7df9bdc21e643ee1
- staticCall genuine: would succeed
- pay eth_estimateGas: 590524
- GENUINE PAY tx: 0xfb22ad17d89329af8ddc49fca5ee3a11315d64c36b3a1481cfe8b52836f01655 status=1 block=10943163 gasLimit=649576 gasUsed(receipt)=585523
- explorer: https://explore.qore.network/tx/0xfb22ad17d89329af8ddc49fca5ee3a11315d64c36b3a1481cfe8b52836f01655
- merchant balance change wei: 10000000000000000 (expect 10000000000000000)
- paid(invoiceHash) on chain: true
- Paid event present: true invoiceHash=0xf50b100e4f1f3f7f67516d1412d67c4f98e584cc87cbda7e7df9bdc21e643ee1 merchant=0x074af037910ae6cd708781df7efcd84d4ed1fd07 payer=0xb9c49f02fbcfad4390a255f5647410e2e38d0d48
- staticCall swapped-payee: invoice signature does not match
- SWAPPED-PAYEE tx: 0x0188252b35c53602466c2c4e39a2fb39fc41721cb8ee8437a126c8e65c6f3689 status=0 (expect 0) block=10943168 gasUsed(receipt)=555891
- explorer: https://explore.qore.network/tx/0x0188252b35c53602466c2c4e39a2fb39fc41721cb8ee8437a126c8e65c6f3689
- staticCall replay: invoice already paid
- REPLAY tx: 0xc80ceb75c18e33b72bf0159379455970ed58d26c85e4bce2a08ed43cd8f5de0b status=0 (expect 0) block=10943170 gasUsed(receipt)=445227
- explorer: https://explore.qore.network/tx/0xc80ceb75c18e33b72bf0159379455970ed58d26c85e4bce2a08ed43cd8f5de0b
- staticCall expired: invoice expired
- EXPIRED tx: 0x663847ea3a4444028c5def63eafb706317d33378ad57e4abcbeac74d27b03dc7 status=0 (expect 0) block=10943172 gasUsed(receipt)=442967
- explorer: https://explore.qore.network/tx/0x663847ea3a4444028c5def63eafb706317d33378ad57e4abcbeac74d27b03dc7

Gas note: Diana receipt `gasUsed` is floored at 50% of the gas limit, so
the receipt numbers above are upper bounds when the limit was loose; the
`eth_estimateGas` figure is the tighter estimate.

## Live tests (29 Nov 2026, Diana)

Payer: `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (deployer, open EVM window). Merchant: `0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f`.
Amount per invoice: 0.01 QOR (10,000,000,000,000,000 wei).

- contract: 0x404d346148ca754257f6c24e673afa4bd32617b9
- merchant: 0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f (payee for the genuine invoice)
- payer: 0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48 block: 10947268
- invoiceHash: 0x171291dc011b6309427841a7be6cba0d05924696106f379b31f923aad808d670
- staticCall genuine: would succeed
- pay eth_estimateGas: 590902
- GENUINE PAY tx: 0x56059b109452df926be48c3d696852dc1435ee531dffa1cefd31237ac6f7e3db status=1 block=10947271 gasLimit=649992 gasUsed(receipt)=585901
- explorer: https://explore.qore.network/tx/0x56059b109452df926be48c3d696852dc1435ee531dffa1cefd31237ac6f7e3db
- merchant balance change wei: 10000000000000000 (expect 10000000000000000)
- paid(invoiceHash) on chain: true
- Paid event present: true invoiceHash=0x171291dc011b6309427841a7be6cba0d05924696106f379b31f923aad808d670 merchant=0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f payer=0xb9c49f02fbcfad4390a255f5647410e2e38d0d48
- staticCall swapped-payee: invoice signature does not match
- SWAPPED-PAYEE tx: 0x7df77df3e1102812471a8c961359b4cf1a69a7e29e550cb9091c43e8fafd8fe2 status=0 (expect 0) block=10947273 gasUsed(receipt)=556170
- explorer: https://explore.qore.network/tx/0x7df77df3e1102812471a8c961359b4cf1a69a7e29e550cb9091c43e8fafd8fe2
- staticCall replay: invoice already paid
- REPLAY tx: 0x6c6dd9dcbf8a9b662bcf86860b47571c2613a692669d249f4f24307e7b219163 status=0 (expect 0) block=10947277 gasUsed(receipt)=445605
- explorer: https://explore.qore.network/tx/0x6c6dd9dcbf8a9b662bcf86860b47571c2613a692669d249f4f24307e7b219163
- staticCall expired: invoice expired
- EXPIRED tx: 0xf1b113ea1b30ce4d956c94a371ed988a5e7cece37a3130191df4c4492da97573 status=0 (expect 0) block=10947278 gasUsed(receipt)=443369
- explorer: https://explore.qore.network/tx/0xf1b113ea1b30ce4d956c94a371ed988a5e7cece37a3130191df4c4492da97573

Gas note: Diana receipt `gasUsed` is floored at 50% of the gas limit, so
the receipt numbers above are upper bounds when the limit was loose; the
`eth_estimateGas` figure is the tighter estimate.

## Live tests (29 Nov 2026, Diana, v2 contract)

Payer: `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (deployer, open EVM window). Merchant: `0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f`.
Amount per invoice: 0.01 QOR (10,000,000,000,000,000 wei). Signatures over the PREFIXED bytes; swapped-payee reverts with BadMerchantSignature().

- contract: 0x52c2aea7f7ef598801f27d8b2f2ffefff9f5664e
- merchant: 0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f (payee for the genuine invoice)
- payer: 0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48 block: 10954818
- verify() genuine: merchant=0x205efa6971F1FcB6403a65EdC1f6CAFB9BCb826f registered=true possessionProven=true valid=true invoiceHash=0x942ebc2cb7a62b341545b090945f68c1b680a461453ce8e7da1b153df6722cf0
- invoiceHash: 0x942ebc2cb7a62b341545b090945f68c1b680a461453ce8e7da1b153df6722cf0
- staticCall genuine: would succeed
- pay eth_estimateGas: 611067
- GENUINE PAY tx: 0xc66d90a035076a4b092a260879a6d846a71b5a01d9e7f96014e0c4f585319267 status=1 block=10954820 gasLimit=672173 gasUsed(receipt)=606066
- explorer: https://explore.qore.network/tx/0xc66d90a035076a4b092a260879a6d846a71b5a01d9e7f96014e0c4f585319267
- merchant balance change wei: 10000000000000000 (expect 10000000000000000)
- paid(invoiceHash) on chain: true
- Paid event present: true invoiceHash=0x942ebc2cb7a62b341545b090945f68c1b680a461453ce8e7da1b153df6722cf0 merchant=0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f payer=0xb9c49f02fbcfad4390a255f5647410e2e38d0d48
- staticCall swapped-payee: BadMerchantSignature()
- SWAPPED-PAYEE tx: 0x88d1cc813518b44b682e65e6e110aaad3dd9f8b69ddc07625b4b415eebf12a1b status=0 (expect 0) block=10954822 gasUsed(receipt)=575564
- explorer: https://explore.qore.network/tx/0x88d1cc813518b44b682e65e6e110aaad3dd9f8b69ddc07625b4b415eebf12a1b
- staticCall replay: invoice already paid
- REPLAY tx: 0x6efb4003870b6804e2ce190a1a6a39189d5c4bd38fd84aa940a3a6152b0de492 status=0 (expect 0) block=10954826 gasUsed(receipt)=453367
- explorer: https://explore.qore.network/tx/0x6efb4003870b6804e2ce190a1a6a39189d5c4bd38fd84aa940a3a6152b0de492
- staticCall expired: invoice expired
- EXPIRED tx: 0xcd88f8b51022450fb51589f6d46e847d5bb38422568b829ac3df25451b171ac8 status=0 (expect 0) block=10954829 gasUsed(receipt)=450846
- explorer: https://explore.qore.network/tx/0xcd88f8b51022450fb51589f6d46e847d5bb38422568b829ac3df25451b171ac8
- SHA-256 orderIdHash: 0x1d9cff59be0c873da89ea0b9783c45195a08a3622f760cd3819e373748802a48 (keccak256 would be 0xb8fd317149fd4681dc57f974b42f6271ac25dccce608507d396342d15f1d7e58)
- staticCall sha256-binding: orderId hash does not match orderId
- SHA256-BINDING tx: 0x9e306615049a0c3d17b6b90756015e3490b86e20aa8ebd463cabe946a2065d28 status=0 (expect 0) block=10954831 gasUsed(receipt)=356546
- explorer: https://explore.qore.network/tx/0x9e306615049a0c3d17b6b90756015e3490b86e20aa8ebd463cabe946a2065d28

Gas note: Diana receipt `gasUsed` is floored at 50% of the gas limit, so
the receipt numbers above are upper bounds when the limit was loose; the
`eth_estimateGas` figure is the tighter estimate.

## Test loop 1 — fix verification (29 Nov 2026, real wallets)

Fixes committed in `2513004` (T-1–T-6, P-1) and verified live below; hero
receipt + snapshot updated in the follow-up commit. All txs below are on
the v2 contract `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e`, payer
`0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (deployer, via QoreX coin-60
account `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`), merchant/payee
`0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f`.

- demo-001 paid live by the test executor (test loop 1 pass 1):
  tx `0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e`,
  block 10960770, status 1, Paid-event digest
  `0x8dc0ffd431da630230c71ab5adb3a863356fbcb2ca667be9964b06863e1bce1e`.
  That consumed the fixture, so it rotated to demo-002 (orderId `demo-002`,
  orderIdHash `0xe083832d8b77443b067f8bea8bbbf1709c7f5fba71419e95fbfd0c513bf69c63`,
  expiryBlock 12962405, nonce 1447939985, digest
  `0xa6e9d42fbeca239f01a94f7a0f76921c74ba530c24376fbce7424b2581afb635`,
  signature 4627 bytes, `Checkout.verify` = true, `paid()` = false at issue;
  generator: `script/gen_demo_fixture.mjs`).
- T-2 merchant sign (live `/merchant` via QoreX): QoreX returns a hybrid
  object — the top-level `signature` is the 64-byte classical half; the fix
  takes `pq.signature` (base64 → 4,627 bytes). Register-shop signature for
  `tillmark:merchant|FixProbe|0xb9c49f…`: 4,627 bytes, sha256
  `dd25c79a07bd035ff154ba80661ddd07d954c4e19e88d9f86e04b494782ab4b7`,
  `pqcVerify` = valid on the prefixed message. Deployer key PoP = false, so
  `Checkout.verify` still returns valid = false for the deployer as
  merchant — `pqcVerify` is the acceptance, stated honestly on the page.
  Invoice sign (order FIX-001) reached the post-sign branch with no 64-byte
  error.
- T-4 demo-002 live, all three legs:
  - Tamper on the UNPAID fixture: tx
    `0x290fd036d5000854e7681eb076f69f66138f44a49b38e192fa7fe3d13412c7f5`,
    block 10964471, status 0, gasUsed 589108 — reverted
    `BadMerchantSignature: invoice signature does not match`. No funds moved.
  - Genuine pay: tx
    `0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a`,
    block 10964508, status 1, gasUsed 616730. Paid event emitted for digest
    `0xa6e9d42fbeca239f01a94f7a0f76921c74ba530c24376fbce7424b2581afb635`,
    merchant `0x205e…826f`, payer `0xB9c4…0D48`; `paid()` = true after.
  - Tamper on the NOW-PAID fixture: tx
    `0xa5770b4515b5d1b2669477743cf43438d6b6525a7d0c97532707167700161b16`,
    block 10964547, status 0, gasUsed 589108 — STILL reverts
    `BadMerchantSignature`, not "already paid". This proves `pay()` checks
    `paid[]` for the submitted body, and the tampered body has a different
    digest — so no demo-003 rotation was needed. `paid()` stays true.
  - Two more tampered-body tampers on demo-002, both re-checked on chain
    in test-loop-3 (status 0, gasUsed 589108, 0 logs, replay reverts with
    `0xc3361151` = `BadMerchantSignature` selector; both listed on `/check`):
    `0x37854d82abf85df00dc6b3a73aa1918bef8e1600f37b692dfb3b3f7031d1b1b3`
    block 10965631 and
    `0x8ca240626563a13fa6b09bb3a9240a88a1d4489b8d73fc1d5e6023a39c79df9a`
    block 10966891. No funds moved in either.
- T-3: fresh load of `/pay/demo` before the pay showed "Paid on chain: no —
  paid() is false" + Status Unpaid; after the pay, reload shows "Paid on
  chain: yes — paid() is true for this invoice digest, so it cannot be paid
  again" + Status Paid + Pay button disabled ("Already paid on chain").
- T-5: `/judges` at 390px in real Chrome: `documentElement.scrollWidth`
  375, `body.scrollWidth` 375 (≤ 390). No clipping.
- T-1: MetaMask STILL flags `tillmark.vercel.app` "Malicious — flagged as
  unsafe" on a fresh connect (screenshot
  `~/workspace/chrome-machine/demos/testloop1/fix-mm2-flag.png`); the
  connect alert offers no "Report an issue" link. The pre-connect honest
  note renders on `/pay/demo` when disconnected. Full audit + filing steps:
  `docs/METAMASK_FLAG.md`. The support ticket itself is NOT filed — it needs
  the site owner in MetaMask's support chat.
- P-1: `/merchant` banner reads LIVE (day-1 probe A, 29 Nov 2026).

Rig notes for the next live run (learned the hard way, 29 Nov 2026):
- The proxy bridge `scripts/proxy.js` dies after ~1–2h (page RPC preflight
  then throws before any wallet call — silent no-broadcast). Restart it by
  PID and re-check `curl -x http://127.0.0.1:8888 https://tillmark.vercel.app/`
  returns 200 before any live run.
- QoreX sends need THREE things at once: the coin-60 account ACTIVE
  ("Your accounts" → "Use Ethereum account"), the network on Diana testnet
  (Developer mode → "Switch to testnet (diana)"), and the wallet unlocked
  (it locks after ~1 min idle). A 4100 refusal names the missing one:
  coin-118 active → "only accounts imported from MetaMask (coin type 60)
  can send"; wrong network → the wrong-network message. QoreX takes one
  request at a time — wait for the connected state before firing a send,
  or the send dies with "a request from this site is already waiting".
- `:9226` is shared with other agents (a rekey-app tab was open throughout);
  their pending QoreX prompts and transactions interleave with Tillmark's
  (payer nonces 111/113/115/117 in this run were theirs).

## Snapshot update — 18 refusals (29 Nov 2026)

The recorded snapshot (`apps/web/public/snapshot.json`) said 6 paid /
14 refused / 6 signed, but the /check page already listed evidence for
more refusals than the snapshot counted. The count was wrong, not the
evidence: the four demo-002 tampers from test loop 1 (swapped payee
`0x290fd036…` block 10964471, swapped payee on the paid fixture
`0xa5770b45…` block 10964547, tampered body `0x37854d82…` block 10965631,
tampered body re-run `0x8ca24062…` block 10966891 — all four reverted
`BadMerchantSignature`, 0 logs, no funds moved) were listed on /check
but never added to the snapshot, while the ten v1 refusals and the v2
SHA-256 binding refusal (`0x9e306615…` block 10954831) were in the
snapshot but missing from /check.

Fix: every refusal tx (the 14 old + the 4 demo-002 tampers = 18) was
re-checked on chain with `cast receipt` — all 18 return status 0, and
the blocks match the ones recorded here. The snapshot now reads
6 paid / **18 refused** / 6 signed with all 18 hashes in
`refusal_txs`, and /check lists all 20 receipts (2 pays + 18
refusals), so the ledger, the snapshot and /check agree exactly. A
vitest regression (`src/lib/__tests__/snapshot.test.ts`) now fails the
build if the snapshot counts ever drift from the hash lists again, or
if a refusal hash in the snapshot is missing from /check.
