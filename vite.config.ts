import { defineConfig, loadEnv } from 'vite';

import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig(({ mode, command }) => {
  // `vite build --mode staging` targets the staging Worker (wrangler.jsonc, env.staging).
  // The Cloudflare plugin reads CLOUDFLARE_ENV to pick that environment.
  if (mode === 'staging') process.env.CLOUDFLARE_ENV = 'staging';
  if (mode === 'preview') process.env.CLOUDFLARE_ENV = 'preview'; // read-only test server

  // Without these two values the site is a blank page, so the build stops instead.
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  if (command === 'build' && ['staging', 'preview'].includes(mode) && !(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY))
    throw new Error(`Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.${mode} first.`);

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
