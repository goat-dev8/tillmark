import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Same-origin proxies for the dashboard's live reads (the Clawback
 * pattern): /api/qore-evm -> the Diana EVM JSON-RPC, /api/indexer/ ->
 * the paid-event indexer. Plain Node fetch middleware, not http-proxy:
 * in this sandbox direct TLS from http-proxy fails (egress proxy),
 * while Node's global fetch honours the environment proxy and reaches
 * the hosts fine. Vercel uses vercel.json rewrites for the same paths,
 * so production never depends on this middleware.
 *
 * Why the proxy exists at all: the dashboard's live reads used to fetch
 * https://evm-testnet.qore.host directly from the browser, and that
 * direct fetch fails intermittently with
 * net::ERR_TUNNEL_CONNECTION_FAILED in sandboxed browsers. Routing the
 * reads through the same origin removes the browser's only direct
 * external fetch; when the proxy itself fails the page degrades to its
 * recorded snapshot, honestly labelled, never to a console error.
 */
const PROXY_ROUTES = [
  // No trailing slash: the RPC root is posted to bare '/api/qore-evm'.
  { prefix: '/api/qore-evm', target: 'https://evm-testnet.qore.host' },
  { prefix: '/api/indexer/', target: 'https://tillmark-indexer.onrender.com' },
] as const;

function tillmarkProxy(): Plugin {
  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? '';
    const route = PROXY_ROUTES.find((r) => url.startsWith(r.prefix));
    if (!route) {
      next();
      return;
    }
    const rest = url.slice(route.prefix.length);
    const target = `${route.target}${rest === '' ? '' : rest.startsWith('/') ? rest : `/${rest}`}`;
    try {
      // POST bodies (the EVM eth_call) are forwarded as-is; GETs keep
      // the old accept-only behaviour.
      let body: Buffer | undefined;
      if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        body = Buffer.concat(chunks);
      }
      const upstream = await fetch(target, {
        method: req.method,
        headers: {
          accept: 'application/json',
          ...(req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {}),
        },
        // Uint8Array is a valid fetch BodyInit; Buffer is not, in this
        // tsconfig's DOM lib.
        ...(body && body.length > 0 ? { body: new Uint8Array(body) } : {}),
      });
      const out = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      });
      res.end(out);
    } catch {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'upstream unreachable' }));
    }
  };
  return {
    name: 'tillmark-proxy',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(handler as never);
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(handler as never);
    },
  };
}

export default defineConfig({
  plugins: [react(), tillmarkProxy()],
  server: {
    port: 5173,
    proxy: {
      // Agent 2's server proxies the no-CORS REST API. Falls back gracefully when absent.
      '/rest': { target: 'http://127.0.0.1:4000', changeOrigin: true },
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true },
    },
  },
  preview: { port: 4173 },
});
