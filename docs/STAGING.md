# Staging and preview deploys

Test changes on a separate Worker and a separate database before they reach the live portal.

| | Live | Staging |
|---|---|---|
| Worker | `tsm-client-portal` | `tsm-client-portal-staging` |
| URL | `tsm-client-portal.subhajit-ghosh.workers.dev` | `tsm-client-portal-staging.subhajit-ghosh.workers.dev` |
| Database | Supabase `cxxjvmazwbuiyluchqte` | a separate Supabase project (step 1) |
| Deploy | `npm run deploy` (unchanged) | `npm run deploy:staging` |

The Supabase URL and anon key are baked into the page at build time (`VITE_*`), so staging gets
them from a local `.env.staging` file, not from Worker variables. `.env.*` is git-ignored.

## One-time setup (you run these)

1. **Create a staging Supabase project** (Supabase dashboard > New project), or use a Supabase
   branch. Apply every file in `supabase/migrations/` in order. Do not copy live client data in
   unless you want to; seed a few demo clients instead. Deploy the Edge Functions `invite-user`
   and `trigger-sync` to it if you want to test invites and Refresh.
2. **Create `.env.staging`** in the repo root:
   ```
   VITE_SUPABASE_URL=https://<staging-project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<staging anon key>
   ```
   Only the anon key. Never the service-role key.
3. **Log in to Cloudflare** once: `npx wrangler login`.

## Deploy to staging

```powershell
npm run deploy:staging
```

This builds in `staging` mode and deploys the `tsm-client-portal-staging` Worker. The first run
creates the Worker. The live Worker is not touched.

## Branch preview links

```powershell
npm run preview:upload -- --preview-alias my-branch
```

This uploads a version of the staging Worker without making it live and prints a preview URL
like `my-branch-tsm-client-portal-staging.subhajit-ghosh.workers.dev`. Share that link for review.
(Preview URLs must be enabled for the Worker in Cloudflare: Workers > the Worker > Settings >
Domains & Routes.)

## Go live

Merge to `main`, then run `npm run deploy` as before. Apply any new migration to the live
Supabase project only after it has been checked on staging.

## Notes

- Staging and live use different Supabase auth users. Create a test admin in the staging project.
- Add the staging URL to the staging project's Supabase Auth > URL Configuration redirect list.
- Local `npm run dev` still reads `.env.local`.
