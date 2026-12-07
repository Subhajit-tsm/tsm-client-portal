# TSM Client Portal

Prepared by Sam

A web portal where TSM clients see their Meta Ads performance and TSM staff manage clients,
accounts and data refreshes. Phase 1 covers Meta Ads only.

- **TSM admins** see every client and ad account, can invite clients, grant or revoke account
  access, and trigger an on-demand data refresh.
- **Clients** see only the ad accounts TSM has granted them.

Stack: Vite 6 + vanilla TypeScript, `@supabase/supabase-js` v2 (Auth, Postgres with RLS, Edge Functions),
deployed to Cloudflare Workers (static assets, `npm run deploy`). Data is written by the Claude Managed Agent (deployment
`depl_01KrEMenWk7UQPycoAuvLm7Z`); the portal only reads it, and refreshes run through the
`trigger-sync` Edge Function.

Plan and open questions: `PLAN.md`. Go-live steps: `DEPLOY.md`.

## Local development

```powershell
npm install
npm run dev
```

Open the URL Vite prints (`http://localhost:5173`; the Claude launch config `tsm-client-portal` uses 5188).

Demo mode uses synthetic sample data. Every name and number in it is invented and labelled DEMO in the UI.

- `http://localhost:5173/?demo=1`: demo, admin view
- `http://localhost:5173/?demo=1&as=client`: demo, client view

Demo mode turns on automatically if `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` is missing.
Real mode needs `.env.local` (see `DEPLOY.md`, step 6).

## Structure

```
design/              Design source of truth
  mockup-v2.html      Vanilla JS mockup with sample data (the reference for screens)
  assets/             TSM logos
src/                 Frontend (Vite + TypeScript)
  types.ts            Shared data shapes (Me, AdAccount, DailyRow, SyncRun, Person, Client)
  data.ts             Single data layer: auth, reads, refresh, invites; demo mode lives here
supabase/
  migrations/         Schema, RLS, views, write guards (0001 to 0006)
  functions/          Edge Functions: trigger-sync, invite-user
  tests/              RLS tests (rls_test.sql)
seed/                 first_admin.sql (run once to make the first admin)
monitor/              Python CLI that streams the agent's latest session (status tool, not part of the portal)
PLAN.md               Build plan, phases, risks, open questions
DEPLOY.md             Ordered go-live checklist
AGENT-WRITE-CONTRACT.md  What the Managed Agent must write, and where
```

## Rules to keep

- No secrets in frontend code. The Anthropic API key lives only in Edge Function secrets.
- Only the anon key goes in the browser. The service-role key never does.
- Demo data is always labelled DEMO. Do not add made-up real-world figures.
- Row-level security is the access control. The UI hiding a screen is not enough.
