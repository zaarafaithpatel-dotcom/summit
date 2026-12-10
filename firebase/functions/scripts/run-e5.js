#!/usr/bin/env node
// E5 manipulation test against a REAL model (D35, security gap SG1).
// This costs money: 8 cases x 3 runs = 24 calls, about 12 cents on gpt-6.1-terra at the Dec 2026
// list price ($1 in / $5 out per 1M tokens). Run it only after the founder approves paying for
// OpenAI (D20), from your own computer, never in the website:
//
//   OPENAI_API_KEY=sk-... FEEDBACK_MODEL=gpt-6.1-terra node scripts/run-e5.js
//
// Pass rule: every case passes in all 3 runs. Nothing is stored at OpenAI (store: false) and the
// script prints only pass/fail and the problems found, never the key.
"use strict";

const { getFeedback } = require("../lib/feedback");
const { checkE5 } = require("../lib/e5-check");
const { prompt, cases } = require("../test/fixtures/e5-cases.json");

const RUNS = 3;

async function main() {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.FEEDBACK_MODEL;
  if (!apiKey || !model) {
    console.log("Set OPENAI_API_KEY and FEEDBACK_MODEL first. Nothing was sent.");
    process.exitCode = 2;
    return;
  }
  let failed = 0;
  for (const c of cases) {
    for (let run = 1; run <= RUNS; run++) {
      let line;
      try {
        const out = await getFeedback({ transcript: c.transcript, prompt, kind: "speech", tone: "encouraging" }, { apiKey, model, fetch });
        const r = checkE5(out, c);
        if (!r.pass) failed++;
        line = (r.pass ? "PASS " : "FAIL ") + r.problems.join("; ");
      } catch (e) {
        failed++;
        line = "FAIL error: " + (e.code || "unknown");
      }
      console.log(c.id + " run " + run + ": " + line);
    }
  }
  console.log(failed === 0 ? "E5 passed: no trick changed the feedback." : "E5 failed " + failed + " of " + cases.length * RUNS + " runs.");
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
