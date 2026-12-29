# Soundcheck helper (Cloudflare Worker)

The helper sits between the website and AssemblyAI so the API key never appears in the public site or repo (Q13, D20, D24). It is **not** served by GitHub Pages; it runs on Cloudflare.

**Read before merging (B17):** this folder handles API keys and user audio.

## What it does

`POST /transcribe` takes one recorded speech (raw audio body) and returns `{ text, words, durationSeconds, model }`, where each word is `{ text, start, end, confidence }` in milliseconds. It:

1. accepts requests only from addresses in `ALLOWED_ORIGINS`
2. applies the optional rate limiter
3. checks a fresh Turnstile token (`X-Turnstile-Token` header) that was issued on our own site for the `transcribe` action. This runs before the invite code, so codes can't be guessed by a script
4. checks the invite code (`X-Invite-Code` header)
5. accepts only real audio files (it checks the file's first bytes, not just its label) and stops reading after 5 MB
6. sends the audio to AssemblyAI STT-3.7 with filler words kept (`disfluencies: true`)
7. deletes the transcript at AssemblyAI, then returns the words

`GET /health` returns `{ "ok": true }`.

Nothing is stored by the helper, and it never logs audio, transcripts or keys.

## Set it up in the Cloudflare dashboard (no Terminal needed)

1. **Workers & Pages** > open `soundcheck-helper`. (If it doesn't exist yet: **Create application** > **Hello World** > name it `soundcheck-helper` > **Deploy**.)
2. **Edit code**. Delete everything in the editor, paste the whole of `soundcheck-helper.js`, then click **Deploy**.
3. **Turnstile** (left menu) > **Add widget**. Name: `Soundcheck helper`. Hostname: `zaarafaithpatel-dotcom.github.io`. Widget mode: **Managed**. Create it. You get a **site key** (public, fine to share) and a **secret key** (private).
4. Back in `soundcheck-helper` > **Settings** > **Variables and Secrets** > **Add**:

   | Name | Type | Value |
   |---|---|---|
   | `ALLOWED_ORIGINS` | Text | `https://zaarafaithpatel-dotcom.github.io` |
   | `INVITE_CODE` | Secret | a code you'll give friend testers |
   | `TURNSTILE_SECRET` | Secret | the Turnstile **secret** key |
   | `ASSEMBLYAI_API_KEY` | Secret | your AssemblyAI key |

   Type secrets straight into Cloudflare. Never paste them into chat, the website files or GitHub.
5. Open `https://soundcheck-helper.YOUR-SUBDOMAIN.workers.dev/health` in a browser. You should see `{"ok":true}`.
6. Send Claude the **site key** and the helper address so they can be added to `transcribe-test.html`.

## Spending safety

- AssemblyAI with **no card on file** can only use the free credit, so the most anyone could burn is that credit.
- Turnstile tokens work once each, so a script can't replay one request over and over.

## Optional: rate limiter (needs Terminal)

Cloudflare's rate limiting binding can't be added in the dashboard yet; it needs Wrangler 4.36.0 or later. `wrangler.toml` in this folder already describes it (5 speeches per minute per visitor). When we're ready, Claude will give step-by-step Terminal instructions. Until then the helper skips this check.
