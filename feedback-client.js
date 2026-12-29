// Connects the review screen to the Cloudflare helper (worker/), which turns a recording into words
// through AssemblyAI. Only called after the person taps "Check my speech".
//
// Both settings are public by design. The AssemblyAI key, the invite code and the Turnstile secret
// live only in Cloudflare. While either setting is empty, nothing is sent and the review screen
// hides the whole section.
(function () {
  "use strict";
  const HELPER_URL = "https://soundcheck-helper.zaarafaithpatel.workers.dev";
  const TURNSTILE_SITE_KEY = "0x4AAAAAAHGw9vddbrzhpkq4"; // Cloudflare > Turnstile > Soundcheck helper > site key

  const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  const HUMAN_CHECK_MS = 120000;
  let loading = null;

  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = SCRIPT;
        s.async = true;
        s.onload = resolve;
        s.onerror = () => { loading = null; s.remove(); reject(new Error("The human check couldn't load. Check your connection and try again.")); };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  // Each token works once, so every try gets a fresh widget. It stays invisible unless a tap is needed.
  async function humanCheck(box) {
    await loadTurnstile();
    const holder = document.createElement("div");
    box.appendChild(holder);
    let id = null;
    let timer = null;
    try {
      return await new Promise((resolve, reject) => {
        const fail = () => reject(new Error("The human check didn't pass. Please try again."));
        timer = setTimeout(fail, HUMAN_CHECK_MS);
        id = window.turnstile.render(holder, {
          sitekey: TURNSTILE_SITE_KEY,
          action: "transcribe", // the helper only accepts tokens for this action
          appearance: "interaction-only",
          callback: resolve,
          "error-callback": fail,
          "expired-callback": fail,
        });
      });
    } finally {
      clearTimeout(timer);
      if (id) window.turnstile.remove(id);
      holder.remove();
    }
  }

  async function transcribe(blob, inviteCode, box) {
    const token = await humanCheck(box);
    let res;
    try {
      res = await fetch(HELPER_URL + "/transcribe", {
        method: "POST",
        headers: { "Content-Type": blob.type || "audio/webm", "X-Invite-Code": encodeURIComponent(inviteCode), "X-Turnstile-Token": token },
        body: blob,
      });
    } catch (e) {
      throw new Error("Couldn't reach the helper. Check your connection and try again.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong on our side. Please try again in a minute.");
    return data;
  }

  // Hidden from everyone until testing is done: only app.html?speechcheck shows it. The invite code still applies.
  // To turn it on for all, set LIVE to true.
  const LIVE = false;
  const testing = new URLSearchParams(window.location.search).has("speechcheck");
  window.SoundcheckFeedback = { ready: Boolean(HELPER_URL && TURNSTILE_SITE_KEY && (LIVE || testing)), transcribe };
})();
