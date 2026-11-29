# Tillmark — audit notes (two-stage QCAI)

Status: 29 Nov 2026. **QCAI Stage 1 has NOT been run yet — see GAP below.**
Contract: `TillmarkCheckout`, deployed on Diana at
`0x404d346148ca754257F6c24e673afA4bd32617B9`
(deploy tx `0xd90c7c7ff79bba42c1d3b7c2e1fc45667a93216497c709e05e0f33a384f34dc9`).
Source: `contracts/TillmarkCheckout.sol` (Solidity 0.8.24, no dependencies).
Tests: `forge test` — 19/19 pass (see "Tests" below).

## Where the PQC checks live

| Call | Location | What it protects | Tests covering it |
|---|---|---|---|
| `pqcKeyStatus(merchant)` at `0x…0a02` | `pay()`, after the cheap checks (sig length, parse, chain/contract, expiry, paid, value) | The merchant's key must be **registered, ML-DSA-87 (`algorithmId == 1`), 2592 bytes, and possession-proven**. A legacy (PoP-less) key or an unregistered merchant cannot receive a payment through this contract. | `test_unregisteredMerchantReverts`, `test_legacyPoplessMerchantReverts`, `test_wrongAlgorithmReverts`, `test_shortPubkeyReverts` |
| `pqcVerify(pubkey, signature, message)` at `0x…0a01`, args `(pk, sig, msg)` | `pay()`, after the key-status checks | The invoice bytes (merchant, payee, amount, denom, order id hash, expiry, nonce, contract, chain) are exactly what the merchant's ML-DSA-87 key signed. Any swap of payee, amount, or order id changes the rebuilt message and fails verification. | `test_paySucceeds`, `test_swappedPayeeReverts`, `test_swappedAmountReverts`, `test_swappedOrderIdReverts`, `test_wrongKeyReverts`, `test_mockRejectsNonRegisteredTriple` |
| Length check on precompile return data before `abi.decode` | both calls above (`ret.length >= 128` for key status, `>= 32` for verify) | An inactive (or non-QoreChain) precompile returns success with empty data; decoding that would revert confusingly or, in a hand-rolled call, be misread. Fail closed with "precompile not active". | Unit tests etch a mock at both addresses; the empty-return case is a code-read check (no live test — the precompiles are active on Diana; see probes). |

## Other checks in `pay()` (in order)

1. `signature.length == 4627` — off-by-one and truncation rejected before
   any precompile call (`test_shortSignatureReverts`,
   `test_signatureLengthOffByOneReverts`).
2. Strict sequential parse of the canonical JSON invoice (fixed key order,
   lowercase-hex addresses/hashes, decimal numbers). Malformed input
   reverts (`test_malformedInvoiceReverts`). The orderId string scanner
   honours backslash escapes, so a quote inside orderId cannot inject a
   fake field (`test_orderIdQuoteInjectionCannotRedirectPayee`).
3. `chainId == block.chainid`, `contract == address(this)`,
   `denom == "uqor"`, `version == "tillmark-invoice-v1"`
   (`test_wrongContractReverts`; chain check covered by the same path).
4. `block.number < expiryBlock` (`test_expiredInvoiceReverts`; also live:
   tx `0x25212df77fdb4990221ed01e26ef32aea3cb4388694dbcd6ebe03fb065bf5d7d`).
5. `paid[invoiceHash]` single-use (`test_replayedInvoiceReverts`; also
   live: tx `0x780ce4c96753f4353c9d9f557f95eb67ab4b7767358bb659fc89109129bd9f62`).
6. `msg.value == amount` (`test_wrongValueReverts`).
7. Checks-effects-interactions: `paid` is marked **before** the transfer;
   a minimal reentrancy guard wraps `pay()`
   (`test_reentrancyAttemptFails` — a malicious payee's re-entry reverts
   and it is paid exactly once).

## Threats NOT covered by the contract (documented, by design)

- **Payer authorisation.** Every EVM sender on current Diana needs a
  registered PQ key AND an open EVM window (probes P0.4). The contract
  cannot open a window for the payer; the frontend must guide the payer
  to register a key and open a window covering this contract first.
- **Merchant key rotation.** Rotating a merchant key closes its windows
  and invalidates invoices signed with the old key (they fail
  `pqcKeyStatus`/`pqcVerify` against the new key). Old-key invoices are
  not grandfathered.
- **Off-chain invoice server.** The QR/link server serves the body and
  the signature; both are public by design and the signature is verified
  on chain, so a compromised server cannot redirect a payment — it can
  only withhold an invoice (availability, not theft).
- **Zero-amount invoices.** Allowed (schema allows `"0"`); no value moves
  and the invoice is still marked paid. No theft vector.

## Tests

- `forge test` (Foundry 1.10.1, `--ffi` via `foundry.toml`): **19 passed,
  0 failed** (29 Nov 2026). The mock precompiles accept ONLY exact
  (pk, sig, msg) triples from real ML-DSA-87 fixtures generated with
  `@qorechain/pqc` 0.2.3 (`test/helpers/pqc.mjs`); the mock never accepts
  an arbitrary signature (`test_mockRejectsNonRegisteredTriple`).
- Live on Diana: genuine pay succeeds twice (txs `0x7d8a79af…`,
  `0x99b1b7ba…`); swapped-payee, replay, and expired payments revert on
  chain (see `docs/DEPLOY.md`). Full probe record: `probes/PROBES.md`.

## QCAI audit — GAP (Stage 1 not run)

Per the fest FAQ ("QCAI audit (Post-Quantum dApp track)"), the audit is run
through the project page with an **EVM/Solidity setting** (e.g. "Ethereum
(EVM/Solidity)"); the "QoreChain (CosmWasm + PQC)" setting is for CosmWasm
contracts and reports a "mismatch" on Solidity. Reports go in
`docs/audit/` (PDF, dated), this file maps each finding to its fix /
regression test / false-positive rationale, and the README + project page
point at it. Stage 2 is a second run after every Stage 1 finding is
worked through.

**Why not run yet:** no QCAI invocation is accessible from this agent's
tools — there is no CLI, API, or submission endpoint documented anywhere
I could reach; the run happens through the fest project page (browser /
dashboard), which a subagent cannot operate. Publishing is also frozen
at the time of writing, so the Stage 1 run is deferred until the freeze
lifts and the project page flow is available. When it runs: use the
EVM/Solidity setting, keep the same setting for Stage 2, and record the
score + findings here with the regression-test name for each fix.

## Self-review notes (not QCAI findings)

- Pay gas is ~590k (`eth_estimateGas` 590,512–590,800; receipt gasUsed
  585,511–585,799), not the ~250k guessed in the plan. Callers must use
  estimate + headroom (≈650k); a 500k limit runs out of gas before the
  revert reason (observed live on the first swapped-payee attempt).
- Diana receipt `gasUsed` is floored at 50% of the gas limit; the numbers
  above use tight limits so the floor does not bind on the genuine pays.
