// SUMMIT. impromptu practice: plain JavaScript, no dependencies.
// Recordings live only in memory for this tab (B12). Nothing is uploaded.

(function () {
  "use strict";

  // ---------- Settings ----------
  const LEVELS = {
    1: { name: "Level 1", prepSeconds: 60, notes: true, notesWhileSpeaking: true, followUp: false, countdown: 0 },
    2: { name: "Level 2", prepSeconds: 30, notes: true, notesWhileSpeaking: false, followUp: true, countdown: 0 },
    3: { name: "Level 3", prepSeconds: 0, notes: false, notesWhileSpeaking: false, followUp: false, countdown: 5 }
  };
  const SPEECH_MAX_SECONDS = 120;      // B9: auto-stop at 2 minutes
  const SPEECH_WARNINGS = [75, 90];    // B9: warnings at 75s and 90s
  const TARGET_MIN = 60;
  const TARGET_MAX = 90;
  const FOLLOW_UP_MAX_SECONDS = 45;
  const FOLLOW_UP_COUNTDOWN = 5;
  const ROLL_DURATION_MS = 2000;       // B8: 2 second roll
  const MIN_AGE = 13;                  // B1
  const AGE_KEY = "summit.ageCheck";
  const MIN_CLIMB_SECONDS = 15;        // a speech must last at least this long to count as a step up

  // ---------- State ----------
  const state = {
    level: 1,
    category: "any",
    prompt: null,
    rerollsLeft: 1,
    restartsLeft: 1,
    stream: null,
    recorder: null,
    clips: [],          // { label, url, seconds }
    timerId: null,
    phase: "main"       // "main" or "followUp"
  };

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function showScreen(name) {
    document.querySelectorAll(".screen").forEach((el) => { el.hidden = true; });
    const screen = $("screen-" + name);
    screen.hidden = false;
    if (name === "home") renderHomeMountain();
    const heading = screen.querySelector("h1, .eyebrow");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    }
    window.scrollTo(0, 0);
  }

  function formatTime(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  function pickRandom(list, avoid) {
    if (list.length === 1) return list[0];
    let item;
    do { item = list[Math.floor(Math.random() * list.length)]; } while (item === avoid);
    return item;
  }

  function promptPool() {
    return state.category === "any"
      ? PROMPTS
      : PROMPTS.filter((p) => p.category === state.category);
  }

  function clearTimer() {
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  // Runs a timer that ticks about 4 times a second. Returns a stop function.
  function runTimer(onTick) {
    clearTimer();
    const start = performance.now();
    const tick = () => onTick((performance.now() - start) / 1000);
    tick();
    state.timerId = setInterval(tick, 250);
  }

  function safeStorageGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeStorageSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* storage unavailable, ignore */ }
  }

  // ---------- Age screen ----------
  function initAgeScreen() {
    const saved = safeStorageGet(AGE_KEY);
    if (saved === "ok") { showScreen("home"); return; }

    const select = $("birth-year");
    const thisYear = new Date().getFullYear();
    select.add(new Option("Select year", ""));
    for (let y = thisYear; y >= thisYear - 100; y--) select.add(new Option(String(y), String(y)));

    if (saved === "blocked") {
      $("age-form").hidden = true;
      $("age-blocked").hidden = false;
    }

    $("age-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const year = parseInt(select.value, 10);
      if (!year) return;
      if (thisYear - year >= MIN_AGE) {
        safeStorageSet(AGE_KEY, "ok");
        showScreen("home");
      } else {
        safeStorageSet(AGE_KEY, "blocked");
        $("age-form").hidden = true;
        $("age-blocked").hidden = false;
      }
    });

    showScreen("age");
  }

  // ---------- Microphone ----------
  function micErrorMessage(error) {
    if (!window.isSecureContext) {
      return "The microphone only works on a secure (https) page. Open the site from GitHub Pages or a local server.";
    }
    switch (error && error.name) {
      case "NotAllowedError":
        return "Microphone access was blocked. Allow it in your browser settings and try again. On iPhone, if you already allowed it, fully close Safari and reopen it.";
      case "NotFoundError":
        return "No microphone was found. Plug one in or check your device settings.";
      case "NotReadableError":
        return "Your microphone is being used by another app. Close that app and try again.";
      default:
        return "We couldn't start your microphone. Try reloading the page.";
    }
  }

  async function getMicrophone() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      throw new Error("unsupported");
    }
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }

  function releaseMicrophone() {
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
      state.stream = null;
    }
  }

  function pickMimeType() {
    const options = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"];
    return options.find((type) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(type)) || "";
  }

  // Starts recording. Returns a function that stops and resolves with a Blob (or null if discarded).
  function startRecording() {
    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(state.stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    let discard = false;
    const finished = new Promise((resolve) => {
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      recorder.onstop = () => resolve(discard ? null : new Blob(chunks, { type: recorder.mimeType || mimeType }));
    });
    recorder.start(1000);
    state.recorder = recorder;
    return {
      stop: () => { if (recorder.state !== "inactive") recorder.stop(); return finished; },
      cancel: () => { discard = true; if (recorder.state !== "inactive") recorder.stop(); return finished; }
    };
  }

  // ---------- Home ----------
  $("start-btn").addEventListener("click", async () => {
    const errorBox = $("mic-error");
    errorBox.hidden = true;
    state.level = parseInt(document.querySelector('input[name="level"]:checked').value, 10);
    state.category = $("category").value;
    state.rerollsLeft = 1;
    state.restartsLeft = 1;
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    $("notes").value = "";
    $("takeaway").value = "";

    // Ask for the mic before the prompt so the permission popup never eats prep or speech time.
    try {
      state.stream = await getMicrophone();
    } catch (error) {
      errorBox.textContent = error.message === "unsupported"
        ? "This browser can't record audio. Try a recent version of Chrome, Safari, Edge or Firefox."
        : micErrorMessage(error);
      errorBox.hidden = false;
      return;
    }
    rollPrompt();
  });

  // ---------- Prompt roll ----------
  function rollPrompt() {
    showScreen("roll");
    const pool = promptPool();
    const finalPrompt = pickRandom(pool, state.prompt);
    const card = document.querySelector(".prompt-card");
    const text = $("roll-text");
    $("roll-actions").hidden = true;

    const reveal = () => {
      card.classList.remove("rolling");
      text.textContent = finalPrompt.text;
      state.prompt = finalPrompt;
      const reroll = $("reroll-btn");
      reroll.disabled = state.rerollsLeft < 1;
      reroll.textContent = state.rerollsLeft > 0 ? "Reroll (1 left)" : "No rerolls left";
      $("roll-actions").hidden = false;
      $("accept-btn").focus();
    };

    if (reducedMotion) { reveal(); return; }

    card.classList.add("rolling");
    const start = performance.now();
    let last = null;
    const spin = () => {
      const elapsed = performance.now() - start;
      if (elapsed >= ROLL_DURATION_MS) { reveal(); return; }
      last = pickRandom(pool, last);
      text.textContent = last.text;
      // Slow down as the roll finishes.
      setTimeout(spin, 60 + (elapsed / ROLL_DURATION_MS) * 220);
    };
    spin();
  }

  $("reroll-btn").addEventListener("click", () => {
    if (state.rerollsLeft < 1) return;
    state.rerollsLeft -= 1;
    rollPrompt();
  });

  $("accept-btn").addEventListener("click", beginPrep);

  // ---------- Prep ----------
  function beginPrep() {
    if (!state.prompt) return; // guard: never start prep without a chosen prompt
    const level = LEVELS[state.level];
    showScreen("prep");
    $("prep-prompt").textContent = state.prompt.text;

    const timerEl = $("prep-timer");
    const trackWrap = $("prep-timer-wrap");
    const trackEl = $("prep-track");
    const srEl = $("prep-sr");
    const notesWrap = $("prep-notes-wrap");
    const countdownEl = $("countdown");
    const skipBtn = $("skip-prep-btn");

    if (level.countdown > 0) {
      // Level 3: short countdown, no notes.
      trackWrap.hidden = true;
      notesWrap.hidden = true;
      skipBtn.hidden = true;
      countdownEl.hidden = false;
      runTimer((elapsed) => {
        const left = Math.ceil(level.countdown - elapsed);
        countdownEl.textContent = left > 0 ? String(left) : "Go";
        if (elapsed >= level.countdown) { clearTimer(); startSpeech(); }
      });
      return;
    }

    countdownEl.hidden = true;
    trackWrap.hidden = false;
    trackWrap.classList.remove("pop");
    srEl.textContent = "";
    let warned = false;
    skipBtn.hidden = false;
    notesWrap.hidden = !level.notes;
    $("notes-hint").textContent = level.notesWhileSpeaking
      ? "Your notes stay on screen while you speak."
      : "Your notes will be hidden once you start speaking.";
    if (level.notes) $("notes").focus();

    runTimer((elapsed) => {
      const left = level.prepSeconds - elapsed;
      timerEl.textContent = formatTime(Math.ceil(left));
      drawTrack(trackEl, left / level.prepSeconds, left);
      if (left <= TRACK_WARN_SECONDS && !warned) {
        warned = true;
        srEl.textContent = TRACK_WARN_SECONDS + " seconds left";
        if (!reducedMotion) {
          trackWrap.classList.remove("pop");
          void trackWrap.offsetWidth; // restart the bounce animation
          trackWrap.classList.add("pop");
        }
      }
      if (left <= 0) { clearTimer(); startSpeech(); }
    });
  }

  // ---------- Prep timer track (P15) ----------
  const TRACK_WARN_SECONDS = 5;

  function cssToken(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function mixHex(a, b, t) {
    const pa = parseInt(a.replace("#", ""), 16);
    const pb = parseInt(b.replace("#", ""), 16);
    const ch = (n, shift) => (n >> shift) & 255;
    const mix = (shift) => Math.round(ch(pa, shift) + (ch(pb, shift) - ch(pa, shift)) * t);
    return "rgb(" + mix(16) + "," + mix(8) + "," + mix(0) + ")";
  }

  // Green until the last 5 seconds, then green to amber to red.
  function trackColor(secondsLeft) {
    const green = cssToken("--accent");
    if (secondsLeft > TRACK_WARN_SECONDS) return green;
    const amber = cssToken("--track-amber");
    const red = cssToken("--track-red");
    const t = 1 - Math.max(0, secondsLeft) / TRACK_WARN_SECONDS;
    return t < 0.5 ? mixHex(green, amber, t / 0.5) : mixHex(amber, red, (t - 0.5) / 0.5);
  }

  function drawTrack(trackEl, fractionLeft, secondsLeft) {
    const f = Math.min(1, Math.max(0, fractionLeft));
    trackEl.style.strokeDashoffset = String(100 * (1 - f));
    trackEl.style.stroke = trackColor(secondsLeft);
  }

  $("skip-prep-btn").addEventListener("click", () => { clearTimer(); startSpeech(); });

  // ---------- Speaking ----------
  let activeRecording = null;
  let speechSeconds = 0;

  function startSpeech() {
    state.phase = "main";
    const level = LEVELS[state.level];
    showScreen("speak");
    $("speak-label").textContent = "Recording";
    $("speak-prompt").textContent = state.prompt.text;
    document.querySelectorAll(".progress-mark").forEach((m) => { m.hidden = false; });

    const notesView = $("speak-notes");
    const notes = $("notes").value.trim();
    notesView.hidden = !(level.notesWhileSpeaking && notes);
    notesView.textContent = notes;

    updateRestartButton();
    $("restart-btn").hidden = false;
    $("stop-btn").disabled = false;
    recordPhase(SPEECH_MAX_SECONDS, SPEECH_WARNINGS);
  }

  function updateRestartButton() {
    const btn = $("restart-btn");
    btn.disabled = state.restartsLeft < 1;
    btn.textContent = state.restartsLeft > 0 ? "Restart (1 left)" : "No restarts left";
  }

  function recordPhase(maxSeconds, warnings) {
    const timerEl = $("speak-timer");
    const bar = $("speak-bar");
    const status = $("speak-status");
    status.classList.remove("warn");
    status.textContent = state.phase === "main" ? "Aim for 60 to 90 seconds." : "Answer in under 45 seconds.";
    const warned = new Set();

    activeRecording = startRecording();
    runTimer((elapsed) => {
      speechSeconds = elapsed;
      timerEl.textContent = formatTime(elapsed);
      bar.style.width = Math.min(100, (elapsed / maxSeconds) * 100) + "%";

      warnings.forEach((mark) => {
        if (elapsed >= mark && !warned.has(mark)) {
          warned.add(mark);
          status.classList.add("warn");
          status.textContent = mark === TARGET_MAX
            ? "90 seconds. Wrap up now. Recording stops at 2:00."
            : "75 seconds. Start heading to your conclusion.";
        }
      });

      if (elapsed >= maxSeconds) finishPhase();
    });
  }

  async function finishPhase() {
    clearTimer();
    if (!activeRecording) return;
    const recording = activeRecording;
    activeRecording = null;
    const seconds = speechSeconds;
    const blob = await recording.stop();
    if (blob && blob.size > 0) {
      state.clips.push({
        label: state.phase === "main" ? "Your speech" : "Follow-up answer",
        url: URL.createObjectURL(blob),
        seconds
      });
    }

    if (state.phase === "main" && LEVELS[state.level].followUp) {
      startFollowUp();
    } else {
      showReview();
    }
  }

  $("stop-btn").addEventListener("click", finishPhase);

  $("restart-btn").addEventListener("click", async () => {
    if (state.restartsLeft < 1 || !activeRecording) return;
    state.restartsLeft -= 1;
    clearTimer();
    const recording = activeRecording;
    activeRecording = null;
    await recording.cancel();
    updateRestartButton();
    recordPhase(SPEECH_MAX_SECONDS, SPEECH_WARNINGS);
  });

  // ---------- Level 2 follow-up ----------
  function startFollowUp() {
    state.phase = "followUp";
    const question = pickRandom(FOLLOW_UPS);
    showScreen("speak");
    $("speak-label").textContent = "Follow-up question";
    $("speak-prompt").textContent = question;
    $("speak-notes").hidden = true;
    $("restart-btn").hidden = true;
    document.querySelectorAll(".progress-mark").forEach((m) => { m.hidden = true; });

    const timerEl = $("speak-timer");
    const status = $("speak-status");
    const stopBtn = $("stop-btn");
    status.classList.remove("warn");
    stopBtn.disabled = true;
    $("speak-bar").style.width = "0%";

    runTimer((elapsed) => {
      const left = Math.ceil(FOLLOW_UP_COUNTDOWN - elapsed);
      timerEl.textContent = left > 0 ? String(left) : "Go";
      status.textContent = "Think for a moment. Recording starts soon.";
      if (elapsed >= FOLLOW_UP_COUNTDOWN) {
        clearTimer();
        stopBtn.disabled = false;
        $("speak-label").textContent = "Recording follow-up";
        recordPhase(FOLLOW_UP_MAX_SECONDS, []);
      }
    });
  }

  // ---------- Mountain ----------
  function selectedLevel() {
    const checked = document.querySelector('input[name="level"]:checked');
    return checked ? parseInt(checked.value, 10) : 1;
  }

  function renderHomeMountain() {
    if (!window.SummitMountain) return;
    window.SummitMountain.render($("home-mountain"), selectedLevel());
  }

  document.querySelectorAll('input[name="level"]').forEach((input) => {
    input.addEventListener("change", renderHomeMountain);
  });

  // Each finished speech moves the climber one step up the mountain for that level (B20).
  function climbAfterSpeech(seconds) {
    const note = $("review-climb");
    const box = $("review-mountain");
    if (!window.SummitMountain) { box.textContent = ""; note.textContent = ""; return; }
    if (seconds < MIN_CLIMB_SECONDS) {
      window.SummitMountain.render(box, state.level);
      note.textContent = "Speeches need to last at least " + MIN_CLIMB_SECONDS + " seconds to count as a step up.";
      return;
    }
    const result = window.SummitMountain.recordSpeech(state.level);
    window.SummitMountain.render(box, state.level, { from: result.before });
    if (result.peakAlready) note.textContent = "You're already at the peak. Keep practicing to stay sharp.";
    else if (result.reachedPeak) note.textContent = "You reached the peak!";
    else if (result.reachedCamp) note.textContent = "Base camp reached! You can't slip below here.";
    else if (result.weatherBefore !== "clear") note.textContent = "Welcome back! The weather cleared and you climbed a step.";
    else note.textContent = "One step higher.";
  }

  // ---------- Review ----------
  function showReview() {
    releaseMicrophone();
    showScreen("review");
    $("review-prompt").textContent = state.prompt.text;
    $("review-level").textContent = LEVELS[state.level].name;

    const main = state.clips.find((c) => c.label === "Your speech");
    const seconds = main ? main.seconds : 0;
    $("review-length").textContent = formatTime(seconds);
    climbAfterSpeech(seconds);

    const note = $("review-length-note");
    if (seconds < TARGET_MIN) {
      note.textContent = "That was under 60 seconds. Next time, try adding one more reason or example before you close.";
      note.hidden = false;
    } else if (seconds > TARGET_MAX) {
      note.textContent = "That ran past 90 seconds. Practice landing your closing line a little earlier.";
      note.hidden = false;
    } else {
      note.textContent = "Right in the 60 to 90 second target.";
      note.hidden = false;
    }

    const audioWrap = $("review-audio");
    audioWrap.textContent = "";
    if (state.clips.length === 0) {
      audioWrap.textContent = "No audio was captured. Check your microphone and try again.";
    }
    state.clips.forEach((clip) => {
      const label = document.createElement("p");
      label.className = "field-label";
      label.textContent = clip.label + " (" + formatTime(clip.seconds) + ")";
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.src = clip.url;
      audioWrap.append(label, audio);
    });
  }

  $("again-btn").addEventListener("click", () => {
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    showScreen("home");
  });

  // Free the mic if the user leaves mid-session.
  window.addEventListener("pagehide", releaseMicrophone);

  // ---------- Start ----------
  initAgeScreen();
})();
