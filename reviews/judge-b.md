# Judge B — Security + Tests + Frontend QA Review: Tillmark

- **Role:** Judge B (security, tests, frontend QA). Read-only reviewer — no code, contract, or frontend file edited.
- **Date:** 29 Nov 2026 (Pass 1, ~02:35 EET).
- **Sources audited:** `~/workspace/user/files/CHECKOUT_PLAN.md` (§2 architecture, §4 pitfalls, §6 honesty rules), `~/workspace/user/files/IDEAS_FRIEND.md` idea 2, `~/workspace/user/files/SKILL.md` (§8 process, §10 QA checklist), `~/workspace/user/files/patterns.md` (§6 Playwright capture + checks scripts).
- **Worktree state at Pass 1:** scaffolding only. Web app skeleton exists (`apps/web/`: Vite + React + Tailwind config, `src/lib/signatureFixture.json`, `public/snapshot.json`, `.env.example`, `.gitignore`); `contracts/`, `test/`, `script/`, `probes/`, `docs/` are empty; no `.sol` file, no test file, no CLI, no deployed contract. **No Pass 2 verification has been run. Everything below marked NOT YET VERIFIED is unbuilt, not failed.**
- **Naming rule in force:** this file contains no competitor or competing-project names (generic phrasing only). Any named comparison, if needed, goes only in the judge's report message, never in a repo file.

---

## 1. Threat-model audit table

The plan's Phase 2 attack list (CHECKOUT_PLAN.md §3 Phase 2) covers: swapped payee, swapped amount, swapped order id, expired invoice, replayed invoice, unregistered merchant, legacy (PoP-less) merchant, wrong key, short signature, 4627-byte length off by one. Live tests repeat the same list on Diana.

| # | Attack / failure mode | Covered by plan's test list? | Verdict | Notes / required test |
|---|---|---|---|---|
| 1 | Swapped payee | YES (attack test + live) | Covered | Must assert exact revert reason, and that no funds move. |
| 2 | Swapped amount | YES | Covered | Include both increase and decrease of amount. |
| 3 | Swapped order id | YES | Covered | Also test same order id, different merchant (see §2 #7). |
| 4 | Expired invoice | YES (partial) | **Gap — boundary + TTL** | No test for pay at exactly `expiryBlock` (allowed or not must be specified and tested); no maximum TTL, so an invoice can be valid effectively forever (see §2 #4). |
| 5 | Replayed invoice (sequential second pay) | YES | Covered | Must assert second pay reverts AND `paid` stays true AND no second transfer. |
| 6 | Concurrent double-pay / front-running a pay | NO | **MISS** | Two payers (or one payer twice) in the same block; front-runner pays someone else's invoice and becomes the recorded `payer`. Invoice has no designated-payer field. See §2 #5. |
| 7 | Cross-contract replay (same invoice on a different Tillmark deployment) | NO | **MISS — HIGH** | Message binds `chainId` + contract address, but the plan never requires the contract to enforce `chainId == block.chainid` and `contract == address(this)` as explicit checks. If the contract rebuilds the message from decoded invoice fields instead of its own values, a redeploy at the same address on another chain (same deployer nonce / CREATE2) replays. See §2 #2. |
| 8 | Cross-chain replay (same contract address, different chain) | NO | **MISS — HIGH** | Same root cause as #7. |
| 9 | Reentrancy (malicious payee re-enters `pay()` during transfer) | NO — plan mandates guard + checks-effects-interactions (Phase 1) but Phase 2 lists **no reentrancy test** | **MISS** | Required: payee = contract that re-enters `pay()` in its fallback, and payee that re-enters via a second invoice. Marking `paid` before transfer must be proven by a failing re-entry, not asserted by code reading. See §2 #6. |
| 10 | Payee rejects ETH / transfer failure | NO | **MISS** | Payee contract with reverting / non-payable fallback must cause the whole `pay()` to revert with `paid` still false. If transfer uses low-level `.call` and ignores the return value, funds are lost and the invoice is wrongly marked paid. See §2 #6. |
| 11 | Overpayment (`msg.value > amount`) / underpayment | NO (only equality is stated) | **MISS** | Both must revert; overpayment must NOT be silently kept or partially refunded without a specified rule. |
| 12 | Zero-amount invoice / zero-address payee | NO | **MISS** | `payee == address(0)` must revert (else funds are burned). `amount == 0` must be a deliberate decision: a free `Paid` event pollutes the merchant dashboard's paid count. |
| 13 | Wrong key (sig by a different registered merchant's key) | YES ("wrong key") | Covered (partial) | Must distinguish: sig by merchant B's key presented for merchant A; and sig valid for a *different invoice* reused on this one (cross-invoice sig reuse). The second case is not listed. |
| 14 | Signature malleability / garbage 4627-byte sig / empty sig | PARTIAL (length off-by-one only) | **Gap** | ML-DSA-87 is deterministic, so classic ECDSA malleability does not apply the same way — but the plan has no test for: correct-length garbage sig, empty sig, sig with trailing bytes appended, sig valid for a different message. Each must revert with a clean reason, not an opaque precompile revert. |
| 15 | Unregistered merchant / legacy PoP-less merchant | YES | Covered | Also test merchant whose key exists but `possessionProven == false` after a rotation edge (see #18). |
| 16 | Wrong `algorithmId` in `pqcKeyStatus` | NO | **MISS** | `pqcKeyStatus` returns `(registered, algorithmId, pubkey, possessionProven)`. The contract must check `algorithmId` equals the ML-DSA-87 id, not just `possessionProven`. A key registered under a different algorithm must revert. |
| 17 | Malformed / short `pqcKeyStatus` return data | PARTIAL (plan mentions a length check) | Gap | No test listed for short/empty return data. Must revert, never default to "not proven". |
| 18 | Merchant key rotation invalidating outstanding invoices | NO (plan §4 says only "Document it") | **MISS — HIGH (availability)** | Rotation closes the EVM window and old-key invoices become unverifiable. No re-issue flow, no grace period, no test, no UX for a payer holding a dead QR. See §2 #3. |
| 19 | Decimal confusion: uqor 6 decimals vs EVM 18 decimals | PARTIAL (plan §4: "convert once, in one function, and test it") | **Gap — HIGH** | The plan never pins the canonical unit of `amount` in the signed message, nor which side owns the conversion. See §2 #1. |
| 20 | Unknown / free-form `denom` | NO | **MISS** | Contract must reject any `denom` other than the one expected value; a free string in the message also admits `|`-separator ambiguity (see #22). |
| 21 | Invoice-substitution via the invoice server (`/i/<id>`) | NO | **MISS — HIGH** | Payer fetches body + sig from a URL. Plan never requires the payer to check the fetched body against the QR's 32-byte digest. A compromised server can substitute a *different genuinely merchant-signed* invoice and on-chain verification will still pass. See §2 #8. |
| 22 | Message-encoding ambiguity (`|`-joined fields) | NO | **Gap** | `denom` is a free string; a value containing `\|` shifts fields. Order-id hash is fixed-width, but the encoding is not length-prefixed. Low probability, must be pinned: either restrict `denom` to an allow-list or use length-prefixed / fixed-width encoding. |
| 23 | `paid` map key definition (`invoiceHash`) | NO — plan says only "stores `paid[invoiceHash]`" | **MISS** | `invoiceHash` is never defined. If it is `orderIdHash` alone, two merchants with the same order id collide and one blocks the other. Must be `keccak256` of the full canonical message (or full invoice body). Test: same order id, different merchants, both payable. |
| 24 | Nonce semantics | NO | **Gap** | Nonce is in the message but its role is unspecified: not checked for uniqueness, not merchant-scoped, not monotonic. If the `paid` map is keyed by full invoice hash, the nonce adds nothing — say so, or give it a defined role (per-merchant sequence, enforced on chain or at signing). |
| 25 | Expiry manipulation (block-number games) | PARTIAL ("expired invoice" only) | Gap | `BLOCKHASH` is correctly avoided. Remaining: no test for `expiryBlock == 0`, expiry in the past at signing time, or expiry so far in the future it never binds (see #4). Block numbers are monotonic on Diana, so validator manipulation is a minor risk; the real risk is the missing TTL cap. |
| 26 | Gas griefing (4627-byte calldata + precompile input) | PARTIAL (P0.3 measures gas) | Gap | Plan budgets "about 85k–90k for the precompile call plus calldata" and "~250k" gas limit as a starting guess. Calldata alone is 4627 bytes × 16 gas ≈ 74k gas; the precompile input also carries the 2592-byte pubkey. The estimate looks low and is unmeasured. Plus: receipt `gasUsed` is floored at 50% of the gas limit (§4), so an over-generous limit overcharges the payer. No test for `eth_estimateGas` accuracy on the pay call, and no rule for what gas limit the frontend sets. |
| 27 | Payer griefing (spam / dust) | NO | Low | Invalid-sig `pay()` calls cost the attacker gas and change no state. Noted, no fix needed beyond reverting cheaply (length checks before precompile calls). |
| 28 | Funds stuck in the contract (payee == contract address; accidental sends; no withdraw/rescue) | NO | **MISS** | Plan names no owner, no pause, no rescue function. Funds sent to the contract as payee, or accidentally transferred to it, are stuck forever. Decision required: immutable with no rescue (state it) or a rescue path. Same for upgradeability: a discovered bug can only be fixed by redeploy + re-issue. |
| 29 | Payer EVM-window failure ("Missing or invalid parameters") | PARTIAL (§4 pitfall + §2 payer caveat) | Gap | Detection + guidance is required in the payer page, but no test is listed for: PQ-registered payer without an open window, window with the checkout contract missing from targets, expired window. Frontend must surface the exact error text and the fix (open a window listing the contract). |
| 30 | QR chunking / frame reassembly | NO (deferred to P0.5) | Gap | If the signature travels in chunked frames, frame order/duplication/reassembly is untested. The reassembled payload must be checked against the QR digest before paying. |
| 31 | `orderIdHash` reversibility / privacy | NO | Low | Invoice body + sig are public by design (amounts, merchant, order ids visible on chain and on the invoice server). `orderIdHash` is a hash, but a guessable sequential order id is enumerable. State the privacy position in the README; never put customer PII in the order id. |
| 32 | Short signature / length off-by-one | YES | Covered | Must test both 4626 and 4628 bytes, and confirm the check is `== 4627`, not `>=`. |

**Coverage count:** of the 32 rows, 6 are fully covered by the plan's test list, 8 are partial, and 18 are missed or unspecified. The plan's Phase 2 list is a good start but is not a threat-model-complete test plan.

---

## 2. Missing-attack list (ordered by severity)

### M1 — Decimal/unit ambiguity: the canonical unit of `amount` is never pinned (HIGH — direct fund loss)
- Plan §4 says "convert once, in one function, and test it" but never states the unit of `amount` inside the signed message, nor which side owns the conversion (merchant CLI vs contract).
- The contract compares `msg.value == amount`. `msg.value` is in wei (18 decimals). If the merchant signs `amount` in uqor (6 decimals) and the contract compares raw, every payment fails — or, worse, if one side converts and the other does not, a 2.5 QOR invoice (2,500,000 uqor) can be satisfied with 2,500,000 wei — a 10^12 underpayment that passes the equality check and pays the merchant ~nothing while the invoice is marked paid.
- **Early concrete evidence this is already live in the scaffolding:** `apps/web/src/lib/signatureFixture.json` carries `amountWei: "2500000000000000000"` (2.5 QOR in wei) alongside `denom: "uqor"`. The field name says wei, the denom label says uqor (6 decimals). Both cannot be the unit. If any consumer trusts the denom label and converts, it underpays by 10^12.
- **Fix required:** pin in the spec, in one sentence, e.g. "`amount` in the signed message is always wei (10^18 per QOR); the merchant CLI converts uqor→wei exactly once; the contract never converts." Add a test with a non-round amount (e.g. 1.234567 QOR = 1,234,567 uqor = 1.234567e18 wei) and a test rejecting sub-uqor precision (must reject, never truncate). The `denom` field must be validated against the single expected value (see M7).

### M2 — Cross-chain / cross-contract replay: no explicit `chainId` / contract-address enforcement (HIGH)
- The message binds `chainId` + contract address, but binding in the message only protects if the contract rebuilds the message from **its own** values (`block.chainid`, `address(this)`), not from the decoded invoice fields. The plan (§2) says the contract "rebuilds the message" without saying which values it uses.
- If the contract decodes `chainId` and contract address from the invoice body and inserts them into the message, an attacker replays the identical invoice on another chain where a Tillmark deployment sits at the same address (same deployer nonce / CREATE2 can produce it), or on a redeployed contract, and verification passes.
- **Fix required:** contract must `require(decoded.chainId == block.chainid)` and `require(decoded.contract == address(this))` (or, better, rebuild the message using `block.chainid` and `address(this)` directly and never trust the decoded copies). Add a test: same invoice submitted to a second deployment on the same chain must revert; a test asserting the check uses `block.chainid`, not the invoice field. Testnet-only scope mitigates the real-world exposure today, but the design must state the invariant — a mainnet or multi-chain future inherits it silently.

### M3 — Invoice substitution via the invoice server (HIGH)
- Plan §2 step 3–4: the QR/link carries the body plus a 32-byte digest; the signature is served from a URL (`/i/<id>`), and the payer fetches body + signature and pays. The plan never requires the payer to verify the fetched body against the QR's digest.
- On-chain verification cannot catch this: if a compromised (or malicious) invoice server substitutes a *different genuinely merchant-signed* invoice — e.g. a higher-amount invoice the same merchant signed for another order — `pqcVerify` passes, `msg.value == amount` passes (the payer is shown the substituted amount, or the payer's UI trusts the server), and the payer pays the wrong invoice.
- **Fix required:** the payer flow must (a) define the QR digest as the hash of the full canonical message, (b) recompute it from the fetched body and refuse to pay on any mismatch, before calling the contract, and (c) show the verified body (payee, amount, order id, expiry) from the QR-bound data, not from the server response alone. Add a test: server returns a different valid invoice for the same id → payer refuses, no transaction sent. Same rule applies to chunked-QR reassembly.

### M4 — Key rotation kills outstanding invoices; no max TTL (MEDIUM-HIGH — availability / denial of service)
- Plan §4 notes rotation "closes the merchant's EVM window and invalidates old-key invoices. Document it." Documentation is not a mitigation.
- After a rotation, every outstanding signed invoice becomes unverifiable (`pqcKeyStatus` returns the new key; the old signature fails). Payers holding printed QRs get reverts with no recourse path, and the merchant has no defined re-issue flow.
- Compounding it: there is no maximum TTL, so an invoice can carry an `expiryBlock` effectively never reached — the compromise window for a leaked merchant key is unbounded, and a long-lived invoice stays payable long after the merchant considers it dead.
- **Fix required:** (a) cap TTL at signing time (e.g. reject `expiryBlock` more than N blocks ahead — pick N and write it down) and test it; (b) define and test the rotation path: re-issue flow for outstanding invoices, and a payer-facing error that distinguishes "invoice expired" from "merchant key changed — ask the merchant for a fresh invoice"; (c) add a rotation test: rotate the merchant key, then confirm the old invoice reverts and a freshly signed invoice pays.

### M5 — No designated payer; front-running a pay changes who is recorded as payer (MEDIUM-HIGH)
- The invoice has no payer field: anyone holding the QR can pay any invoice. That is the intended QR-checkout model, but it has two unexamined consequences:
  1. A front-runner can pay a victim's invoice first (spending their own funds to do it). The victim's transaction then reverts (wasted gas), the order is marked paid, and the `Paid` event records the front-runner as `payer` — the merchant's fulfilment logic, if it keys off `payer`, ships to the wrong person.
  2. Two honest payers paying concurrently (same block) — only one succeeds; the other loses gas and gets a confusing revert.
- **Fix required:** decide explicitly and write it down — either (a) add an optional payer field to the invoice (`address(0)` = anyone; non-zero = only that address may pay), or (b) accept open payment and document that fulfilment must key off `orderIdHash`, never off the `payer` field in `Paid`. Either way, add a test: second concurrent pay reverts cleanly, and the recorded payer is the address that actually paid.

### M6 — Reentrancy and transfer-failure tests are missing although the guard is claimed (MEDIUM-HIGH)
- Phase 1 mandates a reentrancy guard and checks-effects-interactions (mark `paid` before transfer). Phase 2 lists no test that proves it.
- A guard that exists in code but is never exercised is a claim, not a property. The dangerous failure is specific: if the transfer uses low-level `.call` and ignores the return value, a rejecting payee causes silent fund loss with the invoice marked paid; if `paid` is marked after the transfer, a reentrant payee drains or double-pays.
- **Fix required:** add (a) a reentrant-payee test (payee contract re-enters `pay()` in its fallback — must revert, single transfer only); (b) a rejecting-payee test (fallback reverts — whole `pay()` reverts, `paid` stays false); (c) an overpayment test (`msg.value > amount` reverts, no partial keep); (d) a zero-address payee test (reverts); (e) an `algorithmId` test (wrong algorithm id reverts even with `possessionProven == true`).

### M7 — `invoiceHash`, `denom`, and nonce are undefined (MEDIUM — correctness that becomes security)
- `paid[invoiceHash]`: the plan never defines `invoiceHash`. If it is `orderIdHash` alone, two merchants sharing an order id collide and one merchant's paid invoice blocks the other's. It must be `keccak256` of the full canonical message (or full invoice body). Test: same order id, different merchants, both payable.
- `denom` is a free string in a `|`-joined message: an unexpected value must revert, and the separator ambiguity (a `|` inside `denom`) must be closed by an allow-list or length-prefixed encoding.
- `nonce` has no defined role (not uniqueness-checked, not merchant-scoped, not monotonic). Either give it an enforced role or state that replay protection rests solely on the `paid` map.

### M8 — Gas estimate is a guess; the 50% gas floor overcharges payers (MEDIUM — cost / UX)
- "About 85k–90k for the precompile call plus calldata" plus a "~250k" limit is a starting guess, not a measurement. Calldata alone is 4627 bytes × 16 gas ≈ 74k; the precompile input also carries the 2592-byte pubkey plus the message. P0.3 must measure the real number, and the frontend must set the limit from `eth_estimateGas`, with a test asserting the estimate's accuracy on the pay call.
- Receipt `gasUsed` is floored at 50% of the gas limit (§4): a 250k limit means the payer pays for ≥125k even if the call costs far less. The frontend must not pad the limit.
- Also untested: length checks must run **before** the precompile calls so a garbage signature reverts cheaply with a clear reason instead of burning gas inside the precompile.

---

## 3. Mock standard (signature-real mocks)

### The standard (one sentence)
**The mock returns `true` if and only if the exact `(pk, sig, msg)` triple byte-matches a whitelisted fixture produced by real ML-DSA-87 signing, and `false` for every other input — including a valid signature for a different message, a one-bit flip, and correct-length garbage.**

### Exact properties
1. **Whitelist, not predicate.** The mock stores a fixed set of real `(pk, sig, msg)` triples (from the project's test-vector source or `@qorechain/pqc` / Node `crypto` ML-DSA-87 signing) and returns `true` only on exact byte equality against a member. It must never return `true` based on length, prefix, hash, or any structural property of the inputs.
2. **Negative space is the test.** The mock is only trustworthy if all of these return `false` / revert: a valid signature for a different message; the valid signature with one byte flipped; a random 4627-byte string; an empty signature; a signature from a different merchant's key; a correct triple with the message's payee byte changed.
3. **Fixture provenance.** Every fixture must record how it was generated (tool, command, date) and must contain only public material (public key + signature + message). No fixture may contain the secret key that produced it.
4. **Length gating in the contract, not the mock.** The contract must check `pk.length == 2592` and `sig.length == 4627` before calling the precompile/mock, so the mock never has to decide what a short input means.

### How I will detect a cheating mock (Pass 2)
1. **Read the mock code.** Any unconditional `return true`, any `if (sig.length == 4627) return true`, any `ecrecover` fallback, or any "verify by recomputing with a different algorithm" is an automatic FAIL.
2. **Run the negative battery against it.** Feed the mock (a) the valid triple for message A applied to message B, (b) the valid signature with byte 0 flipped, (c) 4627 random bytes, (d) an empty signature. Any `true` is an automatic FAIL.
3. **Run the attack tests.** If swapped-payee or swapped-amount passes against the mock, the mock is cheating — the contract's verification path is not actually being exercised.
4. **Check fixture provenance.** Fixtures with no recorded generation method, or fixtures whose signatures do not verify under an independent ML-DSA-87 verifier, are rejected; the mock must be re-seeded from a verifiable source.
5. **Confirm the mock is not used in production code paths.** The mock must exist only under `test/`; the deployed contract must call the real precompile addresses (lowercase literals `0x...0a01` / `0x...0a02`).

### Early observation on the existing fixture (Pass 1, scaffolding only)
- `apps/web/src/lib/signatureFixture.json` is well-formed for a demo: real ML-DSA-87 keypair + signature generated with Node 24 `crypto` (per its `note`), signature exactly 4627 bytes, no secret key present in the file (keys present: `message`, `merchant`, `payee`, `amountWei`, `denom`, `orderIdHash`, `expiryBlock`, `nonce`, `publicKeySpkiDerHex`, `signatureHex`, `generatedAt`, `note`). **NOT YET VERIFIED** that the signature actually verifies against the message under an independent verifier — that is a Pass 2 check.
- **Format trap already visible:** the public key is stored as SPKI DER (2614 bytes), not the raw 2592-byte key the precompile expects. Any code path that passes the DER bytes to `pqcVerify` will fail. The contract/frontend must strip the DER wrapper to the raw 2592-byte key, and a test must assert the exact 2592-byte length at the boundary. (Also see M1: `amountWei` vs `denom: "uqor"` in the same fixture.)
- The fixture's message uses contract address `0x0000000000000000000000000000000000000000` (zero placeholder until deployment) and merchant == payee. Acceptable for a demo fixture; the deployed message must use the real contract address, and a test must fail if the placeholder is ever used in production.

---

## 4. Secrets audit (plan + scaffolding)

### Rule
The web app must NEVER hold a merchant secret. The CLI must never print a secret and never read a mnemonic from `argv`. No secret may appear in logs, URLs, `localStorage`/`sessionStorage`, QR codes, committed files, or shell history.

### Plan gaps
| # | Secret path | Plan status | Required fix |
|---|---|---|---|
| S1 | **CLI secret input method is unspecified.** Plan §3 Phase 3 says "a local CLI (or wallet flow) that builds the canonical message and signs with the merchant secret" but never says how the secret reaches the CLI. | **GAP** | Specify exactly one method and forbid the rest: read the secret from a file path passed as an argument (never the secret itself), or an interactive prompt with echo disabled, or the wallet's signing flow. Explicitly forbid: `--secret <value>` on the command line (lands in shell history + `ps`), mnemonic/secret in `argv`, secret in an environment variable that gets echoed, and pasting the secret into the web app. Add a test: run the CLI with a secret in `argv` → must refuse. |
| S2 | **Web app "paste your secret" UX is not explicitly forbidden.** Plan says the secret "stays in the merchant's own device (wallet or the companion), never in the web page" (§2) — good — but the mechanism by which the web app triggers ML-DSA signing via the wallet's EIP-1193 provider is unspecified. If the wallet does not expose an ML-DSA signing method, the fallback matters. | **GAP** | State the fallback explicitly: if the wallet cannot sign, the merchant uses the CLI; the web app must never offer a secret-paste field. Add a UI test: no `<input>` in the merchant flow accepts a secret/mnemonic (grep the built app for secret-input fields). |
| S3 | **Invoice server logs / URLs.** The server is "read-only, no secrets" (Phase 3) — correct, the signature is public by design. But the plan does not state that invoice bodies must contain no PII and that server access logs must not record anything beyond the public invoice id. | Minor | State it: order ids are opaque hashes; no customer name, email, or phone in the invoice body or URL. |
| S4 | **QR / link contents.** QR carries body + digest + URL. No secret by design — correct. | OK | Pass 2 will verify the built QR payload contains no secret material (decode a generated QR and inspect fields). |
| S5 | **`localStorage` / `sessionStorage`.** Plan does not mention storage. The merchant's public key, invoices, and paid orders are fine to persist; a secret is not. | **GAP** | Rule for builders: never write anything secret to web storage; Pass 2 greps the built app for `localStorage`/`sessionStorage` writes and inspects each value. |
| S6 | **Test fixtures containing secrets.** A test that needs signing must generate an ephemeral keypair inside the test, or use a fixture containing only public material. A committed test-merchant secret would let anyone sign invoices as the test merchant. | **GAP** | Rule: fixtures contain pubkey + signature + message only (the current `signatureFixture.json` complies — no secret key present). Pass 2 greps the repo for private-key/mnemonic material (key names only, never values, in this review). |
| S7 | **`.env` / tokens / RPC keys.** Testnet RPC is public and keyless; no API token should be needed. | OK (scaffolding complies) | `apps/web/.env.example` contains no secrets (only commented public config); `apps/web/.gitignore` ignores `.env` and `.env.*`. Pass 2 will re-grep the whole repo including `docs/` and `script/`. |
| S8 | **Demo "malware" button.** Local rewrite of the payee in the link, labelled DEMO. No exfiltration by design. | OK | Pass 2 will confirm the button performs no network call and the rewritten link is shown on screen. |
| S9 | **Merchant dashboard / event indexer.** Reads `Paid` events from `eth_getLogs`; no secret involved. | OK | Nothing to fix. |
| S10 | **CI / deployment secrets.** Not mentioned in the plan. | Minor | If deployment uses a deployer key, it must live in CI secrets, never in the repo; the deploy script must read it from the environment, never from a committed file. |

### Scaffolding check (Pass 1, read-only)
- Grepped `apps/web/src`, `apps/web/.env.example`, `README.md`, `design/` for `privateKey|secret|mnemonic|seed` (key names only): no secret material found. The design brief states "No key or secret input field exists anywhere in the web app; the merchant secret stays in the [wallet/CLI]". `.env.example` is clean; `.gitignore` covers `.env`. **NOT YET VERIFIED** for the full repo (contracts, CLI, scripts do not exist yet).

---

## 5. Frontend QA plan (Pass 2 checklist)

Sources: SKILL.md §8 (process) + §10 (QA checklist + smell test); patterns.md §6 (Playwright capture + checks scripts). Routes below follow SKILL.md §6 routing discipline adapted to Tillmark: `/` landing, `/app` merchant dashboard, payer deep link (e.g. `/pay/:id` or `/i/:id` — exact path to be confirmed from the built router), legacy redirects preserved.

### 5.1 Routes & app shell
- [ ] `/` renders the landing page; `/app` renders the merchant dashboard; the payer deep link resolves directly to the exact checkout flow without redirecting through `/` or `/app`.
- [ ] Every CTA wires to its exact target ("Open the app" → `/app`; "Try a sample" → sample invoice / payer flow; evaluator steps → verify/check pages).
- [ ] Zero duplicate `data-testid` attributes in the DOM (single active chrome per breakpoint).
- [ ] Merchant page: create invoice, show QR + link, watch status. Payer page: shows payee, amount, merchant identity read from `pqcKeyStatus` *before* paying; shows the revert reason on refusal.
- [ ] Demo "malware" button is labelled DEMO, shows the rewritten link on screen, and performs no network call.

### 5.2 Motion & performance (patterns.md §6 `checks.mjs`)
- [ ] **Reduced motion:** Playwright with `reducedMotion: 'reduce'` — Lenis disabled, marquees static (wrapped grid), full readable content, **0 console/page errors**.
- [ ] **4× CPU-throttled mobile scroll:** CDP `Emulation.setCPUThrottlingRate({ rate: 4 })` at 390×844 — log FPS per section and long frames (> 50 ms); tune heavy canvases until scroll stays smooth.
- [ ] Compositor-only animation (`transform`/`opacity`); canvas DPR capped (≤1.5 background, ≤2 hero); canvases paused off-screen / when `document.hidden`; touch redraws throttled to ~30 fps.
- [ ] CLS < 0.1, fast LCP, 0 CSP errors.

### 5.3 Captures (patterns.md §6 `video.mjs`)
- [ ] Desktop 1280×800 + mobile 390×844 scroll videos (`.mp4`, ffmpeg `-crf 18 -pix_fmt yuv420p -movflags +faststart`), `?nolenis` + cubic-eased `window.__glide`, live API pre-fetched so LIVE badges appear on frame 1.
- [ ] Section stills: hero, pinned story, contrast/shatter, dark stage, proof wall, checklist/receipt, CTA, fullPage.

### 5.4 Mobile & accessibility (SKILL.md §7, §10)
- [ ] Zero horizontal overflow at 390 px; long hashes/addresses use `break-all` / `overflow-wrap: anywhere`.
- [ ] Touch targets ≥ 44 px; body/input font ≥ 16 px (no iOS zoom); contrast ≥ 4.5:1 (≥ 3:1 large display).
- [ ] Semantic landmarks (`header`/`nav`/`main`/`footer`), `aria-current="page"`, `:focus-visible` outlines; `Escape` + focus trap on dialogs (incl. the review-before-sign sheet, SKILL.md §7.3 / patterns.md §4).
- [ ] Review-before-sign sheet on the pay action: plain-English key/value rows (payee, amount, merchant), collapsed `<details>` with the exact canonical message + copy button, `Escape`/scrim cancels, initial focus on confirm.

### 5.5 Honesty & data labels (CHECKOUT_PLAN.md §6 + SKILL.md §2)
- [ ] Every displayed number carries LIVE / RECORDED / ILLUSTRATION (or "Recorded snapshot" with date when the API is down — never `0`, `NaN`, or a broken spinner).
- [ ] "Testnet only. Testnet QOR is not money." stated on every page.
- [ ] "Paid" count is read from chain events, never typed; counts that include team/test runs say so plainly under the strip with a link to the raw records.
- [ ] No invented users, testimonials, SLAs, or fake metrics; no payment-processor, fiat, or custody claims.
- [ ] Amounts display in one unambiguous unit with the conversion shown (see M1 — the UI must not display a uqor-labelled figure computed from wei or vice versa).
- [ ] Payer EVM-window case is detected and guided: PQ-registered payer without an open window (or window missing the checkout contract) sees the exact error text and the fix, not a generic failure.

### 5.6 AI-look smell test (SKILL.md §10 — any hit is an immediate FAIL)
1. [ ] Competitor swap: replacing the product name/logo with a rival's still fits the page → FAIL.
2. [ ] Trope stack: purple-blue gradients, glowing blur orbs, 3-card glassmorphism grid → FAIL.
3. [ ] Typography tells: tracked-caps eyebrow above every heading, or one accent-coloured word per headline → FAIL.
4. [ ] Hype or fake metrics: unsourced "99.9% uptime", "10x faster", "Unlock the future", fake user counts → FAIL.
5. [ ] Static mockup handoff: AI-generated static pictures for sign-off instead of a live animated prototype + recorded videos → FAIL.

### 5.7 Tillmark-specific frontend checks
- [ ] Payer page recomputes the canonical message locally and verifies the fetched invoice body against the QR digest before enabling Pay (see M3).
- [ ] Merchant identity shown on the payer page comes from an on-chain `pqcKeyStatus` read (registered + `possessionProven`), not from the invoice server's self-description.
- [ ] QR encodes body + digest only (no signature in the QR — 4627 bytes cannot fit; verify the chunked/URL plan from P0.5 is what shipped).
- [ ] Invoice creation validates with `zod` (lowercase hex, sizes, expiry) and rejects an expiry in the past or beyond the TTL cap.
- [ ] Gas limit shown to the payer comes from `eth_estimateGas` on the real pay call (see M8); no padded default.

### Pass 1 status of this checklist
All items: **NOT YET VERIFIED** — no built frontend flow exists yet beyond scaffolding (config files, empty `src/components`, `src/pages`). The checks above will be executed in Pass 2 against the delivered build.

---

## 6. Pass 2 battery (to run when the coordinator follows up)

1. **Contract suite:** run the Foundry test suite myself (or verify its recorded output); confirm every attack test in §1 executes and passes for the right reason (revert with the expected reason, not an accidental revert).
2. **Line-by-line contract read** against the attacks in §1/§2, with special attention to: message reconstruction (own values vs decoded fields), `paid` key definition, length checks before precompile calls, `algorithmId` check, transfer return-value handling, `payee == address(0)`, `msg.value` equality, expiry boundary (`<=` vs `<`), TTL cap.
3. **Mock verification** per §3 (code read + negative battery + fixture provenance + independent ML-DSA-87 verification of the fixture signature).
4. **Live Diana checks:** deployed contract address + `eth_getCode`, a real pay + a real refused attack on testnet with explorer links, `pqcKeyStatus` for the test merchant (`possessionProven == true`), gas measurement of the pay call.
5. **Frontend Playwright battery** per §5 (reduced motion, 4× CPU mobile, screenshots desktop 1280×800 + mobile 390×844, 0 console errors, overflow, touch targets, contrast, CLS/LCP).
6. **Honesty sweep:** every displayed number labelled LIVE/RECORDED/ILLUSTRATION; testnet disclaimer on every page; Paid count from chain events.
7. **Secrets sweep:** grep the whole repo (including `script/`, `docs/`, CI config) for private keys, mnemonics, `.env` files, tokens — report only key **names** found, never values.
8. **Verdict:** final GO / NO-GO per area (contract security, tests/mocks, secrets, frontend QA) with concrete fixes ordered by severity.

---

## 7. Verdict (Pass 1)

**Plan verdict: CONDITIONAL — the plan is a sound core design with an incomplete threat model and three unspecified invariants that must be pinned before code is judged.**

- The core mechanism (PoP-proven merchant key + on-chain `pqcVerify` + single-use + exact-value + `Paid` event) is the right shape, and the plan correctly avoids the known Diana traps (`BLOCKHASH` = 0, lowercase precompile literals, EVM-only logs, code-0 abstract-account failures, 50% gas floor, QR capacity).
- But the plan's Phase 2 test list covers only ~6 of 32 threat rows fully. The five gaps that must be closed before Pass 2 can pass the contract are M1 (decimal unit), M2 (cross-chain replay), M3 (invoice substitution via the server), M4 (rotation + TTL), and M6 (reentrancy/transfer-failure tests missing).
- No GO/NO-GO is given for any area in Pass 1: there is no contract, no test suite, and no built frontend to judge yet. All verdicts are **NOT YET VERIFIED** pending Pass 2.

### Required fixes before / during build (ordered by severity)
1. **M1:** Pin the canonical unit of `amount` (wei) in one sentence in the spec + README; one conversion function in the CLI; non-round-amount test; reject sub-uqor precision. Fix the fixture's `amountWei` vs `denom: "uqor"` contradiction.
2. **M2:** Enforce `chainId == block.chainid` and contract `== address(this)` from the contract's own values; define `invoiceHash = keccak256(full canonical message)`; add cross-deployment replay test.
3. **M3:** Define the QR digest as the hash of the full canonical message; payer must verify the fetched body against it before paying; add a server-substitution test.
4. **M4:** Cap TTL at signing; define the rotation re-issue flow and the "merchant key changed" payer error; add a rotation test.
5. **M6:** Add reentrant-payee, rejecting-payee, overpayment, zero-address-payee, and `algorithmId` tests to Phase 2.
6. **S1/S2:** Specify the CLI secret-input method (file path or echo-off prompt; never `argv`); forbid any secret-paste field in the web app; state the wallet-signing fallback.
7. **M5:** Decide the payer-binding rule (optional payer field vs open payment + fulfilment keyed off `orderIdHash`) and write it down.
8. **M8:** Measure real pay-call gas in P0.3; frontend sets the limit from `eth_estimateGas`; never pad the limit (50% floor).
9. **Fixture format:** strip SPKI DER to the raw 2592-byte key at the precompile boundary; test the exact length.
10. **M7:** Define `denom` allow-list and nonce semantics (or state explicitly that replay protection rests solely on the `paid` map).
