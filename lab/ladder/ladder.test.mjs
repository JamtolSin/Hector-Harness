// Seam S1: drive `ladder.mjs run` through its CLI against a throwaway git repo.
// Only the agent CLI is faked (LADDER_AGENT_CMD); git and the verify command are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LADDER = path.join(path.dirname(fileURLToPath(import.meta.url)), "ladder.mjs");

// Git hooks (pre-commit runs `node --test`) export GIT_INDEX_FILE and friends; keep them away from the fixture repos.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@local", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", env: cleanEnv });

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ladder-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const BROKEN = "export const add = (a, b) => a - b;\n";
const FIXED = "export const add = (a, b) => a + b;\n";
const FIX = { files: { "add.mjs": FIXED } };

// Fake agent: call n records what it was given in calls/<n>.json and applies plan[n] (the last step repeats).
const FAKE_AGENT = `import fs from "node:fs";
import path from "node:path";
const dir = process.env.FAKE_DIR;
const plan = JSON.parse(fs.readFileSync(path.join(dir, "plan.json"), "utf8"));
const calls = path.join(dir, "calls");
fs.mkdirSync(calls, { recursive: true });
const n = fs.readdirSync(calls).length;
let prompt = "";
process.stdin.on("data", (d) => (prompt += d)).on("end", () => {
  const { LADDER_MODEL: model, LADDER_EFFORT: effort, LADDER_FAMILY: family } = process.env;
  fs.writeFileSync(path.join(calls, n + ".json"), JSON.stringify({ prompt, model, effort, family }));
  const step = plan[Math.min(n, plan.length - 1)];
  for (const [file, body] of Object.entries(step.files ?? {})) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  if (step.stdout) process.stdout.write(step.stdout);
  process.exitCode = step.exit ?? 0;
});
`;

const ONE_TIER = { tiers: [{ claude: ["m0", "low"], codex: ["c0", "low"] }], retries_per_tier: 1, family: "claude" };

// A repo whose add() is broken and a task whose verify command checks add().
function fixture(t, { plan = [FIX], config = ONE_TIER, frontMatter = "" } = {}) {
  const root = tmp(t);
  const repo = path.join(root, "repo");
  fs.mkdirSync(path.join(repo, "tasks"), { recursive: true });
  fs.writeFileSync(path.join(repo, "add.mjs"), BROKEN);
  fs.writeFileSync(path.join(repo, "check.mjs"), 'import { add } from "./add.mjs";\nif (add(2, 3) !== 5) { console.error("add(2, 3) should be 5"); process.exit(1); }\n');
  fs.writeFileSync(path.join(repo, "tasks", "fix-add.md"), `---\nverify: node check.mjs\n${frontMatter}---\n\nFix add() in add.mjs.\n`);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");

  fs.writeFileSync(path.join(root, "agent.mjs"), FAKE_AGENT);
  fs.writeFileSync(path.join(root, "plan.json"), JSON.stringify(plan));
  fs.writeFileSync(path.join(root, "config.json"), JSON.stringify(config));
  return { root, repo, task: path.join(repo, "tasks", "fix-add.md") };
}

const ladderCode = (f) =>
  spawnSync(process.execPath, [LADDER, "run", f.task, "--config", path.join(f.root, "config.json")], { cwd: f.repo, env: cleanEnv }).status;

function ladder(f, env = {}, extraArgs = []) {
  const r = spawnSync(process.execPath, [LADDER, "run", f.task, "--config", path.join(f.root, "config.json"), ...extraArgs], {
    cwd: f.repo,
    env: { ...cleanEnv, LADDER_AGENT_CMD: `"${process.execPath}" "${path.join(f.root, "agent.mjs")}"`, FAKE_DIR: f.root, ...env },
    encoding: "utf8",
  });
  assert.ok(r.stdout, `no output; stderr: ${r.stderr}`);
  const ledgerFile = path.join(f.repo, ".git", "ladder", "ledger.jsonl");
  const ledger = fs.existsSync(ledgerFile) ? fs.readFileSync(ledgerFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  const callsDir = path.join(f.root, "calls");
  const calls = fs.existsSync(callsDir) ? fs.readdirSync(callsDir).sort((a, b) => parseInt(a) - parseInt(b)).map((n) => JSON.parse(fs.readFileSync(path.join(callsDir, n), "utf8"))) : [];
  return { out: JSON.parse(r.stdout), code: r.status, ledger, calls };
}

test("T1: a first attempt that passes verify returns ok with one attempt and a branch holding the fix", (t) => {
  const f = fixture(t);
  const { out } = ladder(f);
  assert.equal(out.status, "ok");
  assert.equal(out.attempts, 1);
  assert.equal(git(f.repo, "show", `${out.branch}:add.mjs`), FIXED);
});

test("ladder works when called from inside a git hook, where GIT_INDEX_FILE points at the caller's repo", (t) => {
  const f = fixture(t);
  const { out } = ladder(f, { GIT_INDEX_FILE: ".git/index" });
  assert.equal(out.status, "ok");
});

test("T2: each attempt starts from a fresh worktree, so a failed attempt's changes do not reach the result", (t) => {
  const f = fixture(t, { plan: [{ files: { "junk.txt": "left over" } }, FIX] });
  const { out } = ladder(f);
  assert.equal(out.status, "ok");
  assert.equal(out.attempts, 2);
  assert.throws(() => git(f.repo, "show", `${out.branch}:junk.txt`));
});

test("T3: every attempt appends one ledger line with the attempt's facts", (t) => {
  const f = fixture(t, { plan: [{ files: { "junk.txt": "x" } }, FIX] });
  const { ledger } = ladder(f);
  assert.equal(ledger.length, 2);
  assert.deepEqual(ledger.map((a) => [a.task, a.n, a.tier, a.family, a.model, a.effort, a.result]), [
    ["fix-add", 1, 0, "claude", "m0", "low", "fail"],
    ["fix-add", 2, 0, "claude", "m0", "low", "pass"],
  ]);
  for (const key of ["start_tier_by", "judge_tier", "fail_class", "error_sig", "cost_usd", "sec"]) assert.ok(key in ledger[0], key);
});

test("T4: changing a protected path fails the attempt even when verify passes", (t) => {
  const cheat = { files: { "check.mjs": "process.exit(0);\n" } };
  const f = fixture(t, { plan: [cheat, FIX], frontMatter: 'protected: ["check.mjs"]\n' });
  const { out, ledger } = ladder(f);
  assert.deepEqual([out.status, out.attempts], ["ok", 2]);
  assert.deepEqual([ledger[0].result, ledger[0].fail_class], ["fail", "protected"]);
});

test("T5: when the top tier fails too, ladder reports failed and exits 1", (t) => {
  const twoTiers = { tiers: [{ claude: ["m0", "low"] }, { claude: ["m1", "high"] }], retries_per_tier: 0, family: "claude" };
  const f = fixture(t, { plan: [{ files: {} }], config: twoTiers });
  const { out, code } = ladder(f);
  assert.deepEqual([out.status, out.attempts, out.tier, out.branch, code], ["failed", 2, 1, null, 1]);
  assert.equal(git(f.repo, "branch", "--list", "ladder/*"), "", "a failed run leaves no branch");
});

test("T4b: the default protected glob test/** covers nested files", (t) => {
  const f = fixture(t, { plan: [{ files: { ...FIX.files, "test/sub/a.js": "x" } }], config: { ...ONE_TIER, retries_per_tier: 0 } });
  const { out, ledger } = ladder(f);
  assert.equal(out.status, "failed");
  assert.equal(ledger[0].fail_class, "protected");
});

test("T15: an agent that exits non-zero fails the attempt even when verify passes", (t) => {
  const f = fixture(t, { plan: [{ ...FIX, exit: 42 }, FIX] });
  const { out, ledger } = ladder(f);
  assert.deepEqual([out.status, out.attempts, ledger[0].result], ["ok", 2, "fail"]);
});

test("T11b: the verify error survives in the retry prompt however much the agent printed", (t) => {
  const f = fixture(t, { plan: [{ stdout: "chatter\n".repeat(100) }, FIX] });
  const { calls } = ladder(f);
  assert.ok(calls[1].prompt.includes("add(2, 3) should be 5"), calls[1].prompt);
});

test("bad input exits 2: a start_tier past the last tier, a model name with shell characters", (t) => {
  const f = fixture(t, { frontMatter: "start_tier: 5\n" });
  assert.equal(ladderCode(f), 2);
  const g = fixture(t, { config: { ...ONE_TIER, tiers: [{ claude: ["<placeholder>", "low"] }] } });
  assert.equal(ladderCode(g), 2);
});

test("T11: a retry prompt carries the previous attempt's error so the agent can act on it", (t) => {
  const f = fixture(t, { plan: [{ files: {} }, FIX] });
  const { calls, ledger } = ladder(f);
  assert.ok(!calls[0].prompt.includes("add(2, 3) should be 5"), "first prompt has no error yet");
  assert.ok(calls[1].prompt.includes("add(2, 3) should be 5"), calls[1].prompt);
  assert.equal(ledger[0].fail_class, "error");
});

test("T9b: default tiers switch from Claude to Codex on a usage limit", (t) => {
  const config = JSON.parse(fs.readFileSync(new URL("./ladder.config.json", import.meta.url), "utf8"));
  for (const tier of config.tiers) assert.ok(tier.codex);
  const f = fixture(t, { config, plan: [{ stdout: "usage limit reached", exit: 1 }, FIX] });
  const { out, ledger } = ladder(f);
  assert.deepEqual(ledger.map(a => [a.family, a.tier, a.result]), [["claude", 0, "fail"], ["codex", 0, "pass"]]);
  assert.equal(out.status, "ok");
});

const THREE_TIERS = { tiers: [{ claude: ["m0", "low"] }, { claude: ["m1", "medium"] }, { claude: ["m2", "high"] }], retries_per_tier: 1, family: "claude" };

test("T12: start_tier in the contract makes the first attempt use that tier", (t) => {
  const f = fixture(t, { config: THREE_TIERS, frontMatter: "start_tier: 1\n" });
  const { calls, ledger } = ladder(f);
  assert.equal(calls[0].model, "m1");
  assert.deepEqual([ledger[0].tier, ledger[0].start_tier_by], [1, "contract"]);
});

test("T13: with --shadow-judge the judge's tier is only recorded; the run still starts where it would have", (t) => {
  const f = fixture(t, { config: THREE_TIERS });
  const judge = path.join(f.root, "judge.mjs");
  fs.writeFileSync(judge, 'process.stdin.resume(); process.stdin.on("end", () => console.log(JSON.stringify({ tier: 2 })));\n');
  const { calls, ledger } = ladder(f, { LADDER_JUDGE_CMD: `"${process.execPath}" "${judge}"` }, ["--shadow-judge"]);
  assert.equal(calls[0].model, "m0");
  assert.deepEqual([ledger[0].tier, ledger[0].judge_tier, ledger[0].start_tier_by], [0, 2, "default"]);
});

// Seam S3: the real claude CLI. Spends real usage, so it runs only with LADDER_E2E=1.
test("T14: the real claude CLI fixes a one-line bug and the run reports its cost", { skip: process.env.LADDER_E2E !== "1", timeout: 300_000 }, (t) => {
  const haiku = { tiers: [{ claude: ["haiku", "low"] }], retries_per_tier: 0, family: "claude", max_budget_usd: 0.5 };
  const f = fixture(t, { config: haiku });
  const { out, ledger } = ladder(f, { LADDER_AGENT_CMD: "" });
  console.log(JSON.stringify({ out, ledger }));
  assert.equal(out.status, "ok");
  assert.equal(git(f.repo, "show", `${out.branch}:add.mjs`).replace(/\r\n/g, "\n").includes("a + b"), true);
  assert.ok(out.cost_usd > 0, `cost_usd: ${out.cost_usd}`);
});
