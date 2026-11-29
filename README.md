# Tillmark — Pay only the signed invoice.

Malware swapped the address on an invoice and the payer paid a scammer.
Tillmark: a merchant with a PoP-proven ML-DSA-87 key signs every invoice;
`TillmarkCheckout` verifies the signature on chain before paying. A swapped
payee reverts.

**Testnet only** (qorechain-diana, EVM chain id 9800). Testnet QOR is not money.

- `design/IDENTITY_BRIEF.md` — identity brief (read first)
- `apps/web/` — Vite + React 18 + TypeScript + Tailwind landing + app (Executor 3)
- `contracts/` — Agent 1 (TillmarkCheckout)
- `packages/server|cli|indexer` — Agent 2

Web app: `cd apps/web && npm install && npm run dev` (or `npm run preview`
after `npm run build`). Deploy: `vercel.json` included; see
`apps/web/DEPLOY.md`.

## Deployment (Diana testnet)

- `TillmarkCheckout`: `0x404d346148ca754257F6c24e673afA4bd32617B9`
- Deploy tx: `0xd90c7c7ff79bba42c1d3b7c2e1fc45667a93216497c709e05e0f33a384f34dc9`
- Live pays + attack reverts: `docs/DEPLOY.md`
- Contract API for integrators: `CONTRACT_API.md`
- Audit notes (QCAI Stage 1 not run yet — see GAP): `docs/AUDIT.md`
- Probes: `probes/PROBES.md`

## Merchant (Part B)

- Merchant page: `/merchant` — register a shop and sign invoices with
  QoreX `signArbitrary` (Pattern A), with the CLI as the working fallback.
  **PROBE-GATED:** the live day-1 probe of `signArbitrary` has not passed
  yet, so the QoreX signing flows refuse honestly until it does.
- Redeploy + relayer decisions (v2 source, v1 deployed — redeploy pending
  with the user): `docs/REDEPLOY_AND_RELAYER.md`
- Relayer: `POST /api/merchant/register` on the invoice server
  (`RELAYER_PRIVATE_KEY` in the Render env only, never in the repo).
