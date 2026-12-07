# Managed Agent write contract (note)

Prepared by Sam

The live schema is the source of truth. This file replaces the earlier contract, which described
tables that no longer exist (meta_campaign_daily, meta_account_status, ad_accounts).

**Agent schema is unchanged.** The agent keeps writing:

- `account_metrics`: one snapshot row per run per `date_preset`.
- `campaign_metrics`: campaign rows tied to the run's `sync_run_id`.
- `sync_runs`: one row per run, closed with status, `date_start`, `date_stop` and notes.

The portal reads these through `v_latest_account` and `v_latest_campaigns`. Those views use the newest
`synced_at` per client and preset, so a run is only visible once its rows are written.

**Recommended (optional) agent changes:**

1. Also fetch these presets, so the portal date picker has data: `last_7d`, `last_14d`, `last_30d`,
   `this_month`, `last_month`. Today only `last_28d` is seen.
2. After a run finishes, mark the newest `portal_refresh_log` row with `status = 'requested'` as
   `status = 'done'`. `trigger-sync` writes that row on every "Refresh now" click. The agent uses the
   service-role key, as it already does for its other writes.

Secrets stay in the agent's environment only: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Never
write them into this file, the frontend or any note.
