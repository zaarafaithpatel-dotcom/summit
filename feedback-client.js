// Connects the app's review screen to the Firebase helper: transcribe() turns a recording into words,
// feedback() turns those words into a lesson. Only called after the person taps "Get AI feedback".
//
// Security (D35): App Check proves the call comes from our website, and every call asks for a fresh
// single-use token because the helper uses replay protection. Firebase only loads once
// firebase-config.js has an App Check site key.

const FIREBASE_VERSION = "12.0.0";
const CDN = "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/";

const settings = window.SOUNDCHECK_FIREBASE || {};
const ready = Boolean(settings.config && settings.config.projectId && settings.config.apiKey && settings.appCheckSiteKey);

let callTranscribe = null;
let callFeedback = null;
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
  callFeedback = httpsCallable(functions, "feedback", { limitedUseAppCheckTokens: true, timeout: 70000 });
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
  "functions/deadline-exceeded": "That took too long. Please try again.",
  "functions/unavailable": "Feedback is taking a break. Try again in a few minutes.",
};

// getCall is a function because the callables only exist once Firebase has loaded.
async function run(getCall, payload) {
  if (!ready) throw new Error("This page isn't connected yet.");
  await connecting;
  if (loadError || !getCall()) throw new Error("Couldn't load the feedback helper. Check your connection and reload.");
  try {
    const result = await getCall()(payload);
    return result.data || {};
  } catch (err) {
    const code = err && err.code;
    const known = Object.prototype.hasOwnProperty.call(MESSAGES, code) ? MESSAGES[code] : undefined;
    if (known) throw new Error(known);
    if (known === null && err.message) throw new Error(err.message);
    throw new Error("Something went wrong on our side. Please try again in a minute.");
  }
}

async function transcribe(blob, inviteCode) {
  const audioBase64 = await toBase64(blob);
  return run(() => callTranscribe, { audioBase64, mimeType: blob.type || "audio/webm", inviteCode });
}

function feedback(details, inviteCode) {
  return run(() => callFeedback, { ...details, inviteCode });
}

window.SoundcheckFeedback = { ready, transcribe, feedback };
window.dispatchEvent(new Event("soundcheck-feedback-ready"));
