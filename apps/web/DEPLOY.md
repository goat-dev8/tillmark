# Deploy (Vercel)

No secrets in this repo. The app is testnet-only and needs no env vars to run;
`VITE_CONTRACT_ADDRESS` / `VITE_RPC_URL` / `VITE_API_BASE` are optional overrides (see `.env.example`).

```sh
cd apps/web
npm install
npm run build
npx vercel --prod   # first run links the project; or set VERCEL_TOKEN
```

With a token (from the team's env file, never printed or committed):

```sh
VERCEL_TOKEN="$VERCEL_TOKEN" npx vercel --prod --yes --token "$VERCEL_TOKEN"
```

SPA fallback is configured in `vercel.json` (all routes rewrite to `/index.html`).

## Invoice server (D9)

The merchant page publishes signed invoices and registrations to the
invoice server at `VITE_API_BASE`. The code defaults to the production
server (`https://tillmark-invoice-server.onrender.com`, v2 checkout,
relayer configured), so a plain `vercel --prod` / git-push auto-deploy
publishes a working build with no dashboard env var. Set `VITE_API_BASE`
in the Vercel dashboard only to point the build at a different server.
After a deploy, check the shipped bundle really carries the server URL:

```sh
curl -s https://tillmark.vercel.app/ | grep -o 'index-[A-Za-z0-9]*\.js'
curl -s https://tillmark.vercel.app/assets/<that file> | grep -o 'tillmark-invoice-server.onrender.com' | head -1
curl -s https://tillmark-invoice-server.onrender.com/health
```

The Render invoice server is deployed from `render.yaml` (blueprint):
a push to `master` redeploys it. Its `/health` must show the v2
checkout `0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e` and
`relayerConfigured: true`. The server must also answer CORS preflight
(`OPTIONS /invoices` → 204 with `access-control-allow-methods`
including POST) or no browser publish works — see
`packages/server/src/index.ts`.

## Merchant identity (D8)

A fresh QoreX wallet is two accounts: the native coin-118 account that
signs, and the EVM coin-60 account the site connects to. The merchant
is the SIGNING account (its on-chain PQ key verifies the signature).
The page reads it from the native lane at connect and gates on its key
status: a fresh signer's PQ key is unregistered until its first send
from QoreX, and the page says so instead of letting the user sign
something that can never verify.
