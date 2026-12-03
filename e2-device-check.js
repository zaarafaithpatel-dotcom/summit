// Script for e2-device-check.html (kept in its own file so the page can block inline scripts).
(function () {
  "use strict";

  const READY_SECONDS = 2;     // "get ready" countdown, not measured
  const SILENCE_SECONDS = 2;   // first measured part of each run: room noise only
  const TOTAL_SECONDS = 12;    // 2s silence + about 10s of reading
  const FRAME_MS = 50;
  // Quiet-seconds check: a quiet room usually reads well below -45 dBFS, and
  // room noise is steady. A loud or jumpy "quiet" stretch means someone spoke
  // or there was sound, so the noise reading (and voice detection) is unreliable.
  const QUIET_MAX_DB = -45;
  const QUIET_MAX_JUMP_DB = 12;

  const $ = (id) => document.getElementById(id);
  const statusEl = $("status");
  const accessStatus = $("access-status");
  const resultsEl = $("results");
  const meterBar = $("meter-bar");
  const micSelect = $("mic");
  const runs = [];
  let hasAccess = false;
  let busy = false;

  function setStatus(el, text, warn) {
    el.textContent = text;
    el.classList.toggle("warn", Boolean(warn));
  }

  function updateButtons() {
    $("run-on").disabled = !hasAccess || busy;
    $("run-off").disabled = !hasAccess || busy || runs.length === 0;
    $("copy").disabled = runs.length === 0;
  }

  // ---------- Microphone access ----------

  function showAccessState(state) {
    $("allow-wrap").hidden = state !== "prompt";
    $("denied-help").hidden = state !== "denied";
    $("mic-wrap").hidden = state !== "granted";
    if (state === "prompt") setStatus(accessStatus, "This page needs your permission to use the microphone. Your browser will ask you to confirm.");
    if (state === "denied") setStatus(accessStatus, "");
    if (state === "granted") setStatus(accessStatus, "Microphone access is on.");
  }

  // Fills the dropdown with every microphone the browser can see.
  // Names only appear after access is granted; before that browsers hide them.
  async function loadMicrophones() {
    const previous = micSelect.value;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === "audioinput");
    micSelect.innerHTML = "";
    mics.forEach((d, i) => {
      const label = d.label || ("Microphone " + (i + 1));
      micSelect.add(new Option(label, d.deviceId));
    });
    if (!mics.length) {
      micSelect.add(new Option("No microphone found", ""));
      setStatus(accessStatus, "No microphone found. Plug one in or check your device settings.", true);
    }
    if (previous && mics.some((d) => d.deviceId === previous)) micSelect.value = previous;
  }

  // Asks the browser for access. This is what makes the "Allow" popup appear.
  async function requestAccess() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      hasAccess = true;
      showAccessState("granted");
      await loadMicrophones();
      setStatus(statusEl, "Ready. Choose a microphone above, then start test 1.");
    } catch (err) {
      hasAccess = false;
      if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
        showAccessState("denied");
      } else if (err && err.name === "NotFoundError") {
        showAccessState("prompt");
        setStatus(accessStatus, "No microphone found. Plug one in, then press Allow again.", true);
      } else {
        showAccessState("prompt");
        setStatus(accessStatus, "Could not open the microphone (" + (err && err.name ? err.name : "unknown error") + ").", true);
      }
    }
    updateButtons();
  }

  async function checkAccess() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus(accessStatus, "This browser cannot use the microphone here. Use a current browser on an https address.", true);
      return;
    }
    let state = "prompt";
    try {
      // Not every browser supports this check (older Safari, Firefox); fall back to showing the button.
      const perm = await navigator.permissions.query({ name: "microphone" });
      state = perm.state;
      perm.onchange = () => { if (perm.state === "granted") requestAccess(); else { hasAccess = false; showAccessState(perm.state); updateButtons(); } };
    } catch (e) { state = "prompt"; }

    if (state === "granted") {
      await requestAccess();
    } else {
      showAccessState(state);
      updateButtons();
    }
  }

  $("allow-btn").addEventListener("click", requestAccess);
  $("retry-btn").addEventListener("click", requestAccess);
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", () => { if (hasAccess) loadMicrophones(); });
  }

  // ---------- Measurement ----------

  // Root-mean-square level of one frame, in dBFS (0 = digital maximum).
  function frameDbfs(samples) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / samples.length);
    return rms > 0 ? 20 * Math.log10(rms) : -120;
  }

  function percentile(sorted, p) {
    if (!sorted.length) return NaN;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
    return sorted[idx];
  }

  // Only the settings useful for E2. deviceId and groupId are left out on purpose.
  function pickSettings(track) {
    const s = track.getSettings ? track.getSettings() : {};
    const keys = ["autoGainControl", "noiseSuppression", "echoCancellation", "sampleRate", "channelCount", "latency"];
    const out = {};
    keys.forEach((k) => { if (k in s) out[k] = s[k]; });
    return out;
  }

  async function runTest(processingOn) {
    const audio = processingOn
      ? {}
      : { autoGainControl: false, noiseSuppression: false, echoCancellation: false };
    if (micSelect.value) audio.deviceId = { exact: micSelect.value };

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: Object.keys(audio).length ? audio : true });
    } catch (err) {
      if (err && err.name === "OverconstrainedError") {
        setStatus(statusEl, "That microphone is no longer available. Pick another one.", true);
        loadMicrophones();
      } else if (err && err.name === "NotAllowedError") {
        hasAccess = false;
        showAccessState("denied");
        setStatus(statusEl, "Microphone blocked. See step 1.", true);
      } else {
        setStatus(statusEl, "Could not open the microphone (" + (err && err.name ? err.name : "unknown error") + ").", true);
      }
      return null;
    }

    const track = stream.getAudioTracks()[0];
    const settings = pickSettings(track);
    const micLabel = track.label || micSelect.options[micSelect.selectedIndex]?.text || "unknown";
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    const silence = [];
    const speech = [];

    // Short countdown first, so the first measured seconds are not the click
    // or the start of speaking.
    for (let n = READY_SECONDS; n > 0; n--) {
      setStatus(statusEl, "Get ready. Stay silent... " + n);
      await new Promise((r) => setTimeout(r, 1000));
    }
    const start = performance.now();

    await new Promise((resolve) => {
      const id = setInterval(() => {
        const t = (performance.now() - start) / 1000;
        analyser.getFloatTimeDomainData(buf);
        const db = frameDbfs(buf);
        meterBar.style.width = Math.max(0, Math.min(100, (db + 70) * (100 / 70))) + "%";
        if (t < SILENCE_SECONDS) {
          silence.push(db);
          setStatus(statusEl, "Measuring the room. Stay silent... " + Math.ceil(SILENCE_SECONDS - t) + "s");
        } else if (t < TOTAL_SECONDS) {
          speech.push(db);
          setStatus(statusEl, "Read the sentence now. " + Math.ceil(TOTAL_SECONDS - t) + "s left");
        } else {
          clearInterval(id);
          resolve();
        }
      }, FRAME_MS);
    });

    meterBar.style.width = "0%";
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close();

    const noiseSorted = silence.slice().sort((a, b) => a - b);
    const noiseFloor = percentile(noiseSorted, 50);
    const quietJump = percentile(noiseSorted, 90) - percentile(noiseSorted, 10);
    const quietProblem = noiseFloor > QUIET_MAX_DB
      ? "loud"
      : (quietJump > QUIET_MAX_JUMP_DB ? "jumpy" : "");
    // Speech frames: louder than the room by at least 10 dB.
    const voiced = speech.filter((d) => d > noiseFloor + 10).sort((a, b) => a - b);

    return {
      label: processingOn ? "Test 1: processing on (browser default)" : "Test 2: processing off",
      microphone: micLabel,
      settings: settings,
      noiseFloorDb: noiseFloor,
      quietJumpDb: quietJump,
      quietProblem: quietProblem,
      speechMedianDb: percentile(voiced, 50),
      speechP90Db: percentile(voiced, 90),
      speechSpreadDb: percentile(voiced, 90) - percentile(voiced, 10),
      voicedShare: speech.length ? voiced.length / speech.length : 0,
      peakDb: speech.length ? Math.max.apply(null, speech) : NaN
    };
  }

  function fmt(n) { return Number.isFinite(n) ? n.toFixed(1) : "n/a"; }

  function render() {
    const lines = [];
    lines.push("Device: " + ($("device").value.trim() || "(not entered)"));
    lines.push("Browser: " + navigator.userAgent);
    lines.push("Date: " + new Date().toISOString().slice(0, 10));
    runs.forEach((r) => {
      lines.push("");
      lines.push(r.label);
      lines.push("  Microphone: " + r.microphone);
      lines.push("  Settings reported: " + JSON.stringify(r.settings));
      lines.push("  Room noise (median): " + fmt(r.noiseFloorDb) + " dBFS");
      lines.push("  Quiet seconds range (p90 - p10): " + fmt(r.quietJumpDb) + " dB");
      if (r.quietProblem) lines.push("  WARNING: the quiet seconds were not quiet (" + (r.quietProblem === "loud" ? "room noise above " + QUIET_MAX_DB + " dBFS" : "level jumped " + fmt(r.quietJumpDb) + " dB") + "). The numbers below are not reliable. Repeat this test and stay fully silent until it says read.");
      lines.push("  Speech level (median): " + fmt(r.speechMedianDb) + " dBFS");
      lines.push("  Speech level (90th pct): " + fmt(r.speechP90Db) + " dBFS");
      lines.push("  Speech minus noise: " + fmt(r.speechMedianDb - r.noiseFloorDb) + " dB");
      lines.push("  Speech spread (p90 - p10): " + fmt(r.speechSpreadDb) + " dB");
      lines.push("  Share of frames with voice: " + Math.round(r.voicedShare * 100) + "%");
      lines.push("  Loudest frame: " + fmt(r.peakDb) + " dBFS");
      if (r.voicedShare < 0.3) lines.push("  Note: little speech detected; consider repeating this test.");
    });
    resultsEl.textContent = lines.join("\n");
  }

  async function handleRun(processingOn) {
    busy = true;
    updateButtons();
    micSelect.disabled = true;
    const result = await runTest(processingOn);
    if (result) {
      runs.push(result);
      render();
      if (result.quietProblem) {
        setStatus(statusEl, "The quiet seconds were not quiet, so this result is not reliable. Run the same test again and stay fully silent until it says read.", true);
      } else {
        setStatus(statusEl, processingOn ? "Test 1 done. Now run test 2." : "Both tests done. Copy the results and paste them into the E2 log.");
      }
    }
    busy = false;
    micSelect.disabled = false;
    updateButtons();
  }

  $("run-on").addEventListener("click", () => handleRun(true));
  $("run-off").addEventListener("click", () => handleRun(false));
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(resultsEl.textContent);
      setStatus(statusEl, "Copied.");
    } catch (e) {
      setStatus(statusEl, "Copy failed. Select the text and copy it by hand.", true);
    }
  });

  checkAccess();
})();
