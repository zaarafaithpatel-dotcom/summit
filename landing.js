// SUMMIT. homepage: reveals, hero video and lazy videos. All motion is CSS; this file only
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

  function tryPlay(video) {
    if (reduce.matches) return;
    var p = video.play();
    if (p && typeof p.catch === "function") p.catch(function () { /* autoplay refused: the poster stays */ });
  }

  // Hero: the still poster shows at once; the loop plays only when motion is allowed.
  var hero = document.getElementById("hero-video");
  if (hero) {
    tryPlay(hero);
    document.addEventListener("visibilitychange", function () { if (document.hidden) hero.pause(); else tryPlay(hero); });
  }

  // Videos below the first screen: no download until they are about to be seen.
  var lazy = document.querySelectorAll(".lazy-video");
  function load(video) {
    if (video.dataset.loaded) return;
    video.src = video.dataset.src;
    video.dataset.loaded = "1";
  }
  if (!hasIO) {
    lazy.forEach(function (v) { load(v); tryPlay(v); });
  } else {
    var videoObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var v = entry.target;
        if (entry.isIntersecting) { load(v); tryPlay(v); } else if (v.dataset.loaded) { v.pause(); }
      });
    }, { rootMargin: "200px 0px", threshold: 0.01 });
    lazy.forEach(function (v) { videoObserver.observe(v); });
  }

  // If the visitor switches reduce motion on while the page is open, stop every video.
  reduce.addEventListener && reduce.addEventListener("change", function () {
    if (reduce.matches) {
      document.querySelectorAll("video").forEach(function (v) { v.pause(); });
      reveals.forEach(function (el) { el.classList.add("is-in"); });
    } else if (hero) { tryPlay(hero); }
  });
})();
