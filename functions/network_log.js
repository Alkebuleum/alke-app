// The Alke Network activity log (Firestore `network_log`): the entry rules,
// shared by tools/network-log.mjs, and the private HTTP endpoint
// (alkeNetworkLog) that AI agents reach with their own key.
//
// Keys: alke_config/network_log/agents/{sha256(key)} {name, scopes[read|write],
// publicOnly, revoked, writesDay, writes}. The key itself is shown once, when
// it's made (tools/network-log.mjs keys create), and never stored.
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";

export const AREAS = ["network", "dev", "team", "foundation", "community"];
export const STATUSES = ["live", "in_development", "planned", "done"];
export const MAX_WRITES_PER_DAY = 30; // per key
export const MAX_TEAM_WRITES_PER_DAY = 300; // a "team" key writes for many people (it caps each one itself)
export const SCOPES = ["read", "write", "team"];
const DAY = 86400000;

/** ISO week, e.g. "2026-W50". */
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d - Date.UTC(year, 0, 1)) / DAY + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** What's wrong with an entry (empty = fine). */
export function problems(e) {
  const out = [];
  if (!AREAS.includes(e.area)) out.push(`area must be one of ${AREAS.join(", ")}`);
  if (!STATUSES.includes(e.status)) out.push(`status must be one of ${STATUSES.join(", ")}`);
  if (!e.project || !/^[a-z0-9][a-z0-9._-]{1,40}$/.test(e.project)) out.push("project: a short lowercase name, e.g. nuru, alke-app, jollofswap");
  if (!e.title || e.title.length > 120) out.push("title: required, at most 120 characters");
  if (!e.summary || e.summary.length > 600) out.push("summary: required, at most 600 characters");
  const text = `${e.title} ${e.summary}`;
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) out.push("no email addresses");
  if (/0x[0-9a-f]{40,}/i.test(text) || /\b[0-9a-f]{64}\b/i.test(text)) out.push("no addresses, hashes or keys (put a link in link instead)");
  // Coin amounts: fine in team-only entries (treasury, cash on hand), never in public ones. A number, then a coin as a whole word ("500 ALKE", "2k MAH", "100 USDC"); not "2026 Alke Network".
  const coin = text.match(/\d[\d,.]*\s*(k|m)?\s*(c?ALKE(?!\s+Network)|MAH|USDC|USDT)\b/i);
  if (coin && e.public === true) out.push(`no coin amounts in public entries ("${coin[0].trim()}"): keep it team only, or leave the figure out`);
  // Money amounts ("$450.00", "1,200 cedis"): fine in team-only entries (budgets, cash on hand), never in public ones.
  const money = text.match(/[$€£₦₵]\s?\d[\d,.]*|\d[\d,.]*\s*(k|m)?\s*(USD|EUR|GBP|GHS|NGN|KES|ZAR|XOF|CAD|dollars?|euros?|pounds?|cedis?|naira|shillings?|rand)\b/i);
  if (money && e.public === true) out.push(`no money amounts in public entries ("${money[0].trim()}"): keep it team only, or leave the figure out`);
  const market = text.match(/\b(price|pump|moon|profits?|ROI|returns? on|invest(ment|ors?)?|listing|listed on)\b/i);
  if (market) out.push(`no price / market / investment words (brand voice: "${market[0]}")`);
  if (e.link && !/^https:\/\//.test(e.link)) out.push("link must be https://");
  if (e.kind != null && !/^[a-z][a-z-]{1,30}$/.test(e.kind)) out.push("kind: a short lowercase label, e.g. ambassadors");
  return out;
}

/** An entry from loose input ([by]: who logs it). */
export function entryOf(input = {}, by) {
  return {
    area: String(input.area || ""),
    project: String(input.project || "").toLowerCase(),
    status: String(input.status || ""),
    title: String(input.title || "").trim(),
    summary: String(input.summary || "").trim(),
    public: input.public === true,
    ...(input.link ? { link: String(input.link) } : {}),
    ...(input.kind ? { kind: String(input.kind) } : {}),
    by: String(by || input.by || `ai:${String(input.project || "unknown").toLowerCase()}`),
  };
}

/** The id of a log entry already there for [entry] around [at] (3 days), or null. */
export async function duplicateOf(db, entry, at) {
  // One equality filter, the date checked here: no composite index needed.
  const recent = await db.collection("network_log").where("project", "==", entry.project).get();
  const same = recent.docs.find(
    (d) => String(d.get("title")).toLowerCase() === entry.title.toLowerCase() && Math.abs(d.get("at").toMillis() - at.getTime()) < 3 * DAY,
  );
  return same ? same.id : null;
}

/** Saves [entry] at [at]; returns {id, week}. */
export async function addEntry(db, entry, at) {
  const week = isoWeek(at);
  const ref = await db.collection("network_log").add({
    ...entry,
    at: Timestamp.fromDate(at),
    week,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id, week };
}

/** Entries of the last [days], newest first (filters applied here). */
export async function listEntries(db, { days = 7, area, project, publicOnly = false } = {}) {
  const since = Timestamp.fromMillis(Date.now() - days * DAY);
  const snap = await db.collection("network_log").where("at", ">=", since).orderBy("at", "desc").get();
  return snap.docs
    .map((d) => {
      const v = d.data();
      return {
        id: d.id,
        at: v.at.toDate().toISOString(),
        week: v.week,
        area: v.area,
        project: v.project,
        status: v.status,
        title: v.title,
        summary: v.summary,
        public: !!v.public,
        ...(v.link ? { link: v.link } : {}),
        by: v.by,
        ...(v.byName ? { byName: v.byName } : {}),
        ...(v.kind ? { kind: v.kind } : {}),
      };
    })
    .filter((e) => (!area || e.area === area) && (!project || e.project === project) && (!publicOnly || e.public));
}

/* ── Agent keys ──────────────────────────────────────────────────────── */

export const hashKey = (key) => createHash("sha256").update(String(key)).digest("hex");
export const agentsCol = (db) => db.collection("alke_config").doc("network_log").collection("agents");

/** Makes a key for agent [name]; returns the key (shown once). */
export async function createAgentKey(db, { name, scopes = ["read"], publicOnly = false }) {
  if (!/^[a-z0-9][a-z0-9._-]{1,40}$/.test(String(name || ""))) throw new Error("name: a short lowercase name, e.g. kedo, puvv, nuru-agent");
  const bad = scopes.filter((s) => !SCOPES.includes(s));
  if (bad.length || !scopes.length) throw new Error("scopes: read, write and/or team");
  const taken = await agentsCol(db).where("name", "==", name).where("revoked", "==", false).get();
  if (!taken.empty) throw new Error(`"${name}" already has a key: revoke it first to make a new one`);
  const key = `nlk_${randomBytes(32).toString("base64url")}`;
  await agentsCol(db).doc(hashKey(key)).set({ name, scopes, publicOnly: !!publicOnly, revoked: false, writes: 0, createdAt: FieldValue.serverTimestamp() });
  return key;
}

/* ── The HTTP endpoint ───────────────────────────────────────────────── */

/**
 * GET    ?days=7&area=&project=   → {entries}
 * POST   {area, project, status, title, summary, public?, link?, at?, kind?} → {id, week}
 * Keys with the "team" scope (Kedo's: the team logs through kedo.im) also:
 * POST   … + person, byName        → signed team:<agent>:<person>, with the person's name
 * PATCH  ?id= {public}              → any entry public / team only
 * PATCH  ?id= {title, summary, …}   → change one of its own team entries
 * DELETE ?id=                       → remove one of its own team entries
 * (Who in the team may do what is the agent's check: Kedo's roles.)
 * Authorization: Bearer <agent key>. Returns {status, body}.
 */
export async function handleNetworkLog(db, req, { now = Date.now() } = {}) {
  const auth = String(req.get?.("authorization") || req.headers?.authorization || "");
  const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!key.startsWith("nlk_")) return { status: 401, body: { error: "Send your agent key: Authorization: Bearer nlk_…" } };
  const agentRef = agentsCol(db).doc(hashKey(key));
  const agent = await agentRef.get();
  if (!agent.exists || agent.get("revoked") === true) return { status: 401, body: { error: "Unknown or revoked key" } };
  const a = agent.data();
  const can = (s) => Array.isArray(a.scopes) && a.scopes.includes(s);
  agentRef.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => {});

  if (req.method === "GET") {
    if (!can("read")) return { status: 403, body: { error: "This key can't read" } };
    const q = req.query || {};
    const days = Math.min(90, Math.max(1, Number(q.days) || 7));
    const entries = await listEntries(db, { days, area: q.area, project: q.project, publicOnly: a.publicOnly === true });
    return { status: 200, body: { days, entries } };
  }

  if (req.method === "POST") {
    if (!can("write")) return { status: 403, body: { error: "This key can't write" } };
    const body = typeof req.body === "object" && req.body ? req.body : {};
    const at = body.at ? new Date(`${String(body.at).slice(0, 10)}T12:00:00Z`) : new Date(now);
    if (Number.isNaN(at.getTime()) || at.getTime() > now + DAY || at.getTime() < now - 30 * DAY) {
      return { status: 400, body: { error: "at: YYYY-MM-DD, within the last 30 days" } };
    }
    const person = can("team") && body.person != null ? String(body.person) : null;
    if (person != null && !/^[\w-]{1,128}$/.test(person)) return { status: 400, body: { error: "person: the person's id in your system" } };
    const entry = entryOf(body, person ? `${teamTag(a.name)}${person}` : `agent:${a.name}`);
    if (person) {
      const byName = String(body.byName || "").trim().slice(0, 60);
      if (byName) entry.byName = byName;
    }
    const bad = problems(entry);
    if (bad.length) return { status: 400, body: { error: "Not logged", problems: bad } };
    const dup = await duplicateOf(db, entry, at);
    if (dup) return { status: 409, body: { error: "Already in the log", id: dup } };
    // A daily cap per key, so a looping agent can't flood the log.
    const today = new Date(now).toISOString().slice(0, 10);
    const ok = await db.runTransaction(async (tx) => {
      const d = await tx.get(agentRef);
      const n = d.get("writesDay") === today ? Number(d.get("writesToday") || 0) : 0;
      if (n >= (can("team") ? MAX_TEAM_WRITES_PER_DAY : MAX_WRITES_PER_DAY)) return false;
      tx.update(agentRef, { writesDay: today, writesToday: n + 1, writes: FieldValue.increment(1) });
      return true;
    });
    if (!ok) return { status: 429, body: { error: `At most ${can("team") ? MAX_TEAM_WRITES_PER_DAY : MAX_WRITES_PER_DAY} entries a day per key` } };
    return { status: 201, body: await addEntry(db, entry, at) };
  }

  if (req.method === "PATCH" || req.method === "DELETE") {
    if (!can("write") || !can("team")) return { status: 403, body: { error: "Only team keys can change or remove entries" } };
    const body = typeof req.body === "object" && req.body ? req.body : {};
    const id = String(req.query?.id || body.id || "");
    if (!/^[\w-]{1,64}$/.test(id)) return { status: 400, body: { error: "id: the entry's id" } };
    const ref = db.collection("network_log").doc(id);
    const d = await ref.get();
    if (!d.exists) return { status: 404, body: { error: "No such entry" } };
    const cur = d.data();
    const own = String(cur.by || "").startsWith(teamTag(a.name));
    const fields = Object.keys(body).filter((k) => k !== "id");

    if (req.method === "DELETE") {
      if (!own) return { status: 403, body: { error: "Only entries this key's team logged can be removed" } };
      await ref.delete();
      return { status: 200, body: { ok: true } };
    }
    if (fields.length === 1 && fields[0] === "public") {
      if (body.public === true) {
        const bad = problems({ ...entryOf(cur, cur.by), public: true });
        if (bad.length) return { status: 400, body: { error: "Can't be public", problems: bad } };
      }
      await ref.update({ public: body.public === true, publishedBy: `agent:${a.name}`, publishedAt: FieldValue.serverTimestamp() });
      return { status: 200, body: { ok: true } };
    }
    if (!own) return { status: 403, body: { error: "Only entries this key's team logged can be changed" } };
    const next = entryOf({ ...cur, ...body, public: body.public === undefined ? cur.public === true : body.public === true }, cur.by);
    if (cur.byName) next.byName = cur.byName;
    const bad = problems(next);
    if (bad.length) return { status: 400, body: { error: "Not saved", problems: bad } };
    const update = { ...next, editedAt: FieldValue.serverTimestamp() };
    if (cur.link && !next.link) update.link = FieldValue.delete();
    if (cur.kind && !next.kind) update.kind = FieldValue.delete();
    if (body.at) {
      const at = new Date(`${String(body.at).slice(0, 10)}T12:00:00Z`);
      if (Number.isNaN(at.getTime()) || at.getTime() > now + DAY || at.getTime() < now - 30 * DAY) {
        return { status: 400, body: { error: "at: YYYY-MM-DD, within the last 30 days" } };
      }
      update.at = Timestamp.fromDate(at);
      update.week = isoWeek(at);
    }
    await ref.update(update);
    return { status: 200, body: { ok: true } };
  }

  return { status: 405, body: { error: "GET, POST, PATCH or DELETE" } };
}

/** The by-prefix of entries a team key logged for its people. */
export const teamTag = (agentName) => `team:${agentName}:`;
