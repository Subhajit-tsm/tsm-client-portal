# TSM Client Portal

Prepared by Sam

A web portal where Thinksurf Media (TSM) clients see how much they spent on Meta Ads and what results they got, for any date range. TSM staff see every client and manage access. Phase 1 covers Meta Ads only.

## Links

| | URL | Worker | Deployed from | Command |
|---|---|---|---|---|
| **Test site** | https://tsm-client-portal-staging.subhajit-ghosh.workers.dev | `tsm-client-portal-staging` | `dev` | `npm run deploy:staging` |
| **Read-only test server** | https://tsm-client-portal-preview.subhajit-ghosh.workers.dev | `tsm-client-portal-preview` | any branch | `npm run deploy:preview` |

Local development: http://localhost:5173 (demo: add `?demo=1`). The live site is described in the `main` branch README.

Other documents: `WHITEBOARD.md` (one-page picture of the whole system), `CLAUDE.md` (rules and current state, read first), `HANDOFF.md` (earlier session summary), `PLAN.md` (original plan), `DEPLOY.md` (go-live steps), `supabase/AGENT-WRITE-CONTRACT.md` (what the sync agent writes).

## What is new (18 Dec 2026)

- **Meta API sync** (GitHub Actions workflow `meta-sync`): every ad account in the Business Manager, 12:00 AM and 12:00 PM IST, plus manual and backfill runs. Accounts of clients marked lost (Clients & access) are not fetched. Sync log: table `api_sync_runs`.
- **Organic data**: Facebook Page and Instagram daily metrics and posts are stored (tables `api_organic_*`). No client-facing screen yet.
- **API compare tab** (super admin): API numbers next to the old MCP agent's numbers. On live it is switched on with `VITE_ENABLE_API_COMPARE=true`.
- **Auto sync box** (sidebar): reads the API sync runs and counts accounts set to Fetch. On the test site first (`dev`).
- **Test site only (`dev`, not on live yet)**: every number comes from the API sync, none from the MCP agent. Meta Ads lists every API account (Fetch now with a date range, Add to portal) and each account's dashboard reads API data. One FB / IG project (Facebook | Instagram) with an account page: followers, views, engagement, posts, access.
- **Campaign breakdown**: the Objective column is removed (live and test).
- **One date range**: the dates you pick stay while you move between Home, clients and Social.
- **Groups**: super admins and admins can add, edit and delete groups.
- **Clients tab (test site)**: Meta Ads, Facebook and Instagram sub-tabs; link a Page or Instagram account to a client (with suggested matches by name), mark lost. The Meta access tab is hidden on the test site.
- **Workflow form**: only mode, scope, range and dry run.
- **Branches**: only `main` (live) and `dev` (test site). New work goes to `dev`, then to `main` when released.

---

## 1. How it works (quick view)

The full one-page picture is in `WHITEBOARD.md`.

1. Twice a day (12 am and 12 pm India time) an AI agent reads each client's Meta ad account.
2. It saves one line per campaign per day (spend, results, clicks, impressions) in a database.
3. The portal adds those lines up for whatever dates you pick, so every number can be traced to saved lines.
4. A client logs in and sees only their own account. TSM staff log in and see everyone.

```mermaid
flowchart LR
    M["Meta Ads<br/>the source of truth"] -->|"read twice a day<br/>12 am and 12 pm IST"| A["Sync agent<br/>Claude Managed Agent"]
    A -->|"one safe write path<br/>checks before saving"| D[("Database<br/>Supabase")]
    D -->|"read only"| P["Portal<br/>Cloudflare Workers"]
    P --> C["Client<br/>sees own account only"]
    P --> T["TSM admin<br/>sees every client"]
```

Rule that governs everything: the spend shown must match Meta Ads Manager. Nothing is estimated or filled in.

---

## 2. Who can do what

| | Client | Admin | Super admin |
|---|---|---|---|
| See their own ad account results | Yes | Yes (assigned clients) | Yes (all) |
| See every client and the home overview | No | Assigned clients | Yes |
| Pick any date range and compare with the previous period | Yes | Yes | Yes |
| Invite client logins, add or remove client access | No | For assigned clients | Yes |
| Invite admins, set the admin limit, assign clients to admins | No | No | Yes |
| Reset a password, resend login email | No | Own clients' logins | Anyone but self |
| Start an extra data refresh (Refresh now) | No | No | Yes |
| Meta access tab, Admins tab, Activity, mark Lost client | No | No | Yes |
| See the "Auto sync" box | No | Yes | Yes |

Access is enforced in the database (row-level security), not only by hiding screens. Sign-ups are meant to be invite-only (turned off in Supabase Auth settings, `DEPLOY.md` step 2; confirm it is off on the live project).

---

## 3. Features (what is built)

**Sign-in**
- Email and password, with Forgot password.
- "Continue with Google" button exists. Google sign-in is not set up yet (needs an External Google OAuth client), so it does not work for clients today.

**Admin Home**
- Totals across all enabled clients for the chosen dates (spend, results, cost per result).
- Top spenders.
- "Needs a look": accounts that need attention.
- Today's syncs: did each account update.

**Meta Ads list** (admin): every enabled client, with search by client or ad account.

**Client dashboard** (clients see only this, for their own account; admins open it per client)
- Key numbers: total results, cost per result, amount spent, click-through rate, cost per click, click-to-result rate. Each shows the change against the previous period of the same length.
- Performance trend chart, daily, switchable between results, spend, and cost per result.
- Campaign breakdown table and "Spend by campaign" (top 3 campaigns, the rest folded into "Other").
- "Results by type": each Meta result type counted on its own (leads, conversations, calls, and so on). Types that are not real outcomes, such as reach, link clicks and profile visits, are shown but kept out of the headline total.
- Date ranges: Last 7, 14, 28 or 30 days, This month, Last month, Lifetime, and a custom range. "Last N days" end yesterday, like Meta. All dates are India time.
- Empty range message that names the latest day that has data and offers a button to jump to it.
- Available funds card. It is blank for postpaid accounts, and the Meta connection currently provides no balances.
- Status line that says when the account last updated, or that the latest update did not come through.

**Clients and access** (staff): People, Clients, and for super admins Meta access, Admins and Activity tabs. Invite a person with a tick list of clients (one login can see several clients). The portal creates the login with a generated password and emails it from Gmail; if the email fails, the password is shown once so you can pass it on. No forced password change at first sign-in. Edit person: change access, remove access (keeps the login) or delete the login, Generate new password, Make a reset link, Resend email. A login left half-created by an earlier failed invite is repaired instead of blocking.

**Settings**
- Profile and sign-in details.
- Notification switches and default date range. These preferences are stored in the browser; no emails or alerts are sent from them today.
- Data sync (admin): the Refresh now button and the sync log.

**Refresh now** (admin): asks the sync agent for an extra run. It has a 10-minute cooldown. It will not work until the Anthropic key is set as a Supabase secret (see `CLAUDE.md`, open work).

**Demo mode:** sample data, always labelled DEMO. Used for design checks and when Supabase settings are missing.

### Not built or not working yet
- Google Ads and SEO (the sidebar shows them as "Soon").
- Google sign-in for clients.
- Email or WhatsApp alerts.
- Clearer messages for accounts that cannot sync (for example an account Meta disabled, or one with an unpaid-balance flag).
- No client has been invited yet. Client-side access has only been tested with the database test file, not with a real login.

---

## 4. How the data is stored

```mermaid
erDiagram
    clients ||--o{ meta_daily_insights : "one row per campaign per day"
    clients ||--o{ sync_runs : "one row per run"
    clients ||--o{ account_metrics : "28-day snapshot"
    clients ||--o{ campaign_metrics : "28-day snapshot"
    clients ||--o{ client_users : "who can see it"
    profiles ||--o{ client_users : "person to client"
    meta_daily_insights ||--o{ meta_daily_insights_history : "old rows kept 120 days"
    clients {
        uuid id
        text name
        text meta_ad_account_id "unique"
        bool portal_enabled "only true shows in portal"
    }
    meta_daily_insights {
        uuid client_id
        text meta_ad_account_id
        date date
        text campaign_id
        numeric spend
        int leads "Meta results"
        int clicks
        bigint impressions
        text result_action "which result type"
    }
    profiles {
        uuid id
        text role "tsm_admin or client"
    }
```

- One client equals one Meta ad account. Only clients with `portal_enabled = true` appear.
- `meta_daily_insights` is the main table. Its key is client, day and campaign. Every row also stores the Meta account ID, with a foreign key to the client, so a row cannot sit under the wrong client.
- The dashboard asks for rows by client ID and Meta account ID together.
- Nobody writes to the daily table directly. The agent calls one function, `sync_write_window()`, which refuses the write if rows are duplicated, do not add up to Meta's own spend total, would drop a row that has spend or results, or exceed 31 days or 400 rows. Replaced rows are copied to `meta_daily_insights_history` for 120 days.
- Clients without daily rows fall back to a 28-day snapshot, and only that range is offered.

---

## 5. How a number reaches the screen

```mermaid
sequenceDiagram
    participant U as Person
    participant P as Portal (browser)
    participant S as Supabase
    U->>P: pick client and dates
    P->>S: read daily rows for that client and Meta account, 1,000 rows at a time
    S-->>P: only rows this person may see
    P->>P: add up spend, results, clicks, impressions
    P-->>U: key numbers, trend, campaign tables
```

The dashboard adds up stored rows. It cannot show a number that is not in the database. Whether the database matches Meta is the sync agent's job, and is checked by comparing totals with Ads Manager.

---

## 6. Stack

Vite 6 and vanilla TypeScript (no framework). Libraries (from `package.json`): `@supabase/supabase-js` ^2 (runtime); `vite` ^6.4, `typescript` ^5.9, `@cloudflare/vite-plugin` ^1.72, `wrangler` ^4.171 (build and deploy only). Edge Functions use `npm:@supabase/supabase-js@2` and `npm:nodemailer@6.9.16`. Supabase: Postgres with row-level security, Auth, and Edge Functions (`invite-user`, `reset-password`, `delete-user`, `trigger-sync`; shared code in `supabase/functions/_shared/`). Email goes through Gmail SMTP. Hosting on Cloudflare Workers (static assets, `npm run deploy`). The sync agent is a Claude Managed Agent (deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`), instructions in `supabase/AGENT-SYSTEM-PROMPT-v16.md`.

## 7. Local development

```powershell
npm install
npm run dev
```

Open the URL Vite prints (`http://localhost:5173`; the Claude launch config `tsm-client-portal` uses 5188).

Demo mode uses synthetic sample data. Every name and number in it is invented and labelled DEMO in the UI.

- `http://localhost:5173/?demo=1`: demo, admin view
- `http://localhost:5173/?demo=1&as=client`: demo, client view

Demo mode turns on automatically if `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` is missing.
Real mode needs `.env.local` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (anon key only; see `.env.example` and `DEPLOY.md`, step 6).

Check before calling a change done: `npm run build` (it type-checks), then open the demo URL. For real data, compare a dashboard figure with a SQL sum over `meta_daily_insights` for the same client and dates.

## 8. Structure

```
design/              Design source of truth
  mockup-v2.html      Vanilla JS mockup with sample data (the reference for screens)
  assets/             TSM logos
src/                 Frontend (Vite + TypeScript)
  app.ts              All screens and interactions
  data.ts             Single data layer: auth, reads, refresh, invites
  demo.ts             Demo data (labelled DEMO)
  types.ts            Shared data shapes
  supabase.ts         Supabase client (refuses a service-role key in the browser)
supabase/
  migrations/         Schema, RLS, views, write guards, roles (0001 to 0014; see CHANGELOG for which are applied)
  functions/          Edge Functions: invite-user, reset-password, delete-user, trigger-sync, _shared (cors, mail)
  tests/              RLS tests (rls_test.sql)
  seed/               first_admin.sql (run once to make the first admin)
  AGENT-SYSTEM-PROMPT-v*.md   Sync agent instructions (latest: v16)
  AGENT-WRITE-CONTRACT.md     What the agent must write, and where
monitor/             Python status tool and sync check notes (not part of the portal)
PLAN.md              Build plan, phases, risks, open questions
DEPLOY.md            Ordered go-live checklist
```

## 9. Rules to keep

- No secrets in frontend code. The Anthropic API key lives only in Edge Function secrets.
- Only the anon key goes in the browser. The service-role key never does.
- Demo data is always labelled DEMO. Do not add made-up real-world figures.
- Row-level security is the access control. The UI hiding a screen is not enough.
- Spend must match Meta Ads Manager. Never estimate or fill in numbers.
- Database changes are new numbered files in `supabase/migrations/`, shown and approved before they are applied to the live project.
- Work on a branch and open a pull request. Never commit straight to `main`.

---

## 9. Staging and live (kept separate)

| | Live | Staging |
|---|---|---|
| Worker name | `tsm-client-portal` | `tsm-client-portal-staging` (URL in the `dev` README) |
| Config | top level of `wrangler.jsonc` | `env.staging` in `wrangler.jsonc` |
| Build env file | `.env.production` (Vite `production` mode) | `.env.staging` (Vite `staging` mode) |
| Build | `npm run build:live` | `npm run build:staging` |
| Deploy | `npm run deploy:live` (alias `npm run deploy`) | `npm run deploy:staging` |

Both env files hold the same two values, `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the public anon key only, never a service-role key). Both are gitignored (`.env.*`). `.env.local` also works for either mode. Deploying needs `npx wrangler login` once.

**Important: staging and live currently point at the same Supabase project (`cxxjvmazwbuiyluchqte`).** Only the front end is separate. Staging reads and writes real data, and the Edge Functions, auth users and database are shared. A second Supabase project would be needed for a truly separate staging; until then, test with care. More in `docs/STAGING.md`.

Edge Functions are deployed to Supabase (not Cloudflare). Secrets live in Supabase (Edge Functions > Secrets): `PORTAL_URL`, `SMTP_USER`, `SMTP_PASS` (Gmail app password), optional `SMTP_FROM`, `CRED_ENC_KEY` (32 random bytes in base64; encrypts the stored first password, see migration 0016; generate it yourself and never commit it), `ANTHROPIC_API_KEY` (Refresh button). Never commit secrets.

**Feature flag:** Lost client marking (super admin only; needs migration 0014, applied on live 16 Dec 2026) is on by default in every build, so nothing has to be set in `.env.production`. `VITE_ENABLE_LOST_CLIENT=false` hides it (no UI, queries or badges). It is a public build flag, not a secret.

## 10. Changelog

**15 Dec 2026**
- Lost client: a super admin can mark accounts Lost or Active (single, or tick several and bulk mark) in Meta access and Clients; lost accounts are listed apart with counts in Meta Ads and Meta access. Only super admins see it. On by default (flag `VITE_ENABLE_LOST_CLIENT`; set it to `false` to hide it). Migration `0014_client_status.sql` (new table, super-admin-only RLS) is applied on live.
- Client sidebar: Projects > Meta Ads (expandable, lists the login's accounts, plus All accounts when there are two or more), Google Ads and SEO marked Soon. Per-account list and standalone All accounts item removed from the sidebar; the dashboard dropdown keeps the combined All accounts option.
- Combined All accounts campaign table and cards show the account name beside each campaign.
- A client login that loads with fewer than two accounts re-reads the list once after about 2.5 seconds.
- Removed the line about changing the password from Settings from the invite and reset emails.

**14 to 15 Dec 2026**
- Multi-client logins: one login can see several clients, with a combined All accounts view (adds only accounts in the same currency and says so otherwise; nothing stored).
- Auto sync box hidden from client logins.
- Gmail SMTP for login emails (`invite-user`, `reset-password`); the real Gmail reply is shown if sending fails. Resend is only a fallback. Secrets are cleaned of quotes and spaces.
- No forced password change at first sign-in.
- New functions: `reset-password` (generate new password, reset link, resend email), `delete-user`; `invite-user` takes several clients and repairs orphan logins.
- Group managers were built (migration 0012) and then removed (migration 0013).

**Earlier in December 2026**
- Status header dropdown; Home layout fixes (balance columns, sync log shows 5 runs with a show-older control).
- Roles: super admin, admin, client (migration 0011). Admin limit, assign clients to admins, Admins tab, Activity log (migration 0010). Remove access versus delete login.
- Meta access tab: every ad account the Meta login can see and its state, with Add to portal.
- Campaign status badges (migration 0008), client groups (0009), dates in IST, per-account daily rows (0007), UI audit.

Migrations 0011 (roles) and 0013 (drop group managers) are applied on the live project, as is 0012 (group managers, later dropped by 0013). 0014 (lost client) is applied on live. The applied list is the Supabase migration history; the repo files are the source.
