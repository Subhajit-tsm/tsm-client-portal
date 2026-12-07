# TSM Client Portal: Handoff (7 Dec 2026)

Prepared by Sam

Use this file to continue the work on another device. It holds no passwords or keys.

## 1. What this is

A client portal showing Meta Ads performance. Admins see every client. Each client sees only their own account. Data refreshes automatically twice a day.

## 2. Where everything runs

| Part | What | Where |
|---|---|---|
| Dashboard | Vite + TypeScript web app (static files, no server of its own) | Cloudflare Workers: https://tsm-client-portal.subhajit-ghosh.workers.dev |
| Database + login | Postgres, email/password login, per-client access rules | Supabase project "Subhajit-tsm's Project" (ref `cxxjvmazwbuiyluchqte`), free plan |
| Sync agent | Claude Managed Agent "Meta Ads Dashboard Updater" (`agent_01GmWPReAFkjo4KwRwCwGtQG`), Sonnet 5.5, version v15 | Claude Console (platform.claude.com) |
| Schedule | Deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`, 12 am and 12 pm IST, $10 cap per run | Claude Console |
| Data source | Meta Ads | Agent reads it through the Meta Ads MCP |
| Database writes | Agent writes to Supabase | Through the Supabase MCP |
| Source code | Private repo, branch `main` | https://github.com/Subhajit-tsm/tsm-client-portal and `D:\Claude Code\tsm-client-portal` |

Data flow: Meta Ads → agent (twice a day) → Supabase → portal → you and clients.

## 3. Accounts that sync (allow-list)

Only these are enabled (`clients.portal_enabled = true`): Manikaran Group, Overbooked Academy, Sales On Steroid, Leadgridd, Pawan Jaiswal Ads account, Priya Agarwal Ad account, Think Surf Media (Ads).

- Sales On Steroid is disabled by Meta (flagged for unusual activity), so it cannot sync.
- Six other accounts the agent found earlier are hidden but their data is still stored. Decide whether to delete it.
- MorPro Logistics and Blue Fission Tech data was deleted at your request.

## 4. What happened this session

1. **Problem:** data was fetched but rows went missing or merged at the end. The agent rewrote each date range by deleting it and re-inserting rows it typed by hand (Manikaran lost a Feb 2024 row this way).
2. **Fix (migration `0004_safe_daily_writes.sql`):**
   - The agent can no longer insert, update or delete daily rows directly.
   - All writes go through `sync_write_window()`, which checks first: no duplicate campaign-day, rows add up to Meta's own spend total, no row with spend or results disappears, at most 31 days and 400 rows per call. If any check fails, nothing changes.
   - All-zero rows are dropped (Manikaran has about 917 idle campaigns per day).
   - Every replaced or deleted row is copied to `meta_daily_insights_history` for 120 days.
3. **Agent instructions:** v13 added the safe write path, v14 added a size rule, v15 says to send only rows with activity. Files are in `supabase/AGENT-SYSTEM-PROMPT-v*.md`; v15 is live.
4. **Today's partial day is no longer written.** Seven partial 7 Dec rows from an earlier run remain and get replaced by tomorrow's run.
5. **Incident:** the first test run sent 2–3 MB write calls and Claude Console paused them for manual approval. All were denied, nothing was written, and that session was stopped.

## 5. Verified numbers (12:00 IST run, 7 Dec)

Spend matched Meta to the rupee for every reachable account.

| Account | Lifetime spend |
|---|---|
| Manikaran Group | ₹46,73,878.60 |
| Overbooked Academy | ₹40,65,100.34 |
| Think Surf Media | ₹2,34,800.51 |
| Pawan Jaiswal | ₹21,511.88 |
| Priya Agarwal | ₹14,324.12 |
| Leadgridd | ₹411.26 |

Results matched exactly, with reach excluded because it cannot be added across days. A final v15 check run was still in progress when this was written.

## 6. Open items

- **Refresh and Invite buttons:** code is written (`supabase/functions/trigger-sync`, `invite-user`) but not deployed. Needs `supabase login` and your Anthropic API key set as a Supabase secret.
- **Hidden accounts' data:** delete or keep?
- **Stronger lock:** the agent still has full database access through the Supabase MCP, so it could in theory remove the guards. A dedicated restricted database login for the agent is the real fix.
- **Meta side:** Sales On Steroid needs re-enabling by Meta.
- **Available funds:** blank, because the Meta connection does not provide balances.
- **Google sign-in:** not set up (needs an External OAuth client).
- **Admin password:** change the weak one.

## 7. Useful commands

Deploy the portal:

```powershell
cd "D:\Claude Code\tsm-client-portal"
npm run deploy
```

Run locally: launch config `tsm-client-portal` on port 5188 (add `?demo=1` for sample data).

SQL override for the database owner (SQL editor only): `begin; set local tsm.client_admin = 'on'; ... ; commit;`

Start a sync by hand: Claude Console → Deployments → Meta Ads dashboard sync → Run now. If a call shows "Too large to display" and asks for approval, deny it.

## 8. Rules from this project

- Never type or store passwords. Never put the Supabase service key or Anthropic key in the frontend.
- Never approve a very large write call in Claude Console.
- Spend must match Meta Ads Manager exactly. Never estimate or fill in numbers.
