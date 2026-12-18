# Handoff: Meta API sync Phase 1 (17–18 Dec 2026)

Paste this whole file into your Claude chat to continue from where this session stopped.
Read `CLAUDE.md` in the repo first. It holds the standing rules and the full "Open work" list.

Prepared by Sam.

---

## 1. TL;DR

- **The problem:** the Claude Console agent plus Meta Ads MCP costs about $30 a month just to fetch data. The first replacement API script was slow because it fetched one account and one window at a time.
- **What was built (Phase 1):** a GitHub Actions sync that calls the Meta Graph API directly.
  - It fetches **every** ad account in the Business Manager (103 today), 4 at a time, with usage-header throttling.
  - It uses async report jobs for long ranges.
  - It stores **organic** Facebook Page and Instagram data from day one (219 accounts).
  - New accounts wait as **Pending** until an admin picks **Fetch** or **Skip**.
- **Speed:** ads for all 103 accounts (last 7 days) went from about 4 min to **41 s**. The whole run with organic takes **5 min 46 s**.
- **Where it is:** merged to **`main`** on 18 Dec 2026, so the 12 am and 12 pm IST schedule is now active. Staging is deployed. The **live portal front end is unchanged** and live clients still read the old agent's data.
- **Database:** migrations **0017** and **0018** are applied to the live Supabase project. Both are additive.
- **Not done:** Phase 2 (instant Refresh, switching off the $30 agent) has not started. It is blocked because API "Results" don't match the MCP data yet.

---

## 2. Links

| What | Link / ID |
|---|---|
| Repo | https://github.com/Subhajit-tsm/tsm-client-portal (private, GitHub account **Subhajit-tsm**) |
| PR 9 (Phase 1 → `dev`), merged | https://github.com/Subhajit-tsm/tsm-client-portal/pull/9 |
| PR 8 (`dev` → `main`), merged 18 Dec | https://github.com/Subhajit-tsm/tsm-client-portal/pull/8 |
| Workflow (Actions) | https://github.com/Subhajit-tsm/tsm-client-portal/actions/workflows/meta-sync.yml |
| First real run (ads + organic, 5 m 46 s) | https://github.com/Subhajit-tsm/tsm-client-portal/actions/runs/50094715006 |
| Last dry run (read only, passed) | https://github.com/Subhajit-tsm/tsm-client-portal/actions/runs/50086699997 |
| Live portal | https://tsm-client-portal.subhajit-ghosh.workers.dev |
| Staging portal (has the new screens) | https://tsm-client-portal-staging.subhajit-ghosh.workers.dev → Access → **API compare** |
| Supabase project | `cxxjvmazwbuiyluchqte` (free plan, 500 MB). **Staging and live share this one database.** |
| Old sync agent (still running) | Claude Console agent `agent_01GmWPReAFkjo4KwRwCwGtQG`, deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`, 12 am / 12 pm IST |
| Local copy (Sam's PC) | `D:\Claude Code\tsm-client-portal` |

---

## 3. Decisions and why

| # | Decision | Why |
|---|---|---|
| D1 | Replace the Console agent + Meta Ads MCP with a plain Meta Graph API script on GitHub Actions | The agent costs about $30/month in AI tokens just to copy numbers. The API is free, and Actions is free at this volume. |
| D2 | Keep the old agent running until the API numbers match it | Spend must match Meta Ads Manager exactly. Switching early risks the old "amount spent is wrong" complaint coming back. |
| D3 | API data goes into **separate `api_*` tables**, not `meta_daily_insights` | Live client dashboards read `meta_daily_insights`. A separate store lets both systems run side by side and be compared (`v_api_vs_mcp_monthly`) without risk to clients. |
| D4 | Fetch **every** ad account the Business Manager can see, not the 7 old test clients | Sam's explicit instruction: "we need every client's data… every ad account I have access to." The first plan was to sync only `portal_enabled` clients; Sam overruled it. |
| D5 | Newly seen accounts arrive as **Pending** and are not fetched until an admin picks Fetch or Skip | Sam asked for "an option… should we fetch their data or not" when a new account appears. This keeps personal or dead accounts out without code changes. |
| D6 | All 103 existing accounts (and all 219 organic accounts) start as **Fetch** | Follows from D4. Migration 0018 sets every pre-existing row to `fetch`. |
| D7 | The Fetch/Skip switch is changed only through `set_sync_choice()` (security definer, admins only) | Clients must never change what gets synced. The RPC checks `is_admin()` and logs who changed it and when. |
| D8 | 4 accounts in parallel, slowed by Meta's `x-business-use-case-usage` header | Sequential fetching caused the slowness. Reading Meta's usage signal avoids hitting rate limits, where the old code waited blindly for 15/30/60 s after an error. |
| D9 | Ranges over 93 days use Meta **async report jobs** | Lifetime with blocking calls needed 36 windows × 2 calls per account and took over an hour. Async jobs do it in one job per chunk. |
| D10 | Never save "today"; every range ends yesterday (IST) | Today's numbers are partial and change during the day. This also matches Meta's "Last N days". |
| D11 | Store organic FB + IG from day one (Phase 1, not later) | Sam asked for it. Data can't be fetched retroactively beyond Meta's history limits, so collecting starts now. |
| D12 | Organic daily metrics stored in **long form** (`platform, object, date, metric, value`) | Meta keeps renaming and retiring organic metrics (for example, `page_impressions` was retired). Long form means a renamed metric needs no schema change. |
| D13 | Organic post permission errors are **non-fatal** | 48 Pages lack `pages_read_user_content`. Their daily metrics are still saved rather than failing the whole run. |
| D14 | Migration 0018 was applied to the **live** database | There is no separate test database (the free plan's 2 projects are used, and staging shares live). Sam was shown the SQL and risks, then approved on 17 Dec. The migration is additive only. |
| D15 | Work on a branch → PR into `dev` → Sam reviews → `main` | Repo rule in CLAUDE.md. Sam asked to merge to `main` on 18 Dec. |
| D16 | Commits are authored as **Subhajit-tsm** (`subhajit.ghosh@thinksurfmedia.info`), passed per commit with `git -c` | The repo's local git config on Sam's PC has another person's email. It was not changed; each commit passes the identity explicitly. |
| D17 | Antigravity was not used for research | The answers were in the code and the run logs. Research would have spent Sam's usage limit without changing the plan. |

---

## 4. What was built (file by file)

All in commits `246f35c`, `35a6de9`, `29c1c17` and `02ba2de` (PR 9), now on `dev` and `main`.

| File | What it does |
|---|---|
| `sync/meta-api-sync.mjs` | Main sync, mostly rewritten. See the breakdown below this table. |
| `sync/organic.mjs` (new) | Facebook Page + Instagram discovery (Pages assigned to the system user, plus their linked IG business accounts). See the breakdown below this table. |
| `sync/lib.mjs` | Helpers: `pool` (concurrency), `throttleDelay` (usage header → wait), `chunks` (date windows), `spendIn`, `flattenDaily`, `totalValues`, `lifetimeValues`. |
| `sync/lib.test.mjs` | 9 tests, all passing. The workflow runs them before every sync. |
| `supabase/migrations/0018_fetch_choice_and_organic.sql` | **Applied 17 Dec 2026.** See the breakdown below this table. |
| `.github/workflows/meta-sync.yml` | Schedule and manual inputs (see section 6). |
| `src/data.ts`, `src/app.ts` | Staging **API compare** tab changes. See the breakdown below this table. |
| `CLAUDE.md` | Open-work item `000` describes this Phase. |

**`sync/meta-api-sync.mjs`**
- Catalogs every ad account in the Business Manager into `api_ad_accounts`.
- Reads each account's Fetch/Skip choice.
- Fetches campaign-daily insights for accounts set to `fetch`: 4 at a time, async jobs over 93 days, never today.
- Writes through `api_write_window()`, which checks the rows against Meta's account-level spend total.
- `SCOPE` = `ads` / `organic` / `both`.

**`sync/organic.mjs`**
- Daily metrics: last 7 days; backfill mode goes up to 730 days.
- Posts: last 30 days; backfill up to 730. It fetches 100 per page (Meta's maximum).
- Metrics:
  - IG: reach, follower count, views, engagement, likes, comments, shares, saves, and reel watch time.
  - FB posts: reach, views, clicks and similar.

**`supabase/migrations/0018_fetch_choice_and_organic.sql`**
- Adds `sync_choice` (`fetch` / `skip` / `pending`), `first_seen_at`, `sync_choice_by` and `sync_choice_at` to `api_ad_accounts`.
- Creates tables `api_organic_accounts`, `api_organic_daily` and `api_organic_posts`.
- Creates the RPC `set_sync_choice(kind, id, choice, platform)`, admins only.

**`src/data.ts`, `src/app.ts`** (staging API compare tab)
- A "Fetch data" column with Fetch/Skip buttons.
- A "Waiting for your choice" filter.
- A Facebook Pages + Instagram table showing followers and access status.
- `setSyncChoice()` in the data layer.

Earlier work on `dev`, now also on `main` (built before this session):
- `0017_api_sync_tables.sql` (applied 17 Dec). It created:
  - Tables `api_ad_accounts`, `api_sync_runs` and `api_daily_insights`.
  - Function `api_write_window()`.
  - View `v_api_vs_mcp_monthly`.
- Edge Function `trigger-api-sync`: the staging Refresh button. It calls GitHub's `workflow_dispatch`.
- API compare tab: shows client names, never IDs.
- **First-password code (migration 0016, functions `reveal-password` and `clear-password`): NOT applied, NOT deployed.** The UI handles the missing function with a "not live yet" message.

---

## 5. How Fetch / Skip works

1. Each run lists every ad account the Business Manager can see.
2. An account seen for the first time is inserted as **`pending`** (the column default). Pending accounts are **not fetched**.
3. An admin opens staging → Access → API compare → "Waiting for your choice", and clicks **Fetch** or **Skip**. This calls `set_sync_choice()`.
4. From the next run on, `fetch` accounts are synced and `skip` accounts are ignored.
5. Organic Pages and IG accounts use the same three states (`api_organic_accounts.sync_choice`).
6. A manual run with an `account` input fetches that one account unless it is set to `skip` (even if it is pending).

State on 18 Dec 2026: ad accounts 103 `fetch`, 0 pending, 0 skip. Organic: 219 `fetch`.

---

## 6. How the workflow runs

Runs on GitHub's servers (`ubuntu-latest`, Node 22). Sam's PC does not need to be on.

| Trigger | What it does |
|---|---|
| **Schedule**: `30 18 * * *` (12:00 am IST) and `30 6 * * *` (12:00 pm IST) | Last 7 days through yesterday, ads + organic, every account set to `fetch`. **Active now that it is on `main`** (GitHub runs cron only from the default branch). |
| **Manual**: Actions → meta-sync → Run workflow | Inputs: `mode` (manual / backfill), `scope` (both / ads / organic), `range` (last_7, last_14, last_28, last_30, this_month, last_month, lifetime, custom + `from`/`to`), `account` (one id, digits only), `dry_run` (read Meta, write nothing). |
| **Staging Refresh button** | Edge Function `trigger-api-sync` dispatches the same workflow. The live build's Refresh still uses the old MCP agent. |

Each run:
1. Runs the tests.
2. Catalogs the accounts.
3. Fetches the data.
4. Writes through the guarded functions.
5. Logs one `api_sync_runs` row per account.

The job has a 340-minute timeout and does not run in parallel with itself (`concurrency: meta-sync`).

**Secrets.**
- GitHub repo secrets, all set 17 Dec: `META_SYSTEM_TOKEN`, `META_BUSINESS_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- Supabase Edge secrets for `trigger-api-sync`: `GITHUB_TOKEN`, `GITHUB_REPO`.
- Never put any of these in the front end or in git.

---

## 7. Results and data state (checked 17–18 Dec 2026)

**Run timings (first real run, 17 Dec):**

| Part | Before | After |
|---|---|---|
| Ads, 103 accounts, last 7 days | ~4 min | **41 s** |
| Organic, 219 accounts | not fetched | ~4 min 15 s |
| Whole run | | **5 min 46 s** |

Meta never throttled the run. 103 of 103 ad accounts succeeded, with every range checked against Meta's own spend total before saving. Last-7-days spend: ₹1,93,602.48.

**What is in the database:**

| Store | Rows | Accounts | Dates | Spend |
|---|---|---|---|---|
| `api_daily_insights` (new API) | 34,518 | 84 with spend | 2 Dec 2023 → 16 Dec 2026 | ₹1,68,39,486.61 |
| `meta_daily_insights` (old agent; **live dashboards read this**) | 27,527 | 32 | 1 Nov 2023 → 15 Dec 2026 | ₹1,36,02,318.27 |
| `api_organic_daily` | 13,733 | 218 objects | 10 → 16 Dec 2026 only | n/a |
| `api_organic_posts` | 804 | | last 30 days | n/a |

**Where the API "lifetime" data came from:** earlier runs on 17 Dec, before the Phase 1 rewrite, all from the old sequential script:
- A 6-month run covering all 103 accounts.
- A lifetime run covering 90 of 103 accounts. It was cancelled because it was too slow.

The Phase 1 run itself fetched only the last 7 days.
- **13 accounts have only 6 months of API history.** Finishing them is one manual run: `mode=manual`, `range=lifetime`, `scope=ads`.
- **Organic has only 7 days of history.** A backfill (`mode=backfill`, `scope=organic`) can go back up to 730 days.
- Meta's insights API only goes back about 37 months, so "lifetime" means back to about Dec 2023.
- No rows exist for "today" (17 Dec). The no-partial-day rule holds.

**API vs old agent (monthly, saved data):**

| Month | Spend matches | Results match |
|---|---|---|
| Sep 2026 | 11 of 11 | 2 of 11 |
| Oct 2026 | 12 of 12 | 3 of 12 |
| Nov 2026 | 8 of 22 | 4 of 22 |
| Dec 2026 | 5 of 20 | 1 of 20 |

Spend matches for older months. Results rarely match, probably because the two systems pick the "Result" action differently (the agent uses `result_action` per campaign). **The cause is not confirmed.** This is the main blocker for Phase 2.

---

## 8. Known issues and open items

**Needs Sam (Meta / business side):**
1. Add `pages_read_user_content` to the Meta system user token. Posts are missing for 48 Pages; their daily metrics are saved.
2. Give the system user access to Instagram **@chroman_india** (95 of 96 IG accounts work).
3. Decide whether to run the **lifetime backfill** for the 13 accounts that have only 6 months of history. It was offered but not yet approved.
4. Decide whether to run an **organic history backfill**.

**Housekeeping:**
- One stale `api_sync_runs` row from the cancelled old lifetime run still says `running` (started 17 Dec 14:02 UTC). Nothing is actually running. It is safe to mark as cancelled, but that is a DB write, so ask first.
- **Storage:** the free plan has a 500 MB limit. Organic was about 4 MB after the first run. Watch growth.
- **Pending accounts get forgotten:** new accounts sit unsynced until someone clicks Fetch. Someone must check the "Waiting for your choice" filter.
- Any admin can click Skip, which stops that account updating.
- `main` now also carries the not-yet-live first-password code (0016, `reveal-password`, `clear-password`). It is safe because the UI shows "not live yet". **Before the next `npm run deploy` of the live site from `main`,** decide whether that feature should be visible.

**Phase 2 (not started; plan agreed with Sam):**
1. **Instant Refresh:** a Supabase Edge Function that refreshes one client's last 7 days in about 3–5 s, without a GitHub runner. Super admin and admins only, with a per-client cooldown. Nightly runs and backfills stay on Actions.
2. **Fix the API vs MCP "Results" mismatch.** Find which action each system counts as a result per campaign, and make the API side match Meta Ads Manager's "Results" column exactly.
3. **Run both systems side by side for one full week** with matching spend *and* results, then switch the live dashboards to read the API data and turn off the Console agent. The $30/month then becomes $0. Do not switch before that.

**Phase 3:**
- Roles: super_admin / admin / client. Migration `0011_roles.sql` is written, NOT applied, and needs 0009 + 0010 first.
- Client team sharing: view-only invites limited to the client's own account.

**Phase 4:**
- Google Ads and organic data on client dashboards.
- One platform-neutral table.
- The Google Ads developer token takes weeks to be approved, so apply early.

---

## 9. Rules to keep (from CLAUDE.md and Sam)

- Never type or store passwords. Never put the Supabase service-role key or the Anthropic key in the front end or git. Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` go in `.env.local`.
- Database changes:
  - Write each one as a new numbered migration in `supabase/migrations/`. The next free number is **0019**.
  - Show the SQL and get Sam's yes before applying it. There is **no test database**; staging shares live.
  - Never write to `meta_daily_insights` directly.
- Read-only SELECTs via the Supabase MCP are fine without asking.
- Spend must match Meta Ads Manager exactly. Never estimate or fill in numbers.
- Work on a branch → PR into `dev` → Sam reviews → `main`.
- Before calling anything done:
  - Run `npm run build` and `node --test sync/lib.test.mjs`.
  - Check against **real data, not demo**: compare with SQL sums.
- All dates are IST. "Last N days" ends yesterday.
- Never approve a "Too large to display" write in Claude Console. Never `ant apply` the old `meta-ads-dashboard-updater.zip` export.

---

## 10. Suggested next steps, in order

1. Watch the first scheduled runs after the merge (12:00 pm IST 18 Dec and 12:00 am IST 19 Dec). Each should succeed for 103 accounts in about 6 minutes. Check `api_sync_runs`.
2. With Sam's yes, run the lifetime backfill for the 13 short-history accounts.
3. Investigate the Results mismatch (Phase 2, step 2). Start from `v_api_vs_mcp_monthly` and compare per campaign `result_action` in `meta_daily_insights` with the `actions` the API stores.
4. Build the instant Refresh Edge Function (Phase 2, step 1).
5. After a full matching week, plan the switch-over with Sam.
