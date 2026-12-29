// Soundcheck speech metrics: plain code, no AI (D12, D13). Works in the browser and in Node tests.
// Input: words from the transcript, each { text, start, end } with times in milliseconds.

(function (root) {
  "use strict";

  // Counted as fillers (D8, D13). Kept short on purpose: words like "like" or "so" are often
  // real words, so they are shown as "watch words" but never counted against the speaker.
  var FILLERS = ["um", "uh", "er", "erm", "ah", "uhm", "umm", "uhh", "hmm", "mm"];
  var WATCH_WORDS = ["like", "basically", "actually", "literally"];
  var LONG_PAUSE_MS = 2000; // silence between words that counts as dead air (separate from fillers, D13)

  function clean(word) {
    return String(word || "").toLowerCase().replace(/[^a-z']/g, "");
  }

  function isFiller(word) { return FILLERS.indexOf(clean(word)) !== -1; }
  function isWatchWord(word) { return WATCH_WORDS.indexOf(clean(word)) !== -1; }

  // Speaking time runs from the first word to the last, so silence before and after doesn't count.
  function speakingSeconds(words) {
    if (!words || !words.length) return 0;
    return Math.max(0, (words[words.length - 1].end - words[0].start) / 1000);
  }

  function analyze(words) {
    words = Array.isArray(words) ? words : [];
    var seconds = speakingSeconds(words);
    var minutes = seconds / 60;
    var fillers = [], watch = [], pauses = [];
    var realWords = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (isFiller(w.text)) fillers.push(i); else realWords++;
      if (isWatchWord(w.text)) watch.push(i);
      if (i > 0) {
        var gap = w.start - words[i - 1].end;
        if (gap >= LONG_PAUSE_MS) pauses.push({ afterIndex: i - 1, ms: gap });
      }
    }
    return {
      speakingSeconds: round1(seconds),
      wordCount: realWords,
      wordsPerMinute: minutes > 0 ? Math.round(realWords / minutes) : 0,
      fillerCount: fillers.length,
      fillersPerMinute: minutes > 0 ? round1(fillers.length / minutes) : 0,
      fillerIndexes: fillers,
      watchWordIndexes: watch,
      longPauses: pauses,
      // Too short to judge fairly: under 20 seconds or under 40 words (D13: thin speeches can't win by avoiding fillers).
      enoughToJudge: seconds >= 20 && realWords >= 40,
    };
  }

  function round1(n) { return Math.round(n * 10) / 10; }

  var api = { analyze: analyze, isFiller: isFiller, isWatchWord: isWatchWord, FILLERS: FILLERS, WATCH_WORDS: WATCH_WORDS, LONG_PAUSE_MS: LONG_PAUSE_MS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoundcheckMetrics = api;
})(typeof window !== "undefined" ? window : this);
