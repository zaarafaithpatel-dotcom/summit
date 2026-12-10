// SUMMIT. usage limits (pure helpers, no Firebase needed, so they can be tested on their own).
//
// D33: free users get AI feedback on 1 speech and 1 drill a day. Until accounts exist (week 6),
// "a user" is approximated by a salted hash of the visitor's IP address. The IP itself is never stored.
// Known limit: friends on the same school or home Wi-Fi share one IP, so they share one allowance.
// Accounts replace this in week 6.

"use strict";

const crypto = require("node:crypto");

const DAILY_AI_LIMIT = { speech: 1, drill: 1 }; // D33

// Day boundary in the founder's time zone, so "a day" matches what testers expect.
function dayStamp(nowMs, timeZone = "America/Los_Angeles") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(nowMs));
}

function hashedId(prefix, parts) {
  return crypto.createHash("sha256").update(prefix + ":" + parts.join(":")).digest("hex").slice(0, 32);
}

// Firestore document id for one visitor's AI allowance for one kind of practice on one day.
function dailyDocId(ip, kind, nowMs) {
  return hashedId("summit-daily", [ip || "unknown", kind, dayStamp(nowMs)]);
}

// Given the stored counter (or null), decide whether one more AI check is allowed and what to store.
function nextDailyCount(stored, kind) {
  const limit = DAILY_AI_LIMIT[kind] || 0;
  const used = stored && Number.isInteger(stored.count) ? stored.count : 0;
  if (used >= limit) return { allowed: false, count: used };
  return { allowed: true, count: used + 1 };
}

module.exports = { DAILY_AI_LIMIT, dayStamp, dailyDocId, nextDailyCount, hashedId };
