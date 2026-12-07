# TSM Client Portal — Build Plan (Phase 1: Meta Ads)

Prepared by Sam · Draft v1 · 04 Dec 2026 · Status: **awaiting sign-off**

Mockup: `design/mockup-v1.html` (sample data only — every name and number is invented).

---

## 1. What we're building

One web portal, two kinds of users:

| Role | Who | Sees | Can do |
|---|---|---|---|
| **TSM admin** | TSM staff | Every client, every ad account | Search clients, open any dashboard, **refresh data on demand**, invite clients, grant/revoke account access |
| **Client** | Client's people (invite-only) | Only the ad accounts TSM grants them (1, 2, or more) | View dashboards, switch accounts, pick date range |

Login: **email + password** and **Continue with Google** — both supported by Supabase Auth. Signups are invite-only (no public registration).

Data: the existing Claude Managed Agent (deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`) writes Meta data into Supabase at 12:00 AM and 12:00 PM. The portal only **reads** Supabase. The refresh button asks the agent for an extra run.

## 2. Feasibility answers

| Question | Answer |
|---|---|
| Email + password login | Yes — Supabase Auth, built in |
| Google login | Yes — Supabase Google provider. Needs a Google OAuth client with an **External** consent screen (clients aren't on the TSM Workspace). The existing GCP OAuth app for the sales portal is **Internal**, so it can't be reused for clients. |
| Client sees only their accounts | Yes — Postgres Row Level Security (RLS) on every data table, keyed by a `user_account_access` table. Enforced in the database, not the UI. |
| Admin-only on-demand refresh | Yes — a Supabase Edge Function checks the caller is a TSM admin, then calls `client.beta.deployments.run(deployment_id)` (`POST /v1/deployments/{id}/run`). This starts a manual run immediately, even if the schedule is paused. The Anthropic API key lives only in the Edge Function secrets, never in the browser. |
| Date range filter | Yes **only if** the agent stores **daily rows** per campaign. If it stores one snapshot per run (period totals), the picker can't work. → Open question Q1. |
| Future services (Google Ads, SEO…) | Yes — every data table carries `service` + `ad_account_id`; the sidebar "Projects" menu is driven by a services table. Meta is just the first module. |

Note on the script you pasted: it opens the agent's latest session and chats with it ("Any updates?"). That's a monitoring tool, not what the portal needs. The portal uses `deployments.run` to trigger and Supabase to read.

## 3. Architecture

```
Browser (React SPA, Cloudflare Pages)
   │  supabase-js (anon key + user JWT)
   ▼
Supabase ──── Auth (email/password, Google)
   │          Postgres + RLS  ◄──── Managed Agent writes Meta data (12 AM / 12 PM + manual)
   │          Edge Function: trigger-sync (admin only)
   ▼
Anthropic API: POST /v1/deployments/{id}/run   (key stored as Edge Function secret)
```

- **Frontend:** React + Vite + TypeScript on Cloudflare Pages (same host as the sales portal; wrangler already logged in). Charts: hand-built SVG as in the mockup, or Recharts.
- **Backend:** none of our own — Supabase (DB, Auth, RLS, Edge Function).
- **Which Supabase project:** new project recommended (`tsm-client-portal`) to keep client-facing data apart from the internal sales pipeline. → Open question Q4.

### Tables we add (agent's existing tables stay untouched)

| Table | Purpose |
|---|---|
| `profiles` | user_id, full_name, `role` (`tsm_admin` / `client`) |
| `clients` | client name, industry, status (active/paused) |
| `ad_accounts` | Meta `act_` id, name, client_id, `service`='meta', `result_type` (leads/calls/messages), currency |
| `user_account_access` | user_id ↔ ad_account_id (the grant list) |
| `sync_runs` | run id, trigger (scheduled/manual), requested_by, started/finished, ok/failed per account |
| `invites` | email, client_id, accounts, expires_at |

RLS rule in one line: a client can read a data row only if `(auth.uid(), row.ad_account_id)` exists in `user_account_access`; admins read everything.

## 4. Screens (as in the mockup)

1. **Login** — Google button + email/password, "invite-only" note.
2. **Admin › Home** — totals across all clients (results, spend, blended cost/result, active accounts), *Needs attention* (low funds, failed sync, CPL spike), top accounts by spend, sync log, **Refresh all**.
3. **Admin › Projects › Meta Ads** — searchable client list (client, industry, account ID), filters (All / Low funds / Sync failed), spend, results, cost/result, funds, last sync.
4. **Client dashboard** (admin and client see the same page; admin also sees breadcrumb + **Refresh now**):
   - 6 KPI cards: Total leads/calls/messages, Cost per result, Amount spent, CTR, CPC, Click → result. Label switches with the account's result type.
   - Trend chart (results / spend / cost per result).
   - Available funds + days-left estimate (marked *calc*).
   - Spend by campaign donut.
   - Campaign table: name, spend, results, clicks, impressions (+ cost/result and CTR, marked *calc*).
   - Account switcher when the client has 2+ accounts.
   - Date range: Last 7 / 14 / 30 days, This month, Last month, Custom.
5. **Admin › Clients & access** (not in mockup yet) — invite user, pick client + accounts, revoke.

## 5. Phases

| Phase | Scope | Done when |
|---|---|---|
| **0. Data contract** | Get the real Supabase schema + 1 day of sample rows from the agent. Answer Q1–Q6. Map each KPI to an exact column. | Every card/table cell has a named source column or a named formula |
| **1. Foundation** | New tables + RLS + Supabase Auth (email, Google, invite-only). RLS tests: client A can't read client B. | 2 test users (admin, client) log in both ways; RLS tests pass |
| **2. Client dashboard** | Dashboard page on real data, date range, account switcher, funds, campaign table | Numbers match Meta Ads Manager for 2 accounts on 3 date ranges |
| **3. Admin area** | Home, Projects › Meta list + search + filters, Clients & access (invite/grant/revoke) | Sam can invite a client and the client sees only granted accounts |
| **4. On-demand refresh** | Edge Function `trigger-sync` → `deployments.run`; cooldown; `sync_runs` status; button shows *Fetching…* → *Updated* | Admin click starts a run; client role gets 403; second click within cooldown is blocked |
| **5. Ship** | Domain, security review, error/empty states, mobile pass, README for the team | Live URL, first 2–3 real clients onboarded |

Each phase is verified and signed off before the next starts.

## 6. Open questions (need your answer before Phase 1)

- **Q1 — Granularity:** does the agent store **daily** rows per campaign (`date`, `campaign_id`, spend, results, clicks, impressions), or one total per run? Date range depends on this.
- **Q2 — Result type:** does each account's data say whether it's leads, calls or messages? Or is it one "results" number?
- **Q3 — Funds:** is "Available balance" the prepaid balance, or spend cap minus spent? Postpaid (card) accounts have no balance — what should they show?
- **Q4 — Supabase project:** new project for the client portal, or the one the agent already writes to? (The agent's project is the source; the portal must read from where the agent writes.)
- **Q5 — Refresh scope:** `deployments.run` re-runs the **whole** agent (all accounts). Is that OK, or do you want per-account refresh? Per-account needs the agent to accept an input (e.g. a session message naming the account).
- **Q6 — Domain:** e.g. `portal.thinksurfmedia.com`?

## 7. Risks

| Level | Risk | Mitigation |
|---|---|---|
| HIGH | An RLS mistake shows one client another client's spend | RLS on every table, default-deny, automated cross-client tests in CI |
| HIGH | Anthropic API key leak | Key only in Edge Function secrets; function checks admin role server-side |
| MED | Each manual refresh = a full agent run (session runtime + tokens) | Cooldown (e.g. 10 min), admin-only, logged in `sync_runs` |
| MED | Meta numbers change for days after (attribution) | Agent re-fetches the last 7 days each run, upserts by (date, campaign) |
| MED | Meta access token expires → silent stale data | Failed runs surface in *Needs attention* + sync log |
| LOW | Google OAuth app review for external users | Only basic scopes (email, profile); brand verification if logo shown |

## 8. Not in Phase 1

Google Ads / SEO modules, PDF/email reports, client-side commenting, alerts by email/WhatsApp, white-label per client.
