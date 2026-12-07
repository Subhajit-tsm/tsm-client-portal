// Shared CORS + JSON helpers for edge functions.
// Set PORTAL_URL (for example https://portal.example.com, no trailing slash) as a function secret.
// Falls back to '*' only when PORTAL_URL is unset (local dev). Auth is a bearer JWT, not cookies.

const allowedOrigin = Deno.env.get('PORTAL_URL') ?? '*';

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': allowedOrigin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
