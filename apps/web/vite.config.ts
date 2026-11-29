import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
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
