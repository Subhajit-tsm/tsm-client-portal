// The separate test server (vite --mode preview) reads the live database, so it must never change it. Every request the
// portal makes goes through this check: reads and signing in pass, everything else stops here with a clear message.
const READ_RPC = new Set(['portal_daily_summary', 'portal_sync_status', 'account_funds', 'api_organic_totals', 'api_organic_post_counts', 'api_organic_saved_days', 'can_manage_groups'])
const SIGN_IN = new Set(['token', 'logout', 'user', 'settings'])

export function isReadOnlyRequest(url: string, method = 'GET'): boolean {
  const m = method.toUpperCase()
  const [, api = '', name = ''] = /\/(rest|auth|functions|storage|graphql)\/v1\/(.*)$/.exec(url.split(/[?#]/)[0]) ?? []
  if (api === 'functions') return false // every Edge Function here creates, changes or emails something
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return true
  if (api === 'rest') return m === 'POST' && name.startsWith('rpc/') && READ_RPC.has(name.slice(4))
  if (api === 'auth') return m === 'POST' && SIGN_IN.has(name)
  return false
}

export const READ_ONLY_MESSAGE = 'This is the test server. It only reads, so nothing was changed.'

export function readOnlyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  if (isReadOnlyRequest(url, method)) return fetch(input, init)
  return Promise.resolve(new Response(JSON.stringify({ ok: false, message: READ_ONLY_MESSAGE, msg: READ_ONLY_MESSAGE, code: 'read_only' }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
}
