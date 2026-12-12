/* The ALKÉ team portal (server): the core team and leads log activity into
 * the Alke Network activity log (Firestore network_log, see network_log.js),
 * the same log the repos' AIs write to and Kedo reads for his emails.
 *
 *   alke_config/team/members/{nuruId}  { role: lead | core, name, active, addedBy, addedAt }
 *   alke_admins/{nuruId}               admins (they can do everything a lead can, and manage the team)
 *
 * Everything goes through the alkeTeam callable (server-only data, no rules
 * change). Entries start team-only; only leads and admins make one public
 * (Kedo may then use it in community emails).
 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { addEntry, duplicateOf, entryOf, isoWeek, listEntries, problems } from "./network_log.js";
import { isAdmin } from "./verification.js";

export const TEAM = "alke_config/team/members";
export const ROLES = ["lead", "core"];
export const EDIT_DAYS = 7; // own entries can be changed / removed this long
export const MAX_PER_DAY = 30;
const DAY = 86400000;

/** { role: admin | lead | core | null, name } for [id]. */
export async function roleOf(db, id) {
  if (!id) return { role: null };
  const [admin, member] = await Promise.all([isAdmin(db, id), db.doc(`${TEAM}/${id}`).get()]);
  const m = member.exists && member.get("active") !== false ? member.data() : null;
  if (admin) return { role: "admin", name: m?.name || "" };
  return m ? { role: m.role, name: m.name || "" } : { role: null };
}
export const canPublish = (role) => role === "admin" || role === "lead";
const tag = (id) => `team:${id}`;

async function nameOf(db, id) {
  const p = await db.doc(`nuru_people/${id}`).get();
  return (p.exists && String(p.get("name") || "").trim()) || "";
}

/** An entry [docId] this person may change: their own, within EDIT_DAYS (admins: any team entry). */
async function ownEntry(db, me, role, docId, now) {
  const ref = db.doc(`network_log/${String(docId || "")}`);
  const d = await ref.get();
  if (!d.exists) throw new HttpsError("not-found", "That entry isn't in the log.");
  const mine = d.get("by") === tag(me);
  if (!mine && role !== "admin") throw new HttpsError("permission-denied", "You can only change your own entries.");
  if (mine && role !== "admin" && now - d.get("at").toMillis() > EDIT_DAYS * DAY) {
    throw new HttpsError("failed-precondition", `Entries can be changed for ${EDIT_DAYS} days.`);
  }
  return { ref, d };
}

/**
 * One callable for the whole portal. data.action:
 *   me                            → { role, canPublish, name }
 *   list   { days }               → { entries } (all, team-only too; mine / editable flags)
 *   add    { entry }              → { id, week }   (public only for leads / admins)
 *   edit   { id, entry }          → { ok }         (own, within 7 days; admins any)
 *   remove { id }                 → { ok }
 *   publish { id, public }        → { ok }         (leads / admins, any entry, code ones too)
 *   members                       → { members }    (admins)
 *   setMember { memberId, role }  → { ok }         (admins; role null = remove)
 */
export async function teamAction(db, me, data = {}, { now = Date.now() } = {}) {
  const { role, name } = await roleOf(db, me);
  if (!role) throw new HttpsError("permission-denied", "This is for the ALKÉ team.");
  const publish = canPublish(role);
  const action = String(data.action || "");

  if (action === "me") return { role, canPublish: publish, name: name || (await nameOf(db, me)) };

  if (action === "list") {
    const days = Math.min(90, Math.max(1, Number(data.days) || 14));
    const entries = await listEntries(db, { days });
    return {
      entries: entries.map((e) => {
        const mine = e.by === tag(me);
        const fresh = now - Date.parse(e.at) <= EDIT_DAYS * DAY;
        return { ...e, mine, editable: role === "admin" ? e.by?.startsWith("team:") : mine && fresh };
      }),
      week: isoWeek(new Date(now)),
    };
  }

  if (action === "add") {
    const input = data.entry || {};
    const at = input.at ? new Date(`${String(input.at).slice(0, 10)}T12:00:00Z`) : new Date(now);
    if (Number.isNaN(at.getTime()) || at.getTime() > now + DAY || at.getTime() < now - 30 * DAY) {
      throw new HttpsError("invalid-argument", "The date must be within the last 30 days.");
    }
    const entry = { ...entryOf({ ...input, public: publish && input.public === true }, tag(me)), byName: name || (await nameOf(db, me)) };
    const bad = problems(entry);
    if (bad.length) throw new HttpsError("invalid-argument", `Not logged: ${bad.join("; ")}.`);
    if (await duplicateOf(db, entry, at)) throw new HttpsError("already-exists", "That's already in the log.");
    const today = new Date(now).toISOString().slice(0, 10);
    const ref = db.doc(`${TEAM}/${me}`);
    const ok = await db.runTransaction(async (tx) => {
      const d = await tx.get(ref);
      const n = d.exists && d.get("logDay") === today ? Number(d.get("logToday") || 0) : 0;
      if (n >= MAX_PER_DAY) return false;
      tx.set(ref, { logDay: today, logToday: n + 1, lastLoggedAt: Timestamp.fromMillis(now) }, { merge: true });
      return true;
    });
    if (!ok) throw new HttpsError("resource-exhausted", `At most ${MAX_PER_DAY} entries a day.`);
    return addEntry(db, entry, at);
  }

  if (action === "edit") {
    const { ref, d } = await ownEntry(db, me, role, data.id, now);
    const cur = d.data();
    const next = entryOf({ ...cur, ...(data.entry || {}), public: publish ? (data.entry?.public ?? cur.public) === true : cur.public === true }, cur.by);
    const bad = problems(next);
    if (bad.length) throw new HttpsError("invalid-argument", `Not saved: ${bad.join("; ")}.`);
    const { by, ...fields } = next;
    await ref.update({ ...fields, ...(cur.link && !next.link ? { link: FieldValue.delete() } : {}), editedAt: FieldValue.serverTimestamp(), editedBy: tag(me) });
    return { ok: true };
  }

  if (action === "remove") {
    const { ref } = await ownEntry(db, me, role, data.id, now);
    await ref.delete();
    return { ok: true };
  }

  if (action === "publish") {
    if (!publish) throw new HttpsError("permission-denied", "Only leads can make an entry public.");
    const ref = db.doc(`network_log/${String(data.id || "")}`);
    if (!(await ref.get()).exists) throw new HttpsError("not-found", "That entry isn't in the log.");
    await ref.update({ public: data.public === true, publishedBy: tag(me), publishedAt: FieldValue.serverTimestamp() });
    return { ok: true };
  }

  if (action === "members" || action === "setMember") {
    if (role !== "admin") throw new HttpsError("permission-denied", "Only admins manage the team.");
    if (action === "members") {
      const snap = await db.collection(TEAM).get();
      return {
        members: snap.docs
          .filter((d) => d.get("active") !== false)
          .map((d) => ({ id: d.id, role: d.get("role"), name: d.get("name") || "", lastLoggedAt: d.get("lastLoggedAt")?.toMillis?.() || null })),
      };
    }
    const id = String(data.memberId || "").trim();
    if (!id) throw new HttpsError("invalid-argument", "Which account?");
    const ref = db.doc(`${TEAM}/${id}`);
    if (data.role == null || data.role === "") {
      await ref.set({ active: false, removedBy: me, removedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { ok: true };
    }
    if (!ROLES.includes(data.role)) throw new HttpsError("invalid-argument", "Role: lead or core.");
    const [member, person] = await Promise.all([db.doc(`alke_members/${id}`).get(), db.doc(`nuru_people/${id}`).get()]);
    if (!member.exists) throw new HttpsError("not-found", "No ALKÉ member with that ID.");
    await ref.set({ role: data.role, name: (person.exists && person.get("name")) || "", active: true, addedBy: me, addedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ok: true };
  }

  throw new HttpsError("invalid-argument", "Unknown action.");
}

/** Team members with nothing logged this ISO week (for Friday's reminder). */
export async function quietThisWeek(db, now = Date.now()) {
  const week = isoWeek(new Date(now));
  const [team, logged] = await Promise.all([
    db.collection(TEAM).get(),
    db.collection("network_log").where("week", "==", week).get(),
  ]);
  const active = new Set(logged.docs.map((d) => d.get("by")).filter((b) => String(b).startsWith("team:")));
  return team.docs.filter((d) => d.get("active") !== false && !active.has(tag(d.id))).map((d) => d.id);
}
