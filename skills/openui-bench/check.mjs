#!/usr/bin/env node
// Check one generated answer the way the benchmark scores it.
//
//   node check.mjs <openui|json> <form|table|status> [answer-file [data-file]]
//
// Reads the answer from the file, or from stdin. data-file replaces the benchmark data. Prints the parse errors and every
// failing interaction test; exit 0 only when the screen parses, matches the data and
// survives its interactions.
import "./lib/env.mjs";
import { readFileSync } from "node:fs";
import { evaluateAttempt } from "./lib/evaluate.mjs";
import { screens } from "./lib/screens.mjs";

const [format, screenId, file, dataFile] = process.argv.slice(2);
const found = screens.find((s) => s.id === screenId);
const screen = found && dataFile ? { ...found, data: JSON.parse(readFileSync(dataFile, "utf8")) } : found;
if (!["openui", "json"].includes(format) || !screen) {
  console.error("usage: node check.mjs <openui|json> <form|table|status> [answer-file [data-file]]");
  process.exit(2);
}

const answer = file ? readFileSync(file, "utf8") : readFileSync(0, "utf8");
const record = await evaluateAttempt({ screen, format, answer });

for (const error of record.parse_errors) console.error(`parse: ${error}`);
for (const test of record.tests.filter((t) => !t.pass)) console.error(`test ${test.name}: ${test.detail ?? "failed"}`);
console.log(
  JSON.stringify({
    pass: record.pass,
    parse_ok: record.parse_ok,
    tests: record.tests.length,
    failed: record.tests.filter((t) => !t.pass).length,
    first_dom_ms: record.first_dom_ms,
    done_ms: record.done_ms,
  }),
);
process.exit(record.pass ? 0 : 1);
