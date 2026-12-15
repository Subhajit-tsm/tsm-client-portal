# TSM Client Portal

Prepared by Sam

A web portal where Thinksurf Media (TSM) clients see how much they spent on Meta Ads and what results they got, for any date range. TSM staff see every client and manage access. Phase 1 covers Meta Ads only.

Live site: [https://tsm-client-portal.subhajit-ghosh.workers.dev](https://tsm-client-portal-staging.subhajit-ghosh.workers.dev/)

Other documents: `WHITEBOARD.md` (one-page picture of the whole system), `CLAUDE.md` (rules and current state, read first), `HANDOFF.md` (earlier session summary), `PLAN.md` (original plan), `DEPLOY.md` (go-live steps), `supabase/AGENT-WRITE-CONTRACT.md` (what the sync agent writes).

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

| | Client | TSM admin |
|---|---|---|
| See their own ad account results | Yes | Yes |
| See every client and the home overview | No | Yes |
| Pick any date range and compare with the previous period | Yes | Yes |
| Invite people, grant or revoke access (Clients and access page) | No | Yes |
| Start an extra data refresh (Refresh now) | No | Yes |
| See the sync log and today's syncs | No | Yes |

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

**Clients and access** (admin): list of clients and their people, invite a person by email (they get a link to set a password), change or revoke access. A person belongs to one client.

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

Vite 6 and vanilla TypeScript (no framework). Supabase: Postgres with row-level security, Auth, and Edge Functions (`trigger-sync`, `invite-user`). Hosting on Cloudflare Workers (static assets, `npm run deploy`). The sync agent is a Claude Managed Agent (deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`), instructions in `supabase/AGENT-SYSTEM-PROMPT-v16.md`.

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
Real mode needs `.env.local` (see `DEPLOY.md`, step 6).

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
  migrations/         Schema, RLS, views, write guards (0001 to 0007)
  functions/          Edge Functions: trigger-sync, invite-user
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
