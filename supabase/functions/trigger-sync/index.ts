// trigger-sync: staff-only (admin and super admin) "refresh now" for the Meta Ads data.
// Logs the request in portal_refresh_log (NOT sync_runs; the agent owns sync_runs), then starts
// one extra run of the Claude Managed Agent deployment. The agent writes account_metrics,
// campaign_metrics and sync_runs, and marks the newest portal_refresh_log row 'done' after its run.
//
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (auto-injected),
//          ANTHROPIC_API_KEY, PORTAL_URL (set with `supabase secrets set`).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const DEPLOYMENT_ID = 'depl_01KrEMenWk7UQPycoAuvLm7Z';
const COOLDOWN_MS = 10 * 60 * 1000;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY')!;

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  // 1. Verify the caller's JWT.
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json({ ok: false, message: 'Sign in required' }, 401);

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ ok: false, message: 'Sign in required' }, 401);
  const user = userData.user;

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 2. Admin check against profiles (the verified user's role).
  const { data: profile, error: profileErr } = await admin
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (profileErr) return json({ ok: false, message: 'Could not verify role' }, 500);
  if (!['super_admin', 'admin', 'tsm_admin'].includes(String(profile?.role))) // tsm_admin: legacy role name, treated as staff
    return json({ ok: false, message: 'Admins only' }, 403);

  // 3. Cooldown: reject if a refresh was requested in the last 10 minutes.
  // Failed requests do not count, so a failed attempt can be retried at once.
  // Note: check-then-insert is not atomic. Two admins clicking at the same instant can both pass.
  // Acceptable for a small admin team; a unique partial index or advisory lock would close it.
  const since = new Date(Date.now() - COOLDOWN_MS).toISOString();
  const { data: recent, error: recentErr } = await admin
    .from('portal_refresh_log')
    .select('requested_at')
    .gte('requested_at', since)
    .neq('status', 'failed')
    .order('requested_at', { ascending: false })
    .limit(1);
  if (recentErr) return json({ ok: false, message: 'Could not check cooldown' }, 500);
  if (recent && recent.length > 0) {
    const retryAt = new Date(new Date(recent[0].requested_at).getTime() + COOLDOWN_MS).toISOString();
    return json(
      { ok: false, message: `A refresh was requested recently. Try again after ${retryAt}.` },
      429,
    );
  }

  // 4. Log the request (status 'requested').
  const { data: logRow, error: insertErr } = await admin
    .from('portal_refresh_log')
    .insert({
      requested_by: user.id,
      requested_by_email: user.email ?? null,
      status: 'requested',
    })
    .select('id')
    .single();
  if (insertErr || !logRow) return json({ ok: false, message: 'Could not start refresh' }, 500);

  // 5. Ask the Managed Agent deployment for an extra run.
  let anthropicRunId: string | null = null;
  try {
    const res = await fetch(`https://api.anthropic.com/v1/deployments/${DEPLOYMENT_ID}/run`, {
      method: 'POST',
      headers: {
        'x-api-key': ANTHROPIC_KEY,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'managed-agents-2026-04-01',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${text.slice(0, 300)}`);
    try {
      anthropicRunId = JSON.parse(text)?.id ?? null;
    } catch {
      anthropicRunId = null;
    }
  } catch (err) {
    const note = err instanceof Error ? err.message : String(err);
    await admin
      .from('portal_refresh_log')
      .update({ status: 'failed', note })
      .eq('id', logRow.id);
    return json(
      { ok: false, message: 'Refresh could not be started. Try again in a few minutes.', refresh_id: logRow.id },
      502,
    );
  }

  // 6. Record the Anthropic run id. The agent marks the row 'done' when its run finishes.
  await admin
    .from('portal_refresh_log')
    .update({ anthropic_run_id: anthropicRunId, note: 'Refresh requested by admin' })
    .eq('id', logRow.id);

  return json({
    ok: true,
    message: 'Refresh requested. Data updates when the run finishes.',
    refresh_id: logRow.id,
    anthropic_run_id: anthropicRunId,
  });
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (err) {
    console.error('trigger-sync unexpected error', err);
    return json({ ok: false, message: 'Unexpected error' }, 500);
  }
});
