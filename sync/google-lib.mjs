// Google Ads API over REST, read only. Access belongs to the Google Cloud project that owns the service account
// (Google ended developer tokens in September 2026), so the key is the only secret.
import { createSign } from 'node:crypto';

export const BASE = 'https://googleads.googleapis.com/v26';
const TOKEN_URL = 'https://oauth2.googleapis.com/token'; // fixed on purpose: never taken from the key file

export function signedJwt(key, now = Math.floor(Date.now() / 1000)) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: key.client_email, scope: 'https://www.googleapis.com/auth/adwords', aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url')}`;
}

export function parseKey(text) {
  let key;
  try { key = JSON.parse(text); } catch { throw new Error('GOOGLE_ADS_SA_KEY is not valid JSON'); } // never echo the parser's message: it quotes the key
  if (key.type !== 'service_account' || !key.client_email || !key.private_key) throw new Error('GOOGLE_ADS_SA_KEY is not a service account key');
  return key;
}

export async function accessToken(key) {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt(key) }) });
  const body = await res.json().catch(() => ({}));
  if (!body.access_token) throw new Error(`Google sign-in refused: ${body.error ?? res.status}`);
  return body.access_token;
}

// Only Google's error codes. The logs are public, and the messages can name accounts and projects.
export function errorCodes(body, httpStatus) {
  const e = (Array.isArray(body) ? body[0] : body)?.error;
  const inner = (e?.details ?? []).flatMap((d) => [
    ...(d.errors ?? []).flatMap((x) => Object.entries(x.errorCode ?? {}).map(([k, v]) => `${k}.${v}`)),
    ...(d.reason ? [d.reason] : []),
  ]);
  return [...new Set([`HTTP ${httpStatus}`, ...(e?.status ? [e.status] : []), ...inner])].join(' ');
}

export function client(token) {
  async function request(path, { login, body } = {}) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${BASE}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(login ? { 'login-customer-id': login } : {}) },
        body: body && JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) return json;
      if (attempt >= 2 || ![500, 503].includes(res.status)) throw new Error(errorCodes(json, res.status));
      await new Promise((r) => setTimeout(r, 2 ** attempt * 5_000));
    }
  }
  return {
    // Accounts the service account was added to directly: normally just the manager account.
    direct: async () => ((await request('customers:listAccessibleCustomers')).resourceNames ?? []).map((n) => n.split('/')[1]),
    query: async (customer, login, query) =>
      (await request(`customers/${customer}/googleAds:searchStream`, { login, body: { query } })).flatMap((b) => b.results ?? []),
    fields: async (names) => ((await request('googleAdsFields:search', { body: {
      query: `SELECT name, selectable WHERE name IN (${names.map((n) => `'${n}'`).join(', ')})` } })).results ?? []).map((f) => f.name),
  };
}

// Every advertising account below the ones we can open. login = the account to go through to reach it.
export async function listAccounts(api, onError = () => {}) {
  const found = new Map();
  for (const login of await api.direct()) {
    try {
      const rows = await api.query(login, login, `SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code,
        customer_client.time_zone, customer_client.status, customer_client.manager FROM customer_client`);
      for (const { customerClient: c } of rows) if (!c.manager && !found.has(c.id)) found.set(c.id, {
        id: c.id, login, name: c.descriptiveName ?? null, currency: c.currencyCode, timezone: c.timeZone, status: c.status });
    } catch (e) { onError(login, e); }
  }
  return [...found.values()];
}

const between = (s, e) => `WHERE segments.date BETWEEN '${s}' AND '${e}'`;
export const QUERIES = {
  total: (s, e) => `SELECT segments.date, metrics.cost_micros, metrics.impressions, metrics.conversions FROM customer ${between(s, e)}`,
  daily: (s, e) => `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, segments.date,
    metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value FROM campaign ${between(s, e)}`,
  views: (s, e) => `SELECT campaign.id, segments.date, metrics.video_trueview_views FROM campaign ${between(s, e)}`,
  conversions: (s, e) => `SELECT campaign.id, segments.date, segments.conversion_action, segments.conversion_action_name,
    segments.conversion_action_category, metrics.conversions, metrics.conversions_value FROM campaign ${between(s, e)}`,
  // Google gives unique people per campaign only, never for a whole account, and people cannot be added up: the portal shows no reach.
  reachByCampaign: (s, e) => `SELECT campaign.id, campaign.advertising_channel_type, metrics.unique_users FROM campaign ${between(s, e)}`,
};

// Sum of one metric. Google sends whole numbers as text and leaves out zeros.
export const sum = (rows, metric) => rows.reduce((t, r) => t + Number(r.metrics?.[metric] ?? 0), 0);

// Google rows -> the rows google_write_window() takes. Money comes in millionths.
const value = (r, k) => Number(r.metrics?.[k] ?? 0);
export function toDaily(daily, views) {
  const at = (r) => `${r.segments.date}|${r.campaign.id}`, seen = new Map(views.map((r) => [at(r), value(r, 'videoTrueviewViews')]));
  return daily.map((r) => ({
    date: r.segments.date, campaign_id: r.campaign.id, campaign_name: r.campaign.name ?? null, campaign_status: r.campaign.status ?? null,
    channel_type: r.campaign.advertisingChannelType ?? null, spend: value(r, 'costMicros') / 1e6, impressions: value(r, 'impressions'),
    clicks: value(r, 'clicks'), conversions: value(r, 'conversions'), conversions_value: value(r, 'conversionsValue'), video_views: seen.get(at(r)) ?? 0 }));
}
export const toConversions = (rows) => rows.filter((r) => value(r, 'conversions') || value(r, 'conversionsValue')).map((r) => ({
  date: r.segments.date, campaign_id: r.campaign.id, action_id: r.segments.conversionAction.split('/').pop(), action_name: r.segments.conversionActionName ?? null,
  category: r.segments.conversionActionCategory ?? null, conversions: value(r, 'conversions'), conversions_value: value(r, 'conversionsValue') }));
