// Run: node --test
// E2E: drives the real CLI end to end against a throwaway --home - sync, run the guard command that
// sync registered in each agent's config, uninstall - and checks what is left behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { allOn } from "./full-install.mjs";

// A git hook (pre-commit runs `node --test`) exports these; a fixture must not inherit the repo's index.
for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG"])
  delete process.env[key];

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const slash = (p) => p.replace(/\\/g, "/");

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hector-verify-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true })); // also when an assertion fails
  return dir;
};
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
const cli = (source, home, ...args) => execFileSync(process.execPath, [path.join(source, "harness.mjs"), ...args, "--home", home, "--quiet"], { env: env(home), encoding: "utf8", stdio: "pipe" });
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const linkNames = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => isLink(path.join(dir, n))).sort() : []);

// `sync` in a linked worktree prints one line and touches no global state, so this folder's sources run
// from a plain copy instead.
const syncSource = (t) => {
  const git = path.join(REPO, ".git");
  if (!fs.existsSync(git) || !fs.lstatSync(git).isFile()) return REPO;
  const dir = tmp(t);
  for (const entry of ["harness.mjs", "AGENTS.md", "catalog.json", "rules", "hooks", "adapters", "skills"]) fs.cpSync(path.join(REPO, entry), path.join(dir, entry), { recursive: true });
  return dir;
};

// The guard command as the agent's own config names it, including the matcher it is registered under.
const registered = (file) => {
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  return (config.hooks?.PreToolUse ?? [])
    .flatMap((group) => (group.hooks ?? []).map((hook) => ({ matcher: group.matcher ?? "", command: hook.command ?? "" })))
    .filter((hook) => hook.command.includes("/hooks/git-guard.mjs"));
};

// Synthetic hook input: the guard reads this JSON and decides. The command text is only compared, and
// the guard file the config names is what runs - no shell, so no command is ever interpreted.
const hookCall = (guard, shellCommand, home) =>
  spawnSync(process.execPath, [guard], {
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: shellCommand } }),
    encoding: "utf8",
    env: env(home),
  });

test("sync registers a guard that refuses a destructive git command, and uninstall removes it", (t) => {
  const home = tmp(t), source = syncSource(t);
  const skillDirs = fs.readdirSync(path.join(source, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const files = { "Claude Code": path.join(home, ".claude", "settings.json"), Codex: path.join(home, ".codex", "hooks.json") };
  fs.mkdirSync(path.join(home, ".codex")); // sync writes Codex config only when the folder is already there
  const own = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "user-guard" }] }] } };
  for (const file of Object.values(files)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(own)); }

  allOn(home);
  cli(source, home, "sync");

  for (const folder of [".claude", ".agents", ".codex"]) assert.deepEqual(linkNames(path.join(home, folder, "skills")), skillDirs, folder);

  const guard = slash(path.join(fs.realpathSync(source), "hooks", "git-guard.mjs"));
  for (const [agent, file] of Object.entries(files)) {
    const hooks = registered(file);
    assert.equal(hooks.length, 1, `${agent}: one registered guard`);
    assert.ok(hooks[0].matcher.split("|").includes("Bash"), `${agent}: ${hooks[0].matcher} does not route a Bash call`);
    assert.equal(hooks[0].command, `node "${guard}"`, `${agent}: the guard command is not the one generated for this folder`);

    const denied = hookCall(guard, "git reset --hard", home);
    assert.equal(denied.status, 0, denied.stderr);
    const decision = JSON.parse(denied.stdout).hookSpecificOutput;
    assert.equal(decision.permissionDecision, "deny", agent);
    assert.match(decision.permissionDecisionReason, /^git reset /, agent);

    const allowed = hookCall(guard, "git status", home);
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(allowed.stdout.trim(), "", `${agent}: a safe command asked for no decision`);
  }

  cli(source, home, "uninstall");

  for (const [agent, file] of Object.entries(files)) {
    assert.deepEqual(registered(file), [], `${agent}: guard still registered`);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), own, `${agent}: the user's own hook is not back as it was`);
  }
  for (const folder of [".claude", ".agents", ".codex"]) assert.deepEqual(linkNames(path.join(home, folder, "skills")), [], `${folder}: skill links left behind`);
  assert.equal(fs.existsSync(path.join(home, ".hector", "root-cause.mjs")), false, "the commit-msg copy left behind");
  assert.equal(spawnSync("git", ["config", "--file", path.join(home, ".gitconfig"), "--get-regexp", "^hook\\.hector-root-cause\\."], { env: env(home) }).status, 1, "hector-root-cause config left behind");
  assert.equal(fs.readFileSync(path.join(home, ".claude", "CLAUDE.md"), "utf8").trim(), "", "the global rules import left behind");
  assert.equal(fs.existsSync(path.join(home, ".hector", "config.json")), false, "the saved choice left behind");
  assert.equal(fs.existsSync(path.join(home, ".hector", "AGENTS.md")), false, "the generated rules left behind");
});

// One command, so a local run and CI cannot disagree. The worker never gets its own.
test("pre-commit and CI run the same test command", () => {
  const preCommit = fs.readFileSync(path.join(REPO, ".githooks", "pre-commit"), "utf8");
  const workflow = fs.readFileSync(path.join(REPO, ".github", "workflows", "test.yml"), "utf8");
  assert.match(preCommit, /node --test/);
  assert.match(workflow, /run: node --test/);
});
