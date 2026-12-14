// invite-user: admin-only. Invites a person by email. role 'client' (default) links them to one client; role 'tsm_admin' needs no client.
// Body: { email, full_name, client_id?, role?, generate_password? }  (generate_password: create the login with a
// generated password, returned once in the response, instead of emailing an invite link)
// Writes: auth invite, profiles (upsert), client_users(user_id, client_id) for clients, admin_actions (best effort).
// Secrets: PORTAL_URL (redirect target after the invite link is used).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PORTAL_URL = Deno.env.get('PORTAL_URL') ?? '';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type InviteBody = {
  email?: unknown;
  full_name?: unknown;
  client_id?: unknown;
  role?: unknown;
  generate_password?: unknown; // true: create the login with a generated password (returned once) instead of emailing an invite link
};

// 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I). Uses the secure random source.
function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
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
  if (profile?.role !== 'tsm_admin') return json({ ok: false, message: 'Admins only' }, 403);

  // 3. Validate input.
  let body: InviteBody;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, message: 'Body must be JSON' }, 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const clientId = typeof body.client_id === 'string' ? body.client_id.trim() : '';
  const role = body.role === 'tsm_admin' ? 'tsm_admin' : 'client';

  if (!EMAIL_RE.test(email)) return json({ ok: false, message: 'Valid email required' }, 400);
  if (!fullName) return json({ ok: false, message: 'Full name required' }, 400);
  if (role === 'client' && !UUID_RE.test(clientId)) return json({ ok: false, message: 'client_id must be a UUID' }, 400);

  // 4. The client must exist.
  if (role === 'client') {
    const { data: client, error: clientErr } = await admin
      .from('clients')
      .select('id')
      .eq('id', clientId)
      .maybeSingle();
    if (clientErr) return json({ ok: false, message: 'Could not check client' }, 500);
    if (!client) return json({ ok: false, message: 'Unknown client_id' }, 400);
  }

  // 5. Send the invite. Fails if the email already has an account.
  // With generate_password the login is created straight away (email already confirmed) and the
  // password is returned once in this response. It is never stored by the portal; the admin passes it on.
  const password = body.generate_password === true ? generatePassword() : null;
  const { data: invited, error: inviteErr } = password
    ? await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } })
    : await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
        redirectTo: PORTAL_URL || undefined,
      });
  if (inviteErr || !invited?.user) {
    return json({ ok: false, message: inviteErr?.message ?? 'Invite failed' }, 409);
  }
  const userId = invited.user.id;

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

  // 7. Link the user to the client (clients only; admins see everything).
  if (role === 'client') {
    const { data: existing, error: existingErr } = await admin
      .from('client_users')
      .select('user_id')
      .eq('user_id', userId)
      .eq('client_id', clientId)
      .maybeSingle();
    if (existingErr) {
      return json({ ok: false, message: 'Invite sent but access check failed.', user_id: userId }, 500);
    }
    if (!existing) {
      const { error: linkErr } = await admin
        .from('client_users')
        .insert({ user_id: userId, client_id: clientId });
      if (linkErr) {
        return json(
          { ok: false, message: 'Invite sent but client link failed. Contact the admin to finish setup.', user_id: userId },
          500,
        );
      }
    }
  }

  // 8. Log the action. Best effort: a log failure must not undo the invite.
  const { error: logErr } = await admin.from('admin_actions').insert({
    actor_id: userData.user.id,
    actor_email: userData.user.email ?? null,
    action: 'invite',
    target_email: email,
    client_id: role === 'client' ? clientId : null,
    detail: { role, generated_password: password !== null },
  });
  if (logErr) console.warn('admin_actions insert skipped:', logErr.message);

  if (password) return json({ ok: true, message: `Login created for ${email}`, user_id: userId, email, password });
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
