# Tillmark — audit notes (two-stage QCAI)

Status: 29 Nov 2026. **QCAI Stage 1 has NOT been run yet — attempt
documented below; it needs a signed-in dashboard session (see GAP).**
Contract: `TillmarkCheckout`, deployed on Diana at
`0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e`
(deploy tx `0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c`).
Source: `contracts/TillmarkCheckout.sol` (Solidity 0.8.24, no dependencies).

> **v2 source note — REDEPLOYED 29 Nov 2026.** The v2 source is now the
> deployed contract: `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e`
> (deploy tx
> `0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c`,
> block 10954801; `eth_getCode` 12,160 bytes, byte-identical to the
> source build, code hash
> `0xd1276827492feb1d73c3b805cce5340578937f930e4e94ec99555d91e9fefd3d`).
> `pay()` verifies the **prefixed** signed bytes (QoreX `signArbitrary`
> format) and reverts with the custom error `BadMerchantSignature()` on
> mismatch; new are `verify()` (live eth_call signature check),
> `registerMerchant()` + the `merchants` registry, and
> `verifyMerchantRegistration()`; `_parseInvoice` binds `orderId` to
> `orderIdHash` before any signature check. Forge suite for this source:
> **44/44 pass** (v1 was 19/19). Live v2 evidence (genuine pay +
> swapped-payee / replay / expired / SHA-256-binding reverts, all with
> tx hashes): `docs/DEPLOY.md`. A QCAI run now audits the v2 source.

## Where the PQC checks live

| Call | Location | What it protects | Tests covering it |
|---|---|---|---|
| `pqcKeyStatus(merchant)` at `0x…0a02` | `pay()`, after the cheap checks (sig length, parse, chain/contract, expiry, paid, value) | The merchant's key must be **registered, ML-DSA-87 (`algorithmId == 1`), 2592 bytes, and possession-proven**. A legacy (PoP-less) key or an unregistered merchant cannot receive a payment through this contract. | `test_unregisteredMerchantReverts`, `test_legacyPoplessMerchantReverts`, `test_wrongAlgorithmReverts`, `test_shortPubkeyReverts` |
| `pqcVerify(pubkey, signature, message)` at `0x…0a01`, args `(pk, sig, msg)` | `pay()`, after the key-status checks | The invoice bytes (merchant, payee, amount, denom, order id hash, expiry, nonce, contract, chain) are exactly what the merchant's ML-DSA-87 key signed. Any swap of payee, amount, or order id changes the rebuilt message and fails verification. | `test_paySucceeds`, `test_swappedPayeeReverts`, `test_swappedAmountReverts`, `test_swappedOrderIdReverts`, `test_wrongKeyReverts`, `test_mockRejectsNonRegisteredTriple` |
| Length check on precompile return data before `abi.decode` | both calls above (`ret.length >= 160` for key status, `>= 32` for verify) | An inactive (or non-QoreChain) precompile returns success with empty data; decoding that would revert confusingly or, in a hand-rolled call, be misread. Fail closed with "precompile not active". | Unit tests etch a mock at both addresses; the empty-return case is a code-read check (no live test — the precompiles are active on Diana; see probes). |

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

## QCAI audit — GAP (Stage 1 not run — attempted 29 Nov 2026, blocked on dashboard sign-in)

Per the fest FAQ ("QCAI audit (Post-Quantum dApp track)"), the audit is run
through the project page with an **EVM/Solidity setting** (e.g. "Ethereum
(EVM/Solidity)"); the "QoreChain (CosmWasm + PQC)" setting is for CosmWasm
contracts and reports a "mismatch" on Solidity. Reports go in
`docs/audit/` (PDF, dated), this file maps each finding to its fix /
regression test / false-positive rationale, and the README + project page
point at it. Stage 2 is a second run after every Stage 1 finding is
worked through.

**Attempt, 29 Nov 2026 (by the gap-closure agent):** QCAI was researched
before concluding it is blocked, not merely skipped:

- Fest FAQ (`https://build.qorechain.io/faq`, section "QCAI audit
  (Post-Quantum dApp track)", read 29 Nov 2026) confirms the setting
  rule above, that Stage 2 is a second run after working through every
  Stage 1 finding, that there is NO submission field for the audit (it
  lives in the repo), and that the same setting must be used for both
  stages so the reports can be compared. It also says the audit score is
  NOT fed into judging automatically and that "Not scored" for quantum
  readiness is expected on EVM settings.
- QoreChain's own site (`https://www.qorechain.io/`, read 29 Nov 2026)
  states both QCAI tools — the Smart Contract Generator and the Smart
  Contract Auditor — are available at `dashboard.qorechain.io`.
- Other entrants' pages confirm the shape of a completed run: a QCAI
  audit link looks like
  `https://dashboard.qorechain.io/audits/QCAIA-1795645590445-DF0CEDA6`
  (score + findings + report PDF), with reports in the repo under
  `docs/audit/`.
- **What was tried and what happened:** fetching
  `https://dashboard.qorechain.io/audits` returns only a JavaScript
  application shell ("Loading...") — the dashboard is a signed-in web
  app. There is NO CLI, public API, or submission endpoint for QCAI
  anywhere in the docs, the FAQ, or the SDKs I could reach. A subagent
  cannot operate a signed-in browser/dashboard session, so Stage 1 could
  not be run from here.

**Exactly what is needed, and from whom:** a person (the user, or any
agent running in the user's browser with the user's dashboard session)
signed in at `https://dashboard.qorechain.io` must:

1. Open QCAI → Smart Contract Auditor.
2. Upload the audited source: `contracts/TillmarkCheckout.sol` (Solidity
   0.8.24, no dependencies — upload the file as-is; if the auditor wants
   a single flattened file, flatten it first and keep that exact file).
3. Choose the **"Ethereum (EVM/Solidity)"** setting. Do NOT choose
   "QoreChain (CosmWasm + PQC)" — on Solidity it reports a "mismatch",
   which is not a finding about the contract.
4. Run it (Stage 1), save the report PDF to `docs/audit/` with its date
   (e.g. `docs/audit/stage-1-2026-11-30.pdf`), and record the score +
   every finding in this file with, for each finding: fixed (with the
   regression-test name) / false positive (with the reason) / no contract
   change needed (with the reason).
5. After every Stage 1 finding is worked through, run Stage 2 with the
   SAME setting, save its PDF to `docs/audit/`, and record it here the
   same way. Zero findings is not required.
6. Add one line to the README and to the "How it's made" field of the
   project page pointing at `docs/audit/` + this file.

**Schedule warning:** the deadline is 2 Dec 2026 23:59 UTC. A two-stage
audit plus fixes in the remaining ~3 days is tight — prior notes record
that another entry's five QCAI stages took weeks. Stage 1 alone is still
worth doing (it is the track's required evidence and the single biggest
missing item for this project); if Stage 2 cannot finish in time, say so
in this file rather than claiming it.

## Self-review notes (not QCAI findings)

- Pay gas is ~611k on v2 (`eth_estimateGas` 611,067; receipt gasUsed
  606,066), not the ~250k guessed in the plan. Callers must use
  estimate + headroom (≈672k); a 500k limit runs out of gas before the
  revert reason (observed live on the first swapped-payee attempt).
  (v1 measured ~590k: estimate 590,512–590,800, receipt gasUsed
  585,511–585,799.)
- Diana receipt `gasUsed` is floored at 50% of the gas limit; the numbers
  above use tight limits so the floor does not bind on the genuine pays.
