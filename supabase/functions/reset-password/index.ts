// reset-password: staff only. Sets a NEW random password for a person, or makes a recovery link, and returns it once.
// Existing passwords cannot be read back and are never stored or logged.
// Body: { user_id, mode?: 'password' | 'link', send?: boolean, portal_url? }  (mode default 'password')
// send: true also emails the new password (or link) to the person (Gmail SMTP, see _shared/mail.ts). If the email fails the
// password/link is still returned once so the admin can pass it on.
// Scope: a super admin may reset anyone except themselves; an admin only client logins whose clients are ALL assigned to them.
// Logs 'grant' with detail.kind = 'password_reset' to admin_actions (best effort, never the password or link).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';
import { sendCredentials, sendMail } from '../_shared/mail.ts';
import { storeCredential } from '../_shared/crypto.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PORTAL_URL = Deno.env.get('PORTAL_URL') ?? '';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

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

  let body: { user_id?: unknown; mode?: unknown; send?: unknown; portal_url?: unknown };
  try { body = await req.json(); } catch { return json({ ok: false, message: 'Body must be JSON' }, 400); }
  const target = typeof body.user_id === 'string' ? body.user_id.trim() : '';
  if (!UUID_RE.test(target)) return json({ ok: false, message: 'user_id must be a UUID' }, 400);
  if (target === userData.user.id) return json({ ok: false, message: 'Change your own password from Settings' }, 400);
  const mode = body.mode === 'link' ? 'link' : 'password';

  const { data: prof, error: profErr } = await admin.from('profiles').select('email,full_name,role').eq('id', target).maybeSingle();
  if (profErr || !prof) return json({ ok: false, message: 'Could not find that person' }, 404);
  if (callerRole === 'admin') {
    if (prof.role !== 'client') return json({ ok: false, message: 'Only a super admin can reset an admin' }, 403);
    const [{ data: theirs }, { data: mine }] = await Promise.all([
      admin.from('client_users').select('client_id').eq('user_id', target),
      admin.from('admin_clients').select('client_id').eq('admin_id', userData.user.id),
    ]);
    const mineSet = new Set((mine ?? []).map((r: { client_id: string }) => r.client_id));
    const ids = (theirs ?? []).map((r: { client_id: string }) => r.client_id);
    if (!ids.length || !ids.every((c: string) => mineSet.has(c))) return json({ ok: false, message: 'This person is not on your clients' }, 403);
  }

  let password: string | undefined;
  let link: string | undefined;
  if (mode === 'password') {
    password = generatePassword();
    const { error } = await admin.auth.admin.updateUserById(target, { password, email_confirm: true });
    if (error) return json({ ok: false, message: 'Could not set the new password' }, 500);
    await storeCredential(admin, target, password, userData.user.id); // migration 0016; best effort
  } else {
    const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email: prof.email, options: { redirectTo: PORTAL_URL || undefined } });
    if (error || !data?.properties?.action_link) return json({ ok: false, message: 'Could not make a reset link' }, 500);
    link = data.properties.action_link;
  }

  let emailed = false;
  let note: string | undefined;
  if (body.send === true) {
    let site = PORTAL_URL;
    if (!site && typeof body.portal_url === 'string') {
      try { const u = new URL(body.portal_url); if (u.protocol === 'https:' && u.hostname.endsWith('.workers.dev')) site = u.origin; } catch { /* ignore */ }
    }
    const failure = password
      ? (site ? await sendCredentials(prof.email, prof.full_name || prof.email, 'Your tsm. client portal', site, password) : 'portal link not configured')
      : await sendMail(prof.email, 'Reset your tsm. client portal password', `<p>Use this link to set a new password:</p><p><a href="${link}">${link}</a></p>`);
    emailed = !failure;
    if (failure) note = `email not sent: ${failure}`;
  }

  const { error: logErr } = await admin.from('admin_actions').insert({
    actor_id: userData.user.id,
    actor_email: userData.user.email ?? null,
    action: 'grant',
    target_email: prof.email,
    detail: { kind: 'password_reset', mode, emailed },
  });
  if (logErr) console.warn('admin_actions insert skipped:', logErr.message);

  return json({ ok: true, email: prof.email, password, link, email_sent: emailed, note, message: emailed ? `Emailed to ${prof.email}.` : mode === 'password' ? 'New password set. Shown once.' : 'Reset link made.' });
}

Deno.serve(async (req) => {
  try { return await handle(req); } catch (err) { console.error('reset-password unexpected error', err); return json({ ok: false, message: 'Unexpected error' }, 500); }
});
