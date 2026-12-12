// node --test test/lifecycle.test.mjs   (pure: no emulator)
import test from "node:test";
import assert from "node:assert/strict";
import { DAY, afterOutreach, afterSend, compose, dueEmail, dueOutreach, emailHtml, lastMonth, pickUpdate } from "../lifecycle.js";

const NOW = Date.UTC(2026, 11, 12, 9);
const ago = (d) => NOW - d * DAY;

test("welcome: days 1, 3, 7, each once, only while fresh", () => {
  assert.equal(dueEmail({ createdAt: ago(0.5) }, {}, { now: NOW }), null);
  assert.deepEqual(dueEmail({ createdAt: ago(1.2) }, {}, { now: NOW }), { kind: "welcome", step: 1 });
  assert.equal(dueEmail({ createdAt: ago(1.2) }, { welcome: [1] }, { now: NOW }), null);
  assert.deepEqual(dueEmail({ createdAt: ago(3.1), lastSessionAt: ago(0.2), sessionCount: 3 }, { welcome: [1] }, { now: NOW }), { kind: "welcome", step: 2 });
  assert.deepEqual(dueEmail({ createdAt: ago(7.5), lastSessionAt: ago(0.2), sessionCount: 7 }, { welcome: [1, 2] }, { now: NOW }), { kind: "welcome", step: 3 });
  // Joined long before this existed: no late welcome.
  assert.equal(dueEmail({ createdAt: ago(20), lastSessionAt: ago(0.3), sessionCount: 19 }, {}, { now: NOW }), null);
});

test("lapse: 3, 7, 21 days after the next drill was ready; a long gap sends only its latest step", () => {
  const m = (lastDaysAgo) => ({ createdAt: ago(60), lastSessionAt: ago(lastDaysAgo), sessionCount: 10 });
  assert.equal(dueEmail(m(3.5), {}, { now: NOW }), null); // 2.5 days idle
  assert.deepEqual(dueEmail(m(4.2), {}, { now: NOW }), { kind: "lapse", step: 3 });
  assert.deepEqual(dueEmail(m(16), {}, { now: NOW }), { kind: "lapse", step: 7 });
  const quiet = m(16);
  const st = afterSend(quiet, {}, { kind: "lapse", step: 7 }, NOW);
  assert.deepEqual(st.lapseSent, [3, 7]);
  // Same member, days later: 7 was sent, 21 isn't due until 22 days after their last drill.
  assert.equal(dueEmail(quiet, st, { now: NOW + 3 * DAY }), null);
  assert.deepEqual(dueEmail(quiet, st, { now: NOW + 7 * DAY }), { kind: "lapse", step: 21 });
  assert.deepEqual(dueEmail(m(53), {}, { now: NOW }), { kind: "lapse", step: 51 });
});

test("never to someone who drilled in the last 24 hours; at least 2 days between emails", () => {
  assert.equal(dueEmail({ createdAt: ago(60), lastSessionAt: ago(0.5), sessionCount: 10 }, {}, { now: NOW }), null);
  assert.equal(dueEmail({ createdAt: ago(60), lastSessionAt: ago(10), sessionCount: 10 }, { lastSentAt: ago(1) }, { now: NOW }), null);
});

test("a new drill after a lapse starts the lapse steps again", () => {
  const before = { createdAt: ago(60), lastSessionAt: ago(30), sessionCount: 5 };
  const st = afterSend(before, {}, { kind: "lapse", step: 21 }, ago(5));
  const after = { createdAt: ago(60), lastSessionAt: ago(4.5), sessionCount: 6 };
  assert.deepEqual(dueEmail(after, st, { now: NOW }), { kind: "lapse", step: 3 });
});

test("never drilled: lapse waits for the welcome week, then 'first drill'", () => {
  assert.deepEqual(dueEmail({ createdAt: ago(4) }, { welcome: [1, 2] }, { now: NOW }), null);
  const due = dueEmail({ createdAt: ago(12) }, { welcome: [1, 2, 3] }, { now: NOW });
  assert.deepEqual(due, { kind: "lapse", step: 7 });
  assert.match(compose({ kind: "lapse", step: 3 }, { sessions: 0 }).subject, /first drill/);
});

test("comeback: first drill after 7+ days away, once", () => {
  const m = { createdAt: ago(90), lastSessionAt: ago(0.2), sessionCount: 12 };
  assert.deepEqual(dueEmail(m, {}, { now: NOW, prevSessionAt: ago(12) }), { kind: "comeback", step: 12 });
  assert.equal(dueEmail(m, { comebackFor: 12 }, { now: NOW, prevSessionAt: ago(12) }), null);
  assert.equal(dueEmail(m, {}, { now: NOW, prevSessionAt: ago(3) }), null); // only 2 days away
});

test("words follow the brand voice: Kedo signs, no amounts, provisional line, escaped", () => {
  const kinds = [
    { kind: "welcome", step: 1 }, { kind: "welcome", step: 2 }, { kind: "welcome", step: 3 },
    { kind: "lapse", step: 3 }, { kind: "lapse", step: 7 }, { kind: "lapse", step: 21 }, { kind: "lapse", step: 51 },
    { kind: "comeback", step: 9 },
    { kind: "invite", step: 1 }, { kind: "invite", step: 2 }, { kind: "holder", step: 1 },
    { kind: "update", step: "2026-12" },
  ];
  for (const k of kinds) {
    const mail = compose(k, { name: "Ama <b>Mensah</b>", streak: 4, bestStreak: 12, sessions: 9, members: 21, phaseName: "Genesis", member: true, update: { month: "December", sections: [{ heading: "Live now", items: [{ title: "A <i>new</i> look", summary: "Plain words." }] }] } });
    const html = emailHtml(mail, { unsubUrl: "https://x/unsub?p=1&t=2" });
    const text = `${mail.subject} ${mail.paras.join(" ")}`;
    assert.doesNotMatch(text, /\bmin(e|ing)\b/i, `${k.kind}${k.step}: says mining`);
    assert.doesNotMatch(text, /\d[\d,.]*\s*(c?ALKE)\b/, `${k.kind}${k.step}: names an ALKE amount`);
    assert.doesNotMatch(text, /exchange|listing|invest|return|hold on|buy more/i, `${k.kind}${k.step}: market words`);
    assert.doesNotMatch(text, /earn|profit|price|downline|team earnings/i, `${k.kind}${k.step}: earning words`);
    assert.match(html, /Kedo<br>/);
    assert.match(html, /KEDO · AI OPERATOR/);
    assert.doesNotMatch(html, /violet|#7F85F5|#14111F/i);
    assert.match(html, /AI operator/i);
    assert.match(html, /provisional/);
    assert.match(html, /Stop these emails/);
    assert.doesNotMatch(html, /<b>Mensah/);
  }
  assert.equal(compose({ kind: "welcome", step: 1 }, { name: "Ama Mensah" }).subject, "Welcome to ALKÉ, Ama");
});

test("outreach: holders get the introduction once; others two invites 14 days apart, then nothing", () => {
  const holder = { member: false, holder: true, createdAt: ago(40) };
  assert.deepEqual(dueOutreach(holder, {}, { now: NOW }), { kind: "holder", step: 1 });
  let st = afterOutreach({}, { kind: "holder", step: 1 }, { now: NOW });
  assert.deepEqual(st.outreach, ["holder1", "invite1"]); // a non-Alker holder was invited in it
  assert.equal(dueOutreach(holder, st, { now: NOW + 5 * DAY }), null);
  assert.deepEqual(dueOutreach(holder, st, { now: NOW + 14 * DAY }), { kind: "invite", step: 2 });
  st = afterOutreach(st, { kind: "invite", step: 2 }, { now: NOW + 14 * DAY });
  assert.equal(dueOutreach(holder, st, { now: NOW + 90 * DAY }), null);

  const gas = { member: false, holder: false, createdAt: ago(40) };
  assert.deepEqual(dueOutreach(gas, {}, { now: NOW }), { kind: "invite", step: 1 });
  assert.equal(dueOutreach({ ...gas, createdAt: ago(0.5) }, {}, { now: NOW }), null); // wallet made today
  assert.equal(dueOutreach({ ...gas, member: true }, {}, { now: NOW }), null); // already an Alker
  assert.equal(dueOutreach(gas, {}, { now: NOW, invites: false }), null); // switched off
  // An Alker holder: the introduction only, no invites.
  const alker = { member: true, holder: true, createdAt: ago(40) };
  st = afterOutreach({}, { kind: "holder", step: 1 }, { now: NOW, member: true });
  assert.deepEqual(st.outreach, ["holder1"]);
  assert.equal(dueOutreach(alker, st, { now: NOW + 30 * DAY }), null);
  assert.match(compose({ kind: "holder", step: 1 }, { member: true }).paras.join(" "), /You're also an Alker/);
});

test("monthly update: last month's public entries, live first, at least two, at most eight", () => {
  const m = lastMonth(Date.UTC(2027, 0, 1, 9));
  assert.equal(m.key, "2026-12");
  assert.equal(m.name, "December");
  assert.equal(m.end - m.start, 31 * DAY);
  assert.equal(lastMonth(Date.UTC(2027, 2, 1, 9)).name, "February");

  const e = (title, status, area = "dev", pub = true) => ({ title, summary: `${title}.`, status, area, public: pub, at: 1 });
  assert.equal(pickUpdate([e("One", "live")], "December"), null); // too little to say
  assert.equal(pickUpdate([e("One", "live"), e("Secret", "live", "dev", false)], "December"), null); // team-only don't count
  const u = pickUpdate([e("Plan", "planned"), e("App", "live"), e("Chain", "live", "network"), e("Soon", "in_development")], "December");
  assert.deepEqual(u.sections.map((s) => s.heading), ["Live now", "In development", "Planned"]);
  assert.deepEqual(u.sections[0].items.map((i) => i.title), ["Chain", "App"]); // network first
  const many = pickUpdate(Array.from({ length: 12 }, (_, i) => e(`Item ${i}`, "live")), "December");
  assert.equal(many.sections[0].items.length, 8);

  const mail = compose({ kind: "update", step: "2026-12" }, { name: "Ama", member: false, update: u });
  assert.equal(mail.subject, "ALKÉ Network in December");
  assert.equal(mail.cta.link, "/"); // a holder who isn't an Alker: the invitation
  const html = emailHtml(mail, {});
  assert.match(html, /LIVE NOW/);
  assert.match(html, /IN DEVELOPMENT/);
  assert.match(html, /Chain\./);
});
