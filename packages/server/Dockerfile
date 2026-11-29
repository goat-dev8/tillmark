FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/server/package.json packages/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace=@tillmark/server --workspace=@tillmark/shared --omit=dev
COPY packages/server/ packages/server/
COPY packages/shared/ packages/shared/
RUN npm run build --workspace=@tillmark/shared && npm run build --workspace=@tillmark/server
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "packages/server/dist/index.js"]
