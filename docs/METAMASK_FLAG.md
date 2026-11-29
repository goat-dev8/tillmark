# MetaMask flags tillmark.vercel.app as "Malicious" — false-positive report

## What happens (observed live, 29 Nov 2026, real-wallet test loop 1)

On MetaMask connect, and again on the Diana network-add prompt:

- Connect screen badge: **"Malicious — flagged as unsafe"**
- Interstitial: **"Continue at your own risk — This site shows signs of
  phishing or wallet-draining activity. It may request transactions
  designed to steal your funds."** Buttons: "Connect anyway" / "Cancel".
- Network-add prompt repeats it ("1 of 3 — Malicious site") and needs the
  "I have acknowledged the risk and still want to proceed" checkbox.

Screenshots: `~/workspace/chrome-machine/demos/testloop1/mm-connect.png`,
`mm-connect2.png`. The site itself loads normally in the browser — there is
no full-page "Deceptive site ahead" interstitial.

## What it is

This is MetaMask's **security-alerts (Blockaid) dApp-scan verdict** on the
connect flow — not the eth-phishing-detect list block (that one stops
navigation with a full-page warning; navigation here is unaffected). The
wording ("wallet-draining activity") is Blockaid's dApp-scanning language:
Blockaid simulates a dApp's possible interactions and scores the domain.
MetaMask surfaces the verdict per request; it does not block the user, it
asks them to proceed at their own risk.

## Code audit — nothing drainer-like on this site (29 Nov 2026)

Checked in `apps/web/src/`:

- **No automatic account request.** `eth_requestAccounts` is called only
  from the Connect button (`lib/wallet.ts` `connectWallet`, `lib/chain.ts`
  `broadcastPay`). On load the site only does a silent `eth_accounts`
  read, and only when a previous connection is remembered in localStorage
  — that never opens a wallet window.
- **No message-signing ambush.** There is no `eth_sign` / `personal_sign`
  anywhere in the code. The only signature the site requests is QoreX
  `signArbitrary` of the canonical invoice message, shown in full before
  approval; MetaMask is never asked to sign anything.
- **No token approvals.** The site holds no ERC-20 logic and never calls
  `approve` / `permit` / `setApprovalForAll`. The only transaction is a
  native-QOR `pay()` to the TillmarkCheckout contract
  (`0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e`, Diana chain 9800), with the
  payee, amount and digest shown in a review sheet first.
- **Chain-add only on user action.** `wallet_addEthereumChain` for Diana
  runs only from user-initiated connect/pay when the wallet is on the
  wrong network — never on load.
- **No secrets.** No seed, mnemonic or private key is ever typed into,
  stored by, or sent from this site (see the footer on every page).

No evidence of compromise was found anywhere: the deployment is the
team's own Vercel project, built from this repo, and the contract is the
team's own audited-by-reading checkout.

## Likely triggers (hypotheses — Blockaid does not publish its signals)

- A brand-new `*.vercel.app` subdomain: many phishing deployments share
  that suffix, and a fresh subdomain with wallet-connect + custom-chain-add
  + contract-call patterns scores badly.
- The checkout contract is unverified on the QoreChain explorer, and Diana
  (chain 9800) is an unknown chain to MetaMask — both are "unverified"
  signals to a scanner.
- The demo copy literally says "DEMO malware: swap the payee" — a
  text-scanning heuristic may weigh the word "malware" on a page that
  asks for a wallet connection.

None of these is a behaviour the team can remove without breaking the
product (the malware demo is the point of the site), except moving to a
custom domain — see below.

## What cannot be fixed from our side

No code change clears a Blockaid domain verdict. Only MetaMask / Blockaid
review can remove it. What the team did instead:

- This file (the evidence, for the ticket).
- An honest pre-connect note on the site (`WalletConnect`, shown before
  anyone presses Connect) telling MetaMask users the flag is a reported
  false positive and exactly which buttons to press.

## Remediation — file the false-positive report

The ticket must be filed by the site owner (MetaMask Support runs under
the filer's identity). Steps:

1. Open **https://support.metamask.io** → **Contact Support** (either
   button). The bot asks a few questions, then connects a human.
2. Attach: `mm-connect.png` + `mm-connect2.png` (in
   `~/workspace/chrome-machine/demos/testloop1/`), and paste the ticket
   text below.
3. If the connect alert offers **See details → Report an issue**, use that
   too — it routes the verdict straight to Blockaid. (It is offered for
   transaction alerts; the connect alert may not show it.)
4. Reviews are case by case and take several business days.

### Ticket text (paste as-is)

> Subject: False positive — legitimate testnet dApp flagged "Malicious"
>
> Domain flagged: https://tillmark.vercel.app
> Network: QoreChain Diana testnet (custom chain, EVM chain id 9800)
> Contract: 0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e (TillmarkCheckout)
> Repo: https://github.com/goat-dev8/tillmark
>
> MetaMask flags tillmark.vercel.app as "Malicious — flagged as unsafe"
> ("This site shows signs of phishing or wallet-draining activity") on
> connect and on the network-add prompt. This is a false positive.
>
> Tillmark is a hackathon demo (QoreChain "Build Before Q-Day",
> Post-Quantum dApp track): a merchant signs an invoice with an ML-DSA-87
> key and a checkout contract verifies the signature on chain before
> paying, so a swapped payee reverts. It is testnet only; testnet QOR is
> not money.
>
> The site never requests token approvals, never asks MetaMask to sign
> anything, and only requests accounts when the user presses Connect. The
> only transaction is a native-QOR pay() to the contract above, shown in a
> review sheet first. The "DEMO malware" button is the demo itself: it
> rewrites the payee in the page so the contract's refusal can be seen.
>
> Please re-review the domain and clear the verdict. Screenshots of both
> prompts are attached. Happy to provide anything else that helps verify
> ownership (DNS, deployment, repo access).

## Optional: move to a custom domain

A dedicated domain (e.g. `tillmark.example`) would likely clear the
verdict on its own — it removes the shared-`vercel.app`-suffix signal and
gives the deployment a history of its own. That needs a domain purchase
and a Vercel custom-domain setup, so it is the owner's call, not a code
change. If the ticket succeeds first, the Vercel domain stays fine.
