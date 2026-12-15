// invite-user: staff only. Creates a login for a person. role 'client' (default) links them to one client; roles 'admin' and
// 'super_admin' need no client. A super admin may invite anyone; an admin may invite clients only for clients assigned to them
// (admin_clients). Inviting an admin respects app_settings.max_admins. Legacy role 'tsm_admin' is treated as 'admin'.
// Body: { email, full_name, client_id? | client_ids?, role?, generate_password?, portal_url? }
// Credentials flow (generate_password: true, or portal_url sent and generate_password not false): create the user
// with a generated password (must change it at first sign-in) and email the credentials through Resend. If the
// sender is not configured or the send fails, the login is still created and the password is returned once in
// the response so the admin can pass it on.
// Otherwise (older portal, or generate_password: false): Supabase emails an invite link, no password.
// A client invite may carry several client ids (client_ids): one login, one email, access to all of them.
// If the email already belongs to a CLIENT login, no new user is made: the listed clients are added to that login.
// Writes: auth user, profiles (upsert), client_users(user_id, client_id) for clients, admin_actions (best effort).
// Secrets: PORTAL_URL (sign-in link in the email, CORS origin), RESEND_API_KEY, EMAIL_FROM (for example "TSM <portal@yourdomain.com>").
// The password is never logged and never stored.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PORTAL_URL = Deno.env.get('PORTAL_URL') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const EMAIL_FROM = Deno.env.get('EMAIL_FROM') ?? '';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type InviteBody = {
  email?: unknown;
  full_name?: unknown;
  client_id?: unknown; // one client (older callers)
  client_ids?: unknown; // several clients for one person
  role?: unknown;
  generate_password?: unknown; // true = credentials flow; false = invite link; unset = credentials only if portal_url is sent
  portal_url?: unknown; // sign-in link for the email when PORTAL_URL is not set (https, *.workers.dev only)
};

// 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I). Uses the secure random source.
function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Sign-in link for the email: the PORTAL_URL secret, else the URL the portal sent if it is an https workers.dev site.
function portalLink(requested: unknown): string {
  if (PORTAL_URL) return PORTAL_URL;
  if (typeof requested !== 'string') return '';
  try {
    const u = new URL(requested);
    return u.protocol === 'https:' && u.hostname.endsWith('.workers.dev') ? u.origin : '';
  } catch {
    return '';
  }
}

// Sends the credentials email. Returns null on success, or a short reason on failure. Never logs the password.
async function sendCredentials(to: string, name: string, access: string, link: string, password: string): Promise<string | null> {
  if (!RESEND_API_KEY || !EMAIL_FROM) return 'sender not configured';
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1a1a1a">
<h2 style="margin:0 0 12px">Your tsm. client portal login</h2>
<p>Hi ${esc(name)}, your login is ready.</p>
<table style="border-collapse:collapse;margin:12px 0">
<tr><td style="padding:4px 12px 4px 0;color:#666">Sign in</td><td><a href="${esc(link)}">${esc(link)}</a></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#666">Email</td><td>${esc(to)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#666">Password</td><td><code style="font-size:15px">${esc(password)}</code></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#666">Access</td><td>${esc(access)}</td></tr>
</table>
<p>You will be asked to choose a new password the first time you sign in.</p>
<p style="color:#888;font-size:12px">Thinksurf Media</p></div>`;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject: 'Your tsm. client portal login', html }),
    });
    if (res.ok) return null;
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    console.warn('resend rejected', res.status, detail);
    return `sender returned ${res.status}${detail ? ': ' + detail : ''}`;
  } catch {
    return 'sender unreachable';
  }
}

// Finds an auth user by email (the admin API has no lookup by email). Pages through at most 5,000 users.
async function findAuthUser(admin: ReturnType<typeof createClient>, email: string) {
  for (let page = 1; page <= 5; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return null;
    const hit = data.users.find((u) => (u.email ?? '').toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 1000) return null;
  }
  return null;
}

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

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 2. Admin check against profiles.
  const { data: profile, error: profileErr } = await admin
    .from('profiles')
    .select('role')
    .eq('id', userData.user.id)
    .maybeSingle();
  if (profileErr) return json({ ok: false, message: 'Could not verify role' }, 500);
  const callerRole = profile?.role;
  if (callerRole !== 'super_admin' && callerRole !== 'admin') return json({ ok: false, message: 'Admins only' }, 403);

  // 3. Validate input.
  let body: InviteBody;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, message: 'Body must be JSON' }, 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const rawIds = [...(Array.isArray(body.client_ids) ? body.client_ids : []), body.client_id]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim());
  const clientIds = [...new Set(rawIds)];
  const role = body.role === 'super_admin' ? 'super_admin' : body.role === 'admin' || body.role === 'tsm_admin' ? 'admin' : 'client';
  if (role !== 'client' && callerRole !== 'super_admin') return json({ ok: false, message: 'Only a super admin can invite admins' }, 403);

  if (!EMAIL_RE.test(email)) return json({ ok: false, message: 'Valid email required' }, 400);
  if (!fullName) return json({ ok: false, message: 'Full name required' }, 400);
  if (role === 'client' && (!clientIds.length || !clientIds.every((c) => UUID_RE.test(c)))) return json({ ok: false, message: 'client_id must be a UUID' }, 400);
  if (clientIds.length > 50) return json({ ok: false, message: 'At most 50 clients per invite' }, 400);

  // 4. The client must exist, and an admin must have it assigned.
  if (role === 'client' && callerRole === 'admin') {
    const { data: mine } = await admin.from('admin_clients').select('client_id').eq('admin_id', userData.user.id).in('client_id', clientIds);
    if ((mine ?? []).length !== clientIds.length) return json({ ok: false, message: 'You can only invite people to clients assigned to you' }, 403);
  }
  if (role === 'admin') {
    const [{ data: set }, { count }] = await Promise.all([
      admin.from('app_settings').select('max_admins').maybeSingle(),
      admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin'),
    ]);
    if (set && (count ?? 0) >= set.max_admins) return json({ ok: false, message: `The admin limit (${set.max_admins}) is reached. Raise it first.` }, 409);
  }
  let clientName = '';
  if (role === 'client') {
    const { data: found, error: clientErr } = await admin.from('clients').select('id,name').in('id', clientIds);
    if (clientErr) return json({ ok: false, message: 'Could not check client' }, 500);
    if ((found ?? []).length !== clientIds.length) return json({ ok: false, message: 'Unknown client_id' }, 400);
    clientName = (found ?? []).map((c: { name: string | null }) => String(c.name ?? '')).join(', ');

    // The email already has a client login: add the listed clients to it instead of failing.
    const { data: existingProfile } = await admin.from('profiles').select('id,role').ilike('email', email).maybeSingle();
    if (existingProfile) {
      if (existingProfile.role !== 'client') {
        return json({ ok: false, code: 'email_is_staff', message: 'This email belongs to an admin. Change their role from People first.' }, 409);
      }
      const { data: have } = await admin.from('client_users').select('client_id').eq('user_id', existingProfile.id);
      const haveSet = new Set((have ?? []).map((r: { client_id: string }) => r.client_id));
      const toAdd = clientIds.filter((c) => !haveSet.has(c)).map((client_id) => ({ user_id: existingProfile.id, client_id }));
      if (toAdd.length) {
        const { error: addErr } = await admin.from('client_users').insert(toAdd);
        if (addErr) return json({ ok: false, message: 'Could not add the access' }, 500);
      }
      const { error: logErr } = await admin.from('admin_actions').insert({
        actor_id: userData.user.id, actor_email: userData.user.email ?? null, action: 'grant', target_email: email,
        client_id: clientIds[0], detail: { client_ids: clientIds, existing_login: true },
      });
      if (logErr) console.warn('admin_actions insert skipped:', logErr.message);
      return json({
        ok: true, existing: true, user_id: existingProfile.id,
        message: toAdd.length ? `${email} already had a login. Added ${toAdd.length} ${toAdd.length === 1 ? 'client' : 'clients'}.` : `${email} already has access to all of these clients.`,
      });
    }
  }

  // 5. Send the invite. Fails if the email already has an account.
  // With generate_password the login is created straight away (email already confirmed) and the
  // password is returned once in this response. It is never stored by the portal; the admin passes it on.
  // Credentials flow only when asked for (generate_password: true) or when the caller is the new portal, which sends
  // portal_url. The older live portal sends neither and has no "set your new password" screen, so it keeps the invite link.
  const useCredentials = body.generate_password === true || (body.generate_password !== false && typeof body.portal_url === 'string');
  const password = useCredentials ? generatePassword() : null;
  let { data: invited, error: inviteErr } = password
    ? await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } })
    : await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
        redirectTo: PORTAL_URL || undefined,
      });
  if (inviteErr || !invited?.user) {
    const exists = (inviteErr as { code?: string } | null)?.code === 'email_exists' || /already.*(registered|exists)/i.test(inviteErr?.message ?? '');
    if (!exists) return json({ ok: false, message: inviteErr?.message ?? 'Invite failed' }, 409);
    // The email has a sign-in. If it has no profile (a leftover from a failed invite), repair it instead of blocking.
    const orphan = await findAuthUser(admin, email);
    const { data: prof } = orphan ? await admin.from('profiles').select('id,role').eq('id', orphan.id).maybeSingle() : { data: null };
    if (!orphan || prof) {
      return json({
        ok: false,
        code: 'email_exists',
        message: prof && prof.role !== 'client'
          ? 'This email belongs to an admin. Change their role from People first.'
          : 'This email already has a login. Use Edit person to change access.',
      }, 409);
    }
    if (password) {
      const { error: pwErr } = await admin.auth.admin.updateUserById(orphan.id, { password, email_confirm: true });
      if (pwErr) return json({ ok: false, message: 'Could not repair this login' }, 500);
    }
    invited = { user: orphan } as typeof invited;
  }
  const userId = invited!.user.id;

  // 6. Profile. The auth trigger may already have created it; upsert is idempotent.
  const { error: profileUpsertErr } = await admin.from('profiles').upsert(
    { id: userId, email, full_name: fullName, role },
    { onConflict: 'id' },
  );
  if (profileUpsertErr) {
    return json(
      { ok: false, message: 'Invite sent but profile failed. Contact the admin to finish setup.', user_id: userId },
      500,
    );
  }

  // 7. Link the user to the client (clients only; staff are not linked).
  if (role === 'client') {
    const { data: have, error: haveErr } = await admin.from('client_users').select('client_id').eq('user_id', userId);
    if (haveErr) return json({ ok: false, message: 'Invite sent but access check failed.', user_id: userId }, 500);
    const haveSet = new Set((have ?? []).map((r: { client_id: string }) => r.client_id));
    const toAdd = clientIds.filter((c) => !haveSet.has(c)).map((client_id) => ({ user_id: userId, client_id }));
    if (toAdd.length) {
      const { error: linkErr } = await admin.from('client_users').insert(toAdd);
      if (linkErr) {
        return json({ ok: false, message: 'Invite sent but client link failed. Contact the admin to finish setup.', user_id: userId }, 500);
      }
    }
  }

  // 8. Log the action. Best effort: a log failure must not undo the invite.
  const { error: logErr } = await admin.from('admin_actions').insert({
    actor_id: userData.user.id,
    actor_email: userData.user.email ?? null,
    action: 'invite',
    target_email: email,
    client_id: role === 'client' ? clientIds[0] : null,
    detail: { role, client_ids: role === 'client' ? clientIds : [], generated_password: password !== null },
  });
  if (logErr) console.warn('admin_actions insert skipped:', logErr.message);

  if (password) {
    const access = role === 'super_admin' ? 'TSM super admin (sees every client)' : role === 'admin' ? 'TSM admin (sees the clients assigned to you)' : `Client of ${clientName}`;
    const link = portalLink(body.portal_url);
    const failure = link ? await sendCredentials(email, fullName, access, link, password) : 'portal link not configured';
    if (!failure) return json({ ok: true, message: `Login created and emailed to ${email}`, user_id: userId, email_sent: true });
    // Not emailed: hand the password back once so the admin can pass it on.
    return json({ ok: true, message: `Login created for ${email}`, user_id: userId, email, password, email_sent: false, note: `email not sent: ${failure}` });
  }
  return json({ ok: true, message: `Invite sent to ${email}`, user_id: userId });
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (err) {
    console.error('invite-user unexpected error', err);
    return json({ ok: false, message: 'Unexpected error' }, 500);
  }
});
