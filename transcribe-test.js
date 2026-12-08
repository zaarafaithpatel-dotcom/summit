// Script for transcribe-test.html (kept in its own file so the page can block inline scripts).
// Sends the recording to the Firebase helper through transcribe-firebase.js (D50, D54).
(function () {
  "use strict";
  var MAX_SECONDS = 120;

  var $ = function (id) { return document.getElementById(id); };
  var inviteInput = $("invite");
  var recBtn = $("rec-btn"), stopBtn = $("stop-btn"), sendBtn = $("send-btn");
  var recorder = null, chunks = [], blob = null, stream = null, tick = null, startedAt = 0;

  // The Firebase connection (transcribe-firebase.js) loads as a module, after this script.
  function helper() { return window.SummitTranscribe || null; }
  function showConnection() {
    var h = helper();
    $("connect-note").hidden = !(h && !h.ready);
    updateSend();
  }
  window.addEventListener("summit-transcribe-ready", showConnection);

  function updateSend() { var h = helper(); sendBtn.disabled = !(blob && h && h.ready); }

  // ---------- Recording ----------
  function pickType() {
    var types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    for (var i = 0; i < types.length; i++) if (window.MediaRecorder && MediaRecorder.isTypeSupported(types[i])) return types[i];
    return "";
  }
  function fmt(s) { return Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0"); }

  recBtn.addEventListener("click", async function () {
    $("rec-status").textContent = ""; $("rec-status").className = "status";
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      $("rec-status").textContent = err && err.name === "NotAllowedError"
        ? "Microphone access was blocked. Allow it in your browser's site settings, then reload."
        : "Couldn't start the microphone (" + (err && err.name) + ").";
      $("rec-status").className = "status warn";
      return;
    }
    var type = pickType();
    recorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    chunks = []; blob = null; updateSend();
    recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = function () {
      blob = new Blob(chunks, { type: (recorder.mimeType || "audio/webm").split(";")[0] });
      stream.getTracks().forEach(function (t) { t.stop(); });
      var a = $("playback"); a.src = URL.createObjectURL(blob); a.hidden = false;
      $("rec-status").textContent = "Recorded " + fmt((Date.now() - startedAt) / 1000) + " (" + Math.round(blob.size / 1024) + " KB).";
      updateSend();
    };
    recorder.start();
    startedAt = Date.now();
    recBtn.disabled = true; stopBtn.disabled = false;
    tick = setInterval(function () {
      var secs = (Date.now() - startedAt) / 1000;
      $("timer").textContent = fmt(secs);
      if (secs >= MAX_SECONDS) stop();
    }, 250);
  });

  function stop() {
    clearInterval(tick);
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recBtn.disabled = false; stopBtn.disabled = true; recBtn.textContent = "Record again";
  }
  stopBtn.addEventListener("click", stop);

  // ---------- Send ----------
  sendBtn.addEventListener("click", async function () {
    var status = $("send-status");
    status.className = "status";
    if (!inviteInput.value) { status.textContent = "Enter the invite code."; status.className = "status warn"; return; }
    var h = helper();
    if (!h || !h.ready) { status.textContent = "This page isn't connected to Firebase yet."; status.className = "status warn"; return; }
    sendBtn.disabled = true;
    status.textContent = "Transcribing... this usually takes 5 to 20 seconds.";
    try {
      var data = await h.send(blob, inviteInput.value);
      showResults(data);
      status.textContent = "Done. The transcript was deleted from AssemblyAI after this.";
    } catch (err) {
      status.textContent = (err && err.message) || "Couldn't reach the helper. Check your connection.";
      status.className = "status warn";
    } finally {
      updateSend();
    }
  });

  function showResults(data) {
    var words = Array.isArray(data.words) ? data.words : [];
    var m = window.SummitMetrics.analyze(words);
    $("m-fpm").textContent = m.fillersPerMinute;
    $("m-fillers").textContent = m.fillerCount;
    $("m-wpm").textContent = m.wordsPerMinute;
    $("m-pauses").textContent = m.longPauses.length;
    $("m-time").textContent = m.speakingSeconds + "s";
    $("m-thin").hidden = m.enoughToJudge;

    // Build the transcript with text nodes only (never innerHTML), so speech text can't inject markup.
    var box = $("transcript"); box.textContent = "";
    var pauseAfter = {};
    m.longPauses.forEach(function (p) { pauseAfter[p.afterIndex] = p.ms; });
    words.forEach(function (w, i) {
      var span = document.createElement("span");
      span.textContent = w.text;
      if (window.SummitMetrics.isFiller(w.text)) span.className = "w-filler";
      else if (window.SummitMetrics.isWatchWord(w.text)) span.className = "w-watch";
      box.appendChild(span);
      box.appendChild(document.createTextNode(" "));
      if (pauseAfter[i]) {
        var tag = document.createElement("span");
        tag.className = "w-pause";
        tag.textContent = "pause " + (pauseAfter[i] / 1000).toFixed(1) + "s";
        box.appendChild(tag);
        box.appendChild(document.createTextNode(" "));
      }
    });
    if (!words.length) box.textContent = data.text || "(No words were recognized.)";
    $("model").textContent = data.model ? "Model: " + data.model : "";
    $("results").hidden = false;
  }
})();
