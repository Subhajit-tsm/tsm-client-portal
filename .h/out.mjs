// .h/src/supabase.ts
var T = {
  clients: [
    { id: "c1", name: "Overbooked Academy", meta_ad_account_id: "1677730166706809", currency: "INR", portal_enabled: true, group_id: "g1" },
    { id: "c2", name: "Think Surf Media (Ads)", meta_ad_account_id: "276529237823791", currency: "INR", portal_enabled: true, group_id: null },
    { id: "c3", name: "Sales On Steroid", meta_ad_account_id: "1469358041611751", currency: "INR", portal_enabled: true, group_id: "g1" }
  ],
  client_groups: [{ id: "g1", name: "Test group" }],
  v_latest_account: [],
  sync_runs: [],
  meta_daily_insights: []
};
function q(t) {
  const b = { then: (res) => res({ data: T[t] ?? [], error: null }) };
  for (const m of ["select", "eq", "not", "order", "limit", "range", "gte", "lte", "in", "is"]) b[m] = () => b;
  b.maybeSingle = () => Promise.resolve({ data: (T[t] ?? [])[0] ?? null, error: null });
  return b;
}
var supabase = { from: q };
var supabaseConfigured = true;

// .h/src/demo.ts
var ADMIN_ID = "demo-admin";
var CLIENT_A_ID = "demo-client-a";
var A1 = "act_900000001";
var A2 = "act_900000002";
var B1 = "act_900000003";
var C1 = "act_900000004";
var D1 = "act_900000005";
var ALL_ACCOUNT_IDS = [A1, A2, B1, C1, D1];
var SYNC_OK_AT = "2026-12-03T06:30:00.000Z";
var ACCOUNTS = [
  {
    id: A1,
    name: "DEMO Account A1",
    client_id: "demo-client-a",
    client_name: "Demo Client A",
    industry: "Demo \xB7 Real estate",
    result_type: "leads",
    currency: "INR",
    status: "active",
    balance: 12500,
    last_sync_at: SYNC_OK_AT,
    last_sync_ok: true
  },
  {
    id: A2,
    name: "DEMO Account A2",
    client_id: "demo-client-a",
    client_name: "Demo Client A",
    industry: "Demo \xB7 Real estate",
    result_type: "messages",
    currency: "INR",
    status: "active",
    balance: null,
    last_sync_at: SYNC_OK_AT,
    last_sync_ok: true
  },
  {
    id: B1,
    name: "DEMO Account B1",
    client_id: "demo-client-b",
    client_name: "Demo Client B",
    industry: "Demo \xB7 Education",
    result_type: "calls",
    currency: "INR",
    status: "active",
    balance: 3200,
    last_sync_at: SYNC_OK_AT,
    last_sync_ok: true
  },
  {
    id: C1,
    name: "DEMO Account C1",
    client_id: "demo-client-c",
    client_name: "Demo Client C",
    industry: "Demo \xB7 Healthcare",
    result_type: "leads",
    currency: "INR",
    status: "active",
    balance: 800,
    last_sync_at: SYNC_OK_AT,
    last_sync_ok: true
  },
  {
    id: D1,
    name: "DEMO Account D1",
    client_id: "demo-client-d",
    client_name: "Demo Client D",
    industry: "Demo \xB7 Retail",
    result_type: "messages",
    currency: "INR",
    status: "paused",
    balance: null,
    last_sync_at: "2026-11-28T18:30:00.000Z",
    last_sync_ok: false
  }
];
var PROFILE = {
  [A1]: { campaigns: 4, baseSpend: 900, costPerResult: 420, cpm: 110, ctr: 0.018 },
  [A2]: { campaigns: 3, baseSpend: 600, costPerResult: 95, cpm: 90, ctr: 0.012 },
  [B1]: { campaigns: 5, baseSpend: 700, costPerResult: 650, cpm: 130, ctr: 0.011 },
  [C1]: { campaigns: 3, baseSpend: 1200, costPerResult: 380, cpm: 150, ctr: 0.021 },
  [D1]: { campaigns: 4, baseSpend: 400, costPerResult: 140, cpm: 100, ctr: 9e-3 }
};
var PEOPLE = [
  {
    user_id: ADMIN_ID,
    email: "demo.admin@example.com",
    full_name: "Demo Admin",
    role: "tsm_admin",
    client_id: null,
    account_ids: []
  },
  {
    user_id: CLIENT_A_ID,
    email: "demo.client.a@example.com",
    full_name: "Demo Contact A",
    role: "client",
    client_id: "demo-client-a",
    account_ids: [A1, A2]
  },
  {
    user_id: "demo-client-b",
    email: "demo.client.b@example.com",
    full_name: "Demo Contact B",
    role: "client",
    client_id: "demo-client-b",
    account_ids: [B1]
  },
  {
    user_id: "demo-client-c",
    email: "demo.client.c@example.com",
    full_name: "Demo Contact C",
    role: "client",
    client_id: "demo-client-c",
    account_ids: [C1]
  }
];
var GRANTS = {
  [CLIENT_A_ID]: [A1, A2],
  "demo-client-b": [B1],
  "demo-client-c": [C1]
};
function demoAsClient() {
  try {
    return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("as") === "client";
  } catch {
    return false;
  }
}
function currentPerson() {
  return demoAsClient() ? PEOPLE[1] : PEOPLE[0];
}
function isAdminView() {
  return currentPerson().role === "tsm_admin";
}
function visibleAccountIds() {
  if (isAdminView()) return ALL_ACCOUNT_IDS;
  return GRANTS[currentPerson().user_id] ?? [];
}
function listAccounts() {
  const visible = new Set(visibleAccountIds());
  return ACCOUNTS.filter((a2) => visible.has(a2.id)).map((a2) => ({ ...a2 }));
}

// .h/src/data.ts
var SNAPSHOT_PRESET = "last_28d";
var CLIENT_INDEX_TTL_MS = 6e4;
function isDemo() {
  if (!supabaseConfigured) return true;
  try {
    return new URLSearchParams(window.location.search).get("demo") === "1";
  } catch {
    return false;
  }
}
function db() {
  if (!supabase) {
    throw new Error("Supabase is not configured (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are missing).");
  }
  return supabase;
}
function fail(context, err) {
  throw new Error(`${context}: ${err.message}`);
}
function optNum(v) {
  if (v === null || v === void 0 || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function accountIdFor(c) {
  return (c.meta_ad_account_id || "").trim() || c.id;
}
function runOk(status) {
  if (!status) return null;
  const s = status.toLowerCase();
  if (s === "ok" || s === "success" || s === "complete" || s === "partial") return true;
  if (s === "running") return null;
  return false;
}
var GROUP_PREFIX = "group:";
var GROUP_FALLBACK = [
  { name: "Overbooked Academy + ThinkSurf Media", meta: ["1677730166706809", "276529237823791"] }
];
var groupMembers = /* @__PURE__ */ new Map();
var groupNames = /* @__PURE__ */ new Map();
var knownGroups = /* @__PURE__ */ new Map();
async function dbGroups() {
  const byClient = /* @__PURE__ */ new Map();
  const names = /* @__PURE__ */ new Map();
  try {
    const [g, c] = await Promise.all([
      db().from("client_groups").select("id,name"),
      db().from("clients").select("id,group_id").not("group_id", "is", null)
    ]);
    if (g.error || c.error) return { byClient, names };
    for (const r of g.data ?? []) names.set(r.id, r.name);
    for (const r of c.data ?? []) if (names.has(r.group_id)) byClient.set(r.id, r.group_id);
  } catch {
  }
  return { byClient, names };
}
var indexCache = null;
async function clientIndex(force = false) {
  if (!force && indexCache && Date.now() - indexCache.at < CLIENT_INDEX_TTL_MS) return indexCache.idx;
  const { data, error } = await db().from("clients").select("id,name,meta_ad_account_id,currency").eq("portal_enabled", true).order("name", { ascending: true });
  if (error) fail("Could not load clients", error);
  const clients = data ?? [];
  const byId = new Map(clients.map((c) => [c.id, c]));
  const accountToClient = /* @__PURE__ */ new Map();
  for (const c of clients) accountToClient.set(accountIdFor(c), c.id);
  const idx = { clients, byId, accountToClient };
  indexCache = { at: Date.now(), idx };
  return idx;
}
var NO_ACCOUNT = "__none__";
async function accountOf(cid) {
  const acct = ((await clientIndex()).byId.get(cid)?.meta_ad_account_id || "").trim();
  return acct || NO_ACCOUNT;
}
var DAILY_PAGE = 1e3;
var DAILY_RECHECK_MS = 5 * 6e4;
function resultTypeOf(action) {
  const a2 = action.toLowerCase();
  if (a2.includes("lead") || a2.includes("registration")) return "leads";
  if (a2.includes("messaging")) return "messages";
  if (a2.includes("call")) return "calls";
  return "results";
}
var RESULT_TYPE_WINDOW_DAYS = 28;
async function clientResultType(cid) {
  const sb = db();
  const acct = await accountOf(cid);
  const { data: last, error: lastErr } = await sb.from("meta_daily_insights").select("date").eq("client_id", cid).eq("meta_ad_account_id", acct).not("result_action", "is", null).order("date", { ascending: false }).limit(1);
  if (lastErr) fail("Could not read result types", lastErr);
  const lastDate = (last ?? [])[0]?.date;
  if (!lastDate) return "results";
  const from = new Date(Date.parse(`${lastDate}T00:00:00Z`) - (RESULT_TYPE_WINDOW_DAYS - 1) * 864e5).toISOString().slice(0, 10);
  const { data, error } = await sb.from("meta_daily_insights").select("result_action").eq("client_id", cid).eq("meta_ad_account_id", acct).not("result_action", "is", null).gte("date", from).lte("date", lastDate).limit(DAILY_PAGE);
  if (error) fail("Could not read result types", error);
  const kinds = new Set(
    (data ?? []).map((r) => resultTypeOf(r.result_action)).filter((k) => k !== "results")
  );
  return kinds.size === 1 ? [...kinds][0] : "results";
}
async function listAccounts2() {
  if (isDemo()) return listAccounts();
  const sb = db();
  const idx = await clientIndex(true);
  const typeByClient = new Map(
    await Promise.all(idx.clients.map(async (c) => [c.id, await clientResultType(c.id)]))
  );
  const { data, error } = await sb.from("v_latest_account").select("*").limit(5e3);
  if (error) fail("Could not load ad accounts", error);
  const snapByClient = /* @__PURE__ */ new Map();
  for (const r of data ?? []) {
    const cur = snapByClient.get(r.client_id);
    if (!cur || r.date_preset === SNAPSHOT_PRESET && cur.date_preset !== SNAPSHOT_PRESET) {
      snapByClient.set(r.client_id, r);
    }
  }
  const latestRun = await latestRunByClient();
  const dbg = await dbGroups();
  const groupOf = new Map(dbg.byClient);
  const gnames = new Map(dbg.names);
  const dbNames = new Set([...dbg.names.values()].map((n) => n.trim().toLowerCase()));
  GROUP_FALLBACK.forEach((g, i) => {
    if (dbNames.has(g.name.trim().toLowerCase())) return;
    const gid = `fallback-${i}`;
    gnames.set(gid, g.name);
    for (const c of idx.clients) if (!groupOf.has(c.id) && g.meta.includes((c.meta_ad_account_id || "").trim())) groupOf.set(c.id, gid);
  });
  knownGroups = gnames;
  const list = idx.clients.map((c) => {
    const snap = snapByClient.get(c.id);
    const run = latestRun.get(c.id);
    return {
      id: accountIdFor(c),
      name: c.name,
      client_id: c.id,
      client_name: c.name,
      industry: null,
      result_type: typeByClient.get(c.id) ?? "results",
      currency: snap?.currency || c.currency || "INR",
      status: "active",
      balance: optNum(snap?.available_funds),
      last_sync_at: snap?.synced_at ?? null,
      last_sync_ok: runOk(run?.status),
      group_id: groupOf.get(c.id) ?? null
    };
  }).sort((a2, b) => a2.name.localeCompare(b.name));
  groupMembers.clear();
  groupNames.clear();
  for (const a2 of list) {
    if (!a2.group_id) continue;
    groupMembers.set(a2.group_id, [...groupMembers.get(a2.group_id) ?? [], a2.id]);
    groupNames.set(a2.group_id, gnames.get(a2.group_id) ?? "Group");
  }
  return list;
}
function listGroupAccounts(accounts) {
  const out = [];
  for (const [gid, ids] of groupMembers) {
    const members = ids.map((id) => accounts.find((a2) => a2.id === id)).filter((a2) => !!a2);
    if (members.length < 2) continue;
    const kinds = new Set(members.map((m) => m.result_type));
    const syncs = members.map((m) => m.last_sync_at).filter((x) => !!x).sort();
    out.push({
      id: GROUP_PREFIX + gid,
      name: "All accounts",
      client_id: members[0].client_id,
      client_name: groupNames.get(gid) ?? "Group",
      industry: null,
      result_type: kinds.size === 1 ? members[0].result_type : "results",
      currency: members.every((m) => m.currency === members[0].currency) ? members[0].currency : "INR",
      status: "active",
      balance: null,
      last_sync_at: syncs[0] ?? null,
      last_sync_ok: members.every((m) => m.last_sync_ok === true) ? true : members.some((m) => m.last_sync_ok === false) ? false : null,
      group_id: gid,
      is_group: true
    });
  }
  return out;
}
var RUN_PAGE = 1e3;
async function latestRunByClient() {
  const out = /* @__PURE__ */ new Map();
  for (let offset = 0; ; ) {
    const { data, error } = await db().from("sync_runs").select("id,client_id,synced_at,date_start,date_stop,date_preset,status,flags,notes").order("synced_at", { ascending: false }).order("id", { ascending: true }).range(offset, offset + RUN_PAGE - 1);
    if (error) fail("Could not load sync runs", error);
    const rows = data ?? [];
    if (rows.length === 0) break;
    offset += rows.length;
    for (const r of rows) {
      if ((r.status ?? "").toLowerCase() === "running") continue;
      if (r.client_id && !out.has(r.client_id)) out.set(r.client_id, r);
    }
  }
  return out;
}

// .h/run.ts
var a = await listAccounts2();
console.log(a.map((x) => [x.name, x.client_id, x.group_id]));
console.log(listGroupAccounts(a).map((g) => [g.id, g.client_name]));
