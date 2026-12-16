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
const protectedGlobs = JSON.parse(frontMatter.match(/^protected:\s*(\[.*\])\s*$/m)?.[1] ?? '["**/*.test.*", "test/**"]');
const globRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*\*\//g, "\u0000").replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*").replace(/\u0000/g, "(?:.*/)?") + "$");
const isProtected = (file) => protectedGlobs.some((g) => globRe(g).test(file));
const config = JSON.parse(fs.readFileSync(opt("--config", path.join(path.dirname(fileURLToPath(import.meta.url)), "ladder.config.json")), "utf8"));
const agent = process.env.LADDER_AGENT_CMD;
if (!agent) usage("LADDER_AGENT_CMD is not set");

// Children must not inherit GIT_INDEX_FILE etc. from a caller running inside a git hook.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd, ...a) => execFileSync("git", a, { cwd, env, encoding: "utf8" }).trim();
const id = path.basename(task, ".md");
const repo = git(path.dirname(task), "rev-parse", "--show-toplevel");
const base = git(repo, "rev-parse", "HEAD");
const run = Date.now().toString(36);
const ledger = path.join(path.resolve(repo, git(repo, "rev-parse", "--git-common-dir")), "ladder", "ledger.jsonl");
fs.mkdirSync(path.dirname(ledger), { recursive: true });

function attempt(n, tier, family) {
  const started = Date.now();
  const [model, effort] = config.tiers[tier][family];
  const branch = `ladder/${id}/${run}-${n}`;
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), `ladder-${id}-`));
  git(repo, "worktree", "add", "-q", "-b", branch, worktree, base);
  let passed, failClass = null;
  try {
    const agentEnv = { ...env, LADDER_MODEL: model, LADDER_EFFORT: effort, LADDER_FAMILY: family };
    spawnSync(agent, { cwd: worktree, env: agentEnv, shell: true, input: contract, stdio: ["pipe", "ignore", "ignore"] });
    git(worktree, "add", "-A");
    git(worktree, "-c", "user.name=ladder", "-c", "user.email=ladder@localhost", "commit", "-q", "--allow-empty", "-m", `ladder: ${id} attempt ${n}`);
    const touchedProtected = git(worktree, "diff", "--name-only", base, "HEAD").split("\n").some(isProtected);
    passed = !touchedProtected && spawnSync(verify, { cwd: worktree, env, shell: true, stdio: "ignore" }).status === 0;
    if (touchedProtected) failClass = "protected";
  } finally {
    git(repo, "worktree", "remove", "--force", worktree);
  }
  const line = { task: id, n, tier, family, model, effort, start_tier_by: "default", judge_tier: null, result: passed ? "pass" : "fail",
    fail_class: failClass, error_sig: null, cost_usd: 0, sec: Math.round((Date.now() - started) / 1000) };
  fs.appendFileSync(ledger, JSON.stringify(line) + "\n");
  return { tier, family, passed, branch };
}

const history = [];
let next = { tier: 0, family: config.family };
for (;;) {
  history.push(attempt(history.length + 1, next.tier, next.family));
  next = decide(history, config);
  if (next.action === "SUCCESS" || next.action === "FAIL") break;
  git(repo, "branch", "-D", history.at(-1).branch); // keep only the branch that is reported
}

const last = history.at(-1);
const ok = next.action === "SUCCESS";
console.log(JSON.stringify({ status: ok ? "ok" : "failed", branch: last.branch, tier: last.tier, family: last.family, attempts: history.length }));
process.exit(ok ? 0 : 1);
