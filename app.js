// Soundcheck impromptu practice: plain JavaScript, no dependencies.
// Recordings live only in memory for this tab (B12). Nothing is uploaded.

(function () {
  "use strict";

  // ---------- Settings ----------
  const LEVELS = {
    1: { name: "Level 1", prepSeconds: 60, notes: true, notesWhileSpeaking: true, followUp: false, countdown: 0 },
    2: { name: "Level 2", prepSeconds: 30, notes: true, notesWhileSpeaking: true, followUp: true, countdown: 0 }, // founder 12-02: notes show while speaking on any level with prep
    3: { name: "Level 3", prepSeconds: 0, notes: false, notesWhileSpeaking: false, followUp: false, countdown: 5 }
  };
  // Open mic (Dec 28): your own speech, up to 2 minutes. It never touches the streak or the tour.
  const OPEN_MIC = { name: "Open mic", prepSeconds: 0, notes: false, notesWhileSpeaking: true, followUp: false, countdown: 5 };
  const OPEN_MIC_WARNINGS = [90, 105]; // 30 and 15 seconds before the 2 minute stop
  const SPEECH_MAX_SECONDS = 120;      // B9: auto-stop at 2 minutes
  const SPEECH_WARNINGS = [75, 90];    // B9: warnings at 75s and 90s
  const TARGET_MIN = 60;
  const TARGET_MAX = 90;
  const FOLLOW_UP_MAX_SECONDS = 45;
  const FOLLOW_UP_COUNTDOWN = 5;
  const ROLL_DURATION_MS = 2000;       // B8: 2 second roll
  const MIN_AGE = 13;                  // B1
  const AGE_KEY = "summit.ageCheck";
  const MIN_STEP_SECONDS = 15;        // a speech must last at least this long to count as a step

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
    phase: "main",      // "main" or "followUp"
    openMic: false,     // speaking your own speech instead of a rolled prompt
    from: "path",       // tab the current speech started from (D25)
    session: 0,         // bumps on every start and quit, so old timers can't touch a new speech
    pathLevel: 1,       // which tour the Path tab shows
    landed: false,      // animate the newest step when returning to Path
    lessonJustDone: false // this speech or drill just finished today's lesson: show the summary next
  };
  const PATH_LEVEL_KEY = "summit.pathLevel";
  const TABS = ["path", "practice"];               // Leaderboard and Profile stay hidden until accounts (D25)
  // Progress bar position (out of 4) for each full-screen lesson step, speeches and the drill.
  const LESSON_STEPS = { "open-mic": 1, roll: 1, prep: 2, speak: 3, review: 4, "drill-intro": 1, "drill-speak": 2.5, "drill-review": 4, "lesson-done": 4 };

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Where each tab was scrolled to, so coming back to a tab returns you to the same spot (lesson screens always start at the top).
  const tabScroll = {};
  let currentScreen = null;

  function showScreen(name) {
    if (currentScreen && TABS.includes(currentScreen)) tabScroll[currentScreen] = window.scrollY;
    currentScreen = name;
    document.querySelectorAll(".screen").forEach((el) => { el.hidden = true; });
    const screen = $("screen-" + name);
    screen.hidden = false;
    // Layout mode: the age gate shows nothing else, tabs show the tab bar, a speech is full screen (lesson mode).
    const mode = name === "age" ? "gate" : LESSON_STEPS[name] ? "lesson" : "tabs";
    document.body.dataset.mode = mode;
    $("lesson-bar").hidden = mode !== "lesson";
    if (LESSON_STEPS[name]) $("lesson-progress-fill").style.width = (LESSON_STEPS[name] / 4 * 100) + "%";
    document.querySelectorAll(".tab").forEach((tab) => {
      if (tab.dataset.tab === name) tab.setAttribute("aria-current", "page"); else tab.removeAttribute("aria-current");
    });
    if (name === "path") renderPath();
    const heading = screen.querySelector("h1, .eyebrow");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    }
    window.scrollTo(0, TABS.includes(name) ? tabScroll[name] || 0 : 0);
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

  // ---------- No repeat prompts (founder approved Dec 9) ----------
  // Prompts shown on this device are remembered (by their text, in this browser only) and skipped
  // until every prompt in the current pool has been seen. Then that pool starts fresh.
  const SEEN_KEY = "summit.seenPrompts";
  const SEEN_MAX = 500;

  function readSeenPrompts() {
    try {
      const list = JSON.parse(safeStorageGet(SEEN_KEY) || "[]");
      return Array.isArray(list) ? list.filter((t) => typeof t === "string") : [];
    } catch (e) { return []; }
  }

  function rememberPrompt(prompt) {
    const seen = readSeenPrompts().filter((t) => t !== prompt.text);
    seen.push(prompt.text);
    safeStorageSet(SEEN_KEY, JSON.stringify(seen.slice(-SEEN_MAX)));
  }

  function pickFreshPrompt(pool, avoid) {
    const seen = new Set(readSeenPrompts());
    let fresh = pool.filter((p) => !seen.has(p.text) && p !== avoid);
    if (fresh.length === 0) {
      // Everything in this pool has been seen: forget this pool's prompts and start over.
      const poolTexts = new Set(pool.map((p) => p.text));
      safeStorageSet(SEEN_KEY, JSON.stringify(readSeenPrompts().filter((t) => !poolTexts.has(t))));
      fresh = pool.filter((p) => p !== avoid);
      if (fresh.length === 0) fresh = pool;
    }
    return fresh[Math.floor(Math.random() * fresh.length)];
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
    if (saved === "ok") { route(); return; }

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
        route();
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
    // MP4 first: it is the format Safari on iPhone records and plays back natively (Dec 5 playback bug).
    const options = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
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
    // 1-second chunks: this is the setting that played back correctly on iPhone Safari.
    // (Dec 5: recording without a timeslice gave a file iPhone Safari could not play.)
    recorder.start(1000);
    state.recorder = recorder;
    return {
      stop: () => { if (recorder.state !== "inactive") recorder.stop(); return finished; },
      cancel: () => { discard = true; if (recorder.state !== "inactive") recorder.stop(); return finished; }
    };
  }

  // ---------- Starting a speech (from Path or Practice) ----------
  $("start-btn").addEventListener("click", () => {
    startSession(parseInt(document.querySelector('input[name="level"]:checked').value, 10), $("category").value, "practice", $("mic-error"));
  });
  $("path-start-btn").addEventListener("click", () => startSession(state.pathLevel, "any", "path", $("path-mic-error")));

  async function startSession(level, category, from, errorBox) {
    errorBox.hidden = true;
    state.session += 1;
    state.openMic = false;
    state.level = level;
    state.category = category;
    state.from = from;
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
  }

  // ---------- Open mic ----------
  // The rules for the speech being given now.
  function speechRules() { return state.openMic ? OPEN_MIC : LEVELS[state.level]; }

  $("open-mic-btn").addEventListener("click", () => {
    $("open-mic-error").hidden = true;
    showScreen("open-mic");
  });
  $("open-mic-form").addEventListener("submit", (e) => { e.preventDefault(); startOpenMic(); });

  async function startOpenMic() {
    const errorBox = $("open-mic-error");
    const goBtn = $("open-mic-go-btn");
    if (goBtn.disabled) return; // a second tap while the microphone popup is open
    errorBox.hidden = true;
    state.session += 1;
    const session = state.session;
    goBtn.disabled = true;
    let stream;
    try {
      stream = await getMicrophone();
    } catch (error) {
      if (session !== state.session) return;
      errorBox.textContent = error.message === "unsupported"
        ? "This browser can't record audio. Try a recent version of Chrome, Safari, Edge or Firefox."
        : micErrorMessage(error);
      errorBox.hidden = false;
      return;
    } finally { goBtn.disabled = false; }
    if (session !== state.session) { stream.getTracks().forEach((t) => t.stop()); return; } // left while the popup was open
    state.stream = stream;
    state.openMic = true;
    state.restartsLeft = 1;
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    state.prompt = { text: $("open-mic-title").value.trim() || "Your own speech" };
    $("notes").value = $("open-mic-notes").value;
    $("takeaway").value = "";
    beginPrep();
  }

  // ---------- Prompt roll ----------
  function rollPrompt() {
    showScreen("roll");
    const pool = promptPool();
    const finalPrompt = pickFreshPrompt(pool, state.prompt);
    const card = document.querySelector(".prompt-card");
    const text = $("roll-text");
    $("roll-actions").hidden = true;

    const reveal = () => {
      card.classList.remove("rolling");
      text.textContent = finalPrompt.text;
      state.prompt = finalPrompt;
      rememberPrompt(finalPrompt);
      const reroll = $("reroll-btn");
      reroll.disabled = state.rerollsLeft < 1;
      reroll.textContent = state.rerollsLeft > 0 ? "Reroll (1 left)" : "No rerolls left";
      $("roll-actions").hidden = false;
      $("accept-btn").focus();
    };

    if (reducedMotion) { reveal(); return; }

    card.classList.add("rolling");
    const start = performance.now();
    const session = state.session;
    let last = null;
    const spin = () => {
      if (session !== state.session) return; // the speech was quit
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
    const level = speechRules();
    showScreen("prep");
    $("prep-eyebrow").textContent = state.openMic ? "Mic check" : "Prep time";
    $("prep-prompt").textContent = state.prompt.text;

    const timerEl = $("prep-timer");
    const trackWrap = $("prep-timer-wrap");
    const trackEl = $("prep-track");
    const srEl = $("prep-sr");
    const notesWrap = $("prep-notes-wrap");
    const countdownEl = $("countdown");
    const skipBtn = $("skip-prep-btn");

    if (level.countdown > 0) {
      // Level 3 and open mic: short countdown, no prep.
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

  // Brand red until the last 5 seconds, then amber, then orange.
  function trackColor(secondsLeft) {
    const base = cssToken("--accent");
    if (secondsLeft > TRACK_WARN_SECONDS) return base;
    const amber = cssToken("--track-amber");
    const alert = cssToken("--alert");
    const t = 1 - Math.max(0, secondsLeft) / TRACK_WARN_SECONDS;
    return t < 0.5 ? mixHex(base, amber, t / 0.5) : mixHex(amber, alert, (t - 0.5) / 0.5);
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
    const level = speechRules();
    showScreen("speak");
    $("speak-label").textContent = "Recording";
    $("speak-prompt").textContent = state.prompt.text;
    document.querySelectorAll(".progress-mark").forEach((m) => { m.hidden = state.openMic; });

    const notesView = $("speak-notes");
    const notes = $("notes").value.trim();
    notesView.hidden = !(level.notesWhileSpeaking && notes);
    notesView.textContent = notes;

    updateRestartButton();
    $("restart-btn").hidden = false;
    $("stop-btn").disabled = false;
    recordPhase(SPEECH_MAX_SECONDS, state.openMic ? OPEN_MIC_WARNINGS : SPEECH_WARNINGS);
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
    status.textContent = state.openMic ? "Up to 2 minutes. Recording stops at 2:00." : state.phase === "main" ? "Aim for 60 to 90 seconds." : "Answer in under 45 seconds.";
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
          if (state.openMic) status.textContent = (SPEECH_MAX_SECONDS - mark) + " seconds left." + (mark === OPEN_MIC_WARNINGS[1] ? " Land your closing line." : "");
          else status.textContent = mark === TARGET_MAX
            ? "90 seconds. Wrap up now. Recording stops at 2:00."
            : "75 seconds. Start heading to your conclusion.";
        }
      });

      if (elapsed >= maxSeconds) finishPhase();
    });
  }

  async function finishPhase() {
    hideSpeechCheck();
    clearTimer();
    if (!activeRecording) return;
    const recording = activeRecording;
    activeRecording = null;
    const seconds = speechSeconds;
    const blob = await recording.stop();
    if (blob && blob.size > 0) {
      state.clips.push({
        label: state.phase === "main" ? "Your speech" : "Your answer",
        url: URL.createObjectURL(blob),
        blob,
        seconds
      });
    }

    if (state.phase === "main" && speechRules().followUp) {
      startFollowUp();
    } else {
      showReview();
    }
  }

  // ---------- Speech check (Dec 5 fix) ----------
  // An accidental tap on Finish or Restart (easy on a phone when the layout shifts) used to end a speech
  // at once. Now Finish under 15 seconds and every Restart ask first. Recording and the timer keep running.
  let speechCheckAction = null;
  let speechCheckShownAt = 0;           // a second quick tap (double tap) must not confirm the check
  function showSpeechCheck(title, text, keepLabel, okLabel, action) {
    $("speech-check-title").textContent = title;
    $("speech-check-text").textContent = text;
    $("speech-check-cancel").textContent = keepLabel;
    $("speech-check-ok").textContent = okLabel;
    speechCheckAction = action;
    speechCheckShownAt = performance.now();
    $("speech-check").hidden = false;
    $("speech-check-cancel").focus();
  }
  function hideSpeechCheck() {
    $("speech-check").hidden = true;
    speechCheckAction = null;
  }
  $("speech-check-cancel").addEventListener("click", hideSpeechCheck);
  $("speech-check-ok").addEventListener("click", () => {
    if (performance.now() - speechCheckShownAt < 600) return;
    const action = speechCheckAction;
    hideSpeechCheck();
    if (action) action();
  });

  $("stop-btn").addEventListener("click", () => {
    if (!activeRecording) return;
    if (state.phase === "main" && speechSeconds < MIN_STEP_SECONDS) {
      showSpeechCheck("Finish already?", "You've spoken for " + Math.floor(speechSeconds) + " seconds. " + (state.openMic ? "" : "Speeches under " + MIN_STEP_SECONDS + " seconds don't count as a step. ") + "You're still recording.",
        "Keep speaking", "Finish now", finishPhase);
      return;
    }
    finishPhase();
  });

  $("restart-btn").addEventListener("click", () => {
    if (state.restartsLeft < 1 || !activeRecording) return;
    showSpeechCheck("Start over?", "This recording is deleted and the timer goes back to 0:00. You only get one restart. You're still recording.",
      "Keep going", "Restart", restartSpeech);
  });

  async function restartSpeech() {
    if (state.restartsLeft < 1 || !activeRecording) return;
    state.restartsLeft -= 1;
    clearTimer();
    const recording = activeRecording;
    activeRecording = null;
    await recording.cancel();
    updateRestartButton();
    recordPhase(SPEECH_MAX_SECONDS, state.openMic ? OPEN_MIC_WARNINGS : SPEECH_WARNINGS);
  }

  // ---------- Level 2 follow-up ----------
  function startFollowUp() {
    state.phase = "followUp";
    const question = pickRandom(FOLLOW_UPS);
    showScreen("speak");
    $("speak-label").textContent = "Audience question";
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
        $("speak-label").textContent = "Recording your answer";
        recordPhase(FOLLOW_UP_MAX_SECONDS, []);
      }
    });
  }

  // ---------- Path tab (D25): the tour is home ----------
  function initialPathLevel() {
    const saved = parseInt(safeStorageGet(PATH_LEVEL_KEY), 10);
    if (saved >= 1 && saved <= 3) return saved;
    if (!window.SoundcheckTour) return 1;
    // Start on the first tour that isn't finished yet.
    for (let lv = 1; lv <= 3; lv++) if (window.SoundcheckTour.summary(lv).height < window.SoundcheckTour.PEAK) return lv;
    return 3;
  }

  function renderPath() {
    if (!window.SoundcheckTour) return;
    const lv = state.pathLevel;
    const info = window.SoundcheckTour.summary(lv);
    const drillDone = drillDoneToday();
    const speechDone = speechDoneToday();
    $("path-streak").textContent = info.streak + (info.streak === 1 ? " day" : " days");
    $("path-step").textContent = info.height + " / " + info.peak;
    $("path-step-label").textContent = "Steps on Tour " + lv;
    const weekSeconds = spokenThisWeek();
    $("path-minutes").textContent = formatMinutes(weekSeconds) + " / " + WEEKLY_GOAL_MINUTES + " min";
    $("path-minutes-meter").style.width = Math.min(100, weekSeconds / (WEEKLY_GOAL_MINUTES * 60) * 100) + "%";
    $("path-today").textContent = speechDone && drillDone ? "Done" : speechDone || drillDone ? "Half done" : "Not yet";
    $("check-speech").classList.toggle("is-done", speechDone);
    $("check-drill").classList.toggle("is-done", drillDone);
    $("path-goal-note").textContent = speechDone && drillDone
      ? "Today's soundcheck is done. Extra speeches still move you up."
      : speechDone
        ? "Speech done. Finish today's soundcheck with the 30-second drill."
        : "One 60 to 90 second speech keeps your streak going, then a 30-second drill.";
    // After the speech, the drill becomes the main button.
    $("path-drill-btn").classList.toggle("btn-primary", speechDone && !drillDone);
    $("path-start-btn").classList.toggle("btn-primary", !(speechDone && !drillDone));
    const titleNumber = document.createElement("em");
    titleNumber.textContent = String(lv);
    $("path-title").replaceChildren("Tour ", titleNumber);
    $("path-subtitle").textContent = LEVELS[lv].name + ": " + LEVEL_BLURB[lv];
    document.querySelectorAll(".tour-chip").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(parseInt(chip.dataset.level, 10) === lv));
    });
    $("path-start-btn").textContent = info.height >= info.peak ? "Practice on this tour" : "Start step " + (info.height + 1);
    window.SoundcheckTour.renderPath($("path-tour"), lv, {
      landed: state.landed,
      onStart: () => $("path-start-btn").click()
    });
    state.landed = false;
  }

  const LEVEL_BLURB = { 1: "60 seconds to prepare, notes visible.", 2: "30 seconds to prepare, notes visible, then an audience question.", 3: "No prep, a 5 second countdown." };

  document.querySelectorAll(".tour-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.pathLevel = parseInt(chip.dataset.level, 10);
      safeStorageSet(PATH_LEVEL_KEY, String(state.pathLevel));
      renderPath();
    });
  });

  // Each finished speech moves you one step along that level's tour (B20).
  function stepAfterSpeech(seconds) {
    const note = $("review-step");
    if (!window.SoundcheckTour) { note.textContent = ""; return; }
    if (seconds < MIN_STEP_SECONDS) {
      note.textContent = "Speeches need to last at least " + MIN_STEP_SECONDS + " seconds to count as a step.";
      return;
    }
    const result = window.SoundcheckTour.recordSpeech(state.level);
    state.landed = result.after > result.before;
    if (result.peakAlready) note.textContent = "You're already at the podium. Keep practicing to stay sharp.";
    else if (result.reachedPeak) note.textContent = "You made it to the podium!";
    else if (result.openedRoom) note.textContent = "The " + window.SoundcheckTour.ROOMS[result.after].toLowerCase() + " is open! You can't drop out of it now.";
    else if (result.lightsBefore !== "on") note.textContent = "Welcome back! The lights are up and you moved one step on.";
    else note.textContent = "One step closer to the podium.";
  }

  // If the built-in player can't play a recording, swap in a simple player that decodes the audio
  // with the Web Audio API (it reads more formats on iPhone). If that fails too, say so plainly.
  function watchPlayback(audio, clip) {
    audio.addEventListener("error", () => {
      const box = document.createElement("div");
      box.className = "fallback-player";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.textContent = "Play recording";
      const note = document.createElement("p");
      note.className = "fine-print playback-note";
      const kind = (clip && clip.blob && clip.blob.type) || (state.recorder && state.recorder.mimeType) || "unknown format";
      let ctx = null, source = null, buffer = null;
      btn.addEventListener("click", async () => {
        try {
          if (source) { source.stop(); source = null; btn.textContent = "Play recording"; return; }
          if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
          if (ctx.state === "suspended") await ctx.resume();
          if (!buffer) {
            // Read the recording straight from memory (the page's security rules block fetching blob: URLs).
            const data = await clip.blob.arrayBuffer();
            buffer = await new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject));
          }
          source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);
          source.onended = () => { source = null; btn.textContent = "Play recording"; };
          source.start();
          btn.textContent = "Stop";
        } catch (e) {
          btn.remove();
          note.textContent = "This browser couldn't play the recording back (" + kind + "). Your speech still counted.";
        }
      });
      note.textContent = "Recorded as " + kind + ".";
      box.append(btn, note);
      audio.replaceWith(box);
    }, { once: true });
  }

  // ---------- Review ----------
  function showReview() {
    releaseMicrophone();
    showScreen("review");
    $("review-prompt").textContent = state.prompt.text;
    $("review-level").textContent = speechRules().name;

    const main = state.clips.find((c) => c.label === "Your speech");
    const seconds = main ? main.seconds : 0;
    $("review-length").textContent = formatTime(seconds);
    const lessonWasDone = speechDoneToday() && drillDoneToday();
    addSpokenToday(state.clips.reduce((sum, c) => sum + (c.seconds || 0), 0));
    if (state.openMic) $("review-step").textContent = "Your streak and your tour stay as they are.";
    else stepAfterSpeech(seconds);
    // If the drill was already done today and this speech finishes the lesson, the button leads to the summary.
    state.lessonJustDone = !state.openMic && !lessonWasDone && speechDoneToday() && drillDoneToday();
    $("again-btn").textContent = state.openMic ? "Back to practice" : state.lessonJustDone ? "Continue" : "Back to the tour";
    $("rerun-btn").hidden = !state.openMic;
    $("review-first-check").textContent = state.openMic
      ? "Did your first sentence make people want to hear more?"
      : "Did your first sentence answer the prompt directly?";

    const note = $("review-length-note");
    if (state.openMic) {
      note.textContent = "You used the full 2 minutes. Listen back to check that your ending made it in.";
      note.hidden = seconds < SPEECH_MAX_SECONDS - 1;
    } else if (seconds < TARGET_MIN) {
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
      watchPlayback(audio, clip);
      audio.src = clip.url;
      audioWrap.append(label, audio);
    });

    offerAi(main);
  }

  // ---------- AI feedback after a Soundcheck or an Open Mic ----------
  // Nothing leaves the device until the person taps "Get AI feedback" (feedback-client.js sends it).
  // The section stays hidden until firebase-config.js is filled in, so the page works as before.
  // Any failure shows one plain line; the self-check, playback and streak keep working.
  const AI_MIN_SECONDS = 15;
  let aiRun = 0;       // goes up when the review changes, so a late answer is never shown on another speech
  let aiClip = null;
  let aiContext = null;

  function aiHelper() {
    const h = window.SoundcheckFeedback;
    return h && h.ready ? h : null;
  }

  function showAiNotes() {
    if (!aiHelper()) return;
    document.querySelectorAll(".upload-note").forEach((n) => { n.textContent = "Nothing is uploaded unless you ask for AI feedback afterward."; });
    $("self-check-intro").textContent = "Listen once and answer these honestly.";
  }
  showAiNotes();
  window.addEventListener("soundcheck-feedback-ready", showAiNotes);

  function resetAi() {
    aiRun += 1;
    aiClip = null;
    $("review-ai").hidden = true;
    $("ai-ask").hidden = false;
    $("ai-btn").disabled = false;
    $("ai-status").textContent = "";
    $("ai-lesson").hidden = true;
    $("ai-lesson").textContent = "";
    $("ai-transcript").hidden = true;
    $("transcript-text").textContent = "";
  }

  function offerAi(clip) {
    resetAi();
    if (!aiHelper() || !clip || !clip.blob) return;
    if (clip.seconds < AI_MIN_SECONDS) {
      $("review-ai").hidden = false;
      $("ai-ask").hidden = true;
      $("ai-status").textContent = "Speak for at least " + AI_MIN_SECONDS + " seconds to get AI feedback.";
      return;
    }
    aiClip = clip;
    // An Open Mic has only the person's own title, not a prompt to answer.
    aiContext = { kind: state.openMic ? "open-mic" : "speech", prompt: state.openMic ? "" : state.prompt.text };
    $("review-ai").hidden = false;
  }

  $("ai-btn").addEventListener("click", async () => {
    const helper = aiHelper();
    const invite = $("invite-code").value.trim();
    const status = $("ai-status");
    if (!helper || !aiClip) return;
    if (!invite) { status.textContent = "Enter your invite code first."; $("invite-code").focus(); return; }
    const run = aiRun;
    const context = aiContext;
    $("ai-btn").disabled = true;
    status.textContent = "Turning your speech into text. This usually takes 5 to 20 seconds.";
    let data;
    try {
      data = await helper.transcribe(aiClip.blob, invite);
    } catch (err) {
      if (run !== aiRun) return;
      status.textContent = (err && err.message) || "That didn't come through. Try again.";
      $("ai-btn").disabled = false;
      return;
    }
    if (run !== aiRun) return;
    const words = data && Array.isArray(data.words) ? data.words : [];
    if (!words.length) {
      status.textContent = "No words came through. Check that your microphone picked you up, then record again.";
      return;
    }
    $("ai-ask").hidden = true;
    const m = window.SoundcheckMetrics.analyze(words);
    renderTranscript(words, m);
    status.textContent = "Writing your feedback.";
    try {
      const out = await helper.feedback({
        transcript: String(data.text || ""),
        prompt: context.prompt,
        kind: context.kind,
        metrics: { fillerCount: m.fillerCount, wordsPerMinute: m.wordsPerMinute, longPauses: m.longPauses.length, durationSeconds: m.speakingSeconds },
      }, invite);
      if (run !== aiRun) return;
      if (!out || !out.lesson) { status.textContent = "That speech was too short for feedback. Your transcript is below."; return; }
      renderLesson(out.lesson);
      status.textContent = "Written by AI, so check it against your own ear.";
    } catch (err) {
      if (run !== aiRun) return;
      status.textContent = (err && err.message) || "Feedback didn't come through. Your transcript is below.";
    }
  });

  // Text only (never innerHTML), so words from a speech or the AI can't inject markup (D35).
  function addText(parent, tag, text, className) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    parent.appendChild(el);
  }

  function renderLesson(lesson) {
    const box = $("ai-lesson");
    box.textContent = "";
    const part = (title, item) => {
      addText(box, "h3", title);
      if (item.quote) addText(box, "p", "\u201c" + item.quote + "\u201d", "ai-quote");
      addText(box, "p", item.point);
      if (item.try) addText(box, "p", "Try this: " + item.try);
    };
    part("What worked", lesson.strength);
    lesson.fixes.forEach((fix, i) => part("Fix " + (i + 1), fix));
    addText(box, "h3", "Your drill: " + lesson.drill.name);
    addText(box, "p", lesson.drill.steps);
    box.hidden = false;
  }

  function renderTranscript(words, m) {
    $("t-fillers").textContent = String(m.fillerCount);
    $("t-wpm").textContent = String(m.wordsPerMinute);
    $("t-pauses").textContent = String(m.longPauses.length);
    $("transcript-thin").hidden = m.enoughToJudge;
    const box = $("transcript-text");
    box.textContent = "";
    const pauseAfter = {};
    m.longPauses.forEach((p) => { pauseAfter[p.afterIndex] = p.ms; });
    words.forEach((w, i) => {
      addText(box, "span", String(w.text || ""), window.SoundcheckMetrics.isFiller(w.text) ? "w-filler" : "");
      box.appendChild(document.createTextNode(" "));
      if (pauseAfter[i]) {
        addText(box, "span", "pause " + (pauseAfter[i] / 1000).toFixed(1) + "s", "w-pause");
        box.appendChild(document.createTextNode(" "));
      }
    });
    $("ai-transcript").hidden = false;
  }

  // After a speech, go back to the tour so you see your step land.
  $("again-btn").addEventListener("click", () => {
    resetAi();
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    state.session += 1;
    if (state.openMic) { state.openMic = false; route(); return; }
    state.pathLevel = state.level;
    safeStorageSet(PATH_LEVEL_KEY, String(state.pathLevel));
    if (state.lessonJustDone) { state.lessonJustDone = false; showLessonDone(); return; }
    if (location.hash === "#path") showScreen("path"); else location.hash = "path";
  });

  // Open mic: give the same speech again, with the same title and notes.
  $("rerun-btn").addEventListener("click", () => { state.openMic = false; showScreen("open-mic"); });

  // ---------- Drill: Cut the ums (D27, D34) ----------
  // Simple version approved Dec 3: 30 seconds on a mini prompt, then the user counts their own ums.
  // AI counting replaces the self-count in week 3 (D30). The drill completes today's lesson;
  // only prompt speeches move you along the tour.
  const DRILL_SECONDS = 30;
  const DRILL_COUNTDOWN = 3;
  const DRILL_KEY = "summit.drill";
  const DRILL_PROMPTS = [
    "Describe the best meal you have ever eaten.",
    "Explain how to make your favorite snack.",
    "Describe your morning routine.",
    "Talk about a place you would love to visit.",
    "Explain the rules of a game you like.",
    "Describe your favorite room in your home.",
    "Talk about a show or movie you would recommend.",
    "Describe a perfect weekend.",
    "Explain why your favorite season is the best.",
    "Talk about a skill you would like to learn.",
    "Describe a teacher or coach who helped you.",
    "Explain how you would spend a free afternoon."
  ];
  let drillPrompt = null;

  function todayKey() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function loadDrillLog() {
    try {
      const data = JSON.parse(safeStorageGet(DRILL_KEY) || "{}");
      return { history: Array.isArray(data.history) ? data.history.slice(-30) : [] };
    } catch (e) { return { history: [] }; }
  }
  // A speech on any tour counts toward today's lesson.
  function speechDoneToday() {
    if (!window.SoundcheckTour) return false;
    return [1, 2, 3].some((lv) => window.SoundcheckTour.summary(lv).practicedToday);
  }
  function drillDoneToday() {
    const log = loadDrillLog();
    return log.history.some((h) => h && h.d === todayKey());
  }

  async function startDrill(errorBox) {
    errorBox.hidden = true;
    state.session += 1;
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    try {
      state.stream = await getMicrophone();
    } catch (error) {
      errorBox.textContent = error.message === "unsupported"
        ? "This browser can't record audio. Try a recent version of Chrome, Safari, Edge or Firefox."
        : micErrorMessage(error);
      errorBox.hidden = false;
      return;
    }
    drillPrompt = pickRandom(DRILL_PROMPTS, drillPrompt);
    showScreen("drill-intro");
    $("drill-prompt").textContent = drillPrompt;
  }

  $("path-drill-btn").addEventListener("click", () => startDrill($("path-mic-error")));
  $("practice-drill-btn").addEventListener("click", () => startDrill($("practice-drill-error")));
  $("drill-go-btn").addEventListener("click", runDrill);

  function runDrill() {
    showScreen("drill-speak");
    $("drill-speak-prompt").textContent = drillPrompt;
    $("drill-speak-label").textContent = "Mic check";
    const countdownEl = $("drill-countdown");
    const timerEl = $("drill-timer");
    const bar = $("drill-bar");
    const status = $("drill-status");
    const stopBtn = $("drill-stop-btn");
    countdownEl.hidden = false;
    timerEl.hidden = true;
    bar.style.width = "0%";
    stopBtn.disabled = true;
    status.textContent = "Remember: pause, don't um.";

    runTimer((elapsed) => {
      const left = Math.ceil(DRILL_COUNTDOWN - elapsed);
      countdownEl.textContent = left > 0 ? String(left) : "Go";
      if (elapsed >= DRILL_COUNTDOWN) {
        clearTimer();
        countdownEl.hidden = true;
        timerEl.hidden = false;
        stopBtn.disabled = false;
        $("drill-speak-label").textContent = "Recording";
        activeRecording = startRecording();
        runTimer((t) => {
          speechSeconds = t;
          timerEl.textContent = formatTime(Math.ceil(DRILL_SECONDS - t));
          bar.style.width = Math.min(100, (t / DRILL_SECONDS) * 100) + "%";
          if (t >= DRILL_SECONDS) finishDrill();
        });
      }
    });
  }

  async function finishDrill() {
    clearTimer();
    if (!activeRecording) return;
    const recording = activeRecording;
    activeRecording = null;
    const seconds = speechSeconds;
    const blob = await recording.stop();
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = blob && blob.size > 0 ? [{ label: "Your drill", url: URL.createObjectURL(blob), blob, seconds }] : [];
    showDrillReview();
  }
  $("drill-stop-btn").addEventListener("click", finishDrill);

  function showDrillReview() {
    showScreen("drill-review");
    $("drill-review-title").textContent = "Count your ums";
    $("drill-count-wrap").hidden = false;
    $("drill-result").hidden = true;
    $("drill-done-btn").hidden = true;
    $("drill-count").value = "0";
    const history = loadDrillLog().history;
    const last = history[history.length - 1];
    $("drill-last").textContent = last ? "Last drill: " + last.c + (last.c === 1 ? " um." : " ums.") : "This is your first drill, so it sets your starting point.";

    const wrap = $("drill-audio");
    wrap.textContent = "";
    if (!state.clips.length) { wrap.textContent = "No audio was captured. Check your microphone and try again."; return; }
    const clip = state.clips[0];
    const label = document.createElement("p");
    label.className = "field-label";
    label.textContent = clip.label + " (" + formatTime(clip.seconds) + ")";
    const audio = document.createElement("audio");
    audio.controls = true;
    watchPlayback(audio, clip);
    audio.src = clip.url;
    wrap.append(label, audio);
  }

  function readCount() {
    const n = parseInt($("drill-count").value, 10);
    return Number.isFinite(n) ? Math.min(50, Math.max(0, n)) : 0;
  }
  $("drill-minus").addEventListener("click", () => { $("drill-count").value = String(Math.max(0, readCount() - 1)); });
  $("drill-plus").addEventListener("click", () => { $("drill-count").value = String(Math.min(50, readCount() + 1)); });

  $("drill-retry-btn").addEventListener("click", async () => {
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    if (!state.stream) {
      try { state.stream = await getMicrophone(); } catch (e) { $("drill-last").textContent = micErrorMessage(e); return; }
    }
    drillPrompt = pickRandom(DRILL_PROMPTS, drillPrompt);
    showScreen("drill-intro");
    $("drill-prompt").textContent = drillPrompt;
  });

  $("drill-save-btn").addEventListener("click", () => {
    const count = readCount();
    const log = loadDrillLog();
    const last = log.history[log.history.length - 1];
    const firstToday = !log.history.some((h) => h && h.d === todayKey());
    log.history.push({ d: todayKey(), c: count });
    safeStorageSet(DRILL_KEY, JSON.stringify({ history: log.history.slice(-30) }));
    if (state.clips[0]) addSpokenToday(state.clips[0].seconds || 0);
    releaseMicrophone();

    let message;
    if (!last) message = count + (count === 1 ? " um" : " ums") + " is your starting point. Beat it next time.";
    else if (count < last.c) message = "Down from " + last.c + " to " + count + ". Those pauses are working.";
    else if (count === last.c) message = "Same as last time (" + count + "). Try pausing right after \"and\" next time.";
    else message = count + " this time, " + last.c + " last time. Tough prompt. Try one silent pause before each new idea.";

    state.lessonJustDone = firstToday && speechDoneToday();
    $("drill-review-title").textContent = "Drill done";
    $("drill-done-btn").textContent = state.lessonJustDone ? "Continue" : "Back to the tour";
    $("drill-result").textContent = message;
    $("drill-result").hidden = false;
    $("drill-count-wrap").hidden = true;
    $("drill-done-btn").hidden = false;
    $("drill-done-btn").focus();
  });

  $("drill-done-btn").addEventListener("click", () => {
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    state.session += 1;
    if (state.lessonJustDone) { state.lessonJustDone = false; showLessonDone(); return; }
    if (location.hash === "#path") showScreen("path"); else location.hash = "path";
  });

  // ---------- Lesson complete (speech + drill done today) ----------
  // Time spoken today is kept as one small {d, s} record: the date and total seconds. No audio is stored.
  // Seconds spoken per day for the last 14 days ({days: {"2026-12-05": 95}}): only dates and totals, no audio.
  // Older saves used {d, s} for today only; they are read as one day.
  const SPOKEN_KEY = "summit.spoken";
  const WEEKLY_GOAL_MINUTES = 5;        // Path v2 weekly goal (Claude's assumption from the Dec 3 prototype)
  function loadSpoken() {
    try {
      const data = JSON.parse(safeStorageGet(SPOKEN_KEY) || "{}");
      const days = {};
      if (data && data.days && typeof data.days === "object") {
        Object.keys(data.days).forEach((k) => { if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(data.days[k])) days[k] = Math.max(0, data.days[k]); });
      } else if (data && typeof data.d === "string" && Number.isFinite(data.s)) days[data.d] = Math.max(0, data.s);
      return days;
    } catch (e) { return {}; }
  }
  function dayKeyOf(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }
  function spokenToday() { return loadSpoken()[todayKey()] || 0; }
  // This week runs Monday to Sunday in the user's time zone.
  function spokenThisWeek() {
    const days = loadSpoken();
    const d = new Date();
    const sinceMonday = (d.getDay() + 6) % 7;
    let total = 0;
    for (let i = 0; i <= sinceMonday; i++) {
      const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
      total += days[dayKeyOf(day)] || 0;
    }
    return total;
  }
  function formatMinutes(seconds) {
    const m = seconds / 60;
    return m < 10 && m % 1 !== 0 ? m.toFixed(1).replace(/\.0$/, "") : String(Math.round(m));
  }
  function addSpokenToday(seconds) {
    const add = Math.max(0, Math.round(seconds || 0));
    const days = loadSpoken();
    const today = todayKey();
    days[today] = (days[today] || 0) + add;
    // Keep two weeks only.
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 14);
    Object.keys(days).forEach((k) => { if (k < dayKeyOf(cutoff)) delete days[k]; });
    safeStorageSet(SPOKEN_KEY, JSON.stringify({ days: days }));
  }

  function showLessonDone() {
    showScreen("lesson-done");
    const lv = state.pathLevel;
    const info = window.SoundcheckTour ? window.SoundcheckTour.summary(lv) : { height: 0, peak: 20, streak: 0 };
    $("done-steps").textContent = info.height + " / " + info.peak;
    $("done-steps-note").textContent = "Tour " + lv;
    $("done-spoken").textContent = formatTime(spokenToday());
    // Today's first drill (the lesson drill) compared with the drill before it.
    const all = loadDrillLog().history;
    const firstIndex = all.findIndex((h) => h && h.d === todayKey());
    const todayFirst = firstIndex >= 0 ? all[firstIndex] : null;
    const before = firstIndex > 0 ? all[firstIndex - 1] : null;
    $("done-ums").textContent = todayFirst ? String(todayFirst.c) : "-";
    $("done-ums-note").textContent = !todayFirst ? "" : !before ? "Your starting point"
      : todayFirst.c < before.c ? "Down from " + before.c : todayFirst.c === before.c ? "Same as last time" : "Last time: " + before.c;
    $("done-streak").textContent = info.streak > 1 ? info.streak + " days in a row on this tour." : "Day 1 of your streak. Come back tomorrow to keep it going.";
    const hero = document.querySelector(".done-hero");
    hero.classList.remove("is-celebrating");
    if (!reducedMotion) { void hero.offsetWidth; hero.classList.add("is-celebrating"); }
  }
  $("done-btn").addEventListener("click", () => {
    if (location.hash === "#path") showScreen("path"); else location.hash = "path";
  });

  // ---------- Lesson mode: quitting a speech ----------
  function inLesson() { return document.body.dataset.mode === "lesson"; }

  async function quitLesson() {
    hideSpeechCheck();
    state.session += 1;
    clearTimer();
    if (activeRecording) { const r = activeRecording; activeRecording = null; await r.cancel(); }
    releaseMicrophone();
    state.clips.forEach((clip) => URL.revokeObjectURL(clip.url));
    state.clips = [];
    state.openMic = false;
    $("quit-confirm").hidden = true;
    route();
  }

  $("quit-btn").addEventListener("click", () => {
    // On a review screen the speech or drill is already finished: just leave.
    if (!$("screen-review").hidden) { $("again-btn").click(); return; }
    if (!$("screen-drill-review").hidden || !$("screen-lesson-done").hidden) { quitLesson(); return; }
    if (!$("screen-open-mic").hidden) { quitLesson(); return; } // nothing recorded yet
    $("quit-text").textContent = state.openMic ? "The recording is deleted." : "It won't count as a step, and the recording is deleted.";
    $("quit-confirm").hidden = false;
    $("keep-going-btn").focus();
  });
  $("keep-going-btn").addEventListener("click", () => { $("quit-confirm").hidden = true; $("quit-btn").focus(); });
  $("confirm-quit-btn").addEventListener("click", quitLesson);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("quit-confirm").hidden) { $("quit-confirm").hidden = true; $("quit-btn").focus(); }
    if (e.key === "Escape" && !$("speech-check").hidden) hideSpeechCheck();
  });

  // ---------- Tabs (plain #path / #practice links, so the back button works on GitHub Pages) ----------
  function currentTab() {
    const name = location.hash.replace("#", "");
    return TABS.includes(name) ? name : "path";
  }
  function route() {
    if (safeStorageGet(AGE_KEY) !== "ok") return;
    showScreen(currentTab());
  }
  window.addEventListener("hashchange", () => {
    if (safeStorageGet(AGE_KEY) !== "ok") return;
    if (inLesson()) {
      // Back button during a speech: if the speech is finished, just leave; otherwise quit it (nothing is kept).
      if (!$("screen-review").hidden || !$("screen-lesson-done").hidden) { state.clips.forEach((clip) => URL.revokeObjectURL(clip.url)); state.clips = []; route(); }
      else quitLesson();
      return;
    }
    route();
  });

  // Free the mic if the user leaves mid-session.
  window.addEventListener("pagehide", releaseMicrophone);

  // ---------- Start ----------
  state.pathLevel = initialPathLevel();
  initAgeScreen();
})();
