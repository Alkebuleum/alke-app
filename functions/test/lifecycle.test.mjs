// node --test test/lifecycle.test.mjs   (pure: no emulator)
import test from "node:test";
import assert from "node:assert/strict";
import { DAY, afterSend, compose, dueEmail, emailHtml } from "../lifecycle.js";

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
  ];
  for (const k of kinds) {
    const mail = compose(k, { name: "Ama <b>Mensah</b>", streak: 4, bestStreak: 12, sessions: 9, members: 21, phaseName: "Genesis" });
    const html = emailHtml(mail, { unsubUrl: "https://x/unsub?p=1&t=2" });
    const text = `${mail.subject} ${mail.paras.join(" ")}`;
    assert.doesNotMatch(text, /\bmin(e|ing)\b/i, `${k.kind}${k.step}: says mining`);
    assert.doesNotMatch(text, /\bALKE\b(?! Rewards)/, `${k.kind}${k.step}: names an ALKE amount`);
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
