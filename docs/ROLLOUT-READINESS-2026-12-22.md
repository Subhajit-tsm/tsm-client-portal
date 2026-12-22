# Client rollout readiness, 22 Dec 2026

Prepared by Subhajit

**Verdict: not ready to invite clients yet.** Spend is right and one client cannot see another's data. Results, login and a few screens would cause awkward client conversations. Phase 1 below is the minimum before the first invite.

Client names, account numbers and security details are left out because this repository is public. They are in a private note.

## How it was tested

| Area | What was done |
|---|---|
| Numbers | Portal data compared with Meta, campaign by campaign, for two ad accounts, and with direct database sums |
| Admin side | Live site opened as super admin: Home, Meta Ads, Organic, Clients & access, Settings (look only) |
| Client side | Demo client login on desktop and phone, plus the database read with the one real client login's rights |
| Speed | Live page timings, 24 hours of database logs, query timings |
| Sync | 60 most recent runs, scheduled time against real start |
| Code | Four separate reviews (numbers, lateness, security, client view), each re-checked by a second reviewer who tried to disprove it |

**Not tested:** signing in as a real client, sending invites or emails, saving or deleting anything, and the new sync code against live Meta. The first needs a client login, the others would change live data.

## What works

- Spend and impressions matched Meta exactly on every campaign compared.
- The database refuses to save a day if its spend does not add up to Meta's own total.
- The real client login could read only its own three clients, and no staff tables.
- The sync itself takes about 5 minutes for 103 ad accounts and 218 social accounts.
- The phone layout fits, and errors show a Retry button instead of zeros.

## 1. Awareness campaigns showing as conversions

**Cause.** The sync never asked Meta what a campaign was for. For each day it took the first match from a fixed list: lead, registration, purchase, conversation, call. An awareness campaign that happened to get two WhatsApp chats was therefore shown as "2 conversations", and all its spend was divided by two.

**It also affects normal lead campaigns:**

| Campaign type | Meta says | Portal says |
|---|---|---|
| Awareness | 5,211 people reached | 2 conversations |
| Registrations, one month | 1,220 | 1,074 (one stray form lead hid a day with 146) |
| Landing page leads | 10 | 31 |

**Fix (in this PR).** The sync now asks Meta for its own result per campaign and day, the number Ads Manager shows. If Meta gives none, awareness campaigns count people reached, never leads. When a client runs only awareness or traffic, the page leads with "Times your ads were shown" and "Cost per 1,000 views". No database change is needed.

**Expect some numbers to change.** Where a campaign is optimised for a custom conversion, the portal will show Meta's count, which can be lower than today's.

## 2. Why data shows late

| Cause | Evidence | Fix |
|---|---|---|
| Today is never fetched | Newest day is always yesterday, even after Refresh | Decide: add a "Today so far" card, or say it on the page |
| Scheduled runs start late | All 9 checked started 41 to 80 minutes after 12:00, because GitHub delays them | Trigger from Supabase or Cloudflare instead |
| A long manual fetch can cancel a scheduled run | Happened at noon on 21 Dec | Separate queues for long fetches |
| Organic queries time out | 267 database timeouts in 24 hours. After one timeout the page sent hundreds of heavier requests | Extra requests stopped in this PR. Post counting still needs fixing |
| Page waits on a chain of requests | Home took about 5 seconds, Organic counts another 4 to 5 | Load in parallel, load Organic only when opened |
| An open page never updates | Refresh starts the sync but does not reload the numbers | Check for new data after Refresh |
| Nobody is told when a sync fails | No alert exists | Email the team on failure or a missed run |

## 3. What a client sees

A client wants three answers: what did I spend, what did I get, is it better than before. The four cards at the top do this well. The gaps:

| Before | After | Why |
|---|---|---|
| "This month" compared 21 days with 22 | Same number of days on both sides (**in this PR**) | On the 2nd of a month a steady client looked about 50% down |
| Spend card had no comparison | Shows the change (**in this PR**) | "Leads down 30%" means little if spend also fell 30% |
| Staff "Email a report" listed other clients | Only the client on screen (**in this PR**) | One wrong send shares other clients' numbers |
| Leads and chats added into one "Results" number | Lead with the main type, list the rest | One account showed +6% while its leads fell 43% |
| Instagram views exist from 10 Dec only, shown as full totals or 0 | "12 of 30 days saved" | Zero looks as if nobody saw the posts |
| No update time for clients | "Numbers up to 21 Dec. Today appears tomorrow." | Stops "the portal is wrong" calls. Hiding it was a choice made on 22 Dec, worth revisiting |
| CTR, Impressions, "Custom conversions" | "Times shown", "Clicks on your link" | Most clients are not technical |
| Percentages only | "190 leads, up from 170" | Easier to say aloud in a meeting |

## 4. Meetings and monthly reviews

Missing today: a month-by-month table, a one-line summary, a "view as client" mode (screen sharing as staff can show other clients' names), a printable report, and one date range that stays while moving between pages.

## 5. Google Ads later

Tables, access rules and screens assume one Meta account per client. Before adding Google Ads: a list of ad accounts per client with a platform column, and one daily table that both platforms share.

## Plan

**Phase 1, before the first client**
1. Merge this PR and re-fetch history (steps below).
2. Repair login: set-password screen, Google button, and the private security list.
3. Connect the client accounts that have no data because the Business Manager cannot see them.
4. Alert on failed or missed syncs. Start scheduled runs on time.
5. Main result first, not a mixed total. Honest Instagram totals.
6. Create a test client login and walk through it on a phone.
7. Invite 2 or 3 friendly clients for two weeks before everyone else.

**Phase 2, before the first monthly review:** month table, summary line, view as client, print, one date range, faster Organic page.

**Phase 3:** monthly notes and targets, separate test database, automatic checks on pull requests, Google Ads groundwork.

## Merging this PR

**Update, same day:** the branch `feat/rollout-improvements` contains this work and all design and backend improvements. Merge that one instead, with the steps in its pull request. The dry run below passed: 103 of 103 accounts, and 718 of 1,889 campaign days get a corrected result type.

1. **Dry run first.** It reads Meta and writes nothing: `gh workflow run meta-sync.yml --ref audit/rollout-readiness -f mode=manual -f scope=ads -f range=last_30 -f dry_run=true`. Each line shows how many campaign days get a corrected type. `goal_fields_refused` means Meta rejected the new fields: do not merge.
2. Merge to `dev`, check staging, then merge to `main` **the same day**. Scheduled runs use `main` and Refresh uses `dev`, so until both have it the numbers would switch back and forth.
3. Deploy the site before the next sync, so awareness clients get the new cards.
4. Re-fetch ads with range `lifetime` to correct history. Avoid 11:30 am to 2 pm and 11:30 pm to 1:30 am, when scheduled runs happen.
5. Compare one awareness and one lead campaign with Ads Manager.

## Checks on this PR

32 automated tests pass, 11 of them new (result type, month dates, email scope). The build passes. The new awareness page was checked in the demo on desktop and phone (`?demo=1`, Demo Client E).
