// reveal-password: staff only. Returns the FIRST generated password stored for one login (table initial_credentials, migration 0016, _shared/crypto.ts).
// Body: { user_id }. A super admin may view anyone's; an admin only a client login whose clients are ALL assigned to them.
// The stored password is the one the portal generated and emailed. If the person later changed it themselves, it is out of date;
// created_at says when it was generated. Each view is logged to admin_actions (kind 'password_view', never the password) and counted.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';
import { readCredential } from '../_shared/crypto.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json({ ok: false, message: 'Sign in required' }, 401);
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ ok: false, message: 'Sign in required' }, 401);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: caller, error: callerErr } = await admin.from('profiles').select('role').eq('id', userData.user.id).maybeSingle();
  if (callerErr) return json({ ok: false, message: 'Could not verify role' }, 500);
  const callerRole = caller?.role;
  if (callerRole !== 'super_admin' && callerRole !== 'admin') return json({ ok: false, message: 'Admins only' }, 403);

  let body: { user_id?: unknown };
  try { body = await req.json(); } catch { return json({ ok: false, message: 'Body must be JSON' }, 400); }
  const target = typeof body.user_id === 'string' ? body.user_id.trim() : '';
  if (!UUID_RE.test(target)) return json({ ok: false, message: 'user_id must be a UUID' }, 400);

  const { data: prof } = await admin.from('profiles').select('email,role').eq('id', target).maybeSingle();
  if (!prof) return json({ ok: false, message: 'Could not find that person' }, 404);
  if (callerRole === 'admin') {
    if (prof.role !== 'client') return json({ ok: false, message: 'Only a super admin can view an admin password' }, 403);
    const [{ data: theirs }, { data: mine }] = await Promise.all([
      admin.from('client_users').select('client_id').eq('user_id', target),
      admin.from('admin_clients').select('client_id').eq('admin_id', userData.user.id),
    ]);
    const mineSet = new Set((mine ?? []).map((r: { client_id: string }) => r.client_id));
    const ids = (theirs ?? []).map((r: { client_id: string }) => r.client_id);
    if (!ids.length || !ids.every((c: string) => mineSet.has(c))) return json({ ok: false, message: 'This person is not on your clients' }, 403);
  }

  const cred = await readCredential(admin, target);
  if (cred === 'no_key') return json({ ok: false, message: 'Password storage is not set up yet (the CRED_ENC_KEY secret is missing).' }, 503);
  if (!cred) return json({ ok: false, message: 'Not available: the person changed it, or none was stored. Generate a new one.' }, 404);

  const { data: cnt } = await admin.from('initial_credentials').select('viewed_count').eq('user_id', target).maybeSingle();
  await admin.from('initial_credentials').update({ last_viewed_at: new Date().toISOString(), viewed_count: (cnt?.viewed_count ?? 0) + 1 }).eq('user_id', target);
  const { error: logErr } = await admin.from('admin_actions').insert({ actor_id: userData.user.id, actor_email: userData.user.email ?? null, action: 'grant', target_email: prof.email, detail: { kind: 'password_view' } });
  if (logErr) console.warn('admin_actions insert skipped:', logErr.message);
  return json({ ok: true, email: prof.email, password: cred.password, created_at: cred.created_at });
}

Deno.serve(async (req) => {
  try { return await handle(req); } catch (err) { console.error('reveal-password unexpected error', err); return json({ ok: false, message: 'Unexpected error' }, 500); }
});
