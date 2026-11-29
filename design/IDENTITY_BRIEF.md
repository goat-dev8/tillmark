# Tillmark — Identity Brief

- **Core mechanism (2–8 words):** Pay only the signed invoice.
- **One true object:** A real ML-DSA-87 signature — 4,627 bytes, generated with Node 24
  crypto (`crypto.generateKeyPairSync('ml-dsa-87')`, verified `crypto.verify === true`) —
  signing the canonical Tillmark invoice message. Committed as
  `apps/web/src/lib/signatureFixture.json` (9,254 hex chars). The hero renders those
  exact bytes as a ByteField inside a paper receipt / QR shape; hovering a cell shows
  `byte # · 0xHEX`. The signature is public by design.
- **Audiences & jobs:**
  1. First-time visitor — understand in 5s: malware swapped the payee, the chain
     refused, the signed invoice paid. One action: open the app.
  2. Judge / evaluator — verify in 60s: `/judges` path, `/check/:hash` page, CLI
     receipt, clickable explorer links, fixture bytes in the repo.
  3. Returning user — jump straight to `/app` (merchant) or a `/pay/:id` link.
- **Brand lock (Tillmark is a shop till: paper, ink, one till-green):**
  - Ground / paper: `#F7F3E9` · Surface: `#FFFDF6` · Ink: `#1B1815`
  - Dark contrast stage: `#141210`
  - Primary accent (<10% viewport), till-green: `#0B6B4B` (bright for dots/edges: `#12805C`)
  - Danger / refusal only (semantic, not a second accent): stamp-red `#B3261E`
  - Fonts: Archivo (display/body, 500/700/900, self-hosted via @fontsource) /
    IBM Plex Mono (hashes, CLI, addresses) / tabular numerals on every counter
- **Signature interaction:** Hover the receipt ByteField to inspect individual
  signature bytes; scrolling the hero scatters the cells; scrolling the shatter
  section breaks the tampered invoice apart while the signed one holds steady.
- **What it is NOT:** Not RELAY (no runner art, no lime, no market cards). Same ease —
  light paper, giant bold headline, three clear steps, one obvious action — but
  Tillmark's own objects: invoice, receipt, till, QR, stamp.
- **Honesty:** Testnet only, qorechain-diana, chain id 9800. Testnet QOR is not money —
  stated on the landing page and in the app footer. Every number carries a
  LIVE / RECORDED / ILLUSTRATION tag. `snapshot.json` is the recorded fallback;
  counts include team test runs, stated under the strip. No key or secret input
  field exists anywhere in the web app; the merchant secret stays in the
  merchant's own device / CLI.
- **Hard bans respected:** no purple/blue gradients, no neon glow, no
  glassmorphism, no 3-card feature grid, no tracked-caps eyebrows, no hype copy
  ("seamless", "revolutionary", "10x"), no emoji in UI, no fake testimonials.
- **Chain facts (29 Nov 2026):** EVM RPC `https://evm-testnet.qore.host` answers
  `eth_chainId 0x2648` (= 9800). Precompiles: `pqcVerify 0x...0a01`,
  `pqcKeyStatus 0x...0a02`. Canonical message (CHECKOUT_PLAN §2):
  `tillmark-invoice-v1|qorechain-diana|<chainId>|<contract>|<merchant>|<payee>|<amount>|<denom>|<orderIdHash>|<expiryBlock>|<nonce>`
  (all addresses lowercase). Contract address: not yet deployed by Agent 1 —
  `src/lib/chain.ts` holds `CONTRACT_ADDRESS = 0x0000…0000` as the placeholder
  and the UI says so plainly; the integration seam is `src/lib/chain.ts` +
  `packages/shared` message builder when it lands.
