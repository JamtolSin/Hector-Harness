#!/usr/bin/env node
// ladder: run one task contract with an agent CLI in a fresh git worktree, verify it, print JSON.
// Usage: node ladder.mjs run <TASK.md>   (agent command: LADDER_AGENT_CMD)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const [cmd, taskArg] = process.argv.slice(2);
if (cmd !== "run" || !taskArg) {
  console.error("usage: node ladder.mjs run <TASK.md>");
  process.exit(2);
}

const task = path.resolve(taskArg);
const contract = fs.readFileSync(task, "utf8");
const frontMatter = contract.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
const verify = frontMatter.match(/^verify:\s*(.+)$/m)?.[1].trim();
const agent = process.env.LADDER_AGENT_CMD;
if (!verify || !agent) {
  console.error(!verify ? `${task}: front matter has no verify` : "LADDER_AGENT_CMD is not set");
  process.exit(2);
}

// Children must not inherit GIT_INDEX_FILE etc. from a caller running inside a git hook.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const id = path.basename(task, ".md");
const repo = git(path.dirname(task), "rev-parse", "--show-toplevel");
const attempt = 1;
const branch = `ladder/${id}/${attempt}`;

const worktree = fs.mkdtempSync(path.join(os.tmpdir(), `ladder-${id}-`));
git(repo, "worktree", "add", "-q", "-b", branch, worktree);
let passed;
try {
  spawnSync(agent, { cwd: worktree, env, shell: true, input: contract, stdio: ["pipe", "ignore", "ignore"] });
  git(worktree, "add", "-A");
  git(worktree, "-c", "user.name=ladder", "-c", "user.email=ladder@localhost", "commit", "-q", "--allow-empty", "-m", `ladder: ${id} attempt ${attempt}`);
  passed = spawnSync(verify, { cwd: worktree, env, shell: true, stdio: "ignore" }).status === 0;
} finally {
  git(repo, "worktree", "remove", "--force", worktree);
}

console.log(JSON.stringify({ status: passed ? "ok" : "failed", branch, attempts: attempt }));
process.exit(passed ? 0 : 1);
