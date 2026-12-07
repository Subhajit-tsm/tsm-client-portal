# Go-live checklist: TSM Client Portal

Prepared by Sam

Run these steps in order. Each step assumes the previous one is done.
All commands are PowerShell, run from `D:\Claude Code\tsm-client-portal` unless stated.

Pre-flight: the following files are produced by the build phases and must exist before you start.
If any is missing, stop and check with the build team.

```powershell
Test-Path .\supabase\migrations\0001_portal.sql
Test-Path .\supabase\tests\rls_test.sql
Test-Path .\seed\first_admin.sql
Test-Path .\AGENT-WRITE-CONTRACT.md
Test-Path .\package.json
```

---

## 1. Supabase project and schema

1. In the Supabase dashboard, create a new project named `tsm-client-portal`, or choose the existing project.
2. **It must be the project the Managed Agent writes to.** The agent writes `meta_campaign_daily` and
   `meta_account_status` with the service-role key. If the portal points at a different project it will show stale or empty data.
   Confirm the project URL with whoever configured the agent before you continue (PLAN.md Q4).
3. Open **SQL Editor**, paste the contents of `supabase\migrations\0001_portal.sql`, and run it.
4. Check **Table Editor**: `profiles`, `clients`, `ad_accounts`, `user_account_access`, `sync_runs`,
   `meta_campaign_daily`, `meta_account_status` must exist, and the view `v_ad_accounts` must exist.

## 2. Auth settings

Dashboard > **Authentication**:

1. **Providers > Email**: enable email and password. Turn **off** "Allow new users to sign up" (invite-only).
2. **Providers > Google**: enable it. Create the Google OAuth client in Google Cloud with user type
   **External** (the existing sales-portal OAuth app is Internal and cannot be used for clients).
   - Authorized redirect URI: the callback shown in the Supabase Google provider panel
     (`https://<project-ref>.supabase.co/auth/v1/callback`).
   - Paste the client ID and secret into the Supabase Google provider panel.
   - Scopes: email and profile only.
3. **URL Configuration**: set **Site URL** to the production portal URL (for example `https://portal.example.com`).
   Add `http://localhost:5173` to **Redirect URLs** for local development.

## 3. Edge Functions and secrets

```powershell
npx supabase login
npx supabase link --project-ref <PROJECT_REF>
npx supabase functions deploy trigger-sync --project-ref <PROJECT_REF>
npx supabase functions deploy invite-user --project-ref <PROJECT_REF>
npx supabase secrets set ANTHROPIC_API_KEY=<your-anthropic-api-key> PORTAL_URL=<https://portal-url>
```

Notes:

- The Supabase CLI deploys one function per command, so the two deploy lines are separate.
- `ANTHROPIC_API_KEY` is used only by `trigger-sync`. Never put it in `.env.local` or any frontend file.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions automatically. Do not set them yourself.
- Use a key marked for production use, and rotate it if it is ever pasted into a shared place.

## 4. Make yourself the first admin

1. Sign up through the dashboard, not through the portal (signups are off). Dashboard > **Authentication > Users > Add user**, using your email.
2. Open `seed\first_admin.sql`, set the email at the top of the file to your address, and run it in the SQL Editor.
3. Confirm: `select email, role from profiles;` shows your row with `role = 'tsm_admin'`.

## 5. Connect the agent to the write contract

1. Open the Managed Agent (deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`).
2. Paste the full contents of `AGENT-WRITE-CONTRACT.md` into the agent's instructions.
3. Run the monitor once to confirm the agent is reachable (see `monitor\README.md`):

   ```powershell
   cd monitor
   python monitor.py --list
   ```

## 6. Frontend: local env, build, and deploy

1. Create `.env.local` in the project root (do not commit it):

   ```
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon key from Supabase Settings > API>
   ```

   The anon key is safe in the browser. The service-role key must never appear in this file.

2. Install and test locally:

   ```powershell
   npm install
   npm run dev
   ```

3. Log in with wrangler and deploy:

   ```powershell
   npx wrangler login
   npm run deploy
   ```

4. Vite bakes `VITE_*` values in at build time, from `.env.local` on the machine that runs `npm run deploy`.
   If you later connect Cloudflare to GitHub for automatic builds, set the same two variables in the Worker's
   build settings (Workers > tsm-client-portal > Settings > Build). Then rebuild and redeploy if you changed them.

## 7. Custom domain

1. Cloudflare Workers > tsm-client-portal > Settings > **Domains & Routes** > add the domain (PLAN.md Q6).
2. Wait for the certificate to show Active.
3. Update Supabase **Site URL** and **Redirect URLs** (step 2.3) to the same domain.

## 8. Database security tests

Run the RLS test file in the Supabase SQL Editor: paste the contents of `supabase\tests\rls_test.sql` and run it.
Check the output for failed assertions. Every assertion must pass. Any failure blocks go-live. A client must never see another client's rows.

## 9. Smoke test (production URL)

Use two accounts: your admin account and one test client account.

| # | Step | Expected |
|---|---|---|
| 1 | Log in as admin with email and password | Admin home loads, all clients listed |
| 2 | Log in as admin with Google | Same as 1 |
| 3 | Admin invites a client (`invite-user`) with one account granted | Invite email arrives; no error shown |
| 4 | Client accepts the invite and logs in | Client sees only the granted account(s) |
| 5 | Client opens a dashboard for an account they were not granted (change the URL) | No data; nothing from that account is shown |
| 6 | Client clicks Refresh (or calls `trigger-sync` directly) | 403 Forbidden; no run started |
| 7 | Admin clicks Refresh | Run starts; status moves to Fetching, then Updated |
| 8 | Admin clicks Refresh again within the cooldown | Blocked with a clear cooldown message |
| 9 | Check `sync_runs` | One row per refresh with trigger `manual` and your email |
| 10 | Revoke the client (`revokeUser`) and reload | Client can no longer log in or see data |

If any step fails, do not onboard a real client. Fix it, re-run the RLS tests (step 8), and repeat the smoke test.
