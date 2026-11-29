# Tillmark — redeploy + relayer decisions (Part B, 29 Nov 2026)

> **REDEPLOYED 29 Nov 2026.** The v2 source is now live at
> `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e` (deploy tx
> `0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c`,
> block 10954801; `eth_getCode` byte-identical to the source build).
> Live v2 probes (genuine pay 0xc66d90a0… status 1 block 10954820,
> swapped-payee `BadMerchantSignature` 0x88d1cc81…, replay
> 0x6efb4003…, expired 0xcd88f8b5…, SHA-256 binding
> 0x9e306615…): `docs/DEPLOY.md`. The checklist in §3 below is done
> except the relayer funding (§4, item 2 in §6) and Probe A (§5/§6
> item 3), which still need the user. The v1 record is kept in
> `docs/DEPLOY.md` under "Previous deployment — v1".

Status: **source is v2, the deployed contract is v1. No redeploy has been
done by this work** — redeploying changes the contract address, the
fixtures, and the live site, and that decision is pending with the user
(the audit already asked for a redeploy once before). Everything below is
implemented in source + tests and documented so the redeploy is a
checklist, not a redesign.

## 1. What changed in the source (v2)

| Change | Where | Why |
|---|---|---|
| `pay()` verifies `pqcVerify(pubkey, sig, PREFIX + canonical message)` instead of the raw message | `contracts/TillmarkCheckout.sol` | QoreX `signArbitrary` signs `data` with the wallet's own prefix `"qorechain-msg-v1\|qorechain-diana\|"`. Proven contract-side: prefixed verifies, raw does not (`probes/signarbitrary-prefix-proof.mjs`). A contract that checked the raw bytes could never accept a QoreX signature. |
| Signature mismatch reverts with the custom error `BadMerchantSignature()` instead of the string `"invoice signature does not match"` | `pay()`, `registerMerchant()` | The tamper lab's refusal now has a stable on-chain name (the frontend decodes the 4-byte selector). All other revert strings are unchanged. |
| `verify(bytes invoice, bytes signature)` view → `(merchant, registered, possessionProven, valid, invoiceHash)` | contract | The payer's green line "signature verified on chain" is a live `eth_call`, no gas. Signature-only: it does NOT check expiry, paid, value, chain or contract — `pay()` still enforces all of those. A wrong-length signature returns `valid=false` instead of reverting; a malformed invoice reverts (same parse as `pay()`). |
| `registerMerchant(merchant, name, payout, signature)` + `merchants` mapping + `MerchantRegistered` event + `verifyMerchantRegistration` view | contract | Pattern A shop registry: the merchant binds a shop name + payout to their PQ key with a `signArbitrary` signature over `"tillmark:merchant\|<name>\|<payout>"` (prefixed). Anyone may submit (the relayer does); only the merchant's key makes a valid signature, so a submitter can censor but never forge. Naming only — `pay()` does NOT require registry membership. |
| Shared lib / CLI / server sign + verify the PREFIXED bytes | `packages/shared`, `packages/cli`, `packages/server` | `invoiceSignedMessageBytes()`, `merchantRegistrationSignedBytes()` are the single source of truth. The server refuses a raw-message signature with 422, exactly as the contract refuses it with `BadMerchantSignature`. |
| Merchant page `/merchant` (PROBE-GATED) | `apps/web` | Register shop + sign invoices through QoreX `signArbitrary`, with the CLI as the working fallback. |
| Pay page live `verify()` + registry name | `apps/web/src/pages/PayPage.tsx` | The payer sees the on-chain verification and the shop name read from the chain. `verify()` returning `valid=false` blocks a pay locally (no gas) — except in the tamper lab, which broadcasts on purpose to get the real failing tx hash. |

`invoiceHash` is **unchanged**: `keccak256` of the canonical message, NOT
the prefixed bytes. The QR digest, `paid[]` keys and `Paid` events are the
same as before. Only the signed bytes changed.

## 2. What breaks at the redeploy (migration)

- **Every v1 signature stops verifying.** Signatures made over the raw
  message — the demo fixture (`apps/web/src/lib/signatureFixture.json`),
  every invoice stored on the invoice server, every CLI-signed invoice —
  revert with `BadMerchantSignature` on v2. They must be **re-signed over
  the prefixed bytes** (CLI: `tillmark sign-invoice`; the server already
  verifies the new format).
- **The demo fixture must be regenerated with the merchant key** (the key
  lives only in `~/workspace/user/files/env.txt` as
  `TILLMARK_MERCHANT_MNEMONIC` — never in the repo). Until then, `/pay/demo`
  shows the on-chain check as unavailable/invalid on v2, honestly.
- **`paid[]` does not migrate.** The new contract starts with an empty
  paid set. An old invoice re-signed after the redeploy could be paid a
  second time on the new contract (same `invoiceHash`, fresh `paid`
  mapping). Mitigation: merchants must use **fresh nonces** for every
  invoice issued after the redeploy; the CLI nonce ledger refuses reuse
  per machine, but a merchant signing elsewhere must not reuse a v1 nonce.
  This is a known migration risk, not a silent one — it is written here so
  the redeploy runbook includes it.
- **Gas must be re-measured.** `pay()` does one extra `abi.encodePacked`
  and the contract is larger; the ~590k estimate / ~650k limit guidance in
  `CONTRACT_API.md` is v1-measured. Re-measure with `eth_estimateGas` on
  the new contract and update the docs before telling payers a number.
- **The QCAI audit (if run) is for the new source.** The v1 audit notes in
  `docs/AUDIT.md` describe the old `pay()`; a Stage 1 run after the
  redeploy audits v2 (see the AUDIT.md gap — Stage 1 has not run yet).

## 3. Redeploy checklist (for the user to approve, then run)

1. **Decision:** approve the redeploy + the new address becoming the
   production TillmarkCheckout (old address stays as the v1 record in
   `docs/DEPLOY.md`; nothing is deleted).
2. Deploy `contracts/TillmarkCheckout.sol` from the funded deployer account
   on Diana (same account as v1). Record address, deploy tx, block.
3. Run the live tests against the NEW address (script needs the prefixed
   signing switch noted at its top — `script/live_test.mjs` currently signs
   for v1): genuine pay (status 1, `Paid` event, `paid()` true), swapped
   payee → mined revert `BadMerchantSignature` (record the tx hash — this
   is the tamper lab), replay → `invoice already paid`, expired →
   `invoice expired`, `verify()` eth_call genuine → `valid=true` and
   tampered → `valid=false`.
4. Register the test merchant on the new contract via the relayer
   (`POST /api/merchant/register`, or `probes/relay-register.mjs`) and
   confirm `merchants()` returns the name + payout.
5. Re-measure `pay()` gas (`eth_estimateGas` + receipt) and update
   `CONTRACT_API.md` (gas section) and this file.
6. Regenerate the demo fixture with the merchant key (sign the prefixed
   bytes), replace `apps/web/src/lib/signatureFixture.json`, and confirm
   `/pay/demo` pays on the new contract.
7. Update the address everywhere: `apps/web/src/lib/chain.ts`
   (`CONTRACT_ADDRESS`), `render.yaml` + Render env (`CHECKOUT_ADDRESS`),
   `script/deployment.json`, `CONTRACT_API.md`, `README.md`, `docs/DEPLOY.md`
   (append a v2 section; keep the v1 record).
8. Set `RELAYER_PRIVATE_KEY` in the Render dashboard (see §4) and confirm
   `/health` reports `relayerConfigured: true`.
9. Re-run the full test suites (forge, shared/CLI/server vitest, web
   vitest + Playwright) against the new address, and update the probe
   table in `~/workspace/qorechain-friend/probes/README.md` if probe A/B
   have run by then.
10. Update `docs/AUDIT.md` with the v2 source hash and the re-measured gas.

Until step 7 lands, the site keeps pointing at v1 (raw signatures,
`verify()` unavailable, registry reads unavailable) and says so in the UI
instead of pretending otherwise.

## 4. Relayer — decision

**Decision: the relayer is an endpoint on the existing invoice server
(Render), not a separate service.**

- **Endpoint:** `POST /api/merchant/register`
  `{ merchant, name, payout, signature }` → `{ txHash, blockNumber, status }`
  (202 + `txHash` + `status: "pending"` when the broadcast landed but the
  receipt was not seen in 120 s — never reported as failed).
- **What it does, in order:** zod-validate the shape → read the merchant's
  on-chain PQ key (`pqcKeyStatus`) → verify the signature over the
  PREFIXED registration bytes with ML-DSA-87 → broadcast
  `registerMerchant` from the relayer account → wait for the receipt.
  A merchant whose key is not registered on chain is refused (422); the
  relayer never broadcasts a signature it cannot verify.
- **Key:** `RELAYER_PRIVATE_KEY`, set in the **Render dashboard only**
  (declared in `render.yaml` with `sync: false` so the dashboard value is
  never overwritten by the repo). Never in the repo, never in a file, never
  in a log, never returned by any endpoint (`/health` reports only the
  boolean `relayerConfigured`). Without it (or without `CHECKOUT_ADDRESS`)
  the endpoint answers 503 — off, not broken.
- **Funding:** the relayer account pays gas for registrations (testnet QOR
  only). Fund it with testnet QOR and watch the balance; a dry relayer
  fails broadcasts with 502 and the error text says so.
- **Security property (Pattern A):** the relayer can censor a registration
  but can never forge one — only the merchant's PQ key makes a signature
  the contract accepts. The server verifies before broadcasting, so a
  forged submission cannot waste relayer gas either (it is refused at
  step 2, before any transaction).
- **Rate limit:** the server's per-client limiter (60 req/min default)
  applies to the relayer endpoint too.
- **Manual fallback:** `probes/relay-register.mjs <contract> <merchant>
  "<name>" <payout> <sigHex>` broadcasts the same call from the funded
  deployer account (key from `env.txt`, never printed) — the same shape as
  the probe-A relayer `probes/relay-record.mjs`. Use it when the Render
  relayer is down, or to prove the contract path without the server.
- **Why not a separate service:** the invoice server already runs on
  Render, already reads `pqcKeyStatus`, already verifies ML-DSA-87
  signatures, and already has the rate limiter and the health endpoint.
  A second service would duplicate all of that for one call. If
  registrations ever need their own scaling or key, the endpoint moves
  out with the same interface — the page and the CLI post to the same
  path either way.

## 5. PROBE-GATED — what is gated, what works now

| Flow | Status |
|---|---|
| Merchant registration via QoreX `signArbitrary` | **PROBE-GATED** — waits on live probe A. The page, the contract, the relayer and the CLI path are all built; the refusal is handled as a human message. |
| Invoice signing via QoreX `signArbitrary` | **PROBE-GATED** — same gate. |
| Merchant registration via CLI (`tillmark sign-registration`) | **Works now** — signs the same prefixed bytes with the key file; `--server` posts to the relayer. |
| Invoice signing via CLI (`tillmark sign-invoice`) | **Works now** (prefixed bytes). |
| Payer: QoreX EVM coin-60 (primary) + browser wallet fallback | **As built in a4d1a62** — unchanged by this work; probe B (live EVM send) still unrun. |
| Payer: live `verify()` on `/pay` | **Works in source; unavailable on the deployed v1 contract** until the redeploy. The UI says so instead of faking it. |
| Tamper lab (swapped payee → revert + tx hash) | **Works on v1** with the string revert; **on v2 it is `BadMerchantSignature`** (contract + frontend + tests updated; live v2 tx still to be recorded at the redeploy). |
| Relayer endpoint | **Built, gated on config** — 503 until `RELAYER_PRIVATE_KEY` is set in Render. No key exists anywhere in the repo. |

## 6. Pending decisions (with the user)

1. **Redeploy** the checkout contract (v2) — see §3.
2. **Fund + enable the relayer** — set `RELAYER_PRIVATE_KEY` in Render
   (and fund that account with testnet QOR).
3. **Probe A** (live `signArbitrary` from the real QoreX extension) — the
   parent runs it from the user's Chrome; it is the only thing that
   un-gates the QoreX signing flows. If it refuses, the refusal is a real
   result and the flows stay gated.
4. **Demo fixture regeneration** after the redeploy (needs the merchant
   key in `env.txt` — owner action).
