// Tests for the public-tries limits (D56, P25) and the invite check. Run: node --test (from firebase/functions).
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { PUBLIC_LIMITS, dayStamp, visitorDocId, siteDocId, decidePublic, limitMessage } = require("../lib/public-limits");
const { checkInvite, HelperError } = require("../lib/transcribe");

test("a visitor gets 10 a day, then a kind stop", () => {
  let stored = null;
  let site = { count: 0 };
  for (let i = 1; i <= PUBLIC_LIMITS.perVisitorPerDay; i++) {
    const d = decidePublic(stored, site);
    assert.strictEqual(d.allowed, true, "try " + i);
    assert.strictEqual(d.left, PUBLIC_LIMITS.perVisitorPerDay - i);
    stored = { count: d.visitorCount };
    site = { count: d.siteCount };
  }
  const blocked = decidePublic(stored, site);
  assert.deepStrictEqual([blocked.allowed, blocked.reason], [false, "visitor"]);
  assert.match(limitMessage("visitor"), /10 transcripts today/);
  assert.match(limitMessage("visitor"), /climber/);
});

test("the site-wide stop wins, even for a new visitor", () => {
  const d = decidePublic(null, { count: PUBLIC_LIMITS.sitePerDay });
  assert.deepStrictEqual([d.allowed, d.reason], [false, "site"]);
  assert.match(limitMessage("site"), /paused until tomorrow/);
  assert.strictEqual(decidePublic(null, { count: PUBLIC_LIMITS.sitePerDay - 1 }).allowed, true);
});

test("bad stored counts are treated as zero; custom limits work", () => {
  assert.strictEqual(decidePublic({ count: "99" }, { count: -5 }).allowed, true);
  const twenty = { perVisitorPerDay: 20, sitePerDay: 400 };
  assert.strictEqual(decidePublic({ count: 15 }, null, twenty).allowed, true);
  assert.match(limitMessage("visitor", twenty), /20 transcripts today/);
});

test("counters turn over at midnight Los Angeles time and never hold the IP", () => {
  const before = Date.parse("2026-12-22T07:59:00Z"); // 11:59 pm Dec 21 in LA
  const after = Date.parse("2026-12-22T08:01:00Z"); // 12:01 am Dec 22 in LA
  assert.strictEqual(dayStamp(before), "2026-12-21");
  assert.strictEqual(siteDocId(after), "site-2026-12-22");
  const id = visitorDocId("203.0.113.7", after);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.ok(!id.includes("203.0.113.7"));
  assert.notStrictEqual(id, visitorDocId("203.0.113.7", before));
  assert.notStrictEqual(id, visitorDocId("203.0.113.8", after));
});

test("invite check: right code = tester, no code = public only when switched on, wrong code always refused", () => {
  assert.strictEqual(checkInvite("climb2026", "climb2026", false), "tester");
  assert.strictEqual(checkInvite(" climb2026 ", "climb2026", true), "tester");
  assert.strictEqual(checkInvite("", "climb2026", true), "public");
  assert.strictEqual(checkInvite(undefined, "climb2026", true), "public");
  assert.throws(() => checkInvite("", "climb2026", false), (e) => e instanceof HelperError && e.code === "permission-denied");
  assert.throws(() => checkInvite("guess", "climb2026", true), (e) => e instanceof HelperError && /doesn't match/.test(e.message));
  assert.throws(() => checkInvite("x".repeat(201), "climb2026", true), (e) => e.code === "permission-denied");
});
