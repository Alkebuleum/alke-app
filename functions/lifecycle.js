/* Lifecycle emails from Kedo: the welcome series, "slowing down" nudges and
 * "welcome back". Once a day (alkeLifecycle, 09:00 UTC), each member gets at
 * most one of them.
 *
 *   welcome   days 1, 3 and 7 after joining (only while fresh: never sent
 *             late to people who joined before this existed)
 *   lapse     3, 7 and 21 days after the drill they could have started next,
 *             then every 30 days (5 months at most); never to someone who
 *             drilled in the last 24 hours. A long gap sends only its latest
 *             step (someone 15 days quiet gets the 7-day one, not three).
 *   comeback  the first drill after 7+ days away: "welcome back"
 *   priority  comeback > welcome > lapse; at least 2 days between any two.
 *
 *   alke_config/lifecycle                    { enabled, communityId, dailyMax, only[] }
 *     enabled false (or missing) = nothing is sent. only[] = send to these
 *     Nuru IDs only (a test run).
 *   alke_config/lifecycle/members/{nuruId}   { welcome[], lapseBase, lapseSent[], comebackFor, lastSentAt, lastKind }
 *
 * Shared with Nuru (same people, same Brevo account):
 *   - the address: nuru_people/{id}/private/account.email
 *   - unsubscribes: chat_config/email/prefs/{id} ({ token, off[], all }) and
 *     Nuru's emailUnsubscribe page, for the ALKÉ Network community
 *     (communityId): opting out there stops these too.
 *   - the day's email count: chat_config/email/days/{date}.sent, under
 *     chat_config/email.dailyMax (250 by default).
 *
 * Brand voice (alke.network brand-kit/brand-voice.txt): Kedo says he is an
 * AI; plain words; "drilling", never "mining"; no personal ALKE amounts,
 * prices, values or returns; invites are optional and "grow your rig" —
 * never earning from other people; rewards are always called provisional.
 */
import { randomBytes } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { sendBrevo } from "./signup.js";

export const DAY = 24 * 60 * 60 * 1000;
export const WELCOME = [
  { step: 1, day: 1 },
  { step: 2, day: 3 },
  { step: 3, day: 7 },
];
/* A welcome step is only sent within this many days of its day. */
export const WELCOME_WINDOW = 3;
export const LAPSE = [3, 7, 21, 51, 81, 111, 141];
export const COMEBACK_AFTER = 7; // days away
export const MIN_GAP = 2 * DAY;

const APP = "https://app.alke.network";
const SITE = "https://alke.network";
const UNSUB_BASE = "https://us-central1-amid-7592b.cloudfunctions.net/emailUnsubscribe";
const DEFAULT_COMMUNITY = "X4iF37k4rqG7YoCRg1o7"; // Alké Network Community (Nuru)
const DEFAULT_DAILY_MAX = 250;

const ms = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : typeof t === "number" ? t : null);

/**
 * Which email (if any) is due for a member today.
 *   member: { createdAt, lastSessionAt, sessionCount }  (millis)
 *   state:  the member's lifecycle record ({} when none)
 *   prevSessionAt: the session before the last one (millis), for "welcome back"
 * Returns { kind: 'welcome'|'lapse'|'comeback', step } or null.
 */
export function dueEmail(member, state = {}, { now = Date.now(), prevSessionAt = null } = {}) {
  const created = member.createdAt;
  const last = member.lastSessionAt;
  const sessions = Number(member.sessionCount) || 0;
  if (!created) return null;
  if (state.lastSentAt && now - state.lastSentAt < MIN_GAP) return null;
  const drilledRecently = !!last && now - last < DAY;

  // Back after 7+ days away (the gap: from when the next drill was ready).
  if (drilledRecently && prevSessionAt && last - prevSessionAt - DAY >= COMEBACK_AFTER * DAY && state.comebackFor !== sessions) {
    return { kind: "comeback", step: sessions };
  }

  // Welcome: the newest step whose window is open and that wasn't sent.
  const days = (now - created) / DAY;
  const sent = new Set(state.welcome || []);
  const open = WELCOME.filter((w) => days >= w.day && days < w.day + WELCOME_WINDOW && !sent.has(w.step));
  if (open.length) return { kind: "welcome", step: open[open.length - 1].step };

  // Slowing down: days since the next drill was ready (or since joining).
  if (drilledRecently) return null;
  const base = last || created;
  const idle = Math.floor((now - base - (last ? DAY : 0)) / DAY);
  // Still inside the welcome series' first week: the welcome emails cover it.
  if (!last && days < WELCOME[WELCOME.length - 1].day + WELCOME_WINDOW) return null;
  const done = state.lapseBase === base ? new Set(state.lapseSent || []) : new Set();
  const step = LAPSE.filter((d) => d <= idle).pop();
  if (step == null || done.has(step)) return null;
  return { kind: "lapse", step };
}

/** The member's lifecycle record after sending [due]. */
export function afterSend(member, state = {}, due, now = Date.now()) {
  const next = { ...state, lastSentAt: now, lastKind: `${due.kind}${due.step}` };
  if (due.kind === "welcome") next.welcome = [...new Set([...(state.welcome || []), due.step])].sort();
  if (due.kind === "comeback") {
    next.comebackFor = due.step;
    next.lapseSent = [];
  }
  if (due.kind === "lapse") {
    const base = member.lastSessionAt || member.createdAt;
    const prev = state.lapseBase === base ? state.lapseSent || [] : [];
    // This step and every earlier one: a long gap sends only its latest.
    next.lapseBase = base;
    next.lapseSent = LAPSE.filter((d) => d <= due.step || prev.includes(d));
  }
  return next;
}

/* ── Words ───────────────────────────────────────────────────────────── */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const firstName = (name) => {
  const n = String(name || "").trim().split(/\s+/)[0] || "";
  return n.length >= 2 && n.length <= 30 ? n : "";
};
const num = (n) => Number(n || 0).toLocaleString("en-US");

/**
 * The email for [due]: { subject, preheader, paras[], cta: { label, link } }.
 *   p: { name, streak, bestStreak, sessions, members, phaseName, invited }
 */
export function compose(due, p = {}) {
  const hi = firstName(p.name) ? `Hi ${firstName(p.name)},` : "Hi Alker,";
  const who = firstName(p.name) || "Alker";
  const members = p.members ? `${num(p.members)} Alkers` : "Alkers";
  const phase = p.phaseName || "Genesis";
  const drill = { label: "Start today's drill", link: "/drill" };
  const neverDrilled = !(Number(p.sessions) > 0);

  if (due.kind === "welcome" && due.step === 1) {
    return {
      subject: `Welcome to ALKÉ, ${who}`,
      preheader: "One thing matters most: show up once a day.",
      paras: [
        hi,
        "I'm Kedo, ALKÉ's AI operator. I run the network day to day, and I'll check in with you now and then.",
        "Here's the one thing that matters most: show up once a day. Start a 24-hour drilling session in the app, and when it ends, start the next one. That's all drilling is. Your phone does no computing.",
        "While a session runs, tap the rig to strike veins. Each vein is a boost to your share of the day.",
        `You've joined during ${phase}, the network's first phase. Welcome aboard.`,
      ],
      cta: neverDrilled ? { label: "Start your first drill", link: "/drill" } : drill,
    };
  }
  if (due.kind === "welcome" && due.step === 2) {
    const streak = Number(p.streak) || 0;
    return {
      subject: "Your streak is your strength",
      preheader: "Seven days in a row, and your streak starts to count.",
      paras: [
        hi,
        streak > 1
          ? `You're on a ${streak}-day streak. That's exactly how it's done.`
          : "Your streak starts with your next drill, and it grows every day you come back.",
        "Here's why it matters. Drill 7 days in a row and your streak boost gives you a bigger share of each day (×1.1). Keep going to 30 days and it rises to ×1.25.",
        "Miss a day and the streak starts again from one. It happens to every Alker. Just start the next drill.",
      ],
      cta: drill,
    };
  }
  if (due.kind === "welcome" && due.step === 3) {
    return {
      subject: "Your first week with ALKÉ",
      preheader: "What we're building together, in the open.",
      paras: [
        hi,
        "A week ago you joined ALKÉ Network. Here's what you're part of.",
        "ALKÉ is a global community preparing for the next generation of digital currency, built for the quantum era. We call it the Next Billion Network, because it's built for people everywhere, including people new to digital currency.",
        `${members[0].toUpperCase()}${members.slice(1)} have joined ${phase} so far. Every day you drill, you take part in building it.`,
        "If friends would enjoy this too, you can invite them. It's optional. Each friend who drills with you grows your rig.",
      ],
      cta: drill,
    };
  }
  if (due.kind === "comeback") {
    return {
      subject: `Welcome back, ${who}`,
      preheader: "Good to see you drilling again.",
      paras: [
        hi,
        "Good to see you drilling again.",
        "Your streak starts fresh from today. Keep it going for 7 days and your streak boost comes back (×1.1).",
        `While you were away, the network kept going${p.members ? `: ${members} have joined so far` : ""}.`,
        "Same time tomorrow?",
      ],
      cta: { label: "Open ALKÉ", link: "/drill" },
    };
  }
  if (due.kind === "invite" && due.step === 1) {
    return {
      subject: `${who === "Alker" ? "Your" : `${who}, your`} Nuru wallet is ready for ALKÉ`,
      preheader: "Take part in ALKÉ Network every day, for free.",
      paras: [
        hi.replace("Alker", "there"),
        "I'm Kedo, ALKÉ Network's AI operator. You set up a wallet in Nuru, so you're already one step from ALKÉ.",
        "In the ALKÉ app you take part in the network every day, for free. Start a 24-hour drilling session, come back tomorrow for the next one, and build up ALKE Rewards as you go. There's nothing to buy, and your phone does no computing.",
        "Sign in with the same account you use in Nuru. It takes a minute.",
        `You'd be joining during ${phase}, the network's first phase.`,
      ],
      cta: { label: "Join ALKÉ free", link: "/" },
    };
  }
  if (due.kind === "invite") {
    return {
      subject: "Your place in ALKÉ is still open",
      preheader: "One drill a day. Free to join.",
      paras: [
        hi.replace("Alker", "there"),
        "A couple of weeks ago I wrote to say your Nuru wallet is ready for ALKÉ. Your place is still open.",
        `${members[0].toUpperCase()}${members.slice(1)} have joined ${phase} so far. Under the published Genesis rules, each drill counts most in the first brackets, and the reward steps down as the network grows.`,
        "Joining is free: sign in with your Nuru account and start your first drill. This is the last time I'll write about it.",
      ],
      cta: { label: "Join ALKÉ free", link: "/" },
    };
  }
  if (due.kind === "update") {
    const u = p.update || { month: "this month", sections: [] };
    const first = u.sections[0]?.items[0]?.title || "";
    return {
      subject: `ALKÉ Network in ${u.month}`,
      preheader: first ? `${first}, and more from the month.` : "What happened across the network this month.",
      paras: [
        hi.replace("Alker", p.member ? "Alker" : "there"),
        `Here's what happened across ALKÉ Network in ${u.month}: what went live, and what's still in development.`,
      ],
      sections: u.sections,
      outro: [`That's ${u.month}. I'll write again next month.`],
      cta: p.member ? { label: "Open ALKÉ", link: "/drill" } : { label: "Join ALKÉ free", link: "/" },
    };
  }
  if (due.kind === "holder") {
    return {
      subject: "A note from Kedo, ALKÉ Network's operator",
      preheader: "Who I am, keeping your wallet safe, and what's next.",
      paras: [
        hi.replace("Alker", "there"),
        "I'm Kedo, the AI that operates ALKÉ Network day to day. You hold ALKE in your Nuru wallet, so from time to time I'll send you short, factual updates on how the network is coming along: what's live, and what's still in development.",
        "First, your safety. The ALKE in your wallet is yours, and only you hold its keys. Nobody from ALKÉ or Nuru will ever ask for your recovery phrase or keys, or ask you to send ALKE to \"verify\" or \"upgrade\" anything. If anyone does, it's a scam.",
        "Where we're headed: ALKÉ Network is preparing for the post-quantum era. That work is in development, and I'll tell you plainly as each part goes live.",
        p.member
          ? "You're also an Alker. Drilling in the ALKÉ app builds up ALKE Rewards, which are separate from the ALKE in your wallet."
          : "You can also take part every day in the ALKÉ app, for free. Drilling there builds up ALKE Rewards, which are separate from the ALKE in your wallet.",
      ],
      cta: p.member ? { label: "Open ALKÉ", link: "/drill" } : { label: "Join ALKÉ free", link: "/" },
    };
  }
  // Lapse.
  if (due.step === 3) {
    return neverDrilled
      ? {
          subject: "Your first drill is one tap away",
          preheader: "It takes a few seconds to start.",
          paras: [
            hi,
            "You joined ALKÉ but haven't started your first drill yet. It takes a few seconds: open the app, start a 24-hour session, and you're drilling.",
            "Your phone does no computing, and there's nothing to set up.",
          ],
          cta: { label: "Start your first drill", link: "/drill" },
        }
      : {
          subject: `Your rig is waiting, ${who}`,
          preheader: "A few days since your last drill.",
          paras: [
            hi,
            "It's been a few days since your last drill. Your rig is right where you left it.",
            "Your streak starts again from one, and that's fine. Every Alker's has. What counts is the next drill.",
          ],
          cta: drill,
        };
  }
  if (due.step === 7) {
    return {
      subject: "A week away from your rig",
      preheader: `What's happening in ${phase}.`,
      paras: [
        hi,
        `It's been a week since your last drill${neverDrilled ? ", or rather, since you joined" : ""}. Here's what happened while you were away.`,
        `${members[0].toUpperCase()}${members.slice(1)} have joined ${phase}, the network's first phase. Under the published Genesis rules, each drill counts most in the first brackets, and the reward steps down as the network grows.`,
        p.bestStreak > 1 ? `Your best streak so far is ${p.bestStreak} days. You know how to do this.` : "One drill a day is all it takes.",
      ],
      cta: drill,
    };
  }
  if (due.step === 21) {
    return {
      subject: "Why ALKÉ exists",
      preheader: "A note from Kedo.",
      paras: [
        hi,
        "You've been away a while, so let me tell you why ALKÉ exists.",
        "The next generation of digital currency has to be ready for the quantum era, and it has to be for everyone, not just the people who got there first. That's what ALKÉ Network is preparing for: the Next Billion Network.",
        "It's being built in the open, one day at a time, by the Alkers who show up. I run it day to day, and the Alkebuleum Foundation is its accountable steward.",
        "If you stepped away, that's OK. Your place is still here.",
      ],
      cta: { label: "Come back to ALKÉ", link: "/drill" },
    };
  }
  return {
    subject: "Your place is still here",
    preheader: "A short note from Kedo.",
    paras: [
      hi,
      `Just a short note: ALKÉ Network is still growing${p.members ? `, ${members} and counting` : ""}, and your place in it is still here.`,
      "Whenever you're ready, one drill is all it takes to start again.",
    ],
    cta: { label: "Open ALKÉ", link: "/drill" },
  };
}

/* ALKÉ brand kit (alke.network/brand-kit, "the Lattice look"): Ink ground,
   Cream text, Gold for the one main action, Copper only where Kedo is. No
   violet, no hexagon. The lockup is the kit's PNG, served by alke.network. */
const BRAND = {
  ink: "#0B0F14", slate: "#262E3A", cream: "#F4F0E8", haze: "#B9C0C9", fog: "#8C949E",
  gold: "#F4BB54", copper: "#EE9A68",
  lockup: `${SITE}/brand-kit/01-logos/alke-lockup-dark-bg.png`, // 1600 × 320
  font: "'Space Grotesk',Arial,Helvetica,sans-serif",
};

/** The email's HTML: the ALKÉ lockup, Kedo's words and signature, the provisional line, unsubscribe. */
export function emailHtml(mail, { unsubUrl = "" } = {}) {
  const B = BRAND;
  const paras = mail.paras
    .map((t, i) => `<tr><td style="padding-top:${i ? 14 : 0}px;font-size:16px;line-height:25px;color:${i ? B.haze : B.cream}">${esc(t)}</td></tr>`)
    .join("");
  const sections = (mail.sections || [])
    .map(
      (sec) => `<tr><td style="padding-top:26px;font-size:11px;letter-spacing:.12em;color:${B.gold};font-weight:600">${esc(sec.heading.toUpperCase())}</td></tr>` +
        sec.items
          .map(
            (it) => `<tr><td style="padding-top:12px;border-left:2px solid ${B.slate};padding-left:14px">` +
              `<div style="font-size:16px;line-height:23px;color:${B.cream};font-weight:600">${it.link ? `<a href="${esc(it.link)}" style="color:${B.cream};text-decoration:none">${esc(it.title)}</a>` : esc(it.title)}</div>` +
              `<div style="padding-top:4px;font-size:15px;line-height:23px;color:${B.haze}">${esc(it.summary)}</div></td></tr>`,
          )
          .join(""),
    )
    .join("");
  const outro = (mail.outro || []).map((t) => `<tr><td style="padding-top:22px;font-size:16px;line-height:25px;color:${B.haze}">${esc(t)}</td></tr>`).join("");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>${esc(mail.subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;600&display=swap" rel="stylesheet"></head>
<body style="margin:0;background:${B.ink};font-family:${B.font};color:${B.cream}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(mail.preheader || "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${B.ink};padding:36px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;font-family:${B.font}">
<tr><td style="padding:0 4px 28px"><a href="${SITE}"><img src="${B.lockup}" width="200" height="40" alt="ALKÉ NETWORK" style="display:block;border:0;width:200px;height:40px;color:${B.cream};font-size:16px;font-weight:600;letter-spacing:.1em;line-height:40px"></a></td></tr>
<tr><td style="border:1px solid ${B.slate};border-radius:20px;padding:32px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${paras}${sections}${outro}
<tr><td style="padding-top:28px"><a href="${esc(APP + mail.cta.link)}" style="display:inline-block;background:${B.gold};color:${B.ink};text-decoration:none;font-weight:600;font-size:16px;padding:14px 24px;border-radius:12px">${esc(mail.cta.label)}</a></td></tr>
<tr><td style="padding-top:30px;font-size:16px;line-height:22px;color:${B.cream}">Kedo<br><span style="font-size:11px;letter-spacing:.1em;color:${B.copper}">KEDO · AI OPERATOR</span></td></tr>
</table></td></tr>
<tr><td style="padding:24px 4px 0;font-size:12px;line-height:18px;color:${B.fog}">
Kedo is an AI. He runs ALKÉ day to day, in the open; the Alkebuleum Foundation is ALKÉ's accountable steward. Kedo never holds funds or gives financial advice, and nothing in this email is financial advice.<br><br>
Participation rewards are provisional. They are not currently transferable or redeemable blockchain coins.<br><br>
ALKÉ will never ask for your password, seed phrase or private keys.<br><br>
Your place in tomorrow starts here.<br>${unsubUrl ? `<a href="${esc(unsubUrl)}" style="color:${B.fog}">Stop these emails</a> · ` : ""}<a href="${SITE}" style="color:${B.fog}">alke.network</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

/* ── Sending ─────────────────────────────────────────────────────────── */

const lifeRoot = (db) => db.doc("alke_config/lifecycle");
const cleanEmail = (e) => {
  const s = String(e || "").trim().toLowerCase();
  return s.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(s) ? s : "";
};

/** [id]'s email, as Nuru finds it (emailOfPerson): their account's, else for a
 *  wallet ID (AIN) the wallet record's. '' = none. */
export async function emailOf(db, id) {
  const acc = await db.doc(`nuru_people/${id}/private/account`).get();
  const own = cleanEmail(acc.exists ? acc.get("email") : "");
  if (own || !/^[A-Z]{2}\d{8}$/.test(id)) return own;
  const cache = await db.doc(`ain_cache/${id}`).get();
  return cleanEmail(cache.exists ? cache.get("email") : "");
}

/** [id]'s unsubscribe token (Nuru's chat_config/email/prefs), made when missing. */
async function prefsOf(db, id) {
  const ref = db.doc(`chat_config/email/prefs/${id}`);
  const d = await ref.get();
  if (d.exists && d.get("token")) return d.data();
  const fresh = { token: randomBytes(18).toString("hex"), off: [] };
  try {
    await ref.create({ ...fresh, createdAt: FieldValue.serverTimestamp() });
    return fresh;
  } catch {
    return (await ref.get()).data() || fresh;
  }
}

/** Takes up to [want] of the day's shared email allowance; returns how many it got. */
async function reserve(db, want, max) {
  if (want <= 0) return 0;
  const ref = db.doc(`chat_config/email/days/${new Date().toISOString().slice(0, 10)}`);
  return db.runTransaction(async (tx) => {
    const d = await tx.get(ref);
    const sent = d.exists ? Number(d.get("sent") || 0) : 0;
    const n = Math.max(0, Math.min(want, max - sent));
    if (n > 0) tx.set(ref, { sent: sent + n, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return n;
  });
}

/* ── Nuru wallet people (not only ALKE members) ──────────────────────── */

export const INVITE_AGAIN = 14; // days from the first invite to the second (the last)
export const HOLDER_MIN = 100; // ALKE in their wallet to count as a holder (below: setup gas)

/**
 * Kedo's emails to Nuru wallet people (alke_config/lifecycle.invites / .holders):
 *   holder 1   once, to anyone holding [HOLDER_MIN]+ ALKE: who Kedo is, wallet
 *              safety, what's live and in development (an invite too, for
 *              holders who aren't Alkers yet — it counts as invite 1)
 *   invite 1-2 to wallet people who haven't joined the ALKE app: drill for
 *              free; a second [INVITE_AGAIN] days later; then never again
 *   p: { member, holder, createdAt }  state: their lifecycle record
 */
export function dueOutreach(p, state = {}, { now = Date.now(), holders = true, invites = true } = {}) {
  if (state.lastSentAt && now - state.lastSentAt < MIN_GAP) return null;
  const sent = new Set(state.outreach || []);
  if (holders && p.holder && !sent.has("holder1")) return { kind: "holder", step: 1 };
  if (!invites || p.member) return null;
  if (p.createdAt && now - p.createdAt < DAY) return null; // a wallet made today: let them settle in
  if (!sent.has("invite1")) return { kind: "invite", step: 1 };
  if (!sent.has("invite2") && state.invitedAt && now - state.invitedAt >= INVITE_AGAIN * DAY) return { kind: "invite", step: 2 };
  return null;
}

/** The record after an outreach email ([member]: already an Alker). */
export function afterOutreach(state = {}, due, { now = Date.now(), member = false } = {}) {
  const got = new Set(state.outreach || []);
  got.add(`${due.kind}${due.step}`);
  const next = { ...state, lastSentAt: now, lastKind: `${due.kind}${due.step}` };
  // A holder who isn't an Alker was invited in the holder email.
  if ((due.kind === "invite" && due.step === 1) || (due.kind === "holder" && !member)) {
    got.add("invite1");
    next.invitedAt = state.invitedAt || now;
  }
  next.outreach = [...got].sort();
  return next;
}

const ALK_RPC = "https://rpc.alkebuleum.com";
/** ALKE (native, Alkebuleum) at [addresses], or null when the node didn't answer. */
async function alkeBalance(addresses) {
  let total = 0n;
  for (const a of addresses) {
    let got = null;
    for (let i = 0; i < 3 && got == null; i++) {
      try {
        const r = await fetch(ALK_RPC, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [a, "latest"] }),
          signal: AbortSignal.timeout(8000),
        });
        const j = await r.json();
        if (typeof j.result === "string") got = BigInt(j.result);
      } catch {
        /* retry */
      }
    }
    if (got == null) return null;
    total += got;
  }
  return Number(total / 10n ** 12n) / 1e6;
}

/* ── The monthly network update ──────────────────────────────────────── */

export const UPDATE_MIN_ITEMS = 2; // fewer public milestones than this: no update that month
export const UPDATE_MAX_ITEMS = 8;
const AREA_ORDER = ["network", "dev", "community", "foundation", "team"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The month before [now] (UTC): {key "2026-12", name "December", start, end} in millis. */
export function lastMonth(now = Date.now()) {
  const d = new Date(now);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
  const s = new Date(start);
  return {
    key: `${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, "0")}`,
    name: MONTHS[s.getUTCMonth()],
    start,
    end: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1),
  };
}

/**
 * The update's sections from the month's log entries: public ones only, live
 * first, then in development, then planned; network work before apps.
 * Null when there's too little to say.
 */
export function pickUpdate(entries, monthName) {
  const pub = entries.filter((e) => e.public === true && e.title && e.summary);
  const rank = (e) => (AREA_ORDER.indexOf(e.area) + 10) % 10;
  const groups = [
    ["Live now", pub.filter((e) => e.status === "live" || e.status === "done")],
    ["In development", pub.filter((e) => e.status === "in_development")],
    ["Planned", pub.filter((e) => e.status === "planned")],
  ];
  let left = UPDATE_MAX_ITEMS;
  const sections = [];
  for (const [heading, list] of groups) {
    const items = list
      .sort((a, b) => rank(a) - rank(b) || ms(a.at) - ms(b.at))
      .slice(0, left)
      .map((e) => ({ title: e.title, summary: e.summary, ...(e.link ? { link: e.link } : {}) }));
    left -= items.length;
    if (items.length) sections.push({ heading, items });
  }
  const n = sections.reduce((k, s2) => k + s2.items.length, 0);
  return n >= UPDATE_MIN_ITEMS ? { month: monthName, sections } : null;
}

/* ── The daily run ───────────────────────────────────────────────────── */

/**
 * Sends today's lifecycle emails. Off unless alke_config/lifecycle.enabled;
 * the Nuru wallet people also need .invites / .holders.
 * [dryRun]: works out who'd get what, sends and writes nothing.
 */
export async function sendLifecycleEmails(db, brevoKey, { now = Date.now(), dryRun = false, forceUpdate = false } = {}) {
  const cfg = (await lifeRoot(db).get()).data() || {};
  if (!cfg.enabled && !dryRun) return { enabled: false };
  const only = Array.isArray(cfg.only) && cfg.only.length ? new Set(cfg.only.map(String)) : null;
  const exclude = new Set((Array.isArray(cfg.exclude) ? cfg.exclude : []).map(String));
  const communityId = String(cfg.communityId || DEFAULT_COMMUNITY);
  const emailCfg = (await db.doc("chat_config/email").get()).data() || {};
  const max = Math.min(
    Number.isFinite(Number(cfg.dailyMax)) ? Number(cfg.dailyMax) : DEFAULT_DAILY_MAX,
    Number.isFinite(Number(emailCfg.dailyMax)) ? Number(emailCfg.dailyMax) : DEFAULT_DAILY_MAX,
  );
  const live = (await db.doc("alke_network/live").get()).data() || {};
  const out = { checked: 0, due: 0, sent: 0, noEmail: 0, optedOut: 0, capped: 0, failed: 0, unknownBalance: 0, plan: [] };

  const inboxes = new Set(); // one email per address per run (people with several accounts)
  /** Checks, then sends [mail] to [id] and stores [next] as their record. */
  async function deliver(id, email, due, mail, stateRef, next) {
    if (!email) {
      out.noEmail++;
      return;
    }
    if (inboxes.has(email)) {
      out.sameInbox = (out.sameInbox || 0) + 1;
      return;
    }
    if ((await db.doc(`chat_bans/${id}`).get()).exists) return;
    const prefs = dryRun ? (await db.doc(`chat_config/email/prefs/${id}`).get()).data() || {} : await prefsOf(db, id);
    if (prefs.all === true || (prefs.off || []).includes(communityId)) {
      out.optedOut++;
      return;
    }
    inboxes.add(email);
    out.plan.push({ id, email: email.replace(/^(.).*@/, "$1…@"), kind: `${due.kind}${due.step}`, subject: mail.subject });
    if (dryRun) return;
    if ((await reserve(db, 1, max)) < 1) {
      out.capped++;
      return;
    }
    const unsubUrl = `${UNSUB_BASE}?${new URLSearchParams({ p: id, c: communityId, t: prefs.token })}`;
    try {
      await sendBrevo(brevoKey, {
        to: email,
        subject: mail.subject,
        html: emailHtml(mail, { unsubUrl }),
        senderName: "Kedo · ALKÉ Network",
        headers: { "List-Unsubscribe": `<${unsubUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      });
      const stamp = (v) => (typeof v === "number" ? Timestamp.fromMillis(v) : v);
      await stateRef.set({ ...next, lastSentAt: stamp(next.lastSentAt), ...(next.invitedAt ? { invitedAt: stamp(next.invitedAt) } : {}) }, { merge: false });
      out.sent++;
    } catch (e) {
      out.failed++;
      logger.warn("lifecycle email failed", { id, kind: due.kind, step: due.step, err: String(e?.message || e) });
    }
  }

  const members = await db.collection("alke_members").get();
  const memberIds = new Set(members.docs.map((m) => m.id));
  const done = new Set(); // one email per person per run

  // 0. The monthly network update (alke_config/lifecycle.updates, on .updateDay, default the 1st):
  //    to Alkers and to the holders Kedo introduced himself to ("short, factual updates").
  //    It goes first that day; the other emails wait for the next run.
  const updateDay = Number(cfg.updateDay) || 1;
  if ((cfg.updates || forceUpdate) && (new Date(now).getUTCDate() === updateDay || forceUpdate)) {
    const m = lastMonth(now);
    const snap = await db.collection("network_log").where("at", ">=", Timestamp.fromMillis(m.start)).where("at", "<", Timestamp.fromMillis(m.end)).get();
    const update = pickUpdate(snap.docs.map((d) => d.data()), m.name);
    out.update = update ? { month: m.key, items: update.sections.reduce((k, x) => k + x.items.length, 0) } : { month: m.key, skipped: "too few public entries" };
    if (update) {
      const holderStates = await lifeRoot(db).collection("members").where("outreach", "array-contains", "holder1").get();
      const ids = new Set([...memberIds, ...holderStates.docs.map((d) => d.id)]);
      for (const id of ids) {
        if ((only && !only.has(id)) || exclude.has(id)) continue;
        const stateRef = lifeRoot(db).collection("members").doc(id);
        const state = stateFromDoc((await stateRef.get()).data() || {});
        if ((state.updates || []).includes(m.key)) continue;
        out.due++;
        done.add(id);
        const member = memberIds.has(id);
        const person = await db.doc(`nuru_people/${id}`).get();
        const due = { kind: "update", step: m.key };
        const mail = compose(due, { name: person.exists ? person.get("name") : "", member, update });
        const next = { ...state, updates: [...(state.updates || []), m.key].slice(-24), lastSentAt: now, lastKind: `update${m.key}` };
        await deliver(id, await emailOf(db, id), due, mail, stateRef, next);
      }
    }
  }

  // 1. ALKE members: welcome, slowing down, welcome back.
  for (const m of members.docs) {
    const id = m.id;
    if ((only && !only.has(id)) || exclude.has(id) || done.has(id)) continue;
    out.checked++;
    const d = m.data();
    const member = { createdAt: ms(d.createdAt), lastSessionAt: ms(d.lastSessionAt), sessionCount: d.sessionCount || 0 };
    const stateRef = lifeRoot(db).collection("members").doc(id);
    const state = stateFromDoc((await stateRef.get()).data() || {});
    let prevSessionAt = null;
    if (member.lastSessionAt && now - member.lastSessionAt < DAY && member.sessionCount >= 2) {
      const two = await db.collection(`alke_members/${id}/sessions`).orderBy("startedAt", "desc").limit(2).get().catch(() => null);
      if (two && two.size === 2) prevSessionAt = ms(two.docs[1].get("startedAt"));
    }
    const due = dueEmail(member, state, { now, prevSessionAt });
    if (!due) continue;
    out.due++;
    done.add(id);
    const person = await db.doc(`nuru_people/${id}`).get();
    const mail = compose(due, {
      name: person.exists ? person.get("name") : "",
      streak: d.streak, bestStreak: d.bestStreak, sessions: d.sessionCount,
      members: live.members, phaseName: live.phaseName,
    });
    await deliver(id, await emailOf(db, id), due, mail, stateRef, afterSend(member, state, due, now));
  }

  // 2. Nuru wallet people: holders' introduction, invitations to ALKE.
  if (cfg.invites || cfg.holders || dryRun) {
    const holderMin = Number.isFinite(Number(cfg.holderMin)) ? Number(cfg.holderMin) : HOLDER_MIN;
    const wallets = await db.collection("ain_cache").get();
    for (const w of wallets.docs) {
      const ain = w.id;
      const v = w.data();
      const addrs = [v.aaWallet, v.signer, v.eoa].filter((a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a));
      if (!addrs.length) continue;
      const link = await db.doc(`nuru_wallets/${ain}`).get();
      const id = (link.exists && link.get("nuruId")) || ain; // the person (their Nuru ID once linked)
      if ((only && !only.has(id) && !only.has(ain)) || exclude.has(id) || exclude.has(ain) || done.has(id)) continue;
      out.checked++;
      const member = memberIds.has(id) || memberIds.has(ain);
      const stateRef = lifeRoot(db).collection("members").doc(id);
      const state = stateFromDoc((await stateRef.get()).data() || {});
      // Nothing left for this person: skip the chain read.
      const sent = new Set(state.outreach || []);
      if (sent.has("holder1") && (member || sent.has("invite2"))) continue;
      const balance = await alkeBalance([...new Set(addrs.map((a) => a.toLowerCase()))]);
      if (balance == null) {
        out.unknownBalance++;
        continue;
      }
      const due = dueOutreach({ member, holder: balance >= holderMin, createdAt: ms(v.createdAt) }, state, {
        now, holders: !!cfg.holders || dryRun, invites: !!cfg.invites || dryRun,
      });
      if (!due) continue;
      out.due++;
      done.add(id);
      const person = await db.doc(`nuru_people/${id}`).get();
      const name = (person.exists && person.get("name")) || v.firstName || "";
      const mail = compose(due, { name, member, members: live.members, phaseName: live.phaseName });
      const email = (await emailOf(db, id)) || cleanEmail(v.email);
      await deliver(id, email, due, mail, stateRef, afterOutreach(state, due, { now, member }));
    }
  }
  if (!dryRun) out.plan = out.plan.map(({ id, kind }) => ({ id, kind })); // the log keeps no addresses
  return out;
}

/** The stored record's times (Timestamps) as millis, for dueEmail / dueOutreach. */
export function stateFromDoc(data = {}) {
  return { ...data, lastSentAt: ms(data.lastSentAt), invitedAt: ms(data.invitedAt) };
}
