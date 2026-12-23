# Google Ads and Google Analytics: plan

Prepared by Sam, 23 December 2026. Status: **plan only, waiting for approval. No code, database or live change yet.**

## 1. Objective

Show each client their real Google Ads and website (Google Analytics 4) numbers in the portal, next to Meta Ads, read straight from Google's own APIs and refreshed every day without manual work.

### The goal is met when

1. For one pilot client, spend in the portal equals Google Ads for the same dates, to the paisa, on three date ranges.
2. For the same client, sessions, users and key events equal the Google Analytics screen on the preset ranges. Custom ranges may differ slightly (section 6).
3. A client login sees only its own Google data, and only after a super admin switches it on. This is tested with two client logins.
4. A missed or failed sync alerts staff, and the client sees "last updated", never a silent gap or a false 0.
5. All linked clients are live, and the "Soon" label on Google Ads is gone.

### Not in this project

- Changing anything in Google Ads or Analytics. The connection only reads.
- Names and phone numbers from Google lead forms (personal data; needs its own decision).
- Account balance (we found no prepaid balance in the API).
- Clients who use Google but have no Meta account (section 8).
- A Refresh button for Google: the job runs twice a day. The current Refresh stays Meta only.
- SEO / Search Console (a separate project; the same sign-in can be reused).

## 2. The best way to connect

**Read both APIs directly, using one Google service account, from a scheduled GitHub job, into Supabase.** This is how the Meta sync already works.

| Option | Verdict |
|---|---|
| **Google Ads API + Analytics Data API, direct** | **Chosen.** No licence fee, exact numbers, one permission covers every Google Ads client, same pattern as today. |
| BigQuery transfer / export | Adds a second database and still needs a copy into Supabase. Reconsider only for visitor-level analysis. |
| Google Ads Scripts | Google Ads only, and limited to 50 accounts in a parallel run. |
| Paid connectors (Supermetrics and similar) | Monthly fee that grows with the number of accounts. |
| Google Ads cost read through Analytics | Not reliable enough for spend: it depends on a link, and the numbers disappear if the link is removed. |

### Two things that changed in 2026

- **No developer token.** Google retired them on 9 September 2026. Access now belongs to the Google Cloud project, in levels: Test (test accounts only) → **Explorer (real accounts, 2,880 requests a day)** → Basic (15,000) → Standard. Explorer is enough for us: about 100 clients × 4 requests × 2 runs = about 800 a day. Most Explorer requests are approved automatically.
- **Daily Google Ads history stops at 37 months** (Google keeps monthly totals for 11 years; this plan loads daily data only). We save our own copy, so the portal's history keeps growing after that.

### Sign-in: no stored Google key

GitHub proves its identity to Google and gets a pass that lasts one hour (Workload Identity Federation, acting as the service account). Nothing secret is stored for Google, which matters because this repository is public. Google documents each step but not the whole chain together, so Phase 1 proves it first. If it fails, the fallback is a service account key kept in GitHub Secrets.

Google Ads has no read-only sign-in scope, so read-only is enforced twice: the service account gets the **Read only** role, and our code only ever calls the search (read) address.

## 3. What clients will see

**Google Ads page** (same look as Meta Ads, separate page)

- Spend, clicks, impressions, conversions, cost per conversion, click rate
- Daily graph and campaign table with status and type (Search, Performance Max, Display, Video)
- What the conversions were: calls, forms, WhatsApp clicks and so on, using the names set in Google Ads

**Website page** (Google Analytics)

- Users, sessions, engagement rate, key events
- Where visitors came from (channel, then source)
- Top landing pages, and key events by name

Meta results, Google Ads conversions and Analytics key events are **never added into one number**: the same lead can be counted in all three. Google's policy also asks for its Ads numbers to be easy to find on their own.

## 4. How it works

```
GitHub job (twice a day)
  1. get a one-hour Google pass
  2. Google Ads: list accounts under the TSM manager account, then read each one
  3. Analytics:  list every property we can see, then read each one
  4. check the answer, then replace the re-read days in Supabase
Portal reads Supabase only. The browser never talks to Google.
```

### Files

| File | Purpose |
|---|---|
| `sync/google-auth.mjs` | One-hour pass, by plain `fetch`, no new package |
| `sync/google-lib.mjs` + tests | Pure rules: money, dates, retries, row checks |
| `sync/google-ads.mjs`, `sync/ga4.mjs` | Read and save |
| `.github/workflows/google-sync.yml` | Own schedule and queue, so Google trouble never delays Meta |
| `supabase/migrations/00NN_google_tables.sql` | New tables only (next free number when written) |
| `.github/workflows/sync-watch.yml` | Also watch the Google job, so a run that never started raises an alert |
| `src/google.ts` (new), `src/data.ts`, `src/app.ts` | The two pages and the linking screen |
| `src/demo.ts`, `tests/` | Invented Google data, so the phone and iPad checks cover the new pages |

### Tables (all new, nothing existing changes in Phase 2)

| Table | One row per |
|---|---|
| `google_ads_accounts` | Google Ads account: name, currency, time zone, status, last error |
| `google_ads_daily` | account, day, campaign: cost, clicks, impressions, conversions, value |
| `google_ads_conversions_daily` | account, day, campaign, conversion action |
| `ga4_properties` | property: name, currency, time zone, last error, quality notes |
| `ga4_daily` | property, day: headline numbers |
| `ga4_breakdown_daily` | property, day, type (channel, source, landing page, event), value |
| `ga4_period_totals` | property and preset (this period and the one before), with its real start and end dates: users, sessions, rates |
| `google_links` | Google account or property → client, plus **"client can see it", off by default** |
| `google_sync_runs` | run and account: status, dates, notes |

**Who can do what**

- Only the sync job writes numbers.
- Only a super admin links an account or switches it on for the client, through one database function that logs the change (`admin_actions` needs two new action names). Links are never guessed from a name.
- An admin sees only the clients assigned to them. Accounts not linked yet show to super admins only.
- A client sees a row only if it is linked to them **and** switched on. The database enforces this, not only the menu.
- Totals are added up in the database by read functions, as in migrations 0028 and 0030, because the API cuts lists at 1,000 rows. Each new one goes into `READ_RPC` for the read-only test server.

## 5. Rules for correct numbers

| Rule | Why |
|---|---|
| Save cost as Google's whole number (millionths) with its currency; never add different currencies | No rounding errors |
| Conversions are decimals | Google splits credit between clicks |
| Google Ads: campaign cost, clicks and impressions must equal the account total. If not, retry once, then keep the old rows and tell staff. Removed campaigns must be included; conversions get a small tolerance | Same safety check as Meta |
| Analytics: check that the answer is complete. Headline numbers never come from adding up channels or pages | Those lists need not add up to the headline |
| Clients marked lost are not fetched; if that list cannot be read, the job stops | Same rule as Meta |
| Re-read the last 30 days every run and 90 days once a week (Ads); last 14 days (Analytics) | Conversions arrive late and are dated to the click. The windows are our choice, not a Google rule |
| Replace whole days, only after a complete answer | Google leaves out rows that became zero; old rows would stay otherwise |
| Save each account's last complete day in its own time zone; the page ends there and shows the date | "Yesterday" in India can still be running in another country |
| If Google Ads data is more than 24 hours late, show a clear notice at the top of the client's page | Google's policy requires it |
| Ask for conversion names in a separate request | Google refuses names together with cost |
| Show missing data as "not available", never 0 | A failed read is not a zero |

## 6. Limits to expect

- **Users:** one person visiting on two days is one user, so daily users cannot be added. They are saved for the portal's preset ranges. For a custom range the page leaves users out and says why. Two websites' users are never added together.
- **Sessions** are also an estimate at Google. Presets use Google's own total; a custom range adds up days and is marked "approximate".
- **Just after midnight** the presets move on, but new totals arrive with the morning run. Until then the page shows the last saved range with its real dates.
- **"Lifetime"** starts at the first day saved for that Google account, and shows that date.
- **Yesterday's website numbers** are usually complete only in the afternoon (about 3:30 pm property time). Runs are planned for about 6:20 am and 4:20 pm IST; yesterday is marked "still counting" until the second one.
- **Recent conversions still rise** for days or weeks. The page says so.
- Clicks in Google Ads and sessions in Analytics never match exactly.
- Analytics hides some small groups for privacy, and very long lists end in "(other)". We save Google's notice and show it.
- A site with no key events set up shows none. That is a set-up task on the client's Analytics, not a portal fault.

## 7. Phases

Each phase is its own pull request and is tested before the next one starts.

| Phase | Work | Done when |
|---|---|---|
| **0. Access** (Sam) | Section 8 | One Ads account and one property are shared with the service account |
| **1. Connection check** | Sign-in code and a manual job that **writes nothing**: lists what we can see, reads one account and one property. It also checks an account with a removed campaign, and compares 30 days of sessions asked at once with 30 single days. Logs show only counts and masked IDs | Both Google APIs answer with real data, and the same job from another branch is refused |
| **2. Save the data** | Tables, access rules, sync, alert, tests, then history (Ads up to 37 months; Analytics up to the same) | Pilot numbers match Google on three date ranges, and two test client logins see nothing that is not theirs |
| **3. Staff screens** | Linking screen with the "client can see it" switch, sync status, Google Ads page | Super admins can link and staff can check, while clients still see nothing |
| **4. Website page** | Analytics page | Pilot matches Analytics |
| **5. Clients** | Consent confirmed, pilot client switched on, then the others one by one; phone and iPad checks | The five points in section 1 pass |

A manual GitHub job can only be started once its file is on `main`, so the small Phase 1 job must be merged to `main` before it can run. It has no schedule and writes nothing.

## 8. What is needed from Sam (Phase 0)

Never send passwords or key files in chat.

**Google Cloud**
1. Choose the one project we will use. Switch on: Google Ads API, Google Analytics Data API, Google Analytics Admin API, IAM Service Account Credentials API, Security Token Service API.
2. Open **Google Ads API → Overview** in that project. If it says Test, apply for **Explorer**.
3. Create a service account for the portal, or confirm the existing one. Give it no project roles.
4. Add the GitHub connection. Phase 1 provides the exact commands; it is locked to this repository and the `main` branch.

**Google Ads**

5. In the TSM manager account: **Admin → Access and security → +**, add the service account email as **Read only**. A second admin may have to approve.
6. Link every client that is not yet under the manager account. The client must accept. Google allows only 20 open invitations at a time, and a manager account can hold only 50 active accounts if its clients together never spent USD 10,000 in any one month of the last 12.

**Google Analytics**

7. In each client's Analytics: **Admin → Account access management → +**, add the same email as **Viewer**. This needs an Administrator of that account. Where TSM manages several properties in one Analytics account, adding it once covers them all.

**Decisions** (the plan uses the first choice unless Sam says otherwise)

| Question | Plan uses |
|---|---|
| Who sees Google data first? | Staff only, then one pilot client, then everyone |
| How much history? | As far back as Google gives |
| Can a client have Google without Meta? | Not in this project. Today every client must have a Meta account, in the database and on several screens. A yes adds a separate phase before Phase 3 |
| Does the client agreement cover it? | Google requires written client consent before a client's Google Ads data is disclosed or transferred. No client is switched on until this is confirmed |

## 9. Risks

| Risk | Level | Answer |
|---|---|---|
| Analytics access must be granted client by client | High | Start now; clients go live one by one as access arrives |
| Clients not under the TSM manager account, or the 50-account limit | High | Check in Phase 0, before any building |
| Keyless sign-in fails for one of the APIs | Medium | Phase 1 tests it; fallback in section 2 |
| Google retires an API version about 13 months after release | Medium | Version in one constant (v26, ends November 2027), upgrade planned by mid-2027 |
| GitHub stops schedules in a public repository after 60 days without activity, and can delay a run | Medium | Off-hour start times, re-reading heals a missed run, `sync-watch.yml` alerts staff |
| A Google account is linked to the wrong client | High impact | A super admin confirms each link, one account belongs to one client, it stays hidden until switched on, and the change is logged |
| Client names in public logs | Medium | Counts and masked IDs only, as in the Meta sync |

## 10. Sources (Google's own pages, read 23 December 2026)

- [Developer tokens retired](https://developers.google.com/google-ads/api/docs/api-policy/developer-token), [access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels), [how requests are counted](https://developers.google.com/google-ads/api/docs/best-practices/quotas), [version end dates](https://developers.google.com/google-ads/api/docs/sunset-dates)
- [Service accounts for Google Ads](https://developers.google.com/google-ads/api/docs/oauth/service-accounts), [system limits](https://developers.google.com/google-ads/api/docs/best-practices/system-limits), [rows with zero](https://developers.google.com/google-ads/api/docs/reporting/zero-metrics), [API policy](https://support.google.com/adspolicy/answer/6169371?hl=en)
- [Analytics report request](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport), [data freshness](https://support.google.com/analytics/answer/11198161)
