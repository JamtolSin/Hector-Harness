// Run: node --test
// Each test drives harness.mjs through its CLI against a throwaway --home, never the real one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { allOn } from "./full-install.mjs";

// Git hooks (pre-commit runs `node --test`) export GIT_INDEX_FILE and friends; keep them away from the fixture repos.
for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete process.env[key];

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS = path.join(REPO, "harness.mjs");

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hector-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const run = (...args) => execFileSync(process.execPath, [HARNESS, ...args, "--quiet"], { encoding: "utf8", stdio: "pipe" });
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const links = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => isLink(path.join(dir, n))).sort() : []);

const skillDirs = (folder) => fs.readdirSync(path.join(REPO, folder), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

test("sync links exactly the global skills into every agent", (t) => {
  const home = tmp(t);
  allOn(home);
  run("sync", "--home", home);
  for (const agent of [".claude", ".agents"])
    assert.deepEqual(links(path.join(home, agent, "skills")), skillDirs("skills"), agent);
});

const PROJECT_ONLY = ["defuddle", "json-canvas", "knap", "obsidian-bases", "obsidian-cli", "obsidian-headless", "obsidian-markdown"];

test("project-only skills link into one project with try and leave with untry", (t) => {
  const home = tmp(t);
  const project = tmp(t);
  for (const s of PROJECT_ONLY) run("try", s, project, "--home", home);
  for (const agent of [".claude", ".agents"])
    assert.deepEqual(links(path.join(project, agent, "skills")), PROJECT_ONLY, agent);
  for (const s of PROJECT_ONLY) run("untry", s, project, "--home", home);
  for (const agent of [".claude", ".agents"])
    assert.deepEqual(links(path.join(project, agent, "skills")), [], agent);
});

test("grill skills point agents without a skill tool at files that exist", (t) => {
  const home = tmp(t);
  allOn(home);
  run("sync", "--home", home);
  const expected = { "grill-me": ["grilling"], "grill-with-docs": ["domain-modeling", "grilling"] };
  for (const [skill, deps] of Object.entries(expected)) {
    const dir = path.join(home, ".agents", "skills", skill);
    const refs = [...fs.readFileSync(path.join(dir, "SKILL.md"), "utf8").matchAll(/`(\.\.\/[\w-]+\/SKILL\.md)`/g)].map((m) => m[1]);
    assert.deepEqual(refs.map((r) => r.split("/")[1]).sort(), deps, skill);
    // resolve against the link location, as an agent reading the linked folder would
    for (const r of refs) assert.ok(fs.existsSync(path.join(dir, r)), `${skill}: ${r}`);
  }
});

test("SKILL_LIST.md lists every skill folder in one unbroken table per folder", () => {
  const doc = fs.readFileSync(path.join(REPO, "SKILL_LIST.md"), "utf8").split(/\r?\n/);
  for (const folder of ["skills", "lab"]) {
    const start = doc.findIndex((l) => l.startsWith(`## ${folder}/`));
    assert.ok(start >= 0, `no "## ${folder}/" section`);
    const end = doc.findIndex((l, i) => i > start && l.startsWith("## "));
    const section = doc.slice(start + 1, end < 0 ? undefined : end);
    const rows = section.map((l, i) => [l, i]).filter(([l]) => l.startsWith("|"));
    rows.forEach(([, i], k) => k && assert.equal(i, rows[k - 1][1] + 1, `${folder}: table broken before "${section[i]}"`));
    const listed = rows.flatMap(([l]) => [...l.matchAll(/^\| \[([\w-]+)\]\(([^)]+)\)/g)]);
    for (const [, name, href] of listed) {
      assert.equal(href, `${folder}/${name}/SKILL.md`, name);
      assert.ok(fs.existsSync(path.join(REPO, href)), href);
    }
    assert.deepEqual(listed.map((m) => m[1]).sort(), skillDirs(folder), folder);
  }
});

test("every external skill names its source at a pinned commit", () => {
  const doc = fs.readFileSync(path.join(REPO, "SKILL_LIST.md"), "utf8");
  const sources = doc.slice(doc.indexOf("## 출처")).split(/\r?\n/).filter((l) => l.startsWith("- "));
  for (const folder of ["skills", "lab"])
    for (const name of skillDirs(folder).filter((n) => fs.existsSync(path.join(REPO, folder, n, "LICENSE")))) {
      const line = sources.find((l) => l.split(/[:(]/)[0].includes(`\`${name}\``));
      assert.ok(line, `${name}: not listed under 출처`);
      assert.match(line, /\/(tree|blob)\/[0-9a-f]{40}\//, `${name}: source link is not pinned to a commit SHA`);
    }
});

// Every way a SKILL.md names another skill it depends on.
const skillRefs = (body) => {
  const names = new Set();
  const add = (re) => { for (const m of body.matchAll(re)) for (const n of m.slice(1)) if (n) names.add(n); };
  add(/`([a-z0-9-]+)` skill\b/g); //                    the `grilling` skill
  add(/`([a-z0-9-]+)` and `([a-z0-9-]+)` skills/g); //   the `a` and `b` skills
  add(/`\.\.\/([a-z0-9-]+)\/SKILL\.md`/g); //            `../grilling/SKILL.md`
  add(/`\/([a-z0-9-]+)`/g); //                           run `/setup-something`
  for (const n of skillToolCalls(body)) names.add(n);
  return [...names].sort();
};
// call the Skill tool with "grilling"
const skillToolCalls = (body) => [...body.matchAll(/Skill tool[^.\n]*/gi)].flatMap((m) => [...m[0].matchAll(/"([a-z0-9-]+)"/g)].map((q) => q[1]));

test("every skill a skill depends on is installed where that skill can reach it", () => {
  const global = skillDirs("skills");
  const reachable = { skills: global, lab: [...global, ...skillDirs("lab")] };
  const missing = [];
  for (const folder of ["skills", "lab"])
    for (const name of skillDirs(folder)) {
      const body = fs.readFileSync(path.join(REPO, folder, name, "SKILL.md"), "utf8");
      for (const dep of skillRefs(body)) if (!reachable[folder].includes(dep)) missing.push(`${folder}/${name} -> ${dep}`);
      // agents without a skill tool (Codex) need a file path to read instead
      for (const dep of skillToolCalls(body))
        if (!body.includes(`\`../${dep}/SKILL.md\``)) missing.push(`${folder}/${name}: calls "${dep}" through the Skill tool with no \`../${dep}/SKILL.md\` fallback`);
    }
  assert.deepEqual(missing, []);
});

test("SKILL_LIST.md does not advertise unpinned external plugin bundles", () => {
  const doc = fs.readFileSync(path.join(REPO, "SKILL_LIST.md"), "utf8");
  assert.equal(doc.includes("## 외부 플러그인"), false);
  assert.equal(/\bpstack\b/.test(doc), false);
});

test("sync still links Codex skills and writes Codex rules; unused adapter stub is gone", (t) => {
  assert.equal(fs.existsSync(path.join(REPO, "adapters", "codex")), false);
  const home = tmp(t);
  allOn(home);
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  run("sync", "--home", home);
  assert.deepEqual(links(path.join(home, ".codex", "skills")), skillDirs("skills"));
  assert.ok(fs.existsSync(path.join(home, ".codex", "AGENTS.md")));
});

test("sync turns Codex skill descriptions on, keeps the user's config, and uninstall removes only our line", (t) => {
  const home = tmp(t), file = path.join(home, ".codex", "config.toml");
  allOn(home);
  const ours = "omit_skill_descriptions = false # Hector-Harness";
  run("sync", "--home", home);
  assert.equal(fs.existsSync(path.join(home, ".codex")), false);
  fs.mkdirSync(path.join(home, ".codex"));
  const after = (before) => { fs.writeFileSync(file, before); run("sync", "--home", home); return fs.readFileSync(file, "utf8"); };

  run("sync", "--home", home);
  assert.equal(fs.readFileSync(file, "utf8"), `[features]\n${ours}\n`);
  assert.equal(after("[tui]\na = 1"), `[tui]\na = 1\n\n[features]\n${ours}\n`);
  const before = "[features]\r\nother = true\r\n\r\n[tui]\r\na = 1\r\n";
  const synced = after(before);
  assert.equal(synced, before.replace("[features]\r\n", `[features]\r\n${ours}\r\n`));
  assert.equal(after(synced), synced);
  run("uninstall", "--home", home);
  assert.equal(fs.readFileSync(file, "utf8"), before);

  for (const own of ["[features]\nomit_skill_descriptions = true\n", "[features]\nomit_skill_descriptions = false\n", "features = { other = true }\n", "features.other = true\n"]) {
    assert.equal(after(own), own);
    run("uninstall", "--home", home);
    assert.equal(fs.readFileSync(file, "utf8"), own);
  }
});

test("Codex gets the routing and git-guard hooks only, beside the user's own hooks", (t) => {
  const home = tmp(t), file = path.join(home, ".codex", "hooks.json");
  allOn(home);
  run("sync", "--home", home);
  assert.equal(fs.existsSync(path.join(home, ".codex")), false);
  fs.mkdirSync(path.join(home, ".codex"));
  const own = { hooks: { Stop: [{ hooks: [{ type: "command", command: "own" }] }] } };
  fs.writeFileSync(file, JSON.stringify(own));
  run("sync", "--home", home);
  const synced = fs.readFileSync(file, "utf8"), hooks = JSON.parse(synced).hooks;
  assert.deepEqual(Object.keys(hooks).sort(), ["PostToolUse", "PreToolUse", "Stop"]);
  const ours = (ev) => hooks[ev].flatMap((g) => g.hooks.flatMap((h) => [...h.command.matchAll(/\/hooks\/([\w-]+\.mjs)/g)].map((m) => m[1])));
  assert.deepEqual(ours("PreToolUse"), ["git-guard.mjs", "routing.mjs"]);
  assert.deepEqual(ours("PostToolUse"), ["routing.mjs"]);
  run("sync", "--home", home);
  assert.equal(fs.readFileSync(file, "utf8"), synced);
  run("uninstall", "--home", home);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), own);
});

test("the destructive git guard is a PreToolUse hook in both agents until uninstall", (t) => {
  const home = tmp(t), files = [path.join(home, ".claude", "settings.json"), path.join(home, ".codex", "hooks.json")];
  allOn(home);
  const own = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "own-guard" }] }] } };
  for (const file of files) { fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, JSON.stringify(own)); }
  run("sync", "--home", home);
  for (const file of files) {
    const groups = JSON.parse(fs.readFileSync(file, "utf8")).hooks.PreToolUse.filter((g) => g.hooks.some((h) => h.command.includes("git-guard.mjs")));
    assert.equal(groups.length, 1, file);
    assert.equal(groups[0].matcher, "Bash|PowerShell", file);
    assert.ok(groups[0].hooks[0].command.includes(path.join(REPO, "hooks", "git-guard.mjs").replace(/\\/g, "/")), file);
  }
  run("uninstall", "--home", home);
  for (const file of files) assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), own, file);
});

test("retro encodes a mistake as a check before a Learned rules line", () => {
  const body = fs.readFileSync(path.join(REPO, "skills", "retro", "SKILL.md"), "utf8");
  const mistakes = body.slice(body.indexOf("**Mistakes.**"), body.indexOf("**Unused skills.**"));
  assert.match(mistakes, /deterministic check/);
  assert.match(mistakes, /Only when that check cannot be written/);
  assert.match(mistakes, /Review by YYYY-MM-DD/);
  assert.ok(mistakes.indexOf("deterministic check") < mistakes.indexOf("Learned rules"));
});

test("usage hook records harness skills, and unused lists skills idle for 30 days", (t) => {
  const home = tmp(t);
  allOn(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const hook = (input, day) =>
    execFileSync(process.execPath, [path.join(REPO, "hooks", "usage.mjs")], { input: JSON.stringify(input), env: { ...env, HECTOR_TODAY: day }, encoding: "utf8" });
  assert.equal(hook({ tool_input: { skill: "tdd" } }, "2099-01-01"), "", "the hook must print nothing");
  hook({ prompt: "/grilling plan this" }, "2099-01-20");
  hook({ prompt: "/clear" }, "2099-01-20");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, ".hector", "last-used.json"), "utf8")), { tdd: "2099-01-01", grilling: "2099-01-20" });

  const unused = execFileSync(process.execPath, [HARNESS, "unused", "--home", home], { env: { ...env, HECTOR_TODAY: "2099-02-05" }, encoding: "utf8" });
  const idle = unused.split(/\r?\n/).filter((l) => l && l !== "Done.");
  assert.ok(idle.includes("tdd"), "used 35 days ago");
  assert.ok(!idle.includes("grilling"), "used 16 days ago");
  assert.ok(idle.includes("code-review") && !idle.includes("example"));
});

const gitConfig = (home, ...args) => execFileSync("git", ["config", "--file", path.join(home, ".gitconfig"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const configValues = (home, key) => gitConfig(home, "--get-all", key).trim().split(/\r?\n/).filter(Boolean);

test("root-cause hook syncs once and uninstall removes only its own section", (t) => {
  const home = tmp(t);
  allOn(home);
  run("sync", "--home", home); run("sync", "--home", home);
  assert.deepEqual(configValues(home, "hook.hector-root-cause.event"), ["commit-msg"]);
  assert.equal(configValues(home, "hook.hector-root-cause.command").length, 1);
  gitConfig(home, "hook.x.event", "commit-msg"); gitConfig(home, "hook.x.command", "node other.mjs");
  run("uninstall", "--home", home);
  let removed = false;
  try { gitConfig(home, "--get-regexp", "^hook\\.hector-root-cause\\."); } catch (e) { removed = e.status === 1; }
  assert.ok(removed, "hector-root-cause section remains");
  assert.equal(gitConfig(home, "--get", "hook.x.event").trim(), "commit-msg");
  assert.equal(gitConfig(home, "--get", "hook.x.command").trim(), "node other.mjs");
});

test("Vibe AGENTS.md is generated, restored on uninstall, and skipped when .vibe is absent", (t) => {
  const home = tmp(t), vibe = path.join(home, ".vibe"), dest = path.join(vibe, "AGENTS.md");
  allOn(home);
  fs.mkdirSync(vibe); fs.writeFileSync(dest, "My Vibe rules\n");
  run("sync", "--home", home);
  assert.match(fs.readFileSync(dest, "utf8"), /^<!-- generated by Hector-Harness\/harness\.mjs:/);
  assert.equal(fs.readFileSync(dest + ".hector-bak", "utf8"), "My Vibe rules\n");
  run("uninstall", "--home", home);
  assert.equal(fs.readFileSync(dest, "utf8"), "My Vibe rules\n");
  assert.equal(fs.existsSync(dest + ".hector-bak"), false);

  const absent = tmp(t);
  allOn(absent);
  run("sync", "--home", absent);
  assert.equal(fs.existsSync(path.join(absent, ".vibe")), false);
});

const runHarness = (script, args, env = process.env) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env });
const assertRun = (result) => assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
const configPath = (home) => path.join(home, ".gitconfig");

test("root-cause config repairs event-only files and writes command before event", (t) => {
  const home = tmp(t), file = configPath(home);
  allOn(home);
  fs.writeFileSync(file, '[hook "hector-root-cause"]\n\tevent = commit-msg\n');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: file, GIT_CONFIG_NOSYSTEM: "1" };
  assertRun(runHarness(HARNESS, ["sync", "--home", home, "--quiet"], env));
  assert.equal(spawnSync("git", ["--version"], { env }).status, 0);
  assertRun(runHarness(HARNESS, ["uninstall", "--home", home, "--quiet"], env));
  const fresh = tmp(t);
  allOn(fresh);
  assertRun(runHarness(HARNESS, ["sync", "--home", fresh, "--quiet"], { ...env, GIT_CONFIG_GLOBAL: configPath(fresh) }));
  const raw = fs.readFileSync(configPath(fresh), "utf8");
  assert.ok(raw.indexOf("command =") < raw.indexOf("event ="), raw);

  const source = fs.readFileSync(HARNESS, "utf8");
  const fn = source.slice(source.indexOf("function rootCauseHook"), source.indexOf("// ---- unused"));
  const off = fn.indexOf("if (!on)"), uninstall = fn.slice(off, fn.indexOf("const node", off));
  assert.ok(uninstall.includes('unset("hook.hector-root-cause.event")'));
  assert.ok(uninstall.indexOf('unset("hook.hector-root-cause.event")') < uninstall.indexOf("--remove-section"));
  const install = fn.slice(fn.indexOf("const node"), fn.indexOf("let listed"));
  assert.ok(install.indexOf("hook.hector-root-cause.command") < install.indexOf("hook.hector-root-cause.event"));
  assert.ok(install.indexOf("--replace-all") < install.lastIndexOf("--replace-all"));
});

test("real linked worktrees print one line and change no global state", (t) => {
  const root = tmp(t), clone = path.join(root, "clone"), linked = path.join(root, "linked"), home = tmp(t);
  for (const folder of [".claude", ".codex", ".vibe"]) fs.mkdirSync(path.join(home, folder));
  fs.writeFileSync(path.join(home, ".claude", "CLAUDE.md"), "claude rules\n");
  fs.writeFileSync(path.join(home, ".claude", "settings.json"), "{}\n");
  fs.writeFileSync(path.join(home, ".codex", "AGENTS.md"), "codex rules\n");
  fs.writeFileSync(path.join(home, ".vibe", "AGENTS.md"), "vibe rules\n");
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: configPath(home), GIT_CONFIG_NOSYSTEM: "1" };
  assertRun(runHarness(HARNESS, ["sync", "--home", home, "--quiet"], env));
  const snapshot = () => {
    const out = {};
    const walk = (dir, rel = "") => {
      for (const entry of fs.readdirSync(dir)) {
        const file = path.join(dir, entry), name = path.join(rel, entry), stat = fs.lstatSync(file);
        if (stat.isSymbolicLink()) out[name] = `link:${fs.readlinkSync(file)}`;
        else if (stat.isDirectory()) { out[name] = "dir"; walk(file, name); }
        else out[name] = fs.readFileSync(file).toString("base64");
      }
    };
    walk(home); return out;
  };
  const before = snapshot();
  assert.equal(spawnSync("git", ["clone", "--quiet", "--no-hardlinks", REPO, clone], { env }).status, 0);
  const added = spawnSync("git", ["-C", clone, "worktree", "add", "--detach", linked, "HEAD"], { env, encoding: "utf8" });
  assertRun(added); assert.ok(fs.lstatSync(path.join(linked, ".git")).isFile());
  fs.copyFileSync(HARNESS, path.join(linked, "harness.mjs"));
  fs.copyFileSync(path.join(REPO, "hooks", "root-cause.mjs"), path.join(linked, "hooks", "root-cause.mjs"));
  for (const [command, ...rest] of [["sync"], ["on", "tdd"], ["off", "tdd"], ["setup"], ["uninstall"]]) {
    const result = runHarness(path.join(linked, "harness.mjs"), [command, ...rest, "--home", home], env);
    assertRun(result);
    assert.equal(result.stdout.trim().split(/\r?\n/).length, 1, result.stdout);
    assert.match(result.stdout, /linked worktree.*left untouched/i);
    assert.deepEqual(snapshot(), before);
  }
});

const hookCommand = (home) => {
  const slash = (p) => p.replace(/\\/g, "/");
  return `N="${slash(process.execPath)}"; [ -x "$N" ] || N=node; "$N" "${slash(home)}/.hector/root-cause.mjs"`;
};

test("only the exact generated hook shape is ours", (t) => {
  const exact = hookCommand("/any/home");
  const variants = [
    [["event", "pre-push"], ["command", "node /other/hooks/root-cause.mjs --report"]],
    [["event", "pre-push"], ["command", exact]],
    [["event", "commit-msg"], ["command", exact], ["priority", "1"]],
    [["event", "commit-msg"], ["command", exact + " --report"]],
  ];
  for (const entries of variants) for (const command of ["sync", "uninstall"]) {
    const home = tmp(t), file = configPath(home);
    allOn(home);
    for (const [key, value] of entries) gitConfig(home, `hook.hector-root-cause.${key}`, value);
    gitConfig(home, "hook.x.event", "commit-msg"); gitConfig(home, "hook.x.command", "node other.mjs");
    const original = fs.readFileSync(file, "utf8");
    const result = runHarness(HARNESS, [command, "--home", home]);
    assertRun(result); assert.match(result.stderr, /not ours|left alone/i);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  }
});

test("half-written ours sections sync and uninstall cleanly, event before command", (t) => {
  for (const key of ["command", "event"]) {
    const home = tmp(t), file = configPath(home), repo = tmp(t);
    allOn(home);
    const exact = hookCommand(home), value = key === "command" ? exact : "commit-msg";
    const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: file, GIT_CONFIG_NOSYSTEM: "1" };
    assert.equal(spawnSync("git", ["init", "-q", repo], { env }).status, 0);
    gitConfig(home, `hook.hector-root-cause.${key}`, value);
    assertRun(runHarness(HARNESS, ["uninstall", "--home", home, "--quiet"], env));
    assert.equal(spawnSync("git", ["-C", repo, "status"], { env }).status, 0);
    assert.equal(spawnSync("git", ["config", "--file", file, "--get-regexp", "^hook\\.hector-root-cause\\."], { env }).status, 1);

    allOn(home); // uninstall dropped the saved choice, so this sync starts from a full install again
    gitConfig(home, `hook.hector-root-cause.${key}`, value);
    assertRun(runHarness(HARNESS, ["sync", "--home", home, "--quiet"], env));
    assert.equal(gitConfig(home, "--get", "hook.hector-root-cause.event").trim(), "commit-msg");
    assert.equal(gitConfig(home, "--get", "hook.hector-root-cause.command").trim(), exact);
  }
  const source = fs.readFileSync(HARNESS, "utf8");
  const fn = source.slice(source.indexOf("function rootCauseHook"), source.indexOf("// ---- unused"));
  const off = fn.indexOf("if (!on)"), uninstall = fn.slice(off, fn.indexOf("const node", off));
  assert.ok(uninstall.includes('unset("hook.hector-root-cause.command")'));
  assert.ok(uninstall.indexOf('unset("hook.hector-root-cause.event")') < uninstall.indexOf('unset("hook.hector-root-cause.command")'));
});

test("rule backups are never overwritten and use .hector-bak", (t) => {
  const home = tmp(t), dir = path.join(home, ".vibe"), dest = path.join(dir, "AGENTS.md");
  allOn(home);
  fs.mkdirSync(dir); fs.writeFileSync(dest, "user edit\n"); fs.writeFileSync(dest + ".hector-bak", "original backup\n");
  const result = runHarness(HARNESS, ["sync", "--home", home]);
  assertRun(result); assert.match(result.stderr, /WARN/);
  assert.equal(fs.readFileSync(dest, "utf8"), "user edit\n");
  assert.equal(fs.readFileSync(dest + ".hector-bak", "utf8"), "original backup\n");

  const normal = tmp(t), normalDir = path.join(normal, ".vibe"), normalDest = path.join(normalDir, "AGENTS.md");
  allOn(normal);
  fs.mkdirSync(normalDir); fs.writeFileSync(normalDest, "normal user rules\n");
  assertRun(runHarness(HARNESS, ["sync", "--home", normal, "--quiet"]));
  assert.equal(fs.readFileSync(normalDest + ".hector-bak", "utf8"), "normal user rules\n");
  assertRun(runHarness(HARNESS, ["uninstall", "--home", normal, "--quiet"]));
  assert.equal(fs.readFileSync(normalDest, "utf8"), "normal user rules\n");
});

test("rule sync refuses to write through symlinks", (t) => {
  const home = tmp(t), dir = path.join(home, ".codex"), dest = path.join(dir, "AGENTS.md"), target = path.join(home, "target.md");
  allOn(home);
  fs.mkdirSync(dir); fs.writeFileSync(target, "symlink user rules\n"); fs.symlinkSync(target, dest, "junction");
  const result = runHarness(HARNESS, ["sync", "--home", home]);
  assertRun(result); assert.match(result.stderr, /WARN/);
  assert.ok(fs.lstatSync(dest).isSymbolicLink());
  assert.equal(fs.readFileSync(target, "utf8"), "symlink user rules\n");
  assert.equal(fs.existsSync(dest + ".hector-bak"), false);
});

test("rule sync refuses to write through hardlinks", (t) => {
  const home = tmp(t), dir = path.join(home, ".vibe"), dest = path.join(dir, "AGENTS.md"), other = path.join(home, "other.md");
  allOn(home);
  fs.mkdirSync(dir); fs.writeFileSync(other, "hardlink user rules\n"); fs.linkSync(other, dest);
  assert.ok(fs.lstatSync(dest).nlink > 1);
  const result = runHarness(HARNESS, ["sync", "--home", home]);
  assertRun(result); assert.match(result.stderr, /WARN/);
  assert.equal(fs.readFileSync(dest, "utf8"), "hardlink user rules\n");
  assert.equal(fs.readFileSync(other, "utf8"), "hardlink user rules\n");
});

test("uninstall prefers .hector-bak over the legacy Codex .bak", (t) => {
  const home = tmp(t), dir = path.join(home, ".codex"), dest = path.join(dir, "AGENTS.md");
  allOn(home);
  fs.mkdirSync(dir);
  fs.writeFileSync(dest, "<!-- generated by Hector-Harness/harness.mjs: edit Hector-Harness/AGENTS.md instead -->\ngenerated\n");
  fs.writeFileSync(dest + ".hector-bak", "new backup\n"); fs.writeFileSync(dest + ".bak", "old backup\n");
  assertRun(runHarness(HARNESS, ["uninstall", "--home", home, "--quiet"]));
  assert.equal(fs.readFileSync(dest, "utf8"), "new backup\n");
  assert.equal(fs.readFileSync(dest + ".bak", "utf8"), "old backup\n");
  assert.equal(fs.existsSync(dest + ".hector-bak"), false);
});

test("root-cause command uses absolute Node with a PATH fallback", (t) => {
  const home = tmp(t);
  allOn(home);
  run("sync", "--home", home);
  assert.deepEqual(configValues(home, "hook.hector-root-cause.command"), [hookCommand(home)]);
});

test("git runs a copy in the home folder; sync refreshes it and uninstall removes it", (t) => {
  const home = tmp(t), copy = path.join(home, ".hector", "root-cause.mjs");
  allOn(home);
  const source = fs.readFileSync(path.join(REPO, "hooks", "root-cause.mjs"), "utf8");
  run("sync", "--home", home);
  const fresh = fs.readFileSync(copy, "utf8"), marker = fresh.slice(0, fresh.indexOf("\n") + 1);
  assert.match(marker, /generated by Hector-Harness/);
  assert.equal(fresh, marker + source.replace(/^#!.*\r?\n/, ""));
  fs.writeFileSync(copy, marker + "old version");
  run("sync", "--home", home);
  assert.equal(fs.readFileSync(copy, "utf8"), fresh);
  assert.deepEqual(fs.readdirSync(path.dirname(copy)).sort(), ["AGENTS.md", "config.json", "root-cause.mjs"]); // no temp folder left
  run("uninstall", "--home", home);
  assert.equal(fs.existsSync(copy), false);
});

test("a user's own file at the copy's path survives sync and uninstall, and git still works", (t) => {
  const home = tmp(t), copy = path.join(home, ".hector", "root-cause.mjs");
  fs.mkdirSync(path.dirname(copy)); fs.writeFileSync(copy, "mine");
  allOn(home);
  for (const command of ["sync", "uninstall"]) {
    const result = runHarness(HARNESS, [command, "--home", home]);
    assertRun(result);
    assert.equal(fs.readFileSync(copy, "utf8"), "mine", command);
    if (command === "sync") assert.match(result.stderr, /NOT checked/);
  }
  const config = spawnSync("git", ["config", "--file", configPath(home), "--get-regexp", "^hook"]);
  assert.equal(config.status, 1, "no hook may point at a file that is not ours");
});
