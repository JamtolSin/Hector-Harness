#!/usr/bin/env node
// ladder: run one task contract with agent CLIs, each attempt in a fresh git worktree,
// climbing the tiers in ladder.config.json until verify passes. Prints one JSON line.
// Usage: node ladder.mjs run <TASK.md> [--config <file>]   (test agent: LADDER_AGENT_CMD)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { decide } from "./policy.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const [cmd, taskArg] = args;
const usage = (msg) => (console.error(msg), process.exit(2));
if (cmd !== "run" || !taskArg) usage("usage: node ladder.mjs run <TASK.md> [--config <file>]");

const task = path.resolve(taskArg);
const contract = fs.readFileSync(task, "utf8");
const frontMatter = contract.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
const verify = frontMatter.match(/^verify:\s*(.+)$/m)?.[1].trim();
if (!verify) usage(`${task}: front matter has no verify`);
const protectedLine = frontMatter.match(/^protected:(.*)$/m)?.[1].trim();
let protectedGlobs = ["**/*.test.*", "test/**"];
if (protectedLine !== undefined) {
  try { protectedGlobs = JSON.parse(protectedLine); } catch { protectedGlobs = null; }
  if (!Array.isArray(protectedGlobs) || !protectedGlobs.every((g) => typeof g === "string")) usage(`${task}: protected must be a JSON array of globs`);
}
// "**/" is any number of folders, "**" anything, "*" anything within one folder.
const globRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*\*\//g, "\u0000").replace(/\*\*/g, "\u0001").replace(/\*/g, "[^/]*").replace(/\u0000/g, "(?:.*/)?").replace(/\u0001/g, ".*") + "$");
const isProtected = (file) => protectedGlobs.some((g) => globRe(g).test(file));
const config = JSON.parse(fs.readFileSync(opt("--config", path.join(path.dirname(fileURLToPath(import.meta.url)), "ladder.config.json")), "utf8"));
// Model and effort go into a shell command line, so only plain names are allowed.
for (const [i, tier] of config.tiers.entries())
  for (const [family, pair] of Object.entries(tier))
    if (!pair.every((v) => /^[\w.:-]+$/.test(v))) usage(`config: tier ${i} ${family} has a model or effort that is not a plain name: ${JSON.stringify(pair)}`);
// The agent CLI for a tier; LADDER_AGENT_CMD replaces it (tests use a fake agent).
const agentCmd = (family, model, effort) =>
  process.env.LADDER_AGENT_CMD ||
  (family === "claude"
    ? `claude -p --model ${model} --effort ${effort} --output-format json --permission-mode acceptEdits --max-budget-usd ${config.max_budget_usd ?? 0.5}`
    : `codex exec -m ${model} -c model_reasoning_effort=${effort} -s workspace-write --json -`);
// Only claude's JSON reports a cost; codex (Q3 in the design doc) counts as 0 for now.
const costOf = (stdout) => { try { return JSON.parse(stdout).total_cost_usd ?? 0; } catch { return 0; } };

// Children must not inherit GIT_INDEX_FILE etc. from a caller running inside a git hook.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd, ...a) => execFileSync("git", a, { cwd, env, encoding: "utf8" }).trim();
const id = path.basename(task, ".md");
const repo = git(path.dirname(task), "rev-parse", "--show-toplevel");
const base = git(repo, "rev-parse", "HEAD");
const run = Date.now().toString(36);
const ledger = path.join(path.resolve(repo, git(repo, "rev-parse", "--git-common-dir")), "ladder", "ledger.jsonl");
fs.mkdirSync(path.dirname(ledger), { recursive: true });

// First line that looks like an error, digits masked so line numbers do not hide a repeat.
const errorSig = (out) => {
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /error|fail|assert|expected|should/i.test(l)) ?? lines[0];
  return line ? line.replace(/\d+/g, "N").replace(/\s+/g, " ").slice(0, 200) : null;
};

// The contract, plus what went wrong last time when this is a retry.
const prompt = (prev) =>
  !prev
    ? contract
    : `${contract}\n\n## Previous attempt failed\n` +
      `The previous attempt's changes were discarded; you start again from the original files.\n` +
      (prev.protected ? `It changed protected files (${protectedGlobs.join(", ")}). Do not touch them.\n` : "") +
      `Files it changed:\n${prev.diffstat || "(none)"}\n\nLast 40 lines of output:\n\`\`\`\n${prev.output.split(/\r?\n/).slice(-40).join("\n")}\n\`\`\`\n`;

function attempt(n, tier, family, prev) {
  const started = Date.now();
  const [model, effort] = config.tiers[tier][family];
  const branch = `ladder/${id}/${run}-${n}`;
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), `ladder-${id}-`));
  git(repo, "worktree", "add", "-q", "-b", branch, worktree, base);
  try {
    const agentEnv = { ...env, LADDER_MODEL: model, LADDER_EFFORT: effort, LADDER_FAMILY: family };
    const ran = spawnSync(agentCmd(family, model, effort), { cwd: worktree, env: agentEnv, shell: true, input: prompt(prev), encoding: "utf8" });
    git(worktree, "add", "-A");
    git(worktree, "-c", "user.name=ladder", "-c", "user.email=ladder@localhost", "commit", "-q", "--allow-empty", "-m", `ladder: ${id} attempt ${n}`,
      "-m", "Not-A-Fix: automatic snapshot of one attempt, to be reviewed before it is merged"); // for the global commit-msg check
    const touched = git(worktree, "diff", "--name-only", base, "HEAD").split("\n").filter(Boolean);
    const isProt = touched.some(isProtected);
    // A protected change already fails the attempt; do not run a verify the agent may have edited.
    const checked = isProt ? { status: null, stdout: "", stderr: "" } : spawnSync(verify, { cwd: worktree, env, shell: true, encoding: "utf8" });
    const verifyOut = `${checked.stdout ?? ""}${checked.stderr ?? ""}`;
    const verifyFailed = !isProt && checked.status !== 0;
    return {
      n, tier, family, model, effort, branch,
      protected: isProt,
      passed: !isProt && ran.status === 0 && checked.status === 0,
      error_sig: verifyFailed ? errorSig(verifyOut) : ran.status !== 0 ? `agent exited ${ran.status ?? ran.error?.code}` : null,
      // Verify output last: the retry prompt keeps only the tail.
      output: `${ran.stdout ?? ""}${ran.stderr ?? ""}${verifyOut}`,
      cost_usd: costOf(ran.stdout),
      diffstat: git(worktree, "diff", "--stat", base, "HEAD"),
      sec: Math.round((Date.now() - started) / 1000),
    };
  } finally {
    git(repo, "worktree", "remove", "--force", worktree);
  }
}

const contractTier = frontMatter.match(/^start_tier:\s*(\d+)\s*$/m)?.[1];
const start = contractTier === undefined ? { tier: 0, by: "default" } : { tier: Number(contractTier), by: "contract" };
if (start.tier >= config.tiers.length) usage(`${task}: start_tier ${start.tier} is past the last tier (${config.tiers.length - 1})`);

// Shadow judge: ask which tier it would start at and record the answer; the run does not use it yet (M3).
let judgeTier = null;
if (args.includes("--shadow-judge")) {
  const judge = process.env.LADDER_JUDGE_CMD;
  if (!judge) usage("--shadow-judge needs LADDER_JUDGE_CMD (a command that reads the contract on stdin and prints {\"tier\": N})");
  const said = spawnSync(judge, { env, shell: true, input: contract, encoding: "utf8" });
  try { judgeTier = JSON.parse(said.stdout).tier ?? null; } catch { judgeTier = null; }
}

const history = [];
let next = { tier: start.tier, family: config.family };
for (;;) {
  const a = attempt(history.length + 1, next.tier, next.family, history.at(-1));
  history.push(a);
  next = decide(history, config);
  const line = { task: id, n: a.n, tier: a.tier, family: a.family, model: a.model, effort: a.effort, start_tier_by: start.by, judge_tier: judgeTier,
    result: a.passed ? "pass" : "fail", fail_class: next.fail_class, error_sig: a.error_sig, cost_usd: a.cost_usd, sec: a.sec };
  fs.appendFileSync(ledger, JSON.stringify(line) + "\n");
  if (next.action === "SUCCESS") break;
  git(repo, "branch", "-D", a.branch); // keep only the branch that passed
  if (next.action === "FAIL") break;
}

const last = history.at(-1);
const ok = next.action === "SUCCESS";
console.log(JSON.stringify({ status: ok ? "ok" : "failed", branch: ok ? last.branch : null, tier: last.tier, family: last.family, attempts: history.length,
  cost_usd: Number(history.reduce((sum, a) => sum + a.cost_usd, 0).toFixed(4)) }));
process.exit(ok ? 0 : 1);
