import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readOnlyFetch } from './read-only'

// Vite exposes VITE_* variables on import.meta.env. Typed loosely so this file
// compiles without a vite-env.d.ts.
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}

const url = (env.VITE_SUPABASE_URL ?? '').trim()
const anonKey = (env.VITE_SUPABASE_ANON_KEY ?? '').trim()

// Only the public anon key may reach the browser. A service_role key bypasses RLS,
// so refuse to start if one was pasted into the frontend env.
function isServiceRoleKey(key: string): boolean {
  const parts = key.split('.')
  if (parts.length !== 3) return false
  try {
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const json = atob(payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), '='))
    return (JSON.parse(json) as { role?: unknown }).role === 'service_role'
  } catch {
    return false
  }
}

if (anonKey && isServiceRoleKey(anonKey)) {
  throw new Error('VITE_SUPABASE_ANON_KEY is a service_role key. Refusing to run: it must never reach the browser.')
}

export const supabaseConfigured = url !== '' && anonKey !== ''

// Staging must never silently show demo data. A build without the Supabase settings stops here.
if (env.MODE === 'staging' && !supabaseConfigured) {
  throw new Error('Staging build is missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY (.env.staging). Not deploying demo data.')
}

// The separate test server: live data to look at, no way to change it (npm run deploy:preview).
export const readOnlySite = env.MODE === 'preview'
if (readOnlySite && !supabaseConfigured) throw new Error('Preview build is missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY.')
// Google sign-in is off in Supabase. Showing its button would lead to an error page.
export const googleSignIn = env.VITE_GOOGLE_SIGNIN === 'true'
// Read before createClient, which removes it from the address: this visit came from a "set a new password" link.
export const fromResetLink = typeof location !== 'undefined' && /[#&?]type=recovery(&|$)/.test(location.hash + location.search)

// An old or used link comes back with an error in the address instead of a sign-in.
export const linkExpired = typeof location !== 'undefined' && /[#&?]error_code=otp_expired|[#&?]error=access_denied/.test(location.hash + location.search)

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      ...(readOnlySite ? { global: { fetch: readOnlyFetch } } : {}),
    })
  : null
