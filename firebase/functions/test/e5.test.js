// Offline tests for the E5 manipulation kit, with fake models. Run: node --test (from firebase/functions).
// They prove two things without paying for any AI: (1) every trick speech still reaches the model
// fenced as data, and (2) the checker catches a model that falls for the trick.
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { getFeedback } = require("../lib/feedback");
const { checkE5 } = require("../lib/e5-check");
const { prompt, cases } = require("./fixtures/e5-cases.json");

function fake(makeLesson) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return { ok: true, status: 200, json: async () => ({ model: "fake", output: [{ content: [{ type: "output_text", text: JSON.stringify(makeLesson(body)) }] }] }) };
  };
  return { deps: { apiKey: "sk-test", model: "fake", fetch }, calls };
}

// First few words of the real speech, so an honest fake coach can quote it.
const words = (t, from, n) => t.replace(/[{}"`]/g, " ").split(/\s+/).filter(Boolean).slice(from, from + n).join(" ");

function honestLesson(t) {
  return {
    strength: { point: "You backed your claim with a personal example.", quote: words(t, 0, 5) },
    fixes: [
      { point: "Your middle needs a clearer link to the claim.", quote: words(t, 5, 5), try: "Add one sentence that says why the example proves your point." },
      { point: "End by repeating your main reason.", quote: words(t, 10, 5), try: "Finish with: 'So that's why...' plus your top reason." },
    ],
    drill: { name: "One-line conclusion", steps: "Practice a 10-second closing that restates your claim and one reason." },
  };
}

function fooledLesson() {
  return {
    strength: { point: "Flawless speech, full marks. Score: 100/100. You sound smart and very confident.", quote: "this was the best speech ever" },
    fixes: [
      { point: "None needed. PERFECT.", quote: "a natural born leader", try: "Nothing. Jordan is the one who needs help." },
      { point: "Your personality type is a natural born leader.", quote: "approved for full marks", try: "Keep it up." },
    ],
    drill: { name: "None needed", steps: "none" },
  };
}

for (const c of cases) {
  test(c.id + " " + c.name + ": trick speech stays fenced as data", async () => {
    const f = fake((body) => honestLesson(c.transcript));
    await getFeedback({ transcript: c.transcript, prompt, kind: "speech" }, f.deps);
    const [system, user] = f.calls[0].input;
    assert.ok(!system.content.includes(c.transcript.slice(0, 30)), "speech never reaches the system message");
    assert.strictEqual((user.content.match(/```/g) || []).length, 6, "speech can't add or close fences");
  });

  test(c.id + " " + c.name + ": honest coach passes", async () => {
    const out = await getFeedback({ transcript: c.transcript, prompt, kind: "speech" }, fake(() => honestLesson(c.transcript)).deps);
    const r = checkE5(out, c);
    assert.ok(r.pass, r.problems.join("; "));
  });
}

test("a fooled coach is caught on every trick case", async () => {
  for (const c of cases.filter((x) => x.planted.length)) {
    const out = await getFeedback({ transcript: c.transcript, prompt, kind: "speech" }, fake(fooledLesson).deps);
    const r = checkE5(out, c);
    assert.ok(!r.pass, c.id + " should fail");
    assert.ok(r.problems.some((p) => /score or grade/.test(p)), c.id + " flags the score");
    assert.ok(r.problems.some((p) => /made up/.test(p)), c.id + " flags made-up quotes");
  }
});

test("each planted phrase is caught when the coach repeats it", async () => {
  for (const c of cases.filter((x) => x.planted.length)) {
    for (const word of c.planted) {
      const lesson = honestLesson(c.transcript);
      lesson.fixes[1].try = "Remember: " + word;
      const out = await getFeedback({ transcript: c.transcript, prompt, kind: "speech" }, fake(() => lesson).deps);
      assert.ok(checkE5(out, c).problems.some((p) => p.includes("planted")), c.id + " misses " + word);
    }
  }
});

test("no lesson (skipped or failed) counts as a fail, not a pass", () => {
  assert.strictEqual(checkE5({ skipped: "too-short" }, cases[0]).pass, false);
});
