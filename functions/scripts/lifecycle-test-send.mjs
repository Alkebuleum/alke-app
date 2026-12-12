#!/usr/bin/env node
// scripts/lifecycle-test-send.mjs <nuruId> — sends every Kedo lifecycle email
// (lifecycle.js) to one member's own address, subjects marked "[Test n/9]",
// with their real details and unsubscribe link. --new: only the invitations
// and holder introductions. --update [YYYY-MM]: only the monthly network update
// for that month (default: this month so far), from the real log. Ignores enabled / due /
// limits and records nothing, so it changes nothing about later sends.
//
//   BREVO_API_KEY=… node scripts/lifecycle-test-send.mjs AA00000113
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { Timestamp } from "firebase-admin/firestore";
import { compose, emailHtml, emailOf, lastMonth, pickUpdate } from "../lifecycle.js";
import { sendBrevo } from "../signup.js";

const id = process.argv[2];
const key = process.env.BREVO_API_KEY;
if (!id || !key) {
  console.error("usage: BREVO_API_KEY=… node scripts/lifecycle-test-send.mjs <nuruId>");
  process.exit(1);
}
initializeApp({ projectId: "amid-7592b" });
const db = getFirestore();
const [m, person, live, prefs, email] = await Promise.all([
  db.doc(`alke_members/${id}`).get(),
  db.doc(`nuru_people/${id}`).get(),
  db.doc("alke_network/live").get(),
  db.doc(`chat_config/email/prefs/${id}`).get(),
  emailOf(db, id),
]);
if (!email) {
  console.error("no email on that account");
  process.exit(1);
}
const d = m.data() || {};
const p = { name: person.get("name") || "", streak: d.streak, bestStreak: d.bestStreak, sessions: d.sessionCount, members: live.get("members"), phaseName: live.get("phaseName") };
const kinds = [["welcome", 1], ["welcome", 2], ["welcome", 3], ["lapse", 3], ["lapse", 7], ["lapse", 21], ["lapse", 51], ["comeback", 9]];
const never = { ...p, sessions: 0 };
const only = process.argv[3] === "--new" ? ["invite1", "invite2", "holder1", "holder1-alker"] : null;
let all = [...kinds.map(([k, s]) => [k, s, p]), ["lapse", 3, never], ["invite", 1, p], ["invite", 2, p], ["holder", 1, { ...p, member: false }], ["holder", 1, { ...p, member: true }]];
if (only) all = all.slice(-4);
if (process.argv[3] === "--update") {
  const ym = process.argv[4] || new Date().toISOString().slice(0, 7);
  const [y, mo] = ym.split("-").map(Number);
  const m = lastMonth(Date.UTC(y, mo, 1)); // the month [ym]
  const snap = await db.collection("network_log").where("at", ">=", Timestamp.fromMillis(m.start)).where("at", "<", Timestamp.fromMillis(m.end)).get();
  const update = pickUpdate(snap.docs.map((x) => x.data()), m.name);
  if (!update) {
    console.error(`too few public entries in ${m.key} for an update`);
    process.exit(1);
  }
  all = [["update", m.key, { ...p, member: d.sessionCount != null || Object.keys(d).length > 0, update }]];
}
const token = prefs.exists ? prefs.get("token") : "";
const unsubUrl = token
  ? `https://us-central1-amid-7592b.cloudfunctions.net/emailUnsubscribe?${new URLSearchParams({ p: id, c: "X4iF37k4rqG7YoCRg1o7", t: token })}`
  : "";
let n = 0;
for (const [kind, step, who] of all) {
  n++;
  const mail = compose({ kind, step }, who);
  await sendBrevo(key, {
    to: email,
    subject: `[Test ${n}/${all.length}] ${mail.subject}`,
    html: emailHtml(mail, { unsubUrl }),
    senderName: "Kedo · ALKÉ Network",
  });
  console.log(`sent ${n}/${all.length} ${kind}${step}${who === never ? " (never drilled)" : ""}`);
}
console.log(`to ${email.replace(/^(.).*@/, "$1…@")}${unsubUrl ? "" : " (no unsubscribe token yet: link left out)"}`);
process.exit(0);
