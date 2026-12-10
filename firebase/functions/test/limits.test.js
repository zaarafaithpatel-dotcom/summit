// Tests for the D33 daily AI limit helpers. Run: node --test (from firebase/functions).
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { dayStamp, dailyDocId, nextDailyCount } = require("../lib/limits");

test("one speech and one drill a day", () => {
  assert.deepStrictEqual(nextDailyCount(null, "speech"), { allowed: true, count: 1 });
  assert.deepStrictEqual(nextDailyCount({ count: 1 }, "speech"), { allowed: false, count: 1 });
  assert.deepStrictEqual(nextDailyCount(null, "drill"), { allowed: true, count: 1 });
  assert.deepStrictEqual(nextDailyCount({ count: 1 }, "drill"), { allowed: false, count: 1 });
});

test("unknown kinds get nothing; bad stored counts are treated as zero", () => {
  assert.strictEqual(nextDailyCount(null, "essay").allowed, false);
  assert.deepStrictEqual(nextDailyCount({ count: "9" }, "speech"), { allowed: true, count: 1 });
});

test("the day turns over at midnight Los Angeles time", () => {
  const before = Date.parse("2026-12-10T07:59:00Z"); // 11:59 pm Dec 9 in LA
  const after = Date.parse("2026-12-10T08:01:00Z"); // 12:01 am Dec 10 in LA
  assert.strictEqual(dayStamp(before), "2026-12-09");
  assert.strictEqual(dayStamp(after), "2026-12-10");
  assert.notStrictEqual(dailyDocId("1.2.3.4", "speech", before), dailyDocId("1.2.3.4", "speech", after));
});

test("ids are hashes: no IP inside, separate per kind and per visitor", () => {
  const now = Date.parse("2026-12-09T18:00:00Z");
  const id = dailyDocId("203.0.113.7", "speech", now);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.ok(!id.includes("203.0.113.7"), "the IP never appears in the id");
  assert.notStrictEqual(id, dailyDocId("203.0.113.7", "drill", now));
  assert.notStrictEqual(id, dailyDocId("203.0.113.8", "speech", now));
});
