// Connects the website to the Firebase helper (D50, D54). Used by the transcription test page and,
// for the Dec 22 public tries (D42, D56, P27), by the app's review screen.
// Loaded as a module. Exposes window.SummitTranscribe.send(blob, inviteCode). The invite code is
// optional: with none, the helper treats the call as a public try (only when PUBLIC_TRIES is on).
//
// Security (D35):
//   - App Check (reCAPTCHA Enterprise) proves the call comes from our website.
//   - The helper uses replay protection (consumeAppCheckToken), so every call asks for a fresh
//     single-use token (limitedUseAppCheckTokens: true). Without it, the helper rejects the call.
//   - Firebase is only loaded once the public config and site key exist (see firebase-config.js).

const FIREBASE_VERSION = "12.0.0";
const CDN = "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/";

const settings = window.SUMMIT_FIREBASE || {};
const ready = Boolean(settings.config && settings.config.projectId && settings.config.apiKey && settings.appCheckSiteKey);

let callTranscribe = null;
let loadError = null;

async function connect() {
  const [{ initializeApp }, { initializeAppCheck, ReCaptchaEnterpriseProvider }, { getFunctions, httpsCallable }] = await Promise.all([
    import(CDN + "firebase-app.js"),
    import(CDN + "firebase-app-check.js"),
    import(CDN + "firebase-functions.js"),
  ]);
  const app = initializeApp(settings.config);
  // Auto-refresh stays off: every call below fetches its own single-use token anyway, and background
  // refreshes (about twice an hour per open page) would spend reCAPTCHA assessments for nothing.
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(settings.appCheckSiteKey),
    isTokenAutoRefreshEnabled: false,
  });
  const functions = getFunctions(app, settings.functionsRegion || "us-central1");
  callTranscribe = httpsCallable(functions, "transcribe", { limitedUseAppCheckTokens: true, timeout: 130000 });
}

const connecting = ready ? connect().catch(function (err) { loadError = err; }) : Promise.resolve();

// Reads the recording as base64 (the helper's callable takes JSON, not raw bytes).
function toBase64(blob) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () {
      const s = String(reader.result || "");
      resolve(s.slice(s.indexOf(",") + 1));
    };
    reader.onerror = function () { reject(new Error("The recording couldn't be read.")); };
    reader.readAsDataURL(blob);
  });
}

// Plain-language messages for the helper's error codes. Never shows raw server details.
const MESSAGES = {
  "functions/permission-denied": "That invite code doesn't match.",
  "functions/resource-exhausted": null, // the helper's limit messages are already kind and specific (P25)
  "functions/invalid-argument": null, // the helper's own message is already plain language
  "functions/failed-precondition": "The helper isn't fully set up yet.",
  "functions/unauthenticated": "The website check (App Check) didn't pass. Reload the page and try again.",
  "functions/deadline-exceeded": "The transcription took too long. Try a shorter recording.",
  "functions/unavailable": "Couldn't reach the helper. Check your connection.",
};

async function send(blob, inviteCode) {
  if (!ready) throw new Error("This page isn't connected to Firebase yet.");
  await connecting;
  if (loadError || !callTranscribe) throw new Error("Couldn't load Firebase. Check your connection and reload.");
  const audioBase64 = await toBase64(blob);
  try {
    const payload = { audioBase64, mimeType: blob.type || "audio/webm" };
    if (inviteCode) payload.inviteCode = inviteCode;
    const result = await callTranscribe(payload);
    return result.data || {};
  } catch (err) {
    const code = err && err.code;
    const known = Object.prototype.hasOwnProperty.call(MESSAGES, code) ? MESSAGES[code] : undefined;
    if (known) throw new Error(known);
    if (known === null && err.message) throw new Error(err.message);
    throw new Error("Something went wrong on our side. Please try again in a minute.");
  }
}

window.SummitTranscribe = { ready, send };
window.dispatchEvent(new Event("summit-transcribe-ready"));
