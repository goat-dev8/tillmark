# tillmark invoice server

Read-only invoice hosting. No secrets, no custody, no payment processing
server-side. Signatures are public by design — anyone who can see the
invoice can see its signature; only the merchant's secret can make a new one.

Testnet only: QoreChain Diana, EVM chain id 9800.
**Testnet QOR is not money.**

## Run locally

```sh
npm install
npm run build --workspace=@tillmark/shared
npm run build --workspace=@tillmark/server
PORT=3000 PUBLIC_URL=http://localhost:3000 npm start --workspace=@tillmark/server
```

## Endpoints

| Method | Path | What it does |
|---|---|---|
| `GET` | `/health` | `{ ok, invoices, chainId, checkoutAddress, indexerUrl, … }` |
| `POST` | `/invoices` | `{ body, signature }` → `{ id, url, digest }`. Validates the body with zod (lowercase addresses, 4627-byte signature) and refuses a same-id/different-signature conflict (409). The signature is verified over the PREFIXED signed bytes (`qorechain-msg-v1\|qorechain-diana\|` + canonical message) before storage — a raw-message (v1) signature is refused with 422. |
| `GET` | `/i/<id>` | The stored envelope: `{ id, body, signature, message, signedMessage, digest, createdAt }`. |
| `POST` | `/api/merchant/register` | Merchant-registry relayer (Pattern A): `{ merchant, name, payout, signature }` → `{ txHash, blockNumber, status }`. Verifies the registration signature against the merchant's on-chain PQ key, then broadcasts `registerMerchant` from the funded relayer account. 503 when the relayer is not configured (`RELAYER_PRIVATE_KEY` / `CHECKOUT_ADDRESS` missing), 422 when the signature does not verify. The relayer can censor but never forge. |
| `GET` | `/api/merchant/<address>` | `{ registered, name?, payout?, registeredAt? }` read from `merchants(address)` on chain. 503 when `CHECKOUT_ADDRESS` is not set. |
| `GET` | `/api/invoices/<id>/status` | `{ id, paid, txHash, blockNumber, source }`. `source` is `indexer`, `contract paid()`, or `unknown` (both unreachable — never claims paid without a chain read). |
| `*` | `/rest/*` | Proxies to `https://api-testnet.qore.host`. The Cosmos REST endpoint has no CORS in browsers; the EVM RPC is CORS-ok, so only REST needs this proxy. |

## Env

- `PORT` (default 3000), `PUBLIC_URL` (default `http://localhost:$PORT`)
- `TILLMARK_DATA_DIR` (default `./data` — invoices are stored as JSON)
- `INDEXER_URL` (default `http://localhost:4100`)
- `CHECKOUT_ADDRESS` (optional `0x…` — enables the `paid(bytes32)` eth_call fallback for `/status`)
- `EVM_RPC_URL` (default `https://evm-testnet.qore.host`)
- `RELAYER_PRIVATE_KEY` (optional `0x…` — the funded relayer account for `POST /api/merchant/register`. **Set it in the Render dashboard only, never in the repo, never in a file, never in a log.** Without it (or without `CHECKOUT_ADDRESS`) the relayer endpoint answers 503. The relayer key pays gas for registrations; it holds no merchant secret and cannot forge a registration — only the merchant's PQ key makes a valid signature.)

## Deploy

### Render (Docker, recommended)

1. Push this repo to GitHub.
2. In the Render dashboard: **New → Web Service → Build and deploy from a Git repository**, pick the repo. Render detects `render.yaml` at the repo root and creates the service from it.
3. Or with the Render API (needs a `RENDER_API_KEY`): create the service from the repo, then set `PUBLIC_URL` to the service's `onrender.com` URL and `INDEXER_URL` to the indexer service URL.
4. After the `TillmarkCheckout` contract is deployed, set `CHECKOUT_ADDRESS` in the service env vars.

A Dockerfile is in this package (`packages/server/Dockerfile`); `render.yaml`
at the repo root wires it up.

### Vercel (alternative, with a caveat)

Vercel is serverless: this server is a long-lived Node `http` process with a
JSON file store, which does not map 1:1 to serverless functions. To run on
Vercel you would split it into API routes (`/api/invoices`, `/api/i/[id]`,
`/api/invoices/[id]/status`, `/api/rest/[...path]`) and replace the JSON file
store with an external store (e.g. Vercel KV / Postgres). The route logic and
validation are the same; only the store and the process model change. Render
is the recommended target because the server runs unchanged there.

## Tests

```sh
npm test   # health, create/fetch round-trip with a real ML-DSA-87 signature
           # over the PREFIXED bytes (a raw-message signature is refused
           # with 422), validation rejections, honest not-paid status when
           # the indexer is down, live /rest/* proxy check, merchant
           # relayer gating (503 unconfigured, 422 unverifiable)
```
