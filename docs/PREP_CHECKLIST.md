# Tillmark — submission prep checklist (needs the user)

Deadline: **2 Dec 2026 23:59 UTC**. Testnet only. This file is the
ready-to-run list for the three gaps that need a user decision or user
participation. Nothing here is done yet — each item says exactly what is
missing, what to do, and what evidence to collect.

## Status of what is already done (29 Nov 2026)

- [x] `TillmarkCheckout` deployed on Diana:
  `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e`, deploy tx
  `0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c`
  (`docs/DEPLOY.md` — genuine pays + swapped-payee / replay / expired
  reverts, all with tx hashes).
- [x] Tests: Foundry 19/19 pass, with real ML-DSA-87 fixtures.
- [x] Audit notes: `docs/AUDIT.md` — where `pqcVerify` / `pqcKeyStatus`
  are called, what each call protects, which tests cover it.
- [ ] QCAI Stage 1 + Stage 2 — see below (needs a dashboard sign-in).
- [ ] Outside users — see below.
- [ ] Video — see below.
- [ ] Project page — see below.

## 1. QCAI audit, Stage 1 + Stage 2 — NOT RUN (blocked, not skipped)

See `docs/AUDIT.md` ("QCAI audit — GAP") for the full attempt record.
Short version: QCAI runs only through the signed-in dashboard at
`https://dashboard.qorechain.io` (Smart Contract Auditor). There is no
CLI, public API, or submission endpoint. A subagent cannot operate that
session.

**Whoever runs it (the user, or an agent in the user's browser):**

1. Sign in at `https://dashboard.qorechain.io`, open QCAI → Smart
   Contract Auditor.
2. Upload `contracts/TillmarkCheckout.sol` (Solidity 0.8.24, no
   dependencies; flatten first only if the auditor requires a single
   file, and keep that exact file).
3. Setting: **"Ethereum (EVM/Solidity)"**. NOT "QoreChain (CosmWasm +
   PQC)" — that reports a "mismatch" on Solidity.
4. Stage 1: save the PDF to `docs/audit/` with its date, record the
   score + every finding in `docs/AUDIT.md` with fix + regression-test
   name, or false-positive rationale.
5. Stage 2: second run with the SAME setting after every Stage 1
   finding is worked through; same recording.
6. One line in the README and in the project page "How it's made" field
   pointing at `docs/audit/` + `docs/AUDIT.md`.

**Schedule warning:** ~3 days to the deadline. If Stage 2 cannot finish
in time, record that honestly in `docs/AUDIT.md` instead of claiming it.

## 2. Outside users (5+ outside payers, 1 outside merchant) — NOT STARTED

**What is needed:** run a real stall / tutorial table at a fest session
on testnet: 5+ outside payers, 1 outside merchant, each paying a real
invoice. Each payment is a real tx on testnet.

**Exact steps per run:**

1. Outside merchant registers once: PoP-proven ML-DSA-87 key plus a
   payout address (their own account). They sign with their own key, on
   their own device — never share a secret with the team.
2. Merchant creates an invoice in the Tillmark app (amount, order id,
   expiry). The app builds the canonical message and signs it with the
   merchant's key. The QR/link carries the body + digest; the 4,627-byte
   signature is served from the invoice URL.
3. Outside payer opens the link / scans the QR, checks the payee, amount
   and merchant identity shown from `pqcKeyStatus`, and pays. Payer
   accounts: no PQ key → plain EVM tx; PQ-registered → needs an open EVM
   window covering the checkout contract (the app must guide them).
4. Record per payment: invoice hash, pay tx hash, `Paid` event, merchant
   balance change. One tampered-QR refusal (the DEMO "malware" button
   rewriting the payee) should also be filmed live if possible.
5. Label everything testnet; testnet QOR is not money — say so on the
   page and in the video.

**Evidence to collect per payer:** payer address, invoice hash, pay tx
hash, explorer link. Add a table to `docs/DEPLOY.md` when done.

**Who finds them:** the user (fest session / friends with a testnet
wallet). No outside payer or merchant is recruited yet.

## 3. Video (≤ 3 minutes) — NOT STARTED

**30-second beat (must show money moving) — script:**

- 0–5 s: a stall sells a coffee on testnet. Invoice QR appears (amount,
  merchant, order id, expiry).
- 5–12 s: the demo "malware" button swaps the payee address in the link
  and re-encodes the QR. Payer taps Pay. The checkout reverts: "invoice
  signature does not match payee". Show the revert reason and the failed
  tx.
- 12–22 s: genuine invoice. Payer pays. Checkout emits `Paid`. The
  explorer shows the tx hash and the merchant address gets the QOR.
- 22–30 s: the merchant's dashboard lists the paid order, read from the
  chain events.

**Rest of the video (to 3:00 max):** the threat model (what a swapped
invoice can and cannot do), the message format + `pqcVerify` argument
order in one screen, and the QCAI status (honest: Stage 1/2 done or not).
All hashes on screen must be the real ones from `docs/DEPLOY.md`.

**What is ready for filming:** the contract is deployed and genuine +
attack txs already exist (`docs/DEPLOY.md`); the app exists
(`tillmark.vercel.app`). What is NOT ready: no footage recorded; no
outside merchant/payer run filmed yet.

**Who films:** the user (or a teammate with a screen recorder). Film the
real stall run — do not fake the payment.

## 4. Project page (build.qorechain.io) — NOT STARTED

**What is needed:** fill/verify the project page and link the evidence.

- Project page URL: **unconfirmed** — no Tillmark page surfaced in
  search on 29 Nov 2026. The user must confirm the actual project-page
  URL and fix this line when filling the page.
- Repo: `https://github.com/goat-dev8/tillmark` (public, MIT).
- Testnet addresses to list on the page (then press **Check again**):
  `TillmarkCheckout` deployer / payer
  `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`, merchant
  `0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f`, contract
  `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e` (and the `qor1...`
  forms of the deployer/merchant). A tx from an address that is not
  listed does not count.
- "How it's made" field: link `docs/DEPLOY.md` (live pays + attack
  reverts), `docs/AUDIT.md` (+ `docs/audit/` once QCAI lands), README.
- README: one line pointing at `docs/audit/` once Stage 1 lands (the
  README already points at `docs/AUDIT.md`).
- Video: upload the ≤3-minute video and link it on the page + in the
  README.

**Who does it:** the user (the project page needs the user's fest
account / sign-in; a subagent cannot operate it).
