// Tests for the helper core with a fake AssemblyAI. Run: node --test (from firebase/functions).
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { transcribe, looksLikeAudio, HelperError, MAX_AUDIO_BYTES } = require("../lib/transcribe");

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A "), Buffer.alloc(60, 2)]);

function fakeAssembly({ status = "completed", neverFinish = false } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET" });
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.endsWith("/v2/upload")) return ok({ upload_url: "https://cdn.example/u1" });
    if (url.endsWith("/v2/transcript") && init.method === "POST") {
      const sent = JSON.parse(init.body);
      assert.strictEqual(sent.disfluencies, true);
      assert.strictEqual(sent.language_code, "en");
      return ok({ id: "t1" });
    }
    if (init.method === "DELETE") return ok({});
    if (neverFinish) return ok({ status: "processing" });
    return ok({ status, text: "So um I think", audio_duration: 61.5, speech_model_used: "assemblyai-stt-3-7",
      words: [{ text: "So", start: 0, end: 200, confidence: 0.98 }, { text: "um", start: 220, end: 400, confidence: 0.9 }] });
  };
  return { fetch, calls };
}
const deps = (f) => ({ apiKey: "k", inviteCode: "climb2026", fetch: f.fetch, sleep: async () => {} });
const input = (buf, extra = {}) => ({ audioBase64: buf.toString("base64"), mimeType: "audio/webm;codecs=opus", inviteCode: "climb2026", ...extra });

test("returns words with fillers kept and deletes the transcript", async () => {
  const f = fakeAssembly();
  const out = await transcribe(input(WEBM), deps(f));
  assert.strictEqual(out.words[1].text, "um");
  assert.strictEqual(out.durationSeconds, 61.5);
  assert.ok(f.calls.some((c) => c.method === "DELETE" && c.url.endsWith("/v2/transcript/t1")));
});

test("accepts iPhone MP4 audio", async () => {
  const out = await transcribe(input(MP4, { mimeType: "audio/mp4" }), deps(fakeAssembly()));
  assert.strictEqual(out.text, "So um I think");
});

test("wrong invite code is refused before any upload", async () => {
  const f = fakeAssembly();
  await assert.rejects(transcribe(input(WEBM, { inviteCode: "guess" }), deps(f)), (e) => e instanceof HelperError && e.code === "permission-denied");
  assert.strictEqual(f.calls.length, 0);
});

test("missing settings fail closed", async () => {
  await assert.rejects(transcribe(input(WEBM), { ...deps(fakeAssembly()), apiKey: "" }), (e) => e.code === "failed-precondition");
});

test("rejects wrong type, fake audio, empty and oversized files", async () => {
  const f = fakeAssembly();
  await assert.rejects(transcribe(input(WEBM, { mimeType: "text/html" }), deps(f)), (e) => e.code === "invalid-argument");
  await assert.rejects(transcribe(input(Buffer.from("<html><script>alert(1)</script></html>")), deps(f)), (e) => /doesn't look like/.test(e.message));
  await assert.rejects(transcribe(input(Buffer.alloc(0)), deps(f)), (e) => e.code === "invalid-argument");
  const big = Buffer.concat([WEBM, Buffer.alloc(MAX_AUDIO_BYTES)]);
  await assert.rejects(transcribe(input(big), deps(f)), (e) => /too large/.test(e.message));
  await assert.rejects(transcribe({ audioBase64: "not base64!!", mimeType: "audio/webm", inviteCode: "climb2026" }, deps(f)), (e) => e.code === "invalid-argument");
  assert.strictEqual(f.calls.length, 0);
});

test("transcription error and timeout still delete the transcript", async () => {
  const f1 = fakeAssembly({ status: "error" });
  await assert.rejects(transcribe(input(WEBM), deps(f1)), (e) => /couldn't transcribe/.test(e.message));
  assert.ok(f1.calls.some((c) => c.method === "DELETE"));
  const f2 = fakeAssembly({ neverFinish: true });
  await assert.rejects(transcribe(input(WEBM), deps(f2)), (e) => e.code === "deadline-exceeded");
  assert.ok(f2.calls.some((c) => c.method === "DELETE"));
});

test("audio signature check", () => {
  assert.ok(looksLikeAudio(WEBM));
  assert.ok(looksLikeAudio(MP4));
  assert.ok(!looksLikeAudio(Buffer.from("PK\u0003\u0004 zip file here")));
});

test("public tries: no invite code works only when switched on (D56)", async () => {
  const f = fakeAssembly();
  const out = await transcribe(input(WEBM, { inviteCode: "" }), { ...deps(f), allowPublic: true });
  assert.strictEqual(out.words[1].text, "um");
  const f2 = fakeAssembly();
  await assert.rejects(transcribe(input(WEBM, { inviteCode: "" }), deps(f2)), (e) => e.code === "permission-denied");
  assert.strictEqual(f2.calls.length, 0);
});
