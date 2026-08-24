import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

import { defineConfig } from 'vite';

const here = import.meta.dirname;

export default defineConfig({
  // Resolved from this file, so the build works regardless of the cwd the
  // npm script runs from.
  root: here,
  // favicon.svg and friends are copied verbatim into the bundle.
  publicDir: path.join(here, 'public'),
  plugins: [svelte(), tailwindcss()],
  // Assets are served from /app/, and routing is hash-based, so relative asset
  // URLs resolve correctly without any server-side rewrite.
  base: '/app/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // Absolute: rollup resolves input relative to the cwd, not `root`.
        index: path.join(here, 'index.html'),
        login: path.join(here, 'login.html'),
      },
    },
  },
  server: {
    // `npm run dev:web` proxies API calls to the running gateway.
    proxy: {
      '^/(health|session|messages|chats|contacts|media|app/(login|logout|session))': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
