// SUMMIT. limits for public tries (D56, P25). Pure helpers, no Firebase needed, so they can be tested on their own.
//
// From the Dec 22 reveal, a visitor with no invite code can get a transcript and code-counted fillers (D56),
// but only up to a small daily number, and the whole site stops handing out free transcripts after a daily total.
// This keeps the $5 Cloud Functions cap (D53) from being burned by one person or a bot, which would pause
// transcripts for invite-code testers too.
//
// Until accounts exist (week 6), "a visitor" is a salted hash of the IP address. The IP itself is never stored.
// Known limit: friends on the same school or home Wi-Fi share one allowance. Accounts replace this in week 6.
// The numbers are the founder's to pick (briefing 9 item B). They are settings, not code: change them here.

"use strict";

const crypto = require("node:crypto");

const PUBLIC_LIMITS = {
  perVisitorPerDay: 10, // B1 (recommended); B2 would be 20
  sitePerDay: 400, // about $2 a day of transcription at $0.21/hr for 90-second speeches
};

// Day boundary in the founder's time zone, the same rule as the D33 AI limit.
function dayStamp(nowMs, timeZone = "America/Los_Angeles") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(nowMs));
}

function visitorDocId(ip, nowMs) {
  return crypto.createHash("sha256").update("summit-public:" + (ip || "unknown") + ":" + dayStamp(nowMs)).digest("hex").slice(0, 32);
}

function siteDocId(nowMs) {
  return "site-" + dayStamp(nowMs);
}

function countOf(stored) {
  return stored && Number.isInteger(stored.count) && stored.count > 0 ? stored.count : 0;
}

// Decide whether one more public transcript is allowed, given both stored counters (or null).
// The site total is checked first, so a busy day gives everyone the same kind message.
function decidePublic(visitorStored, siteStored, limits = PUBLIC_LIMITS) {
  const visitor = countOf(visitorStored);
  const site = countOf(siteStored);
  if (site >= limits.sitePerDay) return { allowed: false, reason: "site", visitorCount: visitor, siteCount: site };
  if (visitor >= limits.perVisitorPerDay) return { allowed: false, reason: "visitor", visitorCount: visitor, siteCount: site };
  return { allowed: true, reason: null, visitorCount: visitor + 1, siteCount: site + 1, left: limits.perVisitorPerDay - (visitor + 1) };
}

// Kind, specific messages (founder: encouraging on bad days). Practice keeps working without a transcript.
function limitMessage(reason, limits = PUBLIC_LIMITS) {
  if (reason === "site") {
    return "So many people practiced today that free transcripts are paused until tomorrow. " +
      "You can still speak, play it back, count your own ums and climb.";
  }
  return "That's " + limits.perVisitorPerDay + " transcripts today, the most we can give for free right now. " +
    "Keep practicing: playback, your own um count and the climber all still work. Transcripts come back tomorrow.";
}

module.exports = { PUBLIC_LIMITS, dayStamp, visitorDocId, siteDocId, decidePublic, limitMessage };
