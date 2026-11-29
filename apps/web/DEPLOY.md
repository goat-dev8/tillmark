# Deploy (Vercel)

No secrets in this repo. The app is testnet-only and needs no env vars to run;
`VITE_CONTRACT_ADDRESS` / `VITE_RPC_URL` are optional overrides (see `.env.example`).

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
