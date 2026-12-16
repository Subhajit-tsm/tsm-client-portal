// clear-password: a signed-in person deletes the stored FIRST password of their OWN login (call it after they change their password).
// Never accepts a user id: it only ever clears the caller's own row. Table initial_credentials (migration 0016). Best effort for the portal.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

Deno.serve(async (req) => {
  try {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, message: 'Sign in required' }, 401);
    const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await userClient.auth.getUser();
    if (error || !data.user) return json({ ok: false, message: 'Sign in required' }, 401);
    const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    await admin.from('initial_credentials').delete().eq('user_id', data.user.id);
    return json({ ok: true });
  } catch (err) {
    console.error('clear-password unexpected error', err);
    return json({ ok: false, message: 'Unexpected error' }, 500);
  }
});
