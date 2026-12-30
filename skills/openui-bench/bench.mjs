#!/usr/bin/env node
// Live benchmark. 3 screens x 2 formats x N reps (5 = the issue's 30 attempts),
// format order alternating every rep, a fresh empty temp cwd per attempt, no
// retries. Writes every raw event stream, every answer and the comparison table.
//
//   node bench.mjs 5          full run (30 attempts)
//   node bench.mjs 1          pilot (6 attempts)
import "./lib/env.mjs";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MODEL, parseCodexEvents, runCodex } from "./lib/codex.mjs";
import { evaluateAttempt } from "./lib/evaluate.mjs";
import { toMarkdown, summarize, verdict } from "./lib/report.mjs";
import { buildPrompt, planAttempts } from "./lib/screens.mjs";

const reps = Number(process.argv[2] ?? 5);
if (!Number.isInteger(reps) || reps < 1) {
  console.error("usage: node bench.mjs [reps=5]");
  process.exit(2);
}

const version = spawnSync("codex", ["--version"], { encoding: "utf8" });
if (version.status !== 0) {
  console.error("codex CLI not found; this benchmark drives `codex exec --json`.");
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(new URL(".", import.meta.url).pathname, "out", stamp);
await mkdir(join(outDir, "raw"), { recursive: true });

const plan = planAttempts(reps);
const records = [];
console.log(`${plan.length} attempts, model ${MODEL}, out ${outDir}`);

for (const { screen, format, rep } of plan) {
  const cwd = await mkdtemp(join(tmpdir(), "openui-bench-"));
  const prompt = buildPrompt(screen, format);
  const run = await runCodex({ prompt, cwd });
  const events = parseCodexEvents(run.stdout);
  const rawName = `${screen.id}-${format}-${rep}`;
  await writeFile(join(outDir, "raw", `${rawName}.stdout.jsonl`), run.stdout);
  if (run.stderr.trim()) await writeFile(join(outDir, "raw", `${rawName}.stderr.txt`), run.stderr);

  // One final answer, no tool calls, exit 0: anything else is a failed attempt.
  const clean = events.turns === 1 && !events.badLines.length && run.code === 0 && events.answers.length === 1 && events.toolCalls.length === 0;
  const record = await evaluateAttempt({
    screen,
    format,
    answer: clean ? events.answers[0] : "",
    usage: events.usage,
  });
  for (const key of ["first_dom_ms", "done_ms"]) if (record[key] !== null) record[key] += run.wall_ms + record.t_parse_ms;
  Object.assign(record, {
    rep,
    pass: clean && record.pass,
    reject: clean ? null : { code: run.code, answers: events.answers.length, tool_calls: events.toolCalls, bad_lines: events.badLines.length },
    wall_ms: run.wall_ms,
    timed_out: run.timedOut,
    raw: join("raw", `${rawName}.stdout.jsonl`),
  });

  records.push(record);
  await appendFile(join(outDir, "attempts.jsonl"), `${JSON.stringify(record)}\n`);
  console.log(
    `${screen.id}/${format} rep ${rep}: ${record.pass ? "pass" : "fail"} out=${record.usage?.output_tokens ?? "-"} first_dom=${record.first_dom_ms ?? "-"}ms${record.parse_errors.length ? ` errors=${record.parse_errors.length}` : ""}`,
  );
}

const rows = summarize(records);
const decision = verdict(records, rows);
if (reps !== 5) decision.status = "pilot";
const meta = { model: MODEL, effort: "low", reps, attempts: records.length };
await writeFile(join(outDir, "report.json"), `${JSON.stringify({ meta, rows, decision }, null, 2)}\n`);
await writeFile(join(outDir, "report.md"), toMarkdown(rows, decision, meta));
console.log(`\n${toMarkdown(rows, decision, meta)}`);
console.log(`report: ${join(outDir, "report.md")}`);
process.exit(decision.status === "pass" ? 0 : 1);
