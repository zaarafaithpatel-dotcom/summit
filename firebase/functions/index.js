// Soundcheck helper (Cloud Functions for Firebase, 2nd gen). Replaces the Cloudflare Worker (D50).
// READ BEFORE MERGING (B17): this file handles API keys and user audio.
//
// `transcribe` is a callable function. The website calls it with the Firebase JS SDK:
//   httpsCallable(functions, "transcribe")({ audioBase64, mimeType, inviteCode })
// and gets back { text, words, durationSeconds, model }.
//
// Protection (D24, carried over; D35 security check):
//   - App Check (reCAPTCHA Enterprise) must pass, and each token works once (replay protection).
//     This replaces Turnstile and runs before anything else, so invite codes can't be guessed by script.
//   - Invite code for the friends test (real sign-in replaces it at launch, D48).
//   - Public tries (D56, P25): only when the PUBLIC_TRIES setting is true (default false), a visitor with
//     no invite code gets a few transcripts a day, with a site-wide daily stop (lib/public-limits.js).
//     A wrong invite code is still refused. A failed transcription gives the allowance back.
//   - 5 speeches per minute per visitor (counted in Firestore by a hash of the IP, never the IP itself).
//   - Audio type, real file signature and a 5 MB limit.
//   - At most 5 copies of the function run at once, and a spend cap on Cloud Functions in the
//     Firebase console pauses it if the budget is reached (set this up before going live).
// The AssemblyAI key and the invite code live in Secret Manager, never in the website or the repo.
// Nothing about the speech is stored or logged.

"use strict";

const crypto = require("node:crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString, defineBoolean } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { transcribe, checkInvite, HelperError, sameText } = require("./lib/transcribe");
const { visitorDocId, siteDocId, decidePublic, limitMessage } = require("./lib/public-limits");
const { getFeedback, FeedbackError } = require("./lib/feedback");
const { dailyDocId, nextDailyCount } = require("./lib/limits");

initializeApp();

const ASSEMBLYAI_API_KEY = defineSecret("ASSEMBLYAI_API_KEY");
const INVITE_CODE = defineSecret("INVITE_CODE");
// Week 3 (D20). Deploying `feedback` needs this secret to exist, so the week 2 deploy runs
// `firebase deploy --only functions:transcribe` until the founder approves paying for OpenAI.
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
// No default on purpose: the model is picked after E3 (D41), and the deploy asks for it.
const FEEDBACK_MODEL = defineString("FEEDBACK_MODEL");
// Off until the founder switches it on for the Dec 22 reveal: put PUBLIC_TRIES=true in
// firebase/functions/.env.summit-app-c1417 (not a secret), then deploy. Delete the line and deploy to switch off.
const PUBLIC_TRIES = defineBoolean("PUBLIC_TRIES", { default: false });

const RATE_LIMIT = 5; // speeches
const RATE_WINDOW_MS = 60 * 1000; // per minute

exports.transcribe = onCall(
  {
    region: "us-central1",
    enforceAppCheck: true, // reject calls without a valid App Check token
    consumeAppCheckToken: true, // each token works once
    secrets: [ASSEMBLYAI_API_KEY, INVITE_CODE],
    timeoutSeconds: 120,
    memory: "256MiB",
    maxInstances: 5,
    // Our sites only: GitHub Pages and the Firebase project summit-app-c1417.
    cors: ["https://zaarafaithpatel-dotcom.github.io", /^https:\/\/summit-app-c1417\.(web\.app|firebaseapp\.com)$/],
  },
  async (request) => {
    const ip = (request.rawRequest && request.rawRequest.ip) || "unknown";
    if (!(await underRateLimit(ip))) {
      throw new HttpsError("resource-exhausted", "Too many speeches in a short time. Wait a minute and try again.");
    }
    const allowPublic = PUBLIC_TRIES.value() === true;
    let tier;
    try {
      tier = checkInvite(request.data && request.data.inviteCode, INVITE_CODE.value(), allowPublic);
    } catch (err) {
      if (err instanceof HelperError) throw new HttpsError(err.code, err.message);
      throw new HttpsError("internal", "Something went wrong on our side. Please try again in a minute.");
    }
    let publicLeft = null;
    if (tier === "public") {
      const decision = await reservePublicTry(ip);
      if (!decision.allowed) throw new HttpsError("resource-exhausted", limitMessage(decision.reason));
      publicLeft = decision.left;
    }
    try {
      const out = await transcribe(request.data, {
        apiKey: ASSEMBLYAI_API_KEY.value(),
        inviteCode: INVITE_CODE.value(),
        allowPublic,
        fetch: globalThis.fetch,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      });
      return publicLeft === null ? out : { ...out, publicLeft };
    } catch (err) {
      // A transcript that never arrived shouldn't use up a public try.
      if (tier === "public") await refundPublicTry(ip).catch(() => {});
      if (err instanceof HelperError) throw new HttpsError(err.code, err.message);
      // Never log audio, transcripts or keys. Log only the error type.
      console.log("transcribe_failed", err && err.message ? String(err.message).slice(0, 40) : "unknown");
      throw new HttpsError("internal", "Something went wrong on our side. Please try again in a minute.");
    }
  }
);

// `feedback` (D20, week 3; DRAFT on branch claude/ai-feedback, founder approved wiring it on the branch Dec 9).
// The website calls it after `transcribe`:
//   httpsCallable(functions, "feedback")({ transcript, prompt, kind, tone, metrics, inviteCode })
// and gets back { lesson: { strength, fixes[2], drill } } or { skipped: "too-short" }.
// Same protection as `transcribe`, plus the D33 daily AI limit (1 speech + 1 drill a day per visitor).
// AI coaching stays invite-only until accounts (D56): the invite code is required.
exports.feedback = onCall(
  {
    region: "us-central1",
    enforceAppCheck: true,
    consumeAppCheckToken: true,
    secrets: [OPENAI_API_KEY, INVITE_CODE],
    timeoutSeconds: 60,
    memory: "256MiB",
    maxInstances: 5,
    cors: ["https://zaarafaithpatel-dotcom.github.io", /^https:\/\/summit-app-c1417\.(web\.app|firebaseapp\.com)$/],
  },
  async (request) => {
    const data = request.data && typeof request.data === "object" ? request.data : {};
    const invite = typeof data.inviteCode === "string" ? data.inviteCode : "";
    if (invite.length > 200 || !sameText(invite, INVITE_CODE.value())) {
      throw new HttpsError("permission-denied", "That invite code doesn't match.");
    }
    const ip = (request.rawRequest && request.rawRequest.ip) || "unknown";
    if (!(await underRateLimit(ip))) {
      throw new HttpsError("resource-exhausted", "Too many requests in a short time. Wait a minute and try again.");
    }
    // An Open Mic shares the daily speech allowance (D33), so the limit can't be doubled by switching modes.
    const kind = data.kind === "drill" ? "drill" : "speech";
    const dailyRef = getFirestore().collection("dailyAi").doc(dailyDocId(ip, kind, Date.now()));
    if (!(await takeDailyAllowance(dailyRef, kind))) {
      throw new HttpsError("resource-exhausted", kind === "drill"
        ? "You've used today's AI check for the drill. Your um count still works, and AI feedback is back tomorrow."
        : "You've used today's AI check for a speech. Your transcript and counts still work, and AI feedback is back tomorrow.");
    }
    try {
      const out = await getFeedback(data, { apiKey: OPENAI_API_KEY.value(), model: FEEDBACK_MODEL.value(), fetch: globalThis.fetch });
      if (out.skipped) await giveBackDailyAllowance(dailyRef); // too short: no AI call was made
      return out;
    } catch (err) {
      await giveBackDailyAllowance(dailyRef); // the AI didn't deliver, so it doesn't count
      if (err instanceof FeedbackError) throw new HttpsError(err.code, err.message);
      console.log("feedback_failed", err && err.message ? String(err.message).slice(0, 40) : "unknown");
      throw new HttpsError("internal", "Something went wrong on our side. Your transcript and counts are still here.");
    }
  }
);

async function takeDailyAllowance(ref, kind) {
  return getFirestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = nextDailyCount(snap.exists ? snap.data() : null, kind);
    if (!next.allowed) return false;
    tx.set(ref, { count: next.count, expireAt: Timestamp.fromMillis(Date.now() + 2 * 24 * 60 * 60 * 1000) });
    return true;
  });
}

async function giveBackDailyAllowance(ref) {
  await ref.update({ count: FieldValue.increment(-1) }).catch(() => {});
}

// Fixed one-minute window per visitor. The document id is a salted hash of the IP, and
// `expireAt` lets a Firestore TTL policy delete old counters automatically.
async function underRateLimit(ip) {
  const id = crypto.createHash("sha256").update("summit-rate:" + ip).digest("hex").slice(0, 32);
  const ref = getFirestore().collection("rateLimits").doc(id);
  const now = Date.now();
  return getFirestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : null;
    if (!d || now - d.windowStart >= RATE_WINDOW_MS) {
      tx.set(ref, { windowStart: now, count: 1, expireAt: Timestamp.fromMillis(now + 10 * 60 * 1000) });
      return true;
    }
    if (d.count >= RATE_LIMIT) return false;
    tx.update(ref, { count: FieldValue.increment(1) });
    return true;
  });
}

// Public tries (D56, P25): one counter per visitor per Los Angeles day (salted IP hash) and one for the whole
// site, updated together in a transaction. `expireAt` lets the same Firestore TTL policy clean them up.
async function reservePublicTry(ip) {
  const db = getFirestore();
  const now = Date.now();
  const visitorRef = db.collection("publicTries").doc(visitorDocId(ip, now));
  const siteRef = db.collection("publicTries").doc(siteDocId(now));
  const expireAt = Timestamp.fromMillis(now + 2 * 24 * 60 * 60 * 1000);
  return db.runTransaction(async (tx) => {
    const [v, s] = await Promise.all([tx.get(visitorRef), tx.get(siteRef)]);
    const decision = decidePublic(v.exists ? v.data() : null, s.exists ? s.data() : null);
    if (decision.allowed) {
      tx.set(visitorRef, { count: decision.visitorCount, expireAt });
      tx.set(siteRef, { count: decision.siteCount, expireAt });
    }
    return decision;
  });
}

async function refundPublicTry(ip) {
  const db = getFirestore();
  const now = Date.now();
  const refs = [db.collection("publicTries").doc(visitorDocId(ip, now)), db.collection("publicTries").doc(siteDocId(now))];
  await db.runTransaction(async (tx) => {
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    snaps.forEach((snap, i) => {
      const c = snap.exists ? snap.data().count : 0;
      if (Number.isInteger(c) && c > 0) tx.update(refs[i], { count: c - 1 });
    });
  });
}
