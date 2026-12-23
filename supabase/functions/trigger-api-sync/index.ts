// trigger-api-sync: staff-only "force fetch" for the Meta API sync (test track).
// Starts the GitHub Actions workflow meta-sync.yml on the main branch, the same code the schedule runs. This is the only sync:
// the old MCP agent and its trigger-sync function were removed in Dec 2026.
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (auto-injected),
//          GITHUB_TOKEN (fine-grained, Actions: read and write on this repo only), GITHUB_REPO (owner/name),
//          GITHUB_REF (optional, default main).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GH_TOKEN = Deno.env.get('GITHUB_TOKEN');
const GH_REPO = Deno.env.get('GITHUB_REPO');
const GH_REF = Deno.env.get('GITHUB_REF') ?? 'main';
const COOLDOWN_MS = 5 * 60 * 1000;

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json({ ok: false, message: 'Sign in required' }, 401);
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ ok: false, message: 'Sign in required' }, 401);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileErr } = await admin.from('profiles').select('role').eq('id', userData.user.id).maybeSingle();
  if (profileErr) return json({ ok: false, message: 'Could not verify role' }, 500);
  // 'tsm_admin' is the old name for super admin; migration 0011 adds 'super_admin'.
  if (!['tsm_admin', 'super_admin', 'admin'].includes(profile?.role)) return json({ ok: false, message: 'Admins only' }, 403);

  if (!GH_TOKEN || !GH_REPO) return json({ ok: false, message: 'GitHub secrets are not set (GITHUB_TOKEN, GITHUB_REPO)' }, 500);

  let mode = 'manual';
  let range = '';
  let scope = '';
  try {
    const body = await req.json();
    if (body?.mode === 'backfill') mode = 'backfill';
    // Same presets as the workflow form; anything else is ignored (workflow default last_7).
    if (typeof body?.range === 'string' && /^(last_(7|14|28|30|90|180|365)|this_month|last_month|lifetime)$/.test(body.range)) range = body.range;
    if (body?.scope === 'ads' || body?.scope === 'organic') scope = body.scope; // omitted = both
  } catch { /* empty body means manual */ }

  // Cooldown from the sync log. Table exists only after migration 0017.
  const since = new Date(Date.now() - COOLDOWN_MS).toISOString();
  const { data: recent } = await admin.from('api_sync_runs').select('started_at').gte('started_at', since).limit(1);
  if (recent && recent.length > 0) return json({ ok: false, message: 'An API sync started in the last 5 minutes. Try again shortly.' }, 429);

  const headers = {
    Authorization: `Bearer ${GH_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'tsm-portal-trigger-api-sync',
  };
  // A new request would cancel the one already waiting, so say that a run is busy instead. Organic runs are not in api_sync_runs.
  const busy = await fetch(`https://api.github.com/repos/${GH_REPO}/actions/workflows/meta-sync.yml/runs?per_page=10`, { headers })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if ((busy?.workflow_runs ?? []).some((r: { status: string }) => r.status !== 'completed'))
    return json({ ok: false, message: 'A sync is already running. The new numbers appear when it finishes.' }, 429);

  const res = await fetch(`https://api.github.com/repos/${GH_REPO}/actions/workflows/meta-sync.yml/dispatches`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: GH_REF, inputs: { mode, dry_run: false, ...(range ? { range } : {}), ...(scope ? { scope } : {}) } }),
  });
  if (res.status !== 204) {
    const text = (await res.text()).slice(0, 300);
    console.error('github dispatch failed', res.status, text);
    return json({ ok: false, message: `GitHub refused the request (${res.status}).` }, 502);
  }
  return json({ ok: true, message: `API sync (${mode}${range ? ', ' + range : ''}) started. Data appears in a few minutes.` });
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (err) {
    console.error('trigger-api-sync unexpected error', err);
    return json({ ok: false, message: 'Unexpected error' }, 500);
  }
});
