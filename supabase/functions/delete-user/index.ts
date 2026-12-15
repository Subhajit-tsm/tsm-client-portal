// delete-user: staff only. A super admin may delete any client login; an admin only logins of clients assigned to them. Deletes a person's LOGIN so the email can be invited again.
// Body: { user_id }
// Removes: client_users links, the profiles row and the auth user. Never touches ad data, clients or groups.
// Refuses: yourself, and any admin or super admin (change their role first with set_user_role). This also protects the last admin.
// Logs 'revoke' to admin_actions (best effort). NOT DEPLOYED until reviewed.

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
  const callerRole = caller?.role;
  if (callerRole !== 'super_admin' && callerRole !== 'admin') return json({ ok: false, message: 'Admins only' }, 403);

  let body: { user_id?: unknown };
  try { body = await req.json(); } catch { return json({ ok: false, message: 'Body must be JSON' }, 400); }
  const target = typeof body.user_id === 'string' ? body.user_id.trim() : '';
  if (!UUID_RE.test(target)) return json({ ok: false, message: 'user_id must be a UUID' }, 400);
  if (target === userData.user.id) return json({ ok: false, message: 'You cannot delete your own login' }, 400);

  const { data: prof, error: profErr } = await admin.from('profiles').select('email,role').eq('id', target).maybeSingle();
  if (profErr) return json({ ok: false, message: 'Could not load the person' }, 500);
  if (prof?.role === 'admin' || prof?.role === 'super_admin') return json({ ok: false, message: 'Make this person a client first (Change role), then delete the login.' }, 400);
  if (callerRole === 'admin') {
    const [{ data: theirs }, { data: mine }] = await Promise.all([
      admin.from('client_users').select('client_id').eq('user_id', target),
      admin.from('admin_clients').select('client_id').eq('admin_id', userData.user.id),
    ]);
    const mineSet = new Set((mine ?? []).map((r: { client_id: string }) => r.client_id));
    const ids = (theirs ?? []).map((r: { client_id: string }) => r.client_id);
    if (!ids.length || !ids.every((c: string) => mineSet.has(c))) return json({ ok: false, message: 'This person is not on your clients' }, 403);
  }

  const { error: linkErr } = await admin.from('client_users').delete().eq('user_id', target);
  if (linkErr) return json({ ok: false, message: 'Could not remove access links' }, 500);
  const { error: profDelErr } = await admin.from('profiles').delete().eq('id', target);
  if (profDelErr) return json({ ok: false, message: 'Could not remove the profile row' }, 500);
  const { error: authErr } = await admin.auth.admin.deleteUser(target);
  if (authErr && !/not found/i.test(authErr.message)) return json({ ok: false, message: authErr.message }, 500);

  const { error: logErr } = await admin.from('admin_actions').insert({
    actor_id: userData.user.id,
    actor_email: userData.user.email ?? null,
    action: 'revoke',
    target_email: prof?.email ?? null,
    detail: { deleted_login: true },
  });
  if (logErr) console.warn('admin_actions insert skipped:', logErr.message);

  return json({ ok: true, message: 'Login deleted' });
}

Deno.serve(async (req) => {
  try { return await handle(req); } catch (err) { console.error('delete-user unexpected error', err); return json({ ok: false, message: 'Unexpected error' }, 500); }
});
