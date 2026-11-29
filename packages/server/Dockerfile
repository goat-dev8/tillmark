# Tillmark invoice server — Docker build (Render: ./packages/server/Dockerfile).
#
# WHY MULTI-STAGE (fixed 29 Nov 2026 — both Render deploys build_failed):
# 1. `tsc` lives in the ROOT devDependencies (typescript 5.9.3). A
#    `npm ci --workspace=...` install never installs root devDeps, so the
#    old single-stage build (`--omit=dev`) died with `sh: tsc: not found`
#    (exit 127) before compiling anything. The build stage therefore runs
#    a full `npm ci` (all workspaces, devDeps included).
# 2. Both package tsconfigs extend `../../tsconfig.base.json`, which the
#    old Dockerfile never copied — tsc would have failed on the missing
#    base config next. It is copied here.
# 3. `packages/server/src` imports `viem`, but it was not declared in
#    `packages/server/package.json` — it only worked locally via root
#    hoisting. It is now a declared server dependency (see that file), so
#    the `--omit=dev` runtime install includes it.
# The runtime stage installs production deps only and copies just the
# compiled `dist/` output — no tsc, no tests, no source in the image.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/server/package.json packages/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci
COPY packages/server/ packages/server/
COPY packages/shared/ packages/shared/
RUN npm run build --workspace=@tillmark/shared && npm run build --workspace=@tillmark/server

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/server/package.json packages/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace=@tillmark/server --workspace=@tillmark/shared --omit=dev
COPY --from=build /app/packages/server/dist packages/server/dist
COPY --from=build /app/packages/shared/dist packages/shared/dist
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "packages/server/dist/index.js"]
