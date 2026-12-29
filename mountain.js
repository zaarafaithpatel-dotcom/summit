// Soundcheck mountain progress (B19 to B23, D18): one mountain per level, practice-based climbing,
// base camps, snow days and slipping. Progress is kept only in this browser (localStorage).
// Until scores exist (and pass E3), the ridge is a plain slope: every finished speech is one step up.

(function () {
  "use strict";

  const STORAGE_KEY = "summit.mountains.v1";
  const PEAK = 20;          // speeches to reach a peak (B20)
  const CAMP_EVERY = 5;     // base camps every 5 speeches (CH-001)
  const SNOW_DAYS = 2;      // first 2 missed days are frozen (B21)

  // Drawing geometry (SVG units)
  const W = 600, H = 300;
  const X0 = 34, XSTEP = (W - 2 * X0) / PEAK, Y0 = H - 22, YRISE = (Y0 - 58) / PEAK;
  const SVG_NS = "http://www.w3.org/2000/svg";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

  // Where the climber stands today, after any missed days (does not save).
  function currentStatus(l, today) {
    const t = today || dayKey();
    if (!l.lastDay || l.height === 0) return { height: l.height, weather: "clear", missed: 0, streak: l.streak };
    const gap = daysBetween(l.lastDay, t);
    const missed = Math.max(0, gap - 1);
    if (missed === 0) return { height: l.height, weather: "clear", missed: 0, streak: l.streak };
    if (missed <= SNOW_DAYS) return { height: l.height, weather: "snow", missed: missed, streak: l.streak };
    const slipped = Math.min(missed - SNOW_DAYS, l.height - l.camp);
    return { height: l.height - slipped, weather: "storm", missed: missed, streak: 0, slipped: slipped };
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
    else if (status.weather === "storm" || !l.lastDay) streak = 1;
    else streak = (l.streak || 0) + 1; // snow days keep the streak (B21)

    l.height = Math.min(PEAK, status.height + 1);
    l.best = Math.max(l.best, l.height);
    if (l.height % CAMP_EVERY === 0) l.camp = Math.max(l.camp, l.height);
    l.lastDay = today;
    l.streak = streak;
    all[level] = l; saveAll(all);
    return { before: before, after: l.height, reachedCamp: l.height % CAMP_EVERY === 0 && l.height > before, reachedPeak: l.height === PEAK && before < PEAK, weatherBefore: status.weather };
  }

  // ---------- Drawing ----------
  function pointX(i) { return X0 + i * XSTEP; }
  function pointY(i) { return Y0 - i * YRISE; }

  function el(name, attrs) {
    const node = document.createElementNS(SVG_NS, name);
    Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, attrs[k]));
    return node;
  }

  function flagMarker() {
    const g = el("g", { class: "mtn-marker" });
    g.append(
      el("line", { x1: 0, y1: 0, x2: 0, y2: -42, class: "mtn-marker-pole" }),
      el("path", { d: "M0 -42 L26 -34 L0 -25 Z", class: "mtn-marker-flag" }),
      el("circle", { cx: 0, cy: 0, r: 5, class: "mtn-marker-base" })
    );
    return g;
  }

  function moveMarker(marker, from, to, animate) {
    const place = (x, y, sx, sy) => marker.setAttribute("transform", "translate(" + x.toFixed(1) + " " + y.toFixed(1) + ") scale(" + sx.toFixed(2) + " " + sy.toFixed(2) + ")");
    if (!animate || reducedMotion) { place(to.x, to.y, 1, 1); return; }
    const start = performance.now();
    const dur = 650;
    const lift = Math.max(28, Math.abs(to.y - from.y) + 24);
    place(from.x, from.y, 1, 1);
    function frame() {
      const t = Math.min(1, Math.max(0, (performance.now() - start) / dur));
      const e = 1 - Math.pow(1 - t, 3);
      const x = from.x + (to.x - from.x) * e;
      const y = from.y + (to.y - from.y) * e - Math.sin(Math.PI * t) * lift;
      // A little squash when the flag lands: playful and bouncy.
      const sy = t > 0.88 ? 0.8 + (t - 0.88) * (0.2 / 0.12) : 1;
      place(x, y, 2 - sy, sy);
      if (t < 1) requestAnimationFrame(frame); else place(to.x, to.y, 1, 1);
    }
    requestAnimationFrame(frame);
  }

  function addWeather(scene, kind) {
    scene.querySelectorAll(".mtn-flake, .mtn-drop").forEach((n) => n.remove());
    scene.classList.remove("is-snow", "is-storm");
    if (kind === "clear") return;
    scene.classList.add(kind === "snow" ? "is-snow" : "is-storm");
    if (reducedMotion) return;
    const count = kind === "snow" ? 36 : 50;
    for (let i = 0; i < count; i++) {
      const d = document.createElement("span");
      d.className = kind === "snow" ? "mtn-flake" : "mtn-drop";
      d.style.left = (Math.random() * 105) + "%";
      d.style.animationDuration = (kind === "snow" ? 3 + Math.random() * 3 : 0.7 + Math.random() * 0.5) + "s";
      d.style.animationDelay = (-Math.random() * 4) + "s";
      if (kind === "snow") { const s = 3 + Math.random() * 4; d.style.width = s + "px"; d.style.height = s + "px"; }
      scene.appendChild(d);
    }
  }

  // Draws the mountain for a level into `container`.
  // opts.from: height to animate from (for the hop after a speech).
  function render(container, level, opts) {
    const options = opts || {};
    const l = getLevel(loadAll(), level);
    const status = currentStatus(l);
    const height = status.height;
    const drawnTo = Math.max(l.best, height);

    container.textContent = "";
    const scene = document.createElement("div");
    scene.className = "mtn-scene";

    const svg = el("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Level " + level + " mountain: step " + height + " of " + PEAK + "." });
    svg.append(el("path", { class: "mtn-far", d: "M0 " + H + " L0 200 L90 140 L170 185 L260 95 L360 165 L450 80 L540 130 L" + W + " 110 L" + W + " " + H + " Z" }));

    // Full mountain outline to the peak (where you're headed)
    let ghost = "M" + pointX(drawnTo) + " " + pointY(drawnTo);
    for (let i = drawnTo + 1; i <= PEAK; i++) ghost += " L" + pointX(i).toFixed(1) + " " + pointY(i).toFixed(1);
    ghost += " L" + (pointX(PEAK) + 30) + " " + (pointY(PEAK) + 40);
    svg.append(el("path", { class: "mtn-ghost", d: ghost }));

    // Climbed ridge (one point per step)
    let line = "M" + pointX(0) + " " + pointY(0);
    for (let i = 1; i <= drawnTo; i++) line += " L" + pointX(i).toFixed(1) + " " + pointY(i).toFixed(1);
    svg.append(el("path", { class: "mtn-fill", d: line + " L" + pointX(drawnTo).toFixed(1) + " " + H + " L" + pointX(0) + " " + H + " Z" }));
    svg.append(el("path", { class: "mtn-line", d: line }));
    for (let i = 1; i <= drawnTo; i++) svg.append(el("circle", { class: "mtn-pt", cx: pointX(i).toFixed(1), cy: pointY(i).toFixed(1), r: 3.5 }));

    // Base camps
    for (let i = CAMP_EVERY; i <= PEAK; i += CAMP_EVERY) {
      const reached = i <= l.camp;
      const x = pointX(i), y = pointY(i);
      const g = el("g", { class: reached ? "mtn-camp is-reached" : "mtn-camp" });
      if (i === PEAK) g.append(el("path", { class: "mtn-snowcap", d: "M" + (x - 16) + " " + (y + 10) + " L" + x + " " + (y - 2) + " L" + (x + 16) + " " + (y + 10) + " L" + (x + 7) + " " + (y + 13) + " L" + x + " " + (y + 7) + " L" + (x - 7) + " " + (y + 13) + " Z" }));
      else g.append(el("path", { class: "mtn-tent", d: "M" + (x - 9) + " " + (y - 2) + " L" + x + " " + (y - 16) + " L" + (x + 9) + " " + (y - 2) + " Z" }));
      svg.append(g);
    }

    const marker = flagMarker();
    svg.append(marker);
    scene.append(svg);

    const label = document.createElement("span");
    label.className = "mtn-weather";
    label.textContent = { clear: "Clear skies", snow: "Caught in the snow", storm: "Storm: you're slipping" }[status.weather];
    scene.append(label);
    container.append(scene);
    addWeather(scene, status.weather);

    appendCaption(container, level, l, status);

    const from = typeof options.from === "number" ? options.from : height;
    moveMarker(marker, { x: pointX(from), y: pointY(from) }, { x: pointX(height), y: pointY(height) }, from !== height);
  }


  // Caption and streak lines under a mountain (shared by the slope and the path views).
  function appendCaption(container, level, l, status) {
    const height = status.height;
    const caption = document.createElement("p");
    caption.className = "mtn-caption";
    let text;
    if (height >= PEAK) text = "You reached the peak of the Level " + level + " mountain!";
    else if (height === 0) text = "Finish a speech to take your first step.";
    else {
      const toCamp = CAMP_EVERY - (height % CAMP_EVERY);
      text = "Step " + height + " of " + PEAK + ". " + (toCamp === CAMP_EVERY ? "You're at a base camp." : toCamp + " more to the next base camp.");
    }
    if (status.weather === "snow") text += " You missed " + status.missed + (status.missed === 1 ? " day" : " days") + ", so you're snowed in, but your height is safe. Practice today to clear the weather.";
    if (status.weather === "storm") text += " A storm hit while you were away and you slid down" + (status.slipped ? " " + status.slipped + (status.slipped === 1 ? " step" : " steps") : "") + ". You can't fall below your last base camp.";
    caption.textContent = text;
    container.append(caption);
  }

  // Current numbers for a level, for the stats row on the Path tab.
  function summary(level) {
    const l = getLevel(loadAll(), level);
    const status = currentStatus(l);
    return { height: status.height, peak: PEAK, streak: status.streak || 0, weather: status.weather, practicedToday: l.lastDay === dayKey() };
  }

  // ---------- Path view v2 (Dec 5): a chunky mountain climbed left to right ----------
  // 20 steps rise from the bottom left to the summit at the right; base camps every 5 steps.
  // On narrow screens the mountain scrolls sideways and opens centred on the next step.
  // The score ridge (B23) is added once AI feedback exists (D28).
  const STAGE_W = 1500, STAGE_H = 360;
  function pathPos(i) { // i = 1..20 steps, 21 = summit flag
    return { x: 70 + (i - 1) * 68, y: Math.round(300 - (i - 1) * 11.5 + (i % 2 ? -14 : 14)) };
  }

  const ICONS = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    tent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M3 20L12 5l9 15z"/><path d="M12 20l-3-5h6z"/></svg>',
    flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4"/><path d="M6 4h11l-2.5 4L17 12H6"/></svg>'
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
    scroller.setAttribute("aria-label", "Mountain " + level + ". Scroll sideways to see the whole climb.");
    const scene = document.createElement("div");
    scene.className = "mtn-scene path-stage";

    const pts = [];
    for (let i = 1; i <= PEAK + 1; i++) pts.push(pathPos(i));
    const summit = pts[PEAK];
    const ridge = "M0 " + STAGE_H + " L0 330 " + pts.map((p) => "L" + p.x + " " + (p.y + 34)).join(" ") + " L" + STAGE_W + " 60 L" + STAGE_W + " " + STAGE_H + " Z";
    const svg = el("svg", { class: "path-bg", width: STAGE_W, height: STAGE_H, viewBox: "0 0 " + STAGE_W + " " + STAGE_H, "aria-hidden": "true", focusable: "false" });
    svg.append(
      el("path", { class: "path-far", d: "M0 " + STAGE_H + " L300 150 L620 250 L1000 90 L1300 170 L1500 120 L1500 " + STAGE_H + " Z" }),
      el("path", { class: "path-rock", d: ridge }),
      el("polyline", { class: "path-trail", points: pts.slice(0, PEAK).map((p) => p.x + "," + p.y).join(" ") + " " + summit.x + "," + summit.y }),
      el("path", { class: "path-snow", d: "M" + (summit.x - 34) + " " + (summit.y + 22) + " L" + summit.x + " " + (summit.y - 28) + " L" + (summit.x + 34) + " " + (summit.y + 22) + " Z" })
    );
    // Homepage-style scenery: a few clouds and a row of pines along the bottom (decoration only).
    [[180, 70, 1], [640, 46, 0.8], [1130, 84, 1.1]].forEach(([cx, cy, sc]) => {
      const cloud = el("g", { class: "path-cloud", transform: "translate(" + cx + " " + cy + ") scale(" + sc + ")" });
      cloud.append(el("ellipse", { cx: 0, cy: 0, rx: 60, ry: 14 }), el("ellipse", { cx: -24, cy: -8, rx: 30, ry: 16 }), el("ellipse", { cx: 20, cy: -10, rx: 36, ry: 18 }));
      svg.insertBefore(cloud, svg.children[1]);
    });
    const pines = el("g", { class: "path-pines" });
    for (let i = 0; i < 44; i++) {
      const x = i * 35 + ((i * 37) % 13) - 6, y = STAGE_H - 6 - ((i * 53) % 11), s = 0.55 + ((i * 29) % 7) / 18;
      pines.append(el("path", { transform: "translate(" + x + " " + y + ") scale(" + s.toFixed(2) + ")", d: "M0 -60 L16 -20 L8 -22 L22 10 L-22 10 L-8 -22 L-16 -20 Z" }));
    }
    svg.append(pines);
    scene.append(svg);

    const list = document.createElement("ol");
    list.className = "path-steps";
    list.setAttribute("aria-label", "Level " + level + " mountain, step " + height + " of " + PEAK);
    let nextLeft = null;
    for (let i = 1; i <= PEAK; i++) {
      const p = pathPos(i);
      const done = i <= height, next = i === height + 1;
      const camp = i % CAMP_EVERY === 0 && i !== PEAK;
      const li = document.createElement("li");
      li.style.left = p.x + "px";
      li.style.top = p.y + "px";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "path-node" + (done ? " is-done" : "") + (next ? " is-next" : "") + (camp ? " is-camp" : "") + (i === PEAK ? " is-peak" : "") + (done && i === height && options.landed ? " is-landed" : "");
      btn.innerHTML = done ? (camp ? ICONS.tent : ICONS.check) : next ? "<span>" + i + "</span>" : (i === PEAK ? ICONS.flag : camp ? ICONS.tent : ICONS.lock);
      const name = i === PEAK ? "Summit" : camp ? "Base camp " + (i / CAMP_EVERY) : "Step " + i;
      btn.setAttribute("aria-label", name + (done ? ", finished" : next ? ", start your next speech" : ", locked"));
      if (next && typeof options.onStart === "function") btn.addEventListener("click", () => options.onStart(level));
      else btn.disabled = !next;
      if (done) btn.disabled = false;
      li.append(btn);
      if (camp || i === PEAK) {
        const tag = document.createElement("span");
        tag.className = "path-camp-label";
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
    label.className = "mtn-weather";
    label.textContent = { clear: "Clear skies", snow: "Caught in the snow", storm: "Storm: you're slipping" }[status.weather];
    frame.append(label);
    container.append(frame);
    addWeather(scene, status.weather);
    appendCaption(container, level, l, status);

    // Open centred on the next step (or the newest one) without moving the page.
    const focusX = nextLeft !== null ? nextLeft : pathPos(Math.max(1, height)).x;
    requestAnimationFrame(() => { scroller.scrollLeft = Math.max(0, focusX - scroller.clientWidth / 2); });
  }

  window.SoundcheckMountain = { render: render, renderPath: renderPath, summary: summary, recordSpeech: recordSpeech, PEAK: PEAK, _test: { currentStatus: currentStatus, daysBetween: daysBetween, dayKey: dayKey, STORAGE_KEY: STORAGE_KEY } };
})();
