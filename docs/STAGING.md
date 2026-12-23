# Staging and preview deploys

> **Warning: staging and preview builds use the LIVE Supabase project.** They read and WRITE real
> client data. Test with care: no destructive actions, and avoid the Refresh and Invite buttons
> unless you really mean to run them (Refresh starts a paid sync run, Invite creates real logins).
> Only the front end is separate; the database, auth users and Edge Functions are shared with live.

Try front-end changes on a separate Worker before they reach the live portal.

| | Live | Staging |
|---|---|---|
| Worker | `tsm-client-portal` | `tsm-client-portal-staging` |
| URL | `tsm-client-portal.subhajit-ghosh.workers.dev` | `tsm-client-portal-staging.subhajit-ghosh.workers.dev` |
| Database | Supabase `cxxjvmazwbuiyluchqte` | the same project |
| Deploy | `npm run deploy` (unchanged) | `npm run deploy:staging` |

The Supabase URL and anon key are baked into the page at build time (`VITE_*`), so staging gets
them from a local `.env.staging` file, not from Worker variables. `.env.*` is git-ignored.

## One-time setup (you run these)

1. **Create `.env.staging`** in the repo root, with the same two values as production
   (copy them from `.env.local`):
   ```
   VITE_SUPABASE_URL=https://cxxjvmazwbuiyluchqte.supabase.co
   VITE_SUPABASE_ANON_KEY=<the same anon key as production>
   ```
   Only the anon key. Never the service-role key.
2. **Log in to Cloudflare** once: `npx wrangler login`.
3. **Allow the staging URL for sign-in:** in Supabase > Auth > URL Configuration, add
   `https://tsm-client-portal-staging.subhajit-ghosh.workers.dev` to the redirect URLs.

## Deploy to staging

```powershell
npm run deploy:staging
```

This builds in `staging` mode and deploys the `tsm-client-portal-staging` Worker. The first run
creates the Worker. The live Worker is not touched.

## Read-only test server

https://tsm-client-portal-preview.subhajit-ghosh.workers.dev shows any branch with live data and cannot change anything:
`src/read-only.ts` stops every write, email and sync before it leaves the browser.

1. Put the same two public values in `.env.preview` (or set them as environment variables).
2. Run `npm run deploy:preview`.

Sign in with a normal portal login, or add `?demo=1` for invented data.

## Branch preview links

```powershell
npm run preview:upload -- --preview-alias my-branch
```

This uploads a version of the staging Worker without making it live and prints a preview URL
like `my-branch-tsm-client-portal-staging.subhajit-ghosh.workers.dev`. Share that link for review.
(Preview URLs must be enabled for the Worker in Cloudflare: Workers > the Worker > Settings >
Domains & Routes. Add each preview URL to the Supabase redirect list if you need to sign in.)

## Go live

Merge to `main`, then run `npm run deploy` as before.

## Notes

- Local `npm run dev` still reads `.env.local`.
- Database changes are not staged: a migration applied for a test is applied to live.
