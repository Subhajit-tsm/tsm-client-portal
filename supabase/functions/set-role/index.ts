// set-role: admin-only. Promote a person to TSM admin or demote an admin to client.
// Body: { user_id, role: 'tsm_admin' | 'client', client_id? }  client_id is required when demoting (the client they keep).
// Guards: not yourself, and never the last admin. NOT DEPLOYED until the owner approves.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const { data: caller, error: callerErr } = await admin.from('profiles').select('role').eq('id', userData.user.id).maybeSingle();
  if (callerErr) return json({ ok: false, message: 'Could not verify role' }, 500);
  if (caller?.role !== 'tsm_admin') return json({ ok: false, message: 'Admins only' }, 403);

  let body: { user_id?: unknown; role?: unknown; client_id?: unknown };
  try { body = await req.json(); } catch { return json({ ok: false, message: 'Body must be JSON' }, 400); }
  const target = typeof body.user_id === 'string' ? body.user_id.trim() : '';
  const role = body.role === 'tsm_admin' || body.role === 'client' ? body.role : '';
  const clientId = typeof body.client_id === 'string' ? body.client_id.trim() : '';
  if (!UUID_RE.test(target)) return json({ ok: false, message: 'user_id must be a UUID' }, 400);
  if (!role) return json({ ok: false, message: "role must be 'tsm_admin' or 'client'" }, 400);
  if (target === userData.user.id) return json({ ok: false, message: 'You cannot change your own role' }, 400);

  const { data: prof, error: profErr } = await admin.from('profiles').select('email,role').eq('id', target).maybeSingle();
  if (profErr || !prof) return json({ ok: false, message: 'Person not found' }, 404);
  if (prof.role === role) return json({ ok: true, message: 'No change' });

  if (role === 'client') {
    if (!UUID_RE.test(clientId)) return json({ ok: false, message: 'Pick the client they keep (client_id)' }, 400);
    const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'tsm_admin').neq('id', target);
    if (!count) return json({ ok: false, message: 'Cannot demote the last admin' }, 400);
  }

  const { error: upErr } = await admin.from('profiles').update({ role }).eq('id', target);
  if (upErr) return json({ ok: false, message: upErr.message }, 500);

  if (role === 'client') {
    const { data: have } = await admin.from('client_users').select('client_id').eq('user_id', target).eq('client_id', clientId).maybeSingle();
    if (!have) await admin.from('client_users').insert({ user_id: target, client_id: clientId });
  } else {
    // Admins see everything; old client links are dropped so the role is unambiguous.
    await admin.from('client_users').delete().eq('user_id', target);
  }

  const { error: logErr } = await admin.from('admin_actions').insert({
    actor_id: userData.user.id,
    actor_email: userData.user.email ?? null,
    action: role === 'tsm_admin' ? 'promote' : 'demote',
    target_email: prof.email ?? null,
    client_id: role === 'client' ? clientId : null,
  });
  if (logErr) console.warn('admin_actions insert skipped:', logErr.message);

  return json({ ok: true, message: role === 'tsm_admin' ? 'Now an admin' : 'Now a client' });
}

Deno.serve(async (req) => {
  try { return await handle(req); } catch (err) { console.error('set-role unexpected error', err); return json({ ok: false, message: 'Unexpected error' }, 500); }
});
