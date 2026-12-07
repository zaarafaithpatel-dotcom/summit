// SUMMIT. helper (Cloud Functions for Firebase, 2nd gen). Replaces the Cloudflare Worker (D50).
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
//   - 5 speeches per minute per visitor (counted in Firestore by a hash of the IP, never the IP itself).
//   - Audio type, real file signature and a 5 MB limit.
//   - At most 5 copies of the function run at once, and a spend cap on Cloud Functions in the
//     Firebase console pauses it if the budget is reached (set this up before going live).
// The AssemblyAI key and the invite code live in Secret Manager, never in the website or the repo.
// Nothing about the speech is stored or logged.

"use strict";

const crypto = require("node:crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { transcribe, HelperError } = require("./lib/transcribe");

initializeApp();

const ASSEMBLYAI_API_KEY = defineSecret("ASSEMBLYAI_API_KEY");
const INVITE_CODE = defineSecret("INVITE_CODE");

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
    // Our sites only. Change "summit-app" if the Firebase project ID ends up different.
    cors: ["https://zaarafaithpatel-dotcom.github.io", /^https:\/\/summit-app\.(web\.app|firebaseapp\.com)$/],
  },
  async (request) => {
    const ip = (request.rawRequest && request.rawRequest.ip) || "unknown";
    if (!(await underRateLimit(ip))) {
      throw new HttpsError("resource-exhausted", "Too many speeches in a short time. Wait a minute and try again.");
    }
    try {
      return await transcribe(request.data, {
        apiKey: ASSEMBLYAI_API_KEY.value(),
        inviteCode: INVITE_CODE.value(),
        fetch: globalThis.fetch,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      });
    } catch (err) {
      if (err instanceof HelperError) throw new HttpsError(err.code, err.message);
      // Never log audio, transcripts or keys. Log only the error type.
      console.log("transcribe_failed", err && err.message ? String(err.message).slice(0, 40) : "unknown");
      throw new HttpsError("internal", "Something went wrong on our side. Please try again in a minute.");
    }
  }
);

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
