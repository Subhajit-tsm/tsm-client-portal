import { defineConfig } from 'vite';

import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  root: '.',
  publicDir: 'public',

  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
  },

  server: {
    port: 5173,
  },

  plugins: [cloudflare()]
});
