// Seam S1: drive `ladder.mjs run` through its CLI against a throwaway git repo.
// Only the agent CLI is faked (LADDER_AGENT_CMD); git and the verify command are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LADDER = path.join(path.dirname(fileURLToPath(import.meta.url)), "ladder.mjs");

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ladder-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// Git hooks (pre-commit runs `node --test`) export GIT_INDEX_FILE and friends; keep them away from the fixture repos.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@local", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", env: cleanEnv });

// A repo whose add() is broken, a task whose verify command checks add(), and a fake agent that fixes it.
function fixture(t) {
  const root = tmp(t);
  const repo = path.join(root, "repo");
  fs.mkdirSync(path.join(repo, "tasks"), { recursive: true });
  fs.writeFileSync(path.join(repo, "add.mjs"), "export const add = (a, b) => a - b;\n");
  fs.writeFileSync(path.join(repo, "check.mjs"), 'import { add } from "./add.mjs";\nif (add(2, 3) !== 5) { console.error("add(2, 3) should be 5"); process.exit(1); }\n');
  fs.writeFileSync(path.join(repo, "tasks", "fix-add.md"), "---\nverify: node check.mjs\n---\n\nFix add() in add.mjs.\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");

  const agent = path.join(root, "fixing-agent.mjs");
  fs.writeFileSync(agent, 'import fs from "node:fs";\nfs.writeFileSync("add.mjs", "export const add = (a, b) => a + b;\\n");\n');
  return { repo, task: path.join(repo, "tasks", "fix-add.md"), agentCmd: `"${process.execPath}" "${agent}"` };
}

const ladder = (f, env = {}) =>
  JSON.parse(execFileSync(process.execPath, [LADDER, "run", f.task], { cwd: f.repo, env: { ...cleanEnv, LADDER_AGENT_CMD: f.agentCmd, ...env }, encoding: "utf8" }));

test("T1: a first attempt that passes verify returns ok with one attempt and a branch holding the fix", (t) => {
  const f = fixture(t);
  const out = ladder(f);
  assert.equal(out.status, "ok");
  assert.equal(out.attempts, 1);
  assert.equal(git(f.repo, "show", `${out.branch}:add.mjs`), "export const add = (a, b) => a + b;\n");
});

test("ladder works when called from inside a git hook, where GIT_INDEX_FILE points at the caller's repo", (t) => {
  const f = fixture(t);
  const out = ladder(f, { GIT_INDEX_FILE: ".git/index" });
  assert.equal(out.status, "ok");
});
