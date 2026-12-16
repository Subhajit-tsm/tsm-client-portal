// Encrypted storage of generated login passwords (table initial_credentials, migration 0016).
// AES-GCM, key from the function secret CRED_ENC_KEY (base64 of 32 random bytes). Without the key or the table, nothing is stored.
// The password is never logged. Stored value: base64(12-byte iv + ciphertext), bound to the user id.

const KEY_B64 = Deno.env.get('CRED_ENC_KEY') ?? '';

async function getKey(): Promise<CryptoKey | null> {
  try {
    const raw = Uint8Array.from(atob(KEY_B64.trim()), (c) => c.charCodeAt(0));
    if (raw.length !== 32) return null;
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  } catch {
    return null;
  }
}

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

// Best effort: a failure (no key, no table) never blocks the login from being created.
// deno-lint-ignore no-explicit-any
export async function storeCredential(admin: any, userId: string, password: string, by: string | null): Promise<void> {
  try {
    const key = await getKey();
    if (!key) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(userId) }, key, new TextEncoder().encode(password)));
    const out = new Uint8Array(iv.length + ct.length);
    out.set(iv);
    out.set(ct, iv.length);
    const { error } = await admin.from('initial_credentials').upsert({ user_id: userId, ciphertext: b64(out), created_by: by, created_at: new Date().toISOString(), last_viewed_at: null, viewed_count: 0 }, { onConflict: 'user_id' });
    if (error) console.warn('credential not stored:', error.code ?? 'error');
  } catch {
    console.warn('credential not stored');
  }
}

// Returns { password, created_at }, null when nothing is stored, or 'no_key' when CRED_ENC_KEY is not set.
// deno-lint-ignore no-explicit-any
export async function readCredential(admin: any, userId: string): Promise<{ password: string; created_at: string } | null | 'no_key'> {
  const key = await getKey();
  if (!key) return 'no_key';
  const { data, error } = await admin.from('initial_credentials').select('ciphertext,created_at').eq('user_id', userId).maybeSingle();
  if (error || !data) return null;
  try {
    const raw = Uint8Array.from(atob(data.ciphertext), (c) => c.charCodeAt(0));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: new TextEncoder().encode(userId) }, key, raw.slice(12));
    return { password: new TextDecoder().decode(pt), created_at: data.created_at };
  } catch {
    return null;
  }
}
