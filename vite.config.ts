import { defineConfig } from 'vite';

import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig(({ mode }) => {
  // `vite build --mode staging` targets the staging Worker (wrangler.jsonc, env.staging).
  // The Cloudflare plugin reads CLOUDFLARE_ENV to pick that environment.
  if (mode === 'staging') process.env.CLOUDFLARE_ENV = 'staging';

  return {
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

    plugins: [cloudflare()],
  };
});
