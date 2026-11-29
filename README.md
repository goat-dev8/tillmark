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
