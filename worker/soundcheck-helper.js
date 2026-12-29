// Soundcheck helper (Cloudflare Worker)
// READ BEFORE MERGING (B17): this file handles API keys and user audio.
//
// What it does: receives one recorded speech from the Soundcheck website, sends it to
// AssemblyAI for a word-for-word transcript (filler words kept), deletes the transcript
// from AssemblyAI, and returns the words to the browser. Nothing is stored here.
//
// Protection (D24, security check 12-02): only our website's address may call it, every request
// needs a fresh Turnstile token issued on our site for the "transcribe" action (checked before the
// invite code, so codes can't be guessed by script), audio type, real file signature and size are
// checked while reading, and an optional rate limiter caps requests per visitor. The API key lives only in Cloudflare
// secrets, never in the website or the repo.
//
// Settings (Cloudflare dashboard > Workers & Pages > soundcheck-helper > Settings > Variables and Secrets):
//   ASSEMBLYAI_API_KEY  secret  AssemblyAI key
//   INVITE_CODE         secret  code shared with friend testers
//   TURNSTILE_SECRET    secret  Turnstile widget secret key
//   ALLOWED_ORIGINS     text    comma-separated, e.g. https://zaarafaithpatel-dotcom.github.io
//   RATE_LIMITER        binding optional (needs wrangler; see worker/README.md)

const ASSEMBLYAI_BASE = "https://api.assemblyai.com";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // about 2 minutes of compressed speech is under 2 MB
const ALLOWED_AUDIO_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-m4a", "audio/aac"];
const POLL_INTERVAL_MS = 1500;
const MAX_POLLS = 40; // about 60 seconds; keeps total subrequests under the free plan's 50

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = allowedOrigins(env);
    const cors = corsHeaders(origin, allowed);

    if (request.method === "OPTIONS") {
      return allowed.includes(origin) ? new Response(null, { status: 204, headers: cors }) : new Response(null, { status: 403 });
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true }, 200, cors);
    }
    if (url.pathname !== "/transcribe") return json({ error: "Not found." }, 404, cors);
    if (request.method !== "POST") return json({ error: "Use POST." }, 405, cors);

    try {
      return await handleTranscribe(request, env, origin, allowed, cors);
    } catch (err) {
      // Never log audio, transcripts or keys. Log only the error type.
      console.log("transcribe_failed", err && err.name);
      return json({ error: "Something went wrong on our side. Please try again in a minute." }, 502, cors);
    }
  },
};

async function handleTranscribe(request, env, origin, allowed, cors) {
  // 1. Only our own website may call the helper.
  if (!allowed.includes(origin)) return json({ error: "This helper only works from the Soundcheck website." }, 403, cors);

  // 2. Server must be configured.
  if (!env.ASSEMBLYAI_API_KEY || !env.INVITE_CODE || !env.TURNSTILE_SECRET) {
    return json({ error: "The helper isn't set up yet (missing settings)." }, 500, cors);
  }

  // 3. Rate limit per visitor, if the binding is set up.
  const visitor = request.headers.get("CF-Connecting-IP") || "unknown";
  if (env.RATE_LIMITER) {
    const { success } = await env.RATE_LIMITER.limit({ key: "transcribe:" + visitor });
    if (!success) return json({ error: "Too many speeches in a short time. Wait a minute and try again." }, 429, cors);
  }

  // 4. Turnstile first, so nobody can guess invite codes with a script: every guess costs a human check.
  //    The token must come from our own site and from the transcribe button (hostname and action).
  const token = request.headers.get("X-Turnstile-Token") || "";
  if (!token || token.length > 2048) return json({ error: "Please complete the check box before sending." }, 400, cors);
  const human = await verifyTurnstile(token, env.TURNSTILE_SECRET, visitor, allowedHostnames(allowed));
  if (!human) return json({ error: "The human check expired or failed. Please try again." }, 403, cors);

  // 5. Invite code (friends test).
  const invite = decodeInvite(request.headers.get("X-Invite-Code") || "");
  if (invite.length > 200 || !(await sameText(invite, env.INVITE_CODE))) return json({ error: "That invite code doesn't match." }, 401, cors);

  // 6. Audio type and size. The size is enforced while reading, so a huge upload is cut off early,
  //    and the first bytes must really look like an audio file (the declared type alone can lie).
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_TYPES.includes(type)) return json({ error: "That file type isn't supported." }, 415, cors);
  const declared = Number(request.headers.get("Content-Length") || "0");
  if (declared > MAX_AUDIO_BYTES) return json({ error: "That recording is too large." }, 413, cors);
  const audio = await readBodyCapped(request, MAX_AUDIO_BYTES);
  if (audio === null) return json({ error: "That recording is too large." }, 413, cors);
  if (audio.byteLength === 0) return json({ error: "The recording was empty." }, 400, cors);
  if (!looksLikeAudio(audio)) return json({ error: "That file doesn't look like a recording." }, 415, cors);

  // 7a. With the Workers AI binding, the speech is transcribed inside Cloudflare and goes to no other company.
  if (env.AI) return await transcribeOnCloudflare(env, audio, type, cors);

  // 7b. Otherwise use AssemblyAI. Transcribe, then delete the transcript at AssemblyAI (B12: nothing kept).
  const auth = { authorization: env.ASSEMBLYAI_API_KEY };
  const upload = await fetchJson(ASSEMBLYAI_BASE + "/v2/upload", { method: "POST", headers: auth, body: audio });
  if (!upload.upload_url) throw new Error("upload_failed");

  const job = await fetchJson(ASSEMBLYAI_BASE + "/v2/transcript", {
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
  for (let i = 0; i < MAX_POLLS; i++) {
    await sleep(POLL_INTERVAL_MS);
    const t = await fetchJson(ASSEMBLYAI_BASE + "/v2/transcript/" + encodeURIComponent(job.id), { headers: auth });
    if (t.status === "completed" || t.status === "error") { result = t; break; }
  }

  // Delete whatever happened, so the transcript doesn't stay on AssemblyAI's side.
  await fetch(ASSEMBLYAI_BASE + "/v2/transcript/" + encodeURIComponent(job.id), { method: "DELETE", headers: auth }).catch(() => {});

  if (!result) return json({ error: "Transcription took too long. Please try again." }, 504, cors);
  if (result.status === "error") return json({ error: "We couldn't transcribe that recording. Try speaking closer to the mic." }, 422, cors);

  const words = Array.isArray(result.words)
    ? result.words.map((w) => ({ text: String(w.text), start: Number(w.start), end: Number(w.end), confidence: Number(w.confidence) }))
    : [];
  return json({
    text: result.text || "",
    words,
    durationSeconds: typeof result.audio_duration === "number" ? result.audio_duration : null,
    model: result.speech_model_used || null,
  }, 200, cors);
}

// Speech to text on Cloudflare (Deepgram's nova-3 model, run by Workers AI). Cloudflare says it doesn't train on
// this content or keep it: https://developers.cloudflare.com/workers-ai/platform/data-usage/
// The free plan gives about 21 minutes of speech a day, then calls fail (no charge) until midnight UTC.
async function transcribeOnCloudflare(env, audio, type, cors) {
  let out;
  try {
    out = await env.AI.run("@cf/deepgram/nova-3", {
      audio: { body: new Response(audio).body, contentType: type },
      language: "en",
      filler_words: true, // keep "um" and "uh" (D13)
      punctuate: true,
      mip_opt_out: true, // also opt out of Deepgram's own model improvement program
    });
  } catch (err) {
    const message = String((err && err.message) || "");
    if (/neuron|4006|daily|allocation/i.test(message)) {
      return json({ error: "Today's free speech checks are used up. They come back tomorrow. You can still listen back." }, 429, cors);
    }
    console.log("workers_ai_failed", message.slice(0, 120)); // the service's error text, never the speech
    return json({ error: "We couldn't transcribe that recording. Please try again." }, 502, cors);
  }
  const channel = out && out.results && out.results.channels && out.results.channels[0];
  const best = channel && channel.alternatives && channel.alternatives[0];
  if (!best) return json({ error: "We couldn't transcribe that recording. Please try again." }, 502, cors);
  // Times come in seconds; the website expects milliseconds.
  const words = (best.words || []).map((w) => ({
    text: String(w.punctuated_word || w.word), start: Math.round(w.start * 1000), end: Math.round(w.end * 1000), confidence: Number(w.confidence),
  }));
  return json({ text: best.transcript || "", words, durationSeconds: null, model: "nova-3" }, 200, cors);
}

// ---------- helpers ----------

// Headers can't carry every character, so the website URL-encodes the code.
function decodeInvite(raw) {
  try { return decodeURIComponent(raw); } catch (e) { return ""; }
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function allowedHostnames(allowed) {
  return allowed.map((o) => { try { return new URL(o).hostname; } catch (e) { return ""; } }).filter(Boolean);
}

// Reads the request body but stops as soon as it passes `max` bytes. Returns null if too large.
async function readBodyCapped(request, max) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.byteLength; }
  return out;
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

function corsHeaders(origin, allowed) {
  const h = { "Vary": "Origin" };
  if (allowed.includes(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, GET, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type, X-Invite-Code, X-Turnstile-Token";
    h["Access-Control-Max-Age"] = "600";
  }
  return h;
}

function json(body, status, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", ...extraHeaders },
  });
}

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error("upstream_" + res.status);
  return res.json();
}

async function verifyTurnstile(token, secret, remoteip, hostnames) {
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (remoteip && remoteip !== "unknown") body.append("remoteip", remoteip);
  try {
    const res = await fetch(TURNSTILE_VERIFY_URL, { method: "POST", body });
    const data = await res.json();
    return !!data && data.success === true && hostnames.includes(data.hostname) && data.action === "transcribe";
  } catch (e) {
    return false;
  }
}

// Compares two strings without leaking how many characters matched (hash both, compare digests).
async function sameText(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b))),
  ]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0 && String(a).length > 0;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
