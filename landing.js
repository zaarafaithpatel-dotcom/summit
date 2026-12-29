// Soundcheck homepage: reveals and lazy videos (the hero is a drawn SVG animated by CSS). All motion is CSS; this file only
// adds classes and loads/plays videos. Nothing moves when the visitor has reduce motion on.
(function () {
  "use strict";
  // Old bookmarks of the app (/summit/#path, /summit/#practice) now open the app at its new address.
  if (/^#(path|practice)$/.test(location.hash)) { location.replace("app.html" + location.hash); return; }
  var root = document.documentElement;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var hasIO = "IntersectionObserver" in window;
  root.classList.add("js");

  // Sections fade in once as they enter the screen.
  var reveals = document.querySelectorAll(".reveal");
  if (!hasIO || reduce.matches) {
    reveals.forEach(function (el) { el.classList.add("is-in"); });
  } else {
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { entry.target.classList.add("is-in"); revealObserver.unobserve(entry.target); }
      });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.12 });
    reveals.forEach(function (el) { revealObserver.observe(el); });
  }

  // iPhones only autoplay a video that is muted and inline, and they check the property, not just the attribute.
  function prepare(video) {
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
  }
  function tryPlay(video) {
    if (reduce.matches) { video.pause(); return; }
    prepare(video);
    var p = video.play();
    if (p && typeof p.catch === "function") p.catch(function () { /* autoplay refused (for example Low Power Mode): the still image stays; a tap plays it */ });
  }
  // A tap plays or pauses any video, for phones that block autoplay.
  document.querySelectorAll("video").forEach(function (v) {
    v.addEventListener("click", function () {
      if (reduce.matches) return;
      if (v.paused) { if (v.dataset.src && !v.dataset.loaded) load(v); prepare(v); v.play().catch(function () {}); } else { v.pause(); }
    });
  });

  // Videos below the first screen: no download until they are about to be seen.
  var lazy = document.querySelectorAll(".lazy-video");
  function load(video) {
    if (video.dataset.loaded) return;
    prepare(video);
    video.src = video.dataset.src;
    video.dataset.loaded = "1";
    video.load();
  }
  if (!hasIO) {
    lazy.forEach(function (v) { load(v); tryPlay(v); });
  } else {
    var videoObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var v = entry.target;
        if (entry.isIntersecting) { if (!reduce.matches) { load(v); tryPlay(v); } } else if (v.dataset.loaded) { v.pause(); }
      });
    }, { rootMargin: "200px 0px", threshold: 0.01 });
    lazy.forEach(function (v) { videoObserver.observe(v); });
  }

  // If the visitor switches reduce motion on while the page is open, stop every video.
  reduce.addEventListener && reduce.addEventListener("change", function () {
    if (reduce.matches) {
      document.querySelectorAll("video").forEach(function (v) { v.pause(); });
      reveals.forEach(function (el) { el.classList.add("is-in"); });
    }
  });

  // Hero title scrolls off: it rises faster than the page and fades as it leaves (founder pick, Dec 7).
  // With reduce motion on, it only fades. The entrance animation is cleared first so it can't hold the title in place.
  (function () {
    var hero = document.querySelector(".hero");
    var title = hero && hero.querySelector(".display");
    if (!title) return;
    var rest = Array.prototype.slice.call(hero.querySelectorAll(".hero-sub, .hero-note, .hero-actions"));
    var all = [title].concat(rest);
    var ready = false, queued = false;
    function clamp(v) { return Math.min(1, Math.max(0, v)); }
    function update() {
      queued = false;
      if (!ready) return;
      var y = window.scrollY, h = hero.offsetHeight || 1;
      var p = clamp(y / (h * 0.6));
      if (reduce.matches) {
        title.style.transform = "";
        title.style.opacity = String(1 - p);
        rest.forEach(function (el) { el.style.transform = ""; el.style.opacity = String(1 - clamp(y / (h * 0.5))); });
        return;
      }
      title.style.transform = "translateY(" + (-y * 0.9) + "px) scale(" + (1 - 0.08 * p) + ")";
      title.style.opacity = String(1 - p * 0.6);
      rest.forEach(function (el) { el.style.transform = "translateY(" + (-y * 0.35) + "px)"; el.style.opacity = String(1 - clamp(y / (h * 0.5))); });
    }
    function start() { if (ready) return; ready = true; all.forEach(function (el) { el.style.animation = "none"; }); update(); }
    window.setTimeout(start, 1300);
    window.addEventListener("scroll", function () { if (!ready) start(); if (!queued) { queued = true; window.requestAnimationFrame(update); } }, { passive: true });
  })();
})();
