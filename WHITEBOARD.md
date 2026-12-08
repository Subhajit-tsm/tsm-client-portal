# TSM Client Portal: whiteboard

Prepared by Sam

One page that shows the whole system. Read top to bottom. No names, no numbers: only how the parts connect.

## 1. The big picture

```mermaid
flowchart TB
    subgraph SRC["1. SOURCE"]
        META["Meta Ads accounts<br/>(the truth)"]
    end
    subgraph AGENT["2. COLLECT (twice a day, 12 am and 12 pm IST)"]
        RUN["Sync agent<br/>reads yesterday and the last 7 days"]
        CHECK{"Do the rows add up<br/>to Meta's own total?"}
    end
    subgraph DB["3. STORE (Supabase)"]
        GUARD["Safe write function<br/>sync_write_window()"]
        DAILY[("Daily rows<br/>1 per client, day, campaign")]
        HIST[("History<br/>replaced rows kept 120 days")]
        LOG[("Sync log")]
    end
    subgraph APP["4. SHOW (Cloudflare Workers)"]
        SUM["Portal adds up the rows<br/>for the dates picked"]
    end
    subgraph WHO["5. WHO SEES WHAT"]
        CLIENT["Client: own account only"]
        ADMIN["TSM admin: every client"]
    end
    META --> RUN --> CHECK
    CHECK -- yes --> GUARD
    CHECK -- no --> LOG
    GUARD --> DAILY
    GUARD --> HIST
    GUARD --> LOG
    DAILY --> SUM
    SUM --> CLIENT
    SUM --> ADMIN
```

## 2. The three rules

| Rule | What it means |
|---|---|
| Spend must match Meta | Nothing is estimated or filled in. If it does not match, it is flagged, not hidden. |
| Nobody edits the daily rows by hand | Only the safe write function can change them, and it checks first. |
| The database decides who sees what | Hiding a screen is not security. A client cannot read another client's rows. |

## 3. Where the checks happen

```mermaid
flowchart LR
    A["Agent fetches<br/>from Meta"] --> B["Agent compares its rows<br/>with Meta's total"]
    B --> C["Database function checks:<br/>no duplicates<br/>rows equal expected spend<br/>no spend row disappears<br/>max 31 days, 400 rows<br/>row belongs to the right client"]
    C --> D["Rows saved<br/>old rows copied to history"]
    C -.->|"any check fails"| E["Nothing is saved<br/>flag in sync log"]
    D --> F["Portal adds up the rows"]
    F --> G["Compare with Ads Manager<br/>(manual check)"]
```

## 4. What a client does

```mermaid
flowchart LR
    I["TSM invites by email"] --> L["Client sets password<br/>and signs in"]
    L --> V["Sees own account"]
    V --> P["Picks dates<br/>last 7, 14, 28, 30 days,<br/>this month, last month,<br/>lifetime or custom"]
    P --> N["Spend, results,<br/>cost per result, clicks,<br/>trend and campaigns"]
```

## 5. What TSM admin adds

```mermaid
flowchart LR
    H["Home: totals across all clients,<br/>top spenders, needs a look"] --> C["Open any client"]
    C --> K["Clients and access:<br/>invite, grant, revoke"]
    K --> S["Settings: Refresh now,<br/>sync log"]
```

## 6. What each part is made of

| Part | Technology | Where |
|---|---|---|
| Portal | Vite and TypeScript | Cloudflare Workers |
| Database and login | Postgres, Auth, Edge Functions | Supabase |
| Sync agent | Claude Managed Agent | Claude Console |
| Source | Meta Ads | read through the Meta Ads connector |

## 7. Today's status

| Done | Not yet |
|---|---|
| Portal live with the date fix | Refresh button needs its secret key set |
| Safe write function and history | Google sign-in for clients |
| Meta account ID stored on every row | No real client invited yet |
| Dashboard figures match the database | Meta spend still being matched to the rupee |
| | Google Ads and SEO sections ("Soon") |
