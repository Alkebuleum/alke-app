// Run: npm run test:team (Firestore emulator). The team portal: roles, logging, public, edit window, team admin.
import test from "node:test";
import assert from "node:assert/strict";
import { initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore } from "firebase-admin/firestore";
import { quietThisWeek, teamAction } from "../team.js";

initializeApp({ projectId: "demo-alke-team" });
const db = getFirestore();
const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 11, 12); // a Friday
const act = (id, data, now = NOW) => teamAction(db, id, data, { now });
const code = async (p) => {
  try {
    await p;
  } catch (e) {
    return e.code;
  }
  return "ok";
};
const ENTRY = { area: "community", project: "alke-team", status: "done", title: "First community call in Lagos", summary: "Forty Alkers joined the first community call.", public: true };

test("setup", async () => {
  await db.doc("alke_admins/ADMIN").set({});
  for (const id of ["ADMIN", "LEAD", "CORE", "NEWBIE"]) await db.doc(`alke_members/${id}`).set({ username: id.toLowerCase() });
  await db.doc("nuru_people/CORE").set({ name: "Ama Core" });
  await db.doc("alke_config/team/members/LEAD").set({ role: "lead", name: "Lee Lead", active: true });
  await db.doc("alke_config/team/members/CORE").set({ role: "core", name: "Ama Core", active: true });
});

test("only the team gets in; roles come from the server", async () => {
  assert.equal(await code(act("STRANGER", { action: "me" })), "permission-denied");
  assert.deepEqual(await act("CORE", { action: "me" }), { role: "core", canPublish: false, name: "Ama Core" });
  assert.equal((await act("LEAD", { action: "me" })).canPublish, true);
  assert.equal((await act("ADMIN", { action: "me" })).role, "admin");
});

let coreId, leadId;
test("core team logs team-only, even when asking for public; leads can publish", async () => {
  coreId = (await act("CORE", { action: "add", entry: ENTRY })).id;
  const d = await db.doc(`network_log/${coreId}`).get();
  assert.equal(d.get("public"), false);
  assert.equal(d.get("by"), "team:CORE");
  assert.equal(d.get("byName"), "Ama Core");
  assert.equal(d.get("week"), "2026-W50");
  assert.equal(await code(act("CORE", { action: "add", entry: ENTRY })), "already-exists");
  assert.equal(await code(act("CORE", { action: "add", entry: { ...ENTRY, title: "Bad", summary: "We gave out 500 ALKE" } })), "invalid-argument");
  assert.equal(await code(act("CORE", { action: "publish", id: coreId, public: true })), "permission-denied");
  await act("LEAD", { action: "publish", id: coreId, public: true });
  assert.equal((await db.doc(`network_log/${coreId}`).get()).get("public"), true);
  leadId = (await act("LEAD", { action: "add", entry: { ...ENTRY, title: "Council met", area: "foundation" } })).id;
  assert.equal((await db.doc(`network_log/${leadId}`).get()).get("public"), true);
});

test("own entries can be edited / removed for 7 days; core can't touch others'", async () => {
  await act("CORE", { action: "edit", id: coreId, entry: { title: "First community call in Lagos, with Kedo" } });
  const d = await db.doc(`network_log/${coreId}`).get();
  assert.equal(d.get("title"), "First community call in Lagos, with Kedo");
  assert.equal(d.get("public"), true); // a core edit doesn't change what a lead decided
  assert.equal(d.get("by"), "team:CORE");
  assert.equal(await code(act("CORE", { action: "edit", id: leadId, entry: { title: "x" } })), "permission-denied");
  assert.equal(await code(act("CORE", { action: "edit", id: coreId, entry: { title: "Later" } }, NOW + 8 * DAY)), "failed-precondition");
  const list = await act("CORE", { action: "list", days: 14 }, Date.now());
  const mine = list.entries.find((e) => e.id === coreId);
  assert.equal(mine.mine, true);
  assert.equal(list.entries.find((e) => e.id === leadId).editable, false);
});

test("Friday reminder: only team members who logged nothing this week", async () => {
  await db.doc("alke_config/team/members/QUIET").set({ role: "core", active: true });
  const quiet = await quietThisWeek(db, NOW);
  assert.deepEqual(quiet.sort(), ["QUIET"]);
});

test("admins manage the team; leads can't", async () => {
  assert.equal(await code(act("LEAD", { action: "members" })), "permission-denied");
  assert.equal(await code(act("ADMIN", { action: "setMember", memberId: "NOBODY", role: "core" })), "not-found");
  await act("ADMIN", { action: "setMember", memberId: "NEWBIE", role: "core" });
  assert.equal((await act("NEWBIE", { action: "me" })).role, "core");
  await act("ADMIN", { action: "setMember", memberId: "NEWBIE", role: null });
  assert.equal(await code(act("NEWBIE", { action: "me" })), "permission-denied");
  const { members } = await act("ADMIN", { action: "members" });
  assert.deepEqual(members.map((m) => m.id).sort(), ["CORE", "LEAD", "QUIET"]);
  await act("CORE", { action: "remove", id: coreId });
  assert.equal((await db.doc(`network_log/${coreId}`).get()).exists, false);
});
