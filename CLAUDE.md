# TSM Client Portal: notes for Claude

Read this file first in every session. Keep it current: when a task in "Open work" is finished,
move it to "Done" with the date, and add anything you learn about the data or the setup.

## What this is

A portal where Thinksurf Media (TSM) clients see their Meta Ads results, and TSM admins see every
client. Phase 1 covers Meta Ads only. See `README.md`, `PLAN.md` and `DEPLOY.md`.

- **Front end:** Vite 6 + vanilla TypeScript (no framework). All screens are in `src/app.ts`.
  All data access is in `src/data.ts`. Demo data is in `src/demo.ts`.
- **Back end:** Supabase project `cxxjvmazwbuiyluchqte` (Postgres with RLS, Auth, Edge Functions).
- **Hosting:** Cloudflare Workers, https://tsm-client-portal.subhajit-ghosh.workers.dev
  (`wrangler.jsonc`). Deploy with `npm run deploy`; it needs a `wrangler login` on the machine.
- **Sync agent:** Claude Managed Agent "Meta Ads Dashboard Updater" (`agent_01GmWPReAFkjo4KwRwCwGtQG`),
  agent version v15, deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`, 12 am and 12 pm IST, $10 cap per run
  (Claude Console, platform.claude.com).
- **Local code copy:** `D:\Claude Code\tsm-client-portal`. Full history of the earlier session: `HANDOFF.md`.

## Where the data comes from

1. A Claude Managed Agent (deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`) reads each ad account
   through the Meta Ads MCP on a schedule (about 12:00 AM and 12:00 PM IST). Admins can also start
   a run with the Refresh button, which calls the `trigger-sync` Edge Function.
   Its instructions are `supabase/AGENT-SYSTEM-PROMPT-v15.md` (latest) and `supabase/AGENT-WRITE-CONTRACT.md`.
2. The agent writes to Supabase:
   - `sync_runs`: one row per run per client (status success / partial / failed, flags, notes).
   - `meta_daily_insights`: one row per client, day and campaign. Primary key
     `(client_id, date, campaign_id)`. Every row also carries `meta_ad_account_id` (migration 0007),
     with a foreign key on `(client_id, meta_ad_account_id)` to `clients`, so a row can't sit under the
     wrong client. The portal reads daily rows filtered by both IDs. Writes go only through `select public.sync_write_window(...)`;
     direct writes are blocked by a trigger. Every update or delete is copied to
     `meta_daily_insights_history`.
   - `account_metrics` and `campaign_metrics`: period-total snapshots (mostly `last_28d`) per run.
3. Views `v_latest_account` and `v_latest_campaigns` give the newest snapshot per client and preset.
4. The portal reads with the anon key. RLS lets `tsm_admin` profiles read everything. A client user
   reads only clients linked to them in `client_users`.

`clients` is the master list: one client = one Meta ad account (`meta_ad_account_id`, unique).
Only clients with `portal_enabled = true` appear in the portal.

How the dashboard picks numbers (`src/data.ts`):
- If a client has rows in `meta_daily_insights`, every date range is a real sum of those rows,
  read 1,000 rows at a time (PostgREST caps responses at 1,000 rows).
- Otherwise it falls back to the `last_28d` snapshot, and only offers that range.
- The `leads` column holds Meta "Results". What it counts depends on `result_action`
  (lead, messaging, call, reach, profile visit and so on). `resultKind()` keeps non-outcome kinds,
  such as reach and link clicks, out of the headline total.

## State of the data (checked 7 Dec 2026)

| Client | Daily rows | Last day with data | Notes |
|---|---|---|---|
| Manikaran Group | ~17,000 | 7 Dec 2026 | Biggest account. About ₹2.0 L in the last 30 days, ₹46.7 L lifetime. Runs are often `partial` (results_mismatch). |
| Overbooked Academy | 180 | 15 Oct 2026 | ₹40.6 L, mostly Jul–Aug 2026. Campaigns are named "SOS", which is a programme run from this account, not Sales On Steroid's account. |
| Think Surf Media (Ads) | 560 | 30 Jun 2026 | |
| Priya Agarwal Ad account | 1,108 | 6 Dec 2026 | No spend in the last 28 days. |
| Pawan Jaiswal Ads account | 115 | 28 Nov 2026 | Meta reports the account as UNSETTLED (likely billing), so recent syncs fail. |
| Leadgridd | 4 | 13 Oct 2026 | |
| Sales On Steroid | 0 | none | Meta disabled the account (flagged for unusual activity). The Ads MCP is not enabled for it. Every sync fails with `no_access`. |

- `client_users` is empty and the only profile is one `tsm_admin`. Client logins therefore see
  nothing until they are invited and linked.
- No campaign ID appears under two clients. The data is stored per client correctly.

## Rules for working here

- Never type or store passwords. Never put the Supabase service key or the Anthropic key in the front end.
- Never approve a very large write call in Claude Console (shown as "Too large to display"). Deny it.
- Spend must match Meta Ads Manager exactly. Never estimate or fill in numbers.
- Owner-only SQL override (SQL editor only): `begin; set local tsm.client_admin = 'on'; ... ; commit;`

- **Database changes:** write them as a new numbered file in `supabase/migrations/`
  (the next one is `0034_...sql`). Show the SQL and get a yes before applying it to the live project.
  Never write to `meta_daily_insights` directly; the guard trigger rejects it anyway.
- **Read-only checks:** SELECT queries through the Supabase MCP are fine without asking.
- **Secrets:** only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` go in `.env.local`.
  Never put the service-role key or the Anthropic API key in the front end or in git.
- **Git:** work on a branch, never directly on `main`. Open a pull request for review.
- **Before calling something done:** run `npm run build` (it type-checks), then open
  `http://localhost:5173/?demo=1` to check nothing broke. For real-data checks, compare the
  dashboard's numbers with a SQL sum over `meta_daily_insights` for the same client and dates.
- **Dates:** all dates are IST (the ad accounts' timezone). "Last N days" ends yesterday, the same
  as Meta Ads Manager.

## Open work

0000. **Google Ads (branch `feat/google-ads`).** Phase 1: `sync/google-ads-check.mjs` (workflow `google-ads-check`) reads Google and saves nothing. Its log is public: codes and counts only.
   Needs only the secret `GOOGLE_ADS_SA_KEY`; the script finds the manager account itself. No developer token: Google ended them in September 2026, access belongs to the Cloud project.
   Migration `0031_google_ads.sql` (tables `google_*`) APPLIED 23 Dec 2026 (Sam approved); the tables are empty. The service account is not yet a user in the Google Ads manager account (`NOT_ADS_USER`); only a Google Ads Admin can add it. Reach can never be added across days, so it is saved per fixed range. Built 23 Dec 2026, tested only with invented data, merged into `dev` and on the test site, NOT on `main` or live: `sync/google-ads-sync.mjs`, workflow `google-ads-sync` and the Google Ads page (`viewGoogle` in `src/app.ts`, rules in `src/google-rules.ts`).
   Next, once a Google Ads Admin has added the service account: run `google-ads-check`, then `google-ads-sync` (the first run saves 37 months), compare spend with Google Ads, link accounts in Clients & access > Clients > Google Ads (super admin), then switch on the schedule in `google-ads-sync.yml`.
   Google Ads shows ONLY on the test site, by owner decision 23 Dec 2026: `googleOn` in `src/data.ts`. The live and read-only sites keep "Soon", also after `dev` is merged to `main`. Both sites share one database.
   The Refresh button, the report email and `sync-watch` do not cover Google yet. The Google Analytics API is not needed for this.
0001. **Google Analytics: PLAN ONLY (23 Dec 2026; the same document has the older plan for Google Ads), waiting for the owner's approval.** `docs/GOOGLE-ADS-ANALYTICS-PLAN.md`. Direct APIs, one service account, own workflow and `google_*` / `ga4_*` tables.
   Google Ads developer tokens were retired 9 Sep 2026: never ask for one; access is set on the Google Cloud project (Explorer level is enough). Linked accounts stay hidden from the client until a super admin switches them on.

000. **Phase 1 fast sync + organic: MERGED to `main` 18 Dec 2026 (PR 9 into dev, PR 8 into main); the 12 am / 12 pm IST schedule is now active. Full handoff: `HANDOFF-2026-12-18-meta-api-sync.md`.** Sync fetches every ad account in the
   Business Manager except accounts of clients marked lost (Clients & access, super admin). The Fetch / Skip choice was removed 22 Dec 2026 on `dev`; column `sync_choice` is unused.
   The scheduled run uses the sync code on `main`, which ignores the lost marking until `dev` is merged.
   4 accounts in parallel, usage-header throttling, async report jobs for ranges over 93 days. Organic Facebook Page + Instagram
   daily metrics and posts (`sync/organic.mjs`). Migration `0018_fetch_choice_and_organic.sql` APPLIED to live 17 Dec 2026 (Sam approved).
   First real run 17 Dec: ads 103/103 in 41 s, organic 219 accounts in ~4 min, 5 min 46 s total; organic tables 4 MB. Organic needs the system user token to have
   pages_read_engagement, read_insights, instagram_basic, instagram_manage_insights and the Pages assigned to the system user.
   Still open: pages_read_user_content missing (posts for 48 Pages), @chroman_india no access, lifetime backfill for 13 accounts,
   organic history backfill, Phase 2 (instant Refresh, fix API vs MCP Results mismatch, one matching week, then retire the agent).

00. **Meta API sync (test track on `dev` + staging Worker).** Migration 0017 APPLIED 17 Dec 2026; sync not run yet (needs the secrets). Replaces the MCP agent once the numbers match.
   Migration `0017_api_sync_tables.sql` (separate `api_*` tables + view `v_api_vs_mcp_monthly`), `sync/meta-api-sync.mjs`,
   `.github/workflows/meta-sync.yml` (12 am / 12 pm IST + manual + backfill), Edge Function `trigger-api-sync`
   (force fetch from the staging "API compare" tab). Needs: Meta system-user token + Business Manager ID as GitHub
   secrets (`META_SYSTEM_TOKEN`, `META_BUSINESS_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`), Edge secrets
   `GITHUB_TOKEN` + `GITHUB_REPO`, Staging Refresh button calls `trigger-api-sync`; the live build's Refresh still uses the MCP agent. Staging shares the live
   database, so 0017 applies to both; it only adds tables.

0. **Roles (super_admin / admin / client), migration `0011_roles.sql`, NOT APPLIED.** Code is on `dev`.
   Needs 0009 and 0010 applied first. Try it on a Supabase dev branch, then apply with approval, then deploy
   `invite-user`, `delete-user`, `trigger-sync` (the `set-role` function is gone; roles change through the
   `set_user_role` database function). Until applied, the portal maps the old `tsm_admin` to super admin and the
   Admins tab says roles are not set up. Defaults chosen: only a super admin adds clients and presses Refresh.

1. **Paste agent prompt v17 into Claude Console** (`supabase/AGENT-SYSTEM-PROMPT-v17.md`; it includes everything in v16). v17 adds step 3b: each run sends every campaign's current status to `sync_campaign_status()`, so the portal's Active/Paused/Closed labels are current for idle campaigns too. Until it runs, the portal falls back to the status stored on daily rows and shows "No recent spend" for idle campaigns stored as active. Prompt v16 (`supabase/AGENT-SYSTEM-PROMPT-v16.md`) It passes
   `p_meta_ad_account_id` so the database rejects rows written under the wrong client. v15 keeps
   working until then. Also confirm in Console that the live agent is v15/v16 and the deployment
   budget is $10: the exported `meta-ads-dashboard-updater.zip` holds agent version 6 (generic prompt,
   Opus, $500, all accounts). Never run `ant apply` on that export.
2. **Set the Edge Function secrets** in Supabase (Edge Functions > Secrets): `ANTHROPIC_API_KEY`
   (for the Refresh button) and `PORTAL_URL` = `https://tsm-client-portal.subhajit-ghosh.workers.dev`.
   Both functions are deployed; Refresh fails until the key is set.
3. **Invite the first real client** from the portal's Access page and confirm they see only their
   own account (`supabase/tests/rls_test.sql`, DEPLOY.md step 9).
4. **Restricted database login for the agent.** It still has full access through the Supabase MCP,
   so it could remove the write guards. Give it a role that can only call `sync_write_window` and
   write `sync_runs`, `account_metrics`, `campaign_metrics`.
5. **Clearer states for accounts that can't sync** (Sales On Steroid disabled by Meta, Pawan
   UNSETTLED). Use `sync_runs.flags` (for example `no_access`) and notes to say why.
6. **Owner decisions:** delete or keep the six hidden accounts' data; change the weak admin password;
   turn on leaked-password protection (Supabase Auth settings); Google sign-in needs an External
   OAuth client; available funds stay blank because Meta's connection gives no balances.

## Done

- 23 Dec 2026 (branch `feat/results-by-goal`, stacked on `fix/form-leads-only`, NOT merged): the client page shows each result type on its own in three stages (`stagesOf` in `src/report-rules.ts`), with a result menu on the campaign list and on the graph.
  Each campaign counts only for its own goal, as in Ads Manager's Results column. Never add types together and never say that the same person moved from one stage to the next.
  Meta's `page_visit_view` means Facebook Page visits (checked: goal PROFILE_AND_PAGE_ENGAGEMENT), not website visits. Website visits are `omni_landing_page_view` only.
  Needs the new sync's result types: after merging, re-fetch ads with range `lifetime`. A dry run of 30 days gave all 160 campaigns with spend a type.
- 23 Dec 2026 (branch `fix/form-leads-only`, NOT merged): Meta's `onsite_conversion.lead_grouped` holds instant form leads AND leads given in the Page chat; Ads Manager's "Leads (Form)" counts only the forms.
  When every ad set of a campaign has `destination_type` ON_AD, the sync now takes off `onsite_conversion.lead` (`resultOf` in `sync/lib.mjs`). Meta sends no `results` field for these campaigns. `onsite_web_lead` is NOT a website lead by itself.
  Checked read-only on 103 accounts, 90 days: 56 chat leads in 13 accounts. Saved days change only after a re-fetch. To see Meta's split: `action_breakdowns=action_type,action_destination` (it prints Page names: never in the public log).
- 23 Dec 2026: Social shows only the NUMBER of comments on a post. Reading comments was built and removed the same day by owner decision (privacy): do not save or show what people wrote, or who wrote it.
  Migration `0032_post_comments.sql` added the column, `0033_drop_post_comments.sql` drops it with everything saved (NOT APPLIED yet).
  `dev` was merged into `main` on 23 Dec 2026 (d8904d9), so the schedule now runs the new sync. The live site was not deployed.
- 23 Dec 2026 (branch `feat/organic-posts-only`): Organic shows ONLY posts, by owner decision: Views, Reach and Interactions are the sum of the posts published in the chosen dates, without ads. This replaces the daily account numbers and the "Ads included" wording described below; the sync still saves those, the portal no longer reads them.
  Rules in `src/social-rules.ts` and migration `0030_post_totals.sql` (function `api_organic_post_totals`): keep both the same. Instagram post numbers never include ads (Meta docs). Facebook post views do: the sync saves the ad part as `metrics.post_media_view_ads`.
  Meta gives no ad part for a Facebook post's reach, likes, comments and shares, so a boosted post shows "—" there. A post without `post_media_view_ads` was never checked and counts nowhere. The old sync on `main` rewrites the last 30 days without that field, so Facebook goes blank again until `main` has this sync.
  Two dev servers at once fail with "database is locked": run `npm run test:ui` with `BASE=` when a server already runs.
- 23 Dec 2026 (branch `feat/organic-improvements`, NOT merged, stacked on `feat/rollout-improvements`): Organic audit in `docs/ORGANIC-AUDIT-2026-12-23.md`.
  Meta's Page and Instagram views INCLUDE ADS (usually most of them). The sync now saves the ad part as `<metric>_ads` in `api_organic_daily`; the portal subtracts it only when it is known for every day in the range (`withoutAds`, `groupCover` in `src/social-rules.ts`), otherwise it says "Ads included".
  Never judge how much is saved from the first saved day: count rows (`countSavedDays`). Old backfill rows from Dec 2024 made every range look complete. Meta's day ends about 1:30 pm IST, so "yesterday" is final only after the 3:45 pm organic run.
  Posts are boxes with pictures: address in `api_organic_posts.picture` (migration `0029_post_pictures.sql`, APPLIED 23 Dec 2026), good for about 4 days; without it the official embed loads in the box (`src/post-preview.ts`). The hover preview is gone.
- 22 Dec 2026 (branch `feat/rollout-improvements`, NOT merged; it contains `audit/rollout-readiness`): phone and iPad rework, see `docs/UI-UX-AUDIT-2026-12-22.md`.
  Separate read-only server `tsm-client-portal-preview` (`npm run deploy:preview`): live data, every write blocked in `src/read-only.ts`; a new database read function must be added to `READ_RPC` there.
  Client page: `summaryText`, `mainKind` and `monthRows` in `src/report-rules.ts`. Never add leads and chats into one number. Staff "Client view" = `state.present`; anything new on the client page or Social must hide staff parts when it is on.
  One date range for the whole visit (it was per page before). Dates can never include today: numbers end yesterday, by owner decision.
  Never put `backdrop-filter`, `filter` or `transform` on `.topbar` itself: it traps the phone's date sheet inside the bar. The blur is on `.topbar::before`.
  Instagram marks a day with that day itself, Pages with the day after (`flattenDaily` shift). Reach saved before this fix is one day early: after merging run meta-sync once with scope organic, range lifetime, reread on.
  Migration `0028_rollout_safety.sql` APPLIED 23 Dec 2026 (Sam approved): an admin reads only assigned clients. `npm run test:ui` taps through the demo on 10 screen sizes (needs Chrome); it also runs on pull requests.
- 22 Dec 2026 (branch `audit/rollout-readiness`, NOT merged): rollout test and plan in `docs/ROLLOUT-READINESS-2026-12-22.md`. The sync takes each campaign's result from Meta's own `results` field (`resultOf` in `sync/lib.mjs`);
  the old fixed list is only a fallback. After merging: dry run, deploy, then re-fetch ads for `lifetime`, and merge `dev` and `main` the same day, because the schedule runs `main` and Refresh runs `dev`.
  "This month" ends yesterday (`src/report-rules.ts`). The report email holds only the client on screen. Sync logs are public: print `logId()`, never names.
- 22 Dec 2026: a card account shows "Deferred Settlement" (`CARD_TERM` in `src/app.ts`), with "Postpaid" in the line above it. "All accounts" shows the total of the prepaid accounts plus each account's own balance or payment type (`src/balance.ts`); Meta gives no payment text for 31 accounts, shown as "Not shared".
  Hovering a post on Organic shows it through the official Instagram / Facebook embed (`src/post-preview.ts`), so no pictures are stored. Only public posts show. Icon style: waiting for the owner to choose from `exports/icon-options.html` (local file).
- 22 Dec 2026: endless page scroll fixed: the hidden data table under the graph must sit inside `<div class="sr">`, because a table ignores the 1px height. Clients see the sync line only when something needs attention.
  Edit access has one email button, Resend email: it sets a new password and emails it with the portal link. If the email fails, the new password shows once. `reveal-password` is still deployed but the portal no longer calls it.
  Questions use `ask()` in `src/app.ts` (centred `<dialog>`), never `window.confirm`. Icons and logos are files in `src/icons` (Microsoft Fluent, MIT). Accounts where Meta names a card (Visa, Mastercard) show "Pays by card" instead of a balance.
- 22 Dec 2026: portal emails use one green template, `supabase/functions/_shared/mail-template.ts` (login, new password, reset link); `invite-user` version 23 and `reset-password` version 12 deployed. "Forgot password" is sent by Supabase itself: paste `supabase/email-templates/reset-password.html` in Authentication > Emails > Templates. After changing the template, redeploy both functions and paste that file again.
- 22 Dec 2026: new green UI deployed to the LIVE site from `dev` (version a21e5bfb). The live build must have `VITE_API_ONLY=true` plus the two public Supabase values; without `.env.production` pass them as environment variables, or `npm run deploy` puts out a site with no data.
- 22 Dec 2026 (branch `feat/organic-details-and-filters`): dropdown filters (Status, Payment, Clients) on the Meta Ads list; Organic shows account counts, Show more, and each account's posts with views, reach, interactions and new followers.
  New followers per post is Instagram photos and carousels only (metric `follows`, read by `sync/organic.mjs` once this is on `main`). Instagram daily new followers are stored from 8 Dec 2026.
- 22 Dec 2026: home cards are short, results sit in one row under them, currencies without spend are hidden. Organic account page has an interactive graph (`src/org-buckets.ts`); new followers are not shown anywhere in Organic (the sync still saves them).
  Instagram views and interactions are saved only from 10 Dec 2026: Meta gives them one day at a time and the sync asks for them only on ranges up to 31 days. Staff fill 30 days with "Fetch the last 30 days" on the Organic page. Older days need a sync change.
  Refresh works for admin and super admin (`trigger-api-sync` version 8); clients never see it.
- 22 Dec 2026: cost per result now counts the spend of zero-result days (`src/fill-kinds.ts`); before, it was too low everywhere (about 16% of the last 30 days' spend was left out). Clients whose account the API sync has never seen (8) are listed apart, so the count is 103.
  Admins tab: Meta Ads / Facebook / Instagram tiles. Migration `0027_admin_organic.sql` (which Pages an admin sees) APPLIED 22 Dec 2026 (Sam approved).
  `src/app.ts` is not type-checked (`@ts-nocheck`): after removing a function, scan it for undefined names.
- 22 Dec 2026: LIVE now runs branch `feat/remove-mcp-data` (version 028e0bce): API data only, dropdown filters, Organic post pages. `VITE_API_ONLY` is no longer needed; the two public Supabase values still are.
- 22 Dec 2026: migration `0026_empty_mcp_tables.sql` APPLIED (Sam approved): all rows the old MCP agent wrote are deleted; the seven tables, views and functions stay, empty. The portal reads only `api_*` tables (branch `feat/remove-mcp-data`),
  so the sections above about the MCP agent, `meta_daily_insights` and "State of the data" are history. The only copy of the old rows is the local, git-ignored folder `exports/mcp-2026-12-22`. Three accounts existed only there; the API sync cannot see them until they are added to the Business Manager.
  `portal_sync_status()` gives the portal the last sync time per account.
- 22 Dec 2026 (branch `dev`): an admin's client limit is automatic (number of Meta accounts seen by the last sync, 103 now); a super admin can still type a smaller number.
  Migration `0025_automatic_admin_limit.sql` APPLIED (Sam approved): the database enforces only a typed limit, and deleting a login that linked a Page or marked one lost works.
- 22 Dec 2026 (branch `dev`): deleting a person failed with 401 because signing out in one window ended the sign-in in every other window. Sign-out is now for that browser only,
  and `callFunction` in `src/data.ts` renews the sign-in once or sends the person to the login page with a clear message. Use it for every Edge Function call.
- 22 Dec 2026 (branch `dev`): deep green glass UI in `src/ui/theme.css` with a soft dark mode (Settings > Appearance, super admin only, saved per device).
  Separate home pages for super admin and admin, a simple client dashboard (balance card, bars, funnel, donut), Organic All / Instagram / Facebook
  (clients can open it on staging), bell alerts and an email-report button in the top bar. Demo logins: `?demo=1`, `&as=admin`, `&as=client`
  (use `VITE_API_ONLY=true` with `npm run dev` to see the staging screens; the staging build itself has no demo).
- 22 Dec 2026: migration `0023_client_account_funds.sql` APPLIED (Sam approved). Balance left shows for all three roles; only prepaid accounts have one.
- 22 Dec 2026: client page is one compact page for every role: 4 numbers, a small graph beside the spend-by-campaign ring, results by type, top 5 campaigns. No See details button. The graph is drawn at real pixel size; ranges over 62 days show full weeks. The invite form lists what each client gets and can link Organic pages.
- 22 Dec 2026: migration `0024_fast_dashboard_reads.sql` APPLIED (Sam approved); it replaces 0022, which must not be applied. Totals matched direct SQL sums. Database went from 372 MB to 408 MB.

- 8 Dec 2026: campaign status labels in the Campaign breakdown (Active green up arrow, Paused amber, Closed red down arrow, No recent spend grey). Migration `0008_campaign_status.sql` applied: table `campaign_status` and function `sync_campaign_status()` (tested with a rolled-back write; a wrong ad account is rejected). The table is empty until the agent runs prompt v17.

- 7 Dec 2026: migration `0007_daily_meta_account_id.sql` applied (dry run on live data first, rolled
  back). All 19,085 rows backfilled; per-client rows, spend and results identical before and after.
  `sync_write_window` takes an optional `p_meta_ad_account_id` and rejects a mismatch.
- 7 Dec 2026: portal UI audit (branch `fix/ui-audit-and-account-id`, deployed): no false "Postpaid"
  label, error states with Retry, IST everywhere, per-type totals, Spend by campaign shows top 3 plus
  a folded "Other" list, trend line can't dip below 0, phone layout fixed. Checked against SQL sums on
  live data (Home, Meta Ads, Manikaran 7 Nov - 6 Dec).
- 7 Dec 2026: the date fix (PR 1) is merged and live.

- 7 Dec 2026: dates. "Today" is the IST date whatever the browser timezone. "Last N days" ends
  yesterday, like Meta. An empty range on a client page now names the latest data date and offers a
  button to show it. Branch `fix/dates-ist-and-empty-ranges`. It still needs merging and deploying.
- 7 Dec 2026: Think Surf Media's "missing" ₹3,799.72 checked. It is 8 rows from 1–6 Nov 2023, before the
  agent's 37-month window, so the agent's lifetime check leaves them out. The data is correct.
- 7 Dec 2026: Edge Functions `invite-user` and `trigger-sync` deployed (version 1, JWT required,
  admin check inside).
- 7 Dec 2026: migration `0005_revoke_internal_function_execute.sql` applied. The public API can no
  longer call the trigger functions `enforce_portal_enabled`, `handle_new_user` and `rls_auto_enable`.
