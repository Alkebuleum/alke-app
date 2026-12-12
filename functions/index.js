/* ALKÉ Network server functions (codebase "alke"), deployed apart from
 * Nuru's own functions in the shared project:
 *
 *   firebase deploy --only functions:alke
 *
 * firebase.json in this folder's parent lists ONLY these functions, so a
 * deploy from here can't touch the project's rules, indexes or Nuru's code.
 */
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import Stripe from "stripe";
import { logger } from "firebase-functions/v2";
import { memberCreated, memberUpdated, recordBoost, recordSession, settleDay, updateLive } from "./core.js";
import { ACTIVE_AFTER, dayKey } from "./genesis.js";
import { migrationGuard, resolveMoved } from "./identity.js";
import { syncGames } from "./games.js";
import { notify, sendGameAlerts, sendSessionReminders } from "./notify.js";
import { adminAction as ambassadorAdmin, memberAction as ambassadorAction } from "./ambassador.js";
import { decideReview, handleStripeEvent, isAdmin, listReviews, startVerification, submitManual } from "./verification.js";
import { deleteMembership } from "./account.js";
import { addEmail, createAccount, reserveAlkerId, sendCode, verifyCode } from "./signup.js";
import { communityStatus, creditCommunity } from "./community.js";
import { sendLifecycleEmails } from "./lifecycle.js";
import { handleNetworkLog } from "./network_log.js";
import { quietThisWeek, teamAction } from "./team.js";

/* Secrets (firebase functions:secrets:set NAME):
 *   STRIPE_SECRET_KEY               Stripe secret key (Identity enabled)
 *   STRIPE_IDENTITY_WEBHOOK_SECRET  signing secret of the alkeStripeIdentity webhook
 *   ALKE_ID_HASH_SECRET             any long random string; keys the ID-number hash
 *   BREVO_API_KEY                   Brevo v3 API key (the same one Nuru sends email with) */
const STRIPE_KEY = defineSecret("STRIPE_SECRET_KEY");
const STRIPE_WEBHOOK = defineSecret("STRIPE_IDENTITY_WEBHOOK_SECRET");
const ID_HASH = defineSecret("ALKE_ID_HASH_SECRET");
const BREVO_KEY = defineSecret("BREVO_API_KEY");

initializeApp();
const db = getFirestore();
// Triggers stand down for the Alker ID migration's own writes (identity.js).
const duringMigration = migrationGuard(db);

/** A session started: log it for its day; History shows it as Pending. */
export const alkeOnSession = onDocumentCreated("alke_members/{id}/sessions/{n}", async (e) => {
  if (await duringMigration(e.time)) return;
  if (e.data) await recordSession(db, e.params.id, e.data.data());
});

/** A member joined: credit the inviter. An invite link from before the
    Alker ID switch (?ref=N…) is corrected to the inviter's Alker ID first. */
export const alkeOnMemberCreated = onDocumentCreated("alke_members/{id}", async (e) => {
  if (!e.data || (await duringMigration(e.time))) return;
  const m = { ...e.data.data() };
  const by = await resolveMoved(db, m.invitedBy);
  if (by !== m.invitedBy) {
    await e.data.ref.update({ invitedBy: by });
    m.invitedBy = by;
  }
  await memberCreated(db, e.params.id, m);
  if (m.invitedBy && m.invitedBy !== e.params.id) {
    await notify(db, m.invitedBy, {
      kind: "invite",
      title: "Someone joined with your invite",
      body: `${m.username || "A new member"} joined ALKE. Their invite becomes active after 3 drills.`,
      link: "/drill",
    });
  }
});

/** A member's sessions grew: an invite becomes active after a few sessions. */
export const alkeOnMemberUpdated = onDocumentUpdated("alke_members/{id}", async (e) => {
  if (await duringMigration(e.time)) return;
  const before = e.data.before.data() || {};
  const after = e.data.after.data() || {};
  await memberUpdated(db, e.params.id, before, after);
  if (after.invitedBy && after.invitedBy !== e.params.id && (before.sessionCount || 0) < ACTIVE_AFTER && (after.sessionCount || 0) >= ACTIVE_AFTER) {
    await notify(db, after.invitedBy, {
      kind: "invite",
      title: "An invite is now active",
      body: `${after.username || "Your invite"} finished 3 drills. You now earn the invite match on their drills.`,
      link: "/drill",
    });
  }
});

/** 00:10 UTC: settle yesterday's drills and invite matches. */
export const alkeDaily = onSchedule({ schedule: "10 0 * * *", timeZone: "UTC", timeoutSeconds: 540, memory: "1GiB" }, async () => {
  const day = dayKey(Date.now() - 24 * 60 * 60 * 1000);
  logger.info("settle", await settleDay(db, day));
});

/** Every 10 minutes: the live figures the Drill screen shows. */
export const alkeLive = onSchedule({ schedule: "every 10 minutes", timeoutSeconds: 120 }, async () => {
  await updateLive(db);
});

/** The signed-in member's Nuru ID (the `nid` claim nuruAuth puts on the session). */
function memberId(req) {
  const id = req.auth?.token?.nid;
  if (!id || typeof id !== "string") throw new HttpsError("unauthenticated", "Sign in to ALKE first.");
  return id;
}

/** Game results and progress from the app: checked, recorded, returned. */
export const alkeGameSync = onCall({ enforceAppCheck: false }, async (req) => {
  return syncGames(db, memberId(req), req.data || {});
});

/** A 25-tap combo on the drilling rig: one tap boost for today, capped per day. */
export const alkeBoost = onCall(async (req) => {
  return recordBoost(db, memberId(req));
});

/** Every 15 minutes: "your next session is ready" for sessions that just ended. */
export const alkeReminders = onSchedule({ schedule: "every 15 minutes", timeoutSeconds: 300 }, async () => {
  logger.info("reminders", await sendSessionReminders(db));
});

/** 09:00 UTC: Kedo's lifecycle emails (welcome, slowing down, welcome back).
 *  Off until alke_config/lifecycle.enabled (lifecycle.js). */
export const alkeLifecycle = onSchedule({ schedule: "0 9 * * *", timeZone: "UTC", timeoutSeconds: 540, secrets: [BREVO_KEY] }, async () => {
  logger.info("lifecycle", await sendLifecycleEmails(db, BREVO_KEY.value()));
});

/** 17:00 UTC: today's games, for members who turned game alerts on. */
export const alkeGameAlerts = onSchedule({ schedule: "0 17 * * *", timeZone: "UTC", timeoutSeconds: 300 }, async () => {
  logger.info("game alerts", await sendGameAlerts(db));
});

/* ── Personhood check ─────────────────────────────────────────────────── */

export const alkeVerifyStart = onCall({ secrets: [STRIPE_KEY] }, async (req) => {
  return startVerification(db, STRIPE_KEY.value(), memberId(req), req.data || {});
});

export const alkeVerifySubmit = onCall({ secrets: [ID_HASH] }, async (req) => {
  return submitManual(db, ID_HASH.value(), memberId(req), req.data || {});
});

/** Stripe → here: Identity session events (verified, needs input, canceled). */
export const alkeStripeIdentity = onRequest({ secrets: [STRIPE_KEY, STRIPE_WEBHOOK, ID_HASH] }, async (req, res) => {
  let event;
  try {
    event = new Stripe(STRIPE_KEY.value()).webhooks.constructEvent(req.rawBody, req.get("stripe-signature"), STRIPE_WEBHOOK.value());
  } catch (e) {
    logger.warn("stripe signature", String(e?.message || e));
    res.status(400).send("bad signature");
    return;
  }
  try {
    logger.info("stripe identity", await handleStripeEvent(db, STRIPE_KEY.value(), ID_HASH.value(), event));
    res.json({ received: true });
  } catch (e) {
    logger.error("stripe identity failed", String(e?.message || e));
    res.status(500).send("error");
  }
});

/* The ALKE team (alke_admins/{nuruId} exists) reviews manual submissions. */
async function adminId(req) {
  const id = memberId(req);
  if (!(await isAdmin(db, id))) throw new HttpsError("permission-denied", "Only the ALKE team can do this.");
  return id;
}

/* Ambassador Program: one callable for members, one for the team. */
export const alkeAmbassador = onCall({ secrets: [BREVO_KEY] }, async (req) =>
  ambassadorAction(db, memberId(req), req.data || {}, { email: req.auth?.token?.email || "", brevoKey: BREVO_KEY.value() }),
);
export const alkeAmbassadorAdmin = onCall(async (req) => ambassadorAdmin(db, await adminId(req), req.data || {}));

export const alkeIsAdmin = onCall(async (req) => ({ admin: await isAdmin(db, memberId(req)) }));
export const alkeReviewList = onCall(async (req) => {
  await adminId(req);
  return { reviews: await listReviews(db) };
});
export const alkeReviewDecide = onCall(async (req) => decideReview(db, await adminId(req), req.data || {}));

/* ── Sign-up (functions/signup.js) ────────────────────────────────────── */

/** A 6-digit code to the email (no sign-in needed). Rate-limited per email and per IP. */
export const alkeEmailCode = onCall({ secrets: [BREVO_KEY] }, async (req) => {
  const email = req.data?.email || (req.auth ? req.auth.token?.email : "");
  return sendCode(db, BREVO_KEY.value(), email, req.rawRequest?.ip || "");
});

/** Checks the code: a ticket for a new account, or what to do for an existing one. */
export const alkeEmailVerify = onCall(async (req) => verifyCode(db, req.data || {}, req.auth || null));

/** Creates the email + password login, already verified, from a ticket. */
export const alkeCreateAccount = onCall(async (req) => createAccount(db, req.data || {}));

/** Puts a confirmed email (code checked) on a sign-in that has none, e.g. a wallet person from Nuru. */
export const alkeAddEmail = onCall(async (req) => addEmail(db, req.data || {}, req.auth || null));

/** The member's reserved Alker ID (ALK-0000-0000-0000), reserved on the first call.
    Only the server writes it or its Nuru ID / AIN link (alke_config, and a
    field the rules don't let the app change). */
export const alkeAlkerId = onCall(async (req) => reserveAlkerId(db, memberId(req)));

/** Join the Community: { channel } → credits 300 ALKE once per channel; {} → what's done. */
export const alkeCommunity = onCall(async (req) => {
  const id = memberId(req);
  return req.data?.channel ? creditCommunity(db, id, String(req.data.channel)) : communityStatus(db, id);
});

/* ── Account ──────────────────────────────────────────────────────────── */

export const alkeDeleteAccount = onCall({ secrets: [STRIPE_KEY], timeoutSeconds: 300 }, async (req) => {
  return deleteMembership(db, STRIPE_KEY.value(), memberId(req), req.data || {});
});

// The Alke Network activity log, for AI agents with their own key (private:
// nothing without a key; keys made with tools/network-log.mjs keys create).
export const alkeNetworkLog = onRequest({ maxInstances: 2, timeoutSeconds: 30 }, async (req, res) => {
  try {
    const { status, body } = await handleNetworkLog(db, req);
    res.status(status).json(body);
  } catch (e) {
    logger.error("network log failed", { err: String(e?.message || e) });
    res.status(500).json({ error: "Something went wrong" });
  }
});

// The ALKÉ team portal: the core team and leads log activity (Settings → ALKÉ team).
export const alkeTeam = onCall(async (req) => teamAction(db, memberId(req), req.data || {}));

// Fridays 15:00 UTC: a push to team members who haven't logged anything this week.
export const alkeTeamReminder = onSchedule({ schedule: "0 15 * * 5", timeZone: "UTC" }, async () => {
  const ids = await quietThisWeek(db);
  for (const id of ids) {
    await notify(db, id, {
      kind: "team",
      title: "Anything to log this week?",
      body: "Add what the team did this week to the network's activity log. It takes a minute.",
      link: "/team/activity",
    });
  }
  logger.info("team reminder", { sent: ids.length });
});
