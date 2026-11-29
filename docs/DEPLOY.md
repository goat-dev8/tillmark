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
