// Soundcheck helper core: checks one recorded speech and turns it into a word-for-word transcript.
// READ BEFORE MERGING (B17): this file handles API keys and user audio.
//
// Kept separate from Firebase so it can be tested without the Firebase tools: everything it needs
// (the key, the invite code, fetch and a sleep function) is passed in.
//
// Steps: invite code -> audio size, type and real file signature -> AssemblyAI upload ->
// transcript with filler words kept -> delete the transcript at AssemblyAI -> return the words.
// Nothing is stored here, and nothing about the speech is ever logged.

"use strict";

const crypto = require("node:crypto");

const ASSEMBLYAI_BASE = "https://api.assemblyai.com";
const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // about 2 minutes of compressed speech is under 2 MB
const ALLOWED_AUDIO_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-m4a", "audio/aac"];
const POLL_INTERVAL_MS = 1500;
const MAX_POLLS = 40; // about 60 seconds

// A user-facing problem: `code` maps to a Firebase error code, `message` is shown to the user.
class HelperError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/**
 * @param {object} input   { audioBase64, mimeType, inviteCode } from the website
 * @param {object} deps    { apiKey, inviteCode, fetch, sleep }
 * @returns {Promise<{text: string, words: Array, durationSeconds: number|null, model: string|null}>}
 */
async function transcribe(input, deps) {
  const { apiKey, inviteCode: realInvite, fetch, sleep } = deps;
  if (!apiKey || !realInvite) throw new HelperError("failed-precondition", "The helper isn't set up yet (missing settings).");

  const data = input && typeof input === "object" ? input : {};

  // 1. Invite code (friends test). App Check has already run before this, so a script can't guess codes cheaply.
  //    With public tries switched on (D56), no code at all is allowed; a wrong code is still refused.
  checkInvite(data.inviteCode, realInvite, Boolean(deps.allowPublic));

  // 2. Audio type, size and real file signature (the declared type alone can lie).
  const type = String(data.mimeType || "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_TYPES.includes(type)) throw new HelperError("invalid-argument", "That file type isn't supported.");
  const b64 = typeof data.audioBase64 === "string" ? data.audioBase64 : "";
  if (b64.length > Math.ceil(MAX_AUDIO_BYTES / 3) * 4 + 4) throw new HelperError("invalid-argument", "That recording is too large.");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) throw new HelperError("invalid-argument", "That recording couldn't be read.");
  const audio = Buffer.from(b64, "base64");
  if (audio.length === 0) throw new HelperError("invalid-argument", "The recording was empty.");
  if (audio.length > MAX_AUDIO_BYTES) throw new HelperError("invalid-argument", "That recording is too large.");
  if (!looksLikeAudio(audio)) throw new HelperError("invalid-argument", "That file doesn't look like a recording.");

  // 3. Transcribe, then delete the transcript at AssemblyAI (B12: nothing kept).
  const auth = { authorization: apiKey };
  const getJson = async (url, init) => {
    const res = await fetch(url, init);
    if (!res.ok) throw new Error("upstream_" + res.status);
    return res.json();
  };

  const upload = await getJson(ASSEMBLYAI_BASE + "/v2/upload", { method: "POST", headers: { ...auth, "content-type": "application/octet-stream" }, body: audio });
  if (!upload.upload_url) throw new Error("upload_failed");

  const job = await getJson(ASSEMBLYAI_BASE + "/v2/transcript", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({
      audio_url: upload.upload_url,
      speech_models: ["assemblyai-stt-3-7"],
      disfluencies: true, // keep "um", "uh", repetitions and false starts (D13)
      language_code: "en", // English only at launch (assumption)
    }),
  });
  if (!job.id) throw new Error("submit_failed");

  let result = null;
  try {
    for (let i = 0; i < MAX_POLLS; i++) {
      await sleep(POLL_INTERVAL_MS);
      const t = await getJson(ASSEMBLYAI_BASE + "/v2/transcript/" + encodeURIComponent(job.id), { headers: auth });
      if (t.status === "completed" || t.status === "error") { result = t; break; }
    }
  } finally {
    // Delete whatever happened, so neither the transcript nor the uploaded audio stays at AssemblyAI.
    await fetch(ASSEMBLYAI_BASE + "/v2/transcript/" + encodeURIComponent(job.id), { method: "DELETE", headers: auth }).catch(() => {});
  }

  if (!result) throw new HelperError("deadline-exceeded", "Transcription took too long. Please try again.");
  if (result.status === "error") throw new HelperError("invalid-argument", "We couldn't transcribe that recording. Try speaking closer to the mic.");

  const words = Array.isArray(result.words)
    ? result.words.map((w) => ({ text: String(w.text), start: Number(w.start), end: Number(w.end), confidence: Number(w.confidence) }))
    : [];
  return {
    text: typeof result.text === "string" ? result.text : "",
    words,
    durationSeconds: typeof result.audio_duration === "number" ? result.audio_duration : null,
    model: result.speech_model_used || null,
  };
}

// Who is calling: "tester" (right invite code) or "public" (no code, only when public tries are on).
// A wrong code is always refused, so a tester's typo shows up instead of silently using the public allowance.
function checkInvite(rawInvite, realInvite, allowPublic) {
  const invite = typeof rawInvite === "string" ? rawInvite.trim() : "";
  if (invite.length === 0) {
    if (allowPublic) return "public";
    throw new HelperError("permission-denied", "An invite code is needed for now.");
  }
  if (invite.length > 200 || !sameText(invite, realInvite)) throw new HelperError("permission-denied", "That invite code doesn't match.");
  return "tester";
}

// Checks the first bytes for a real audio container: WebM/Matroska, Ogg, MP4/M4A, WAV, MP3 or AAC.
function looksLikeAudio(b) {
  if (b.length < 12) return false;
  const ascii = (start, text) => [...text].every((c, i) => b[start + i] === c.charCodeAt(0));
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return true; // WebM
  if (ascii(0, "OggS")) return true;
  if (ascii(4, "ftyp")) return true; // MP4 / M4A
  if (ascii(0, "RIFF") && ascii(8, "WAVE")) return true;
  if (ascii(0, "ID3")) return true; // MP3 with tags
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return true; // MP3 or AAC frame
  return false;
}

// Compares two strings without leaking how many characters matched.
function sameText(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb) && String(a).length > 0;
}

module.exports = { transcribe, checkInvite, looksLikeAudio, sameText, HelperError, MAX_AUDIO_BYTES };
