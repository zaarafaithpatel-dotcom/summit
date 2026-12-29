// Soundcheck tour progress (B19 to B23, D18): one tour per level, one step per finished speech.
// Every fifth step opens a bigger room: classroom, theater, arena, then the podium at step 20.
// Two missed days are held; after that you move back, but never out of the last room you opened.
// Progress is kept only in this browser (localStorage). The storage key and its "mountains" name are
// older than the tour and stay as they are, so nobody loses progress.

(function () {
  "use strict";

  const STORAGE_KEY = "summit.mountains.v1";
  const PEAK = 20;          // speeches to reach the podium (B20)
  const ROOM_EVERY = 5;     // a new room every 5 speeches (CH-001)
  const HELD_DAYS = 2;      // first 2 missed days cost nothing (B21)

  // The room each fifth step opens. Step 20 is the podium in the arena.
  const ROOMS = { 5: "Classroom", 10: "Theater", 15: "Arena", 20: "Podium" };

  // ---------- Dates (user's local time zone) ----------
  function dayKey(date) {
    const d = date || new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function daysBetween(fromKey, toKey) {
    const [fy, fm, fd] = fromKey.split("-").map(Number);
    const [ty, tm, td] = toKey.split("-").map(Number);
    // Date.UTC avoids daylight-saving shifts when counting whole days.
    return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
  }

  // ---------- Storage ----------
  function loadAll() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) { return {}; }
  }
  function saveAll(all) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch (e) { /* storage unavailable: progress lasts this visit only */ }
  }
  function emptyLevel() { return { height: 0, best: 0, camp: 0, lastDay: null, streak: 0 }; }
  function getLevel(all, level) {
    const l = all[level];
    if (!l || typeof l.height !== "number") return emptyLevel();
    return { ...emptyLevel(), ...l };
  }

  // Where the speaker stands today, after any missed days (does not save).
  function currentStatus(l, today) {
    const t = today || dayKey();
    if (!l.lastDay || l.height === 0) return { height: l.height, lights: "on", missed: 0, streak: l.streak };
    const gap = daysBetween(l.lastDay, t);
    const missed = Math.max(0, gap - 1);
    if (missed === 0) return { height: l.height, lights: "on", missed: 0, streak: l.streak };
    if (missed <= HELD_DAYS) return { height: l.height, lights: "dim", missed: missed, streak: l.streak };
    const slipped = Math.min(missed - HELD_DAYS, l.height - l.camp);
    return { height: l.height - slipped, lights: "dark", missed: missed, streak: 0, slipped: slipped };
  }

  // Records one finished speech for a level. Returns {before, after} heights for the animation.
  function recordSpeech(level) {
    const all = loadAll();
    const l = getLevel(all, level);
    const today = dayKey();
    const status = currentStatus(l, today);
    const before = status.height;

    if (l.height >= PEAK && status.height >= PEAK) {
      l.lastDay = today;
      all[level] = l; saveAll(all);
      return { before: before, after: before, peakAlready: true };
    }

    const sameDay = l.lastDay === today;
    let streak;
    if (sameDay) streak = l.streak || 1;
    else if (status.lights === "dark" || !l.lastDay) streak = 1;
    else streak = (l.streak || 0) + 1; // held days keep the streak (B21)

    l.height = Math.min(PEAK, status.height + 1);
    l.best = Math.max(l.best, l.height);
    if (l.height % ROOM_EVERY === 0) l.camp = Math.max(l.camp, l.height);
    l.lastDay = today;
    l.streak = streak;
    all[level] = l; saveAll(all);
    return { before: before, after: l.height, openedRoom: l.height % ROOM_EVERY === 0 && l.height > before, reachedPeak: l.height === PEAK && before < PEAK, lightsBefore: status.lights };
  }

  // ---------- Drawing ----------
  // Missed days dim the lights in the room: a little at first, then darker.
  function setLights(scene, lights) {
    scene.classList.toggle("is-dim", lights === "dim");
    scene.classList.toggle("is-dark", lights === "dark");
  }

  // The line under the tour: where you are, and what missed days did.
  function appendCaption(container, level, status) {
    const height = status.height;
    const caption = document.createElement("p");
    caption.className = "tour-caption";
    let text;
    if (height >= PEAK) text = "You made it to the podium on Tour " + level + "!";
    else if (height === 0) text = "Finish a speech to take your first step.";
    else {
      const left = ROOM_EVERY - (height % ROOM_EVERY);
      const next = ROOMS[height + left];
      text = "Step " + height + " of " + PEAK + ". " + (left === ROOM_EVERY ? "The " + ROOMS[height].toLowerCase() + " is open." : left + " more to the " + next.toLowerCase() + ".");
    }
    if (status.lights === "dim") text += " You missed " + status.missed + (status.missed === 1 ? " day" : " days") + ", so the lights are low, but your spot is held. Practice today to turn them back up.";
    if (status.lights === "dark") text += " You missed " + status.missed + " days" + (status.slipped ? " and moved back " + status.slipped + (status.slipped === 1 ? " step" : " steps") : "") + ". You can't drop out of the last room you opened.";
    caption.textContent = text;
    container.append(caption);
  }

  // Current numbers for a level, for the stats row on the Path tab.
  function summary(level) {
    const l = getLevel(loadAll(), level);
    const status = currentStatus(l);
    return { height: status.height, peak: PEAK, streak: status.streak || 0, lights: status.lights, practicedToday: l.lastDay === dayKey() };
  }

  // ---------- The tour (Dec 28): four rooms walked left to right ----------
  // The rooms and the dotted trail are one drawing, assets/tour.svg (1500 by 360).
  // Its trail runs through the same points as stepPos, so change both together.
  // On narrow screens it scrolls sideways and opens centred on the next step.
  function stepPos(i) { // i = 1..20
    return { x: 70 + (i - 1) * 68, y: 196 + (i % 2 ? -20 : 20) };
  }

  const ICONS = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    door: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4h12v17M3 21h18M14 12v1"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.3L12 17l-5.6 3.2 1.2-6.3L3 9.6l6.3-.8z"/></svg>'
  };

  // opts.onStart(level): called when the next step is pressed. opts.landed: animate the newest step.
  function renderPath(container, level, opts) {
    const options = opts || {};
    const l = getLevel(loadAll(), level);
    const status = currentStatus(l);
    const height = status.height;

    container.textContent = "";
    const frame = document.createElement("div");
    frame.className = "path-frame";
    const scroller = document.createElement("div");
    scroller.className = "path-scroller";
    scroller.tabIndex = 0;
    scroller.setAttribute("aria-label", "Tour " + level + ". Scroll sideways to see every room.");
    const scene = document.createElement("div");
    scene.className = "tour-scene path-stage";

    const art = document.createElement("img");
    art.className = "path-bg";
    art.src = "assets/tour.svg?v=2026-12-28c";
    art.alt = "";
    art.width = 1500;
    art.height = 360;
    scene.append(art);

    const list = document.createElement("ol");
    list.className = "path-steps";
    list.setAttribute("aria-label", "Tour " + level + ", step " + height + " of " + PEAK);
    let nextLeft = null;
    for (let i = 1; i <= PEAK; i++) {
      const p = stepPos(i);
      const done = i <= height, next = i === height + 1;
      const room = i % ROOM_EVERY === 0 && i !== PEAK;
      const li = document.createElement("li");
      li.style.left = p.x + "px";
      li.style.top = p.y + "px";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "path-node" + (done ? " is-done" : "") + (next ? " is-next" : "") + (room ? " is-room" : "") + (i === PEAK ? " is-peak" : "") + (done && i === height && options.landed ? " is-landed" : "");
      btn.innerHTML = done ? (room ? ICONS.door : ICONS.check) : next ? "<span>" + i + "</span>" : (i === PEAK ? ICONS.star : room ? ICONS.door : ICONS.lock);
      const name = ROOMS[i] || "Step " + i;
      btn.setAttribute("aria-label", name + (done ? ", finished" : next ? ", start your next speech" : ", locked"));
      if (next && typeof options.onStart === "function") btn.addEventListener("click", () => options.onStart(level));
      else btn.disabled = !next;
      if (done) btn.disabled = false;
      li.append(btn);
      if (room || i === PEAK) {
        const tag = document.createElement("span");
        tag.className = "path-room-label";
        tag.textContent = name;
        li.append(tag);
      }
      if (next || (height >= PEAK && i === PEAK)) nextLeft = p.x;
      list.append(li);
    }
    scene.append(list);
    scroller.append(scene);
    frame.append(scroller);

    const label = document.createElement("span");
    label.className = "tour-lights";
    label.textContent = { on: "Lights on", dim: "Lights low", dark: "Lights out" }[status.lights];
    frame.append(label);
    container.append(frame);
    setLights(scene, status.lights);
    appendCaption(container, level, status);

    // Open centred on the next step (or the newest one) without moving the page.
    const focusX = nextLeft !== null ? nextLeft : stepPos(Math.max(1, height)).x;
    requestAnimationFrame(() => { scroller.scrollLeft = Math.max(0, focusX - scroller.clientWidth / 2); });
  }

  window.SoundcheckTour = { renderPath: renderPath, summary: summary, recordSpeech: recordSpeech, PEAK: PEAK, ROOMS: ROOMS, _test: { currentStatus: currentStatus, daysBetween: daysBetween, dayKey: dayKey, STORAGE_KEY: STORAGE_KEY } };
})();
