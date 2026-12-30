// Run: node --test
// The install is selectable: the choice lives in HOME/.hector/config.json, setup picks it, on/off change
// it, and a sync never turns on something that was turned off.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { allOn } from "./full-install.mjs";

// A git hook (pre-commit runs `node --test`) exports these; a fixture must not inherit the repo's index.
for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR", "GIT_CONFIG"])
  delete process.env[key];

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS = path.join(REPO, "harness.mjs");
const SKILLS = path.join(REPO, "skills");
const slash = (p) => p.replace(/\\/g, "/");
const catalog = JSON.parse(fs.readFileSync(path.join(REPO, "catalog.json"), "utf8"));
const ONE = { ...catalog.skills, ...catalog.features };
const ORDER = [...Object.keys(catalog.skills), ...Object.keys(catalog.features)];
const DEFAULTS = Object.fromEntries(ORDER.map((name) => [name, ONE[name].default === true]));

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hector-setup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
const run = (home, ...args) => spawnSync(process.execPath, [HARNESS, ...args, "--home", home], { encoding: "utf8", env: env(home) });
const ok = (result) => assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
const configPath = (home) => path.join(home, ".hector", "config.json");
const state = (home) => JSON.parse(fs.readFileSync(configPath(home), "utf8")).on;
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const links = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => isLink(path.join(dir, n))).sort() : []);
const installed = (home, name) => isLink(path.join(home, ".agents", "skills", name));
const gitConfig = (home, ...args) => execFileSync("git", ["config", "--file", path.join(home, ".gitconfig"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const hookCommands = (home) => {
  const file = path.join(home, ".claude", "settings.json");
  if (!fs.existsSync(file)) return "";
  return Object.values(JSON.parse(fs.readFileSync(file, "utf8")).hooks || {}).flat().flatMap((g) => g.hooks.map((h) => h.command)).join(" ");
};
const snapshot = (home) => {
  const out = {};
  const walk = (dir, rel = "") => {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name), at = path.join(rel, name), stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) out[at] = `link:${fs.readlinkSync(file)}`;
      else if (stat.isDirectory()) { out[at] = "dir"; walk(file, at); }
      else if (at !== path.join(".hector", "config.json")) out[at] = fs.readFileSync(file).toString("base64");
    }
  };
  walk(home);
  return out;
};

test("a fresh install takes exactly the default items", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  assert.deepEqual(state(home), DEFAULTS);
  for (const name of ["coder", "sap", "openui-bench"]) {
    assert.equal(state(home)[name], false, name);
    assert.equal(installed(home, name), false, `${name} must not be linked`);
  }
  assert.deepEqual(links(path.join(home, ".agents", "skills")), ORDER.filter((n) => n in catalog.skills && DEFAULTS[n]).sort());
  // root-cause and format are off, so neither hook is registered; git-guard and usage are on
  assert.equal(fs.existsSync(path.join(home, ".hector", "root-cause.mjs")), false);
  const hooks = hookCommands(home);
  assert.ok(hooks.includes("git-guard.mjs"), hooks);
  assert.ok(hooks.includes("usage.mjs"), hooks);
  assert.equal(hooks.includes("format.mjs"), false, hooks);
  assert.equal(hooks.includes("routing.mjs"), false, hooks);
});

test("an off skill stays off across sync and comes back with on", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  ok(run(home, "off", "tdd"));
  assert.equal(state(home).tdd, false);
  assert.equal(installed(home, "tdd"), false);
  ok(run(home, "sync"));
  assert.equal(state(home).tdd, false, "a sync must not turn it back on");
  assert.equal(installed(home, "tdd"), false);
  ok(run(home, "on", "tdd"));
  assert.equal(state(home).tdd, true);
  assert.equal(installed(home, "tdd"), true);
});

test("every sign of an older install keeps all items on", (t) => {
  const legacy = `@${slash(path.join(REPO, "AGENTS.md"))}`;
  const ways = {
    "a skill link": (home) => {
      fs.mkdirSync(path.join(home, ".agents", "skills"), { recursive: true });
      fs.symlinkSync(path.join(SKILLS, "tdd"), path.join(home, ".agents", "skills", "tdd"), "dir");
    },
    "the legacy import line": (home) => {
      fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
      fs.writeFileSync(path.join(home, ".claude", "CLAUDE.md"), legacy + "\n");
    },
    "our hook": (home) => {
      fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
      fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `node "${slash(path.join(REPO, "hooks", "git-guard.mjs"))}"` }] }] } }));
    },
    "our generated rules": (home) => {
      fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
      fs.writeFileSync(path.join(home, ".codex", "AGENTS.md"), "<!-- generated by Hector-Harness/harness.mjs: edit Hector-Harness/AGENTS.md instead -->\nold text\n");
    },
    "our commit-msg config": (home) => gitConfig(home, "hook.hector-root-cause.event", "commit-msg"),
  };
  for (const [way, prepare] of Object.entries(ways)) {
    const home = tmp(t);
    prepare(home);
    ok(run(home, "sync"));
    const on = state(home);
    for (const name of ORDER) assert.equal(on[name], true, `${way}: ${name} was not kept on`);
    assert.ok(installed(home, "coder"), `${way}: coder not linked`);
  }
});

test("the old import line becomes the new one where it stands", (t) => {
  const home = tmp(t), file = path.join(home, ".claude", "CLAUDE.md");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, `# mine\n@${slash(path.join(REPO, "AGENTS.md"))}\nkeep below\n`);
  ok(run(home, "sync"));
  assert.equal(fs.readFileSync(file, "utf8"), "# mine\n@~/.hector/AGENTS.md\nkeep below\n");
  assert.match(fs.readFileSync(path.join(home, ".hector", "AGENTS.md"), "utf8"), /^<!-- generated by Hector-Harness\/harness\.mjs:/);
});

test("the rule fragments follow coder and root-cause", (t) => {
  const home = tmp(t);
  const rules = () => fs.readFileSync(path.join(home, ".hector", "AGENTS.md"), "utf8");
  const coder = fs.readFileSync(path.join(REPO, "rules", "coder.md"), "utf8").trim();
  const rootCause = fs.readFileSync(path.join(REPO, "rules", "root-cause.md"), "utf8").trim();
  ok(run(home, "sync"));
  assert.ok(rules().includes(fs.readFileSync(path.join(REPO, "AGENTS.md"), "utf8").trim()));
  assert.equal(rules().includes(coder), false, "coder is off");
  assert.equal(rules().includes(rootCause), false, "root-cause is off");
  ok(run(home, "on", "root-cause"));
  assert.ok(rules().includes(rootCause));
  assert.equal(rules().includes(coder), false);
  ok(run(home, "off", "root-cause"));
  ok(run(home, "on", "coder"));
  assert.ok(rules().includes(coder));
  assert.equal(rules().includes(rootCause), false);
  ok(run(home, "off", "coder"));
  assert.equal(fs.readFileSync(path.join(home, ".hector", "AGENTS.md"), "utf8"), rules());
});

test("rules.local.md is included, never written, and survives uninstall", (t) => {
  const home = tmp(t), local = path.join(home, ".hector", "rules.local.md"), mine = "## 내 규칙\n- 이 줄은 그대로\n";
  fs.mkdirSync(path.dirname(local));
  fs.writeFileSync(local, mine);
  ok(run(home, "sync"));
  const rules = path.join(home, ".hector", "AGENTS.md");
  assert.ok(fs.readFileSync(rules, "utf8").includes(mine.trim()));
  fs.writeFileSync(path.join(home, ".hector", "last-used.json"), "{}");
  ok(run(home, "uninstall"));
  assert.equal(fs.readFileSync(local, "utf8"), mine);
  assert.equal(fs.existsSync(rules), false);
  assert.equal(fs.existsSync(path.join(home, ".hector", "last-used.json")), true);
  assert.equal(fs.existsSync(configPath(home)), false);
});

test("a catalog item missing from the saved choice is new and takes its default", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  const saved = JSON.parse(fs.readFileSync(configPath(home), "utf8"));
  delete saved.on.tdd;
  delete saved.on.sap;
  fs.writeFileSync(configPath(home), JSON.stringify(saved, null, 2));
  const result = run(home, "sync", "--quiet");
  ok(result);
  assert.match(result.stdout, /tdd is new: on/, "a new item is reported even with --quiet");
  assert.match(result.stdout, /sap is new: off/, result.stdout);
  assert.equal(state(home).tdd, true);
  assert.equal(state(home).sap, false);
});

test("requires pull in, refuse, and go off with their requirement", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  const refused = run(home, "off", "codebase-design");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /tdd/);
  assert.equal(state(home)["codebase-design"], true, "a refused off changes nothing");

  ok(run(home, "off", "tdd"));
  const turned = run(home, "on", "coder");
  ok(turned);
  assert.match(turned.stdout, /turned on: coder, tdd/);
  assert.equal(state(home).tdd, true);
  assert.equal(state(home).ponytail, true);
  assert.ok(hookCommands(home).includes("routing.mjs"), "the routing hook follows coder");

  // a saved choice that breaks the requirement is repaired by the next sync, and said out loud
  const saved = JSON.parse(fs.readFileSync(configPath(home), "utf8"));
  saved.on.tdd = false;
  fs.writeFileSync(configPath(home), JSON.stringify(saved, null, 2));
  const result = run(home, "sync", "--quiet");
  ok(result);
  assert.match(result.stdout, /coder is off: it needs tdd/, result.stdout);
  assert.equal(state(home).coder, false);
  assert.equal(installed(home, "coder"), false);
  assert.equal(hookCommands(home).includes("routing.mjs"), false);
});

test("an invalid config stops every command before it changes anything", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  const before = snapshot(home);
  for (const bad of ["{", "[]", '{"version": 2, "on": {}}', '{"version": 1}', '{"version": 1, "on": {"tdd": "yes"}}']) {
    fs.writeFileSync(configPath(home), bad);
    for (const args of [["sync"], ["on", "sap"], ["off", "tdd"], ["promote", "ladder"], ["remove", "tdd"]]) {
      const result = run(home, ...args);
      assert.equal(result.status, 1, `${bad} ${args.join(" ")}`);
      assert.match(result.stderr, /config\.json/, result.stderr);
      assert.equal(fs.readFileSync(configPath(home), "utf8"), bad, "the config was rewritten");
      assert.deepEqual(snapshot(home), before, `${bad} ${args.join(" ")} changed the home`);
      assert.ok(fs.existsSync(path.join(SKILLS, "tdd")), "a skill folder was deleted");
      assert.ok(fs.existsSync(path.join(REPO, "lab", "ladder")), "a lab folder was moved");
    }
  }
});

test("off and on again loses no user content", (t) => {
  const home = tmp(t), vibe = path.join(home, ".vibe", "AGENTS.md"), settings = path.join(home, ".claude", "settings.json"), claude = path.join(home, ".claude", "CLAUDE.md");
  const own = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "my-own-check" }] }] } };
  fs.mkdirSync(path.dirname(vibe), { recursive: true });
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.mkdirSync(path.join(home, ".hector"), { recursive: true });
  fs.writeFileSync(vibe, "내 Vibe 규칙\n");
  fs.writeFileSync(settings, JSON.stringify(own));
  fs.writeFileSync(claude, "# 내 CLAUDE.md\n");
  fs.writeFileSync(path.join(home, ".hector", "rules.local.md"), "## local\n");
  ok(run(home, "sync"));
  for (let round = 0; round < 2; round++) {
    ok(run(home, "off", "rules"));
    assert.equal(fs.readFileSync(vibe, "utf8"), "내 Vibe 규칙\n", `round ${round}: the user's rules are back`);
    assert.match(fs.readFileSync(settings, "utf8"), /my-own-check/, `round ${round}: the user's hook stays`);
    assert.equal(fs.readFileSync(claude, "utf8"), "# 내 CLAUDE.md\n", `round ${round}: the import line is gone`);
    ok(run(home, "on", "rules"));
    assert.match(fs.readFileSync(vibe, "utf8"), /^<!-- generated by Hector-Harness/);
    assert.equal(fs.readFileSync(vibe + ".hector-bak", "utf8"), "내 Vibe 규칙\n");
    assert.ok(fs.readFileSync(claude, "utf8").split(/\r?\n/).includes("@~/.hector/AGENTS.md"));
    assert.equal(fs.readFileSync(path.join(home, ".hector", "rules.local.md"), "utf8"), "## local\n");
  }
});

test("CLAUDE.md keeps its CRLF line endings", (t) => {
  const home = tmp(t), file = path.join(home, ".claude", "CLAUDE.md");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "# mine\r\nkeep\r\n");
  ok(run(home, "sync"));
  assert.equal(fs.readFileSync(file, "utf8"), "# mine\r\nkeep\r\n@~/.hector/AGENTS.md\r\n");
  ok(run(home, "off", "rules"));
  assert.equal(fs.readFileSync(file, "utf8"), "# mine\r\nkeep\r\n");
});

test("only this folder's hook commands count as ours, and the backup is written once", (t) => {
  const home = tmp(t), file = path.join(home, ".claude", "settings.json");
  const sibling = `node "${slash(path.dirname(REPO))}/Hector-Harness-2/hooks/git-guard.mjs"`;
  const mine = "node /me/hooks/my-check.mjs";
  const own = { hooks: { PreToolUse: [
    { matcher: "Bash", hooks: [{ type: "command", command: sibling }] },
    { matcher: "Bash", hooks: [{ type: "command", command: mine }] },
  ] } };
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(own));
  ok(run(home, "sync"));
  const after = JSON.parse(fs.readFileSync(file, "utf8")).hooks.PreToolUse.flatMap((g) => g.hooks.map((h) => h.command));
  assert.ok(after.includes(sibling), "a sibling folder is not ours");
  assert.ok(after.includes(mine), "the user's own hook is not ours");
  assert.ok(after.some((c) => c.includes(slash(path.join(REPO, "hooks", "git-guard.mjs")))), after.join("\n"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file + ".bak", "utf8")), own);
  fs.writeFileSync(file, JSON.stringify({ hooks: { ...own.hooks, Stop: [{ hooks: [{ type: "command", command: "later" }] }] } }));
  ok(run(home, "sync"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file + ".bak", "utf8")), own, "the backup is never overwritten");
  assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).hooks.Stop, "the user's later hook survives");
  ok(run(home, "uninstall"));
  assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).hooks.PreToolUse.flatMap((g) => g.hooks.map((h) => h.command)).includes(sibling));
});

test("remove refuses anything that is not a direct child folder", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  for (const name of ["..", ".", "a/b", `..${path.sep}skills`]) {
    const result = run(home, "remove", name);
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, /is not the name of a folder/, result.stderr);
  }
  assert.ok(fs.existsSync(path.join(SKILLS, "tdd")));
  assert.ok(fs.existsSync(HARNESS));
});

test("list shows every item and writes nothing", (t) => {
  const home = tmp(t);
  const fresh = run(home, "list");
  ok(fresh);
  assert.deepEqual(fs.readdirSync(home), [], "list must not write anything");
  assert.match(fresh.stdout, /켜짐\s+tdd/);
  assert.match(fresh.stdout, /꺼짐\s+coder/);
  for (const name of ORDER) assert.ok(fresh.stdout.includes(`  ${name} — `), name);
  ok(run(home, "sync"));
  ok(run(home, "off", "sap"));
  assert.match(run(home, "list").stdout, /꺼짐\s+sap/);
  assert.equal(state(home).sap, false);
});

test("setup without a terminal fails and names the other commands", (t) => {
  const home = tmp(t);
  const result = run(home, "setup");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\bon\b/);
  assert.match(result.stderr, /\boff\b/);
  assert.match(result.stderr, /\blist\b/);
  assert.deepEqual(fs.readdirSync(home), []);
});

test("unused skips off skills and says when tracking is off", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  fs.writeFileSync(path.join(home, ".hector", "last-used.json"), JSON.stringify({ tdd: "2099-01-01" }));
  ok(run(home, "off", "tdd"));
  const unused = () => spawnSync(process.execPath, [HARNESS, "unused", "--home", home], { encoding: "utf8", env: { ...env(home), HECTOR_TODAY: "2099-03-01" } });
  const on = unused();
  ok(on);
  assert.equal(on.stdout.includes("tdd"), false, "an off skill is not reported");
  assert.ok(on.stdout.includes("code-review"), on.stdout);
  ok(run(home, "off", "usage"));
  const off = unused();
  ok(off);
  assert.match(off.stdout, /tracking is off/i);
});

test("catalog.json matches skills/ and every requirement names a real skill", () => {
  const names = [...Object.keys(catalog.skills), ...Object.keys(catalog.features)];
  assert.deepEqual([...new Set(names)].sort(), [...names].sort(), "a name is used twice");
  const folders = fs.readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual(Object.keys(catalog.skills).sort(), folders);
  for (const [group, items] of Object.entries(catalog))
    for (const [name, item] of Object.entries(items)) {
      assert.equal(typeof item.default, "boolean", name);
      assert.ok(Array.isArray(item.requires), name);
      assert.match(item.description, /\S/, name);
      for (const dep of item.requires) {
        assert.ok(catalog.skills[dep] || catalog.features[dep], `${name} requires ${dep}, which is not in the catalog`);
        assert.ok(fs.existsSync(path.join(SKILLS, dep, "SKILL.md")), `${name} requires ${dep}, which has no SKILL.md`);
      }
      assert.match(String(group), /^(skills|features)$/);
    }
});

// The menu is the real one, driven through a pseudo-terminal: only Linux has script(1) with -c.
const hasScript = () => process.platform === "linux" && spawnSync("script", ["--version"], { encoding: "utf8" }).status === 0;
const pty = (home, input) => spawnSync("script", ["-qec", `${process.execPath} "${HARNESS}" setup --home "${home}"`, "/dev/null"], { input, encoding: "utf8", env: env(home) });

test("the setup menu installs defaults on Enter", (t) => {
  if (!hasScript()) return t.skip("script(1) is needed to drive a terminal here");
  const home = tmp(t);
  assert.equal(pty(home, "\n").status, 0);
  assert.deepEqual(state(home), DEFAULTS);
  assert.ok(installed(home, "tdd"));
  assert.equal(installed(home, "coder"), false);
});

test("the setup menu toggles an item by its number", (t) => {
  if (!hasScript()) return t.skip("script(1) is needed to drive a terminal here");
  const home = tmp(t), number = ORDER.indexOf("sap") + 1;
  assert.equal(pty(home, `${number}\n\n`).status, 0);
  assert.equal(state(home).sap, true);
  assert.ok(installed(home, "sap"));
  assert.equal(state(home).coder, DEFAULTS.coder, "only the chosen item changes");
});

test("q in the setup menu leaves the home empty", (t) => {
  if (!hasScript()) return t.skip("script(1) is needed to drive a terminal here");
  const home = tmp(t);
  assert.equal(pty(home, "q\n").status, 0);
  assert.deepEqual(fs.readdirSync(home), []);
});

// A command must resolve the state the way a sync does, or the first `off` on an older install would
// write the defaults and drop everything the install had.
test("a command on an install with no saved choice keeps the other items", (t) => {
  const home = tmp(t);
  fs.mkdirSync(path.join(home, ".agents", "skills"), { recursive: true });
  fs.symlinkSync(path.join(SKILLS, "tdd"), path.join(home, ".agents", "skills", "tdd"), "dir"); // an older install
  ok(run(home, "off", "format"));
  assert.deepEqual(state(home), Object.fromEntries(ORDER.map((name) => [name, name !== "format"])));
  assert.ok(installed(home, "coder"), "coder must stay linked");
  assert.equal(fs.existsSync(path.join(home, ".hector", "root-cause.mjs")), true, "root-cause must stay installed");
  assert.match(run(home, "list").stdout, /켜짐\s+coder/);
  assert.doesNotMatch(spawnSync(process.execPath, [HARNESS, "unused", "--home", home], { encoding: "utf8", env: env(home) }).stdout, /tracking is off/);
});

test("setup starts from the current choice and keeps a name it does not know", (t) => {
  if (!hasScript()) return t.skip("script(1) is needed to drive a terminal here");
  const home = tmp(t);
  allOn(home);
  const saved = JSON.parse(fs.readFileSync(configPath(home), "utf8"));
  saved.on.tdd = false;
  saved.on["a-skill-from-another-branch"] = false;
  fs.writeFileSync(configPath(home), JSON.stringify(saved, null, 2));
  assert.equal(pty(home, "\n").status, 0);
  const after = state(home);
  assert.equal(after.tdd, false, "the saved choice is the menu's starting point");
  assert.equal(after["a-skill-from-another-branch"], false, "a name the catalog does not know is kept");
  assert.equal(installed(home, "tdd"), false);
});

test("setup refuses an invalid config before the menu opens", (t) => {
  if (!hasScript()) return t.skip("script(1) is needed to drive a terminal here");
  const home = tmp(t);
  fs.mkdirSync(path.join(home, ".hector"), { recursive: true });
  fs.writeFileSync(configPath(home), "{");
  const result = pty(home, "\n");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /config\.json/);
  assert.equal(result.stdout.includes("켜고 끌"), false, "the menu must not open");
  assert.equal(fs.readFileSync(configPath(home), "utf8"), "{");
});

test("rules off restores only our own backup when the generated file is gone", (t) => {
  const home = tmp(t), codex = path.join(home, ".codex"), legacy = path.join(codex, "AGENTS.md.bak");
  fs.mkdirSync(codex);
  fs.writeFileSync(legacy, "the user's own backup\n");
  ok(run(home, "sync"));
  fs.unlinkSync(path.join(codex, "AGENTS.md")); // the generated file is gone, the user's .bak is not ours
  ok(run(home, "off", "rules"));
  assert.equal(fs.existsSync(path.join(codex, "AGENTS.md")), false, "a legacy .bak must not be renamed into place");
  assert.equal(fs.readFileSync(legacy, "utf8"), "the user's own backup\n");

  const other = tmp(t), vibe = path.join(other, ".vibe"), dest = path.join(vibe, "AGENTS.md");
  fs.mkdirSync(vibe);
  fs.writeFileSync(dest, "user vibe rules\n");
  ok(run(other, "sync"));
  fs.unlinkSync(dest);
  ok(run(other, "off", "rules"));
  assert.equal(fs.readFileSync(dest, "utf8"), "user vibe rules\n", "our own backup still goes back");
  assert.equal(fs.existsSync(dest + ".hector-bak"), false);
});

test("a user's own link to a lab skill survives sync", (t) => {
  const home = tmp(t), globalSkills = path.join(home, ".agents", "skills");
  fs.mkdirSync(globalSkills, { recursive: true });
  fs.symlinkSync(path.join(REPO, "lab", "defuddle"), path.join(globalSkills, "defuddle"), "dir");
  fs.symlinkSync(path.join(SKILLS, "gone-from-an-old-branch"), path.join(globalSkills, "gone"), "dir");
  ok(run(home, "sync"));
  assert.equal(isLink(path.join(globalSkills, "defuddle")), true, "a lab skill the user linked stays");
  assert.equal(isLink(path.join(globalSkills, "gone")), false, "a dangling link goes");
  assert.equal(isLink(path.join(globalSkills, "tdd")), true);
  ok(run(home, "off", "coder")); // a lab link made the install old, so everything is on
  ok(run(home, "off", "tdd"));
  assert.equal(isLink(path.join(globalSkills, "tdd")), false, "a link to a skill that is off goes");
  assert.equal(isLink(path.join(globalSkills, "defuddle")), true);
});

test("the generated rules say where to edit them", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  const head = fs.readFileSync(path.join(home, ".hector", "AGENTS.md"), "utf8").split("\n")[0];
  assert.ok(head.startsWith("<!-- generated by Hector-Harness/harness.mjs:"), head);
  assert.match(head, /rules\//, head);
  assert.match(head, /rules\.local\.md/, head);
});

// promote and remove change the repo's own files, so every success path runs on a throwaway copy.
const WORKING = ["harness.mjs", "catalog.json", "AGENTS.md", "rules", "hooks", "adapters", "skills", "lab", "templates"];
const copyOf = (t) => {
  const dir = path.join(tmp(t), "repo");
  for (const entry of WORKING) fs.cpSync(path.join(REPO, entry), path.join(dir, entry), { recursive: true });
  return dir;
};
const runIn = (source, home, ...args) => spawnSync(process.execPath, [path.join(source, "harness.mjs"), ...args, "--home", home], { encoding: "utf8", env: env(home) });

test("promote adds a catalog entry and remove takes it away again", (t) => {
  const repo = copyOf(t), home = tmp(t), catalogPath = path.join(repo, "catalog.json"), original = fs.readFileSync(catalogPath, "utf8");
  ok(runIn(repo, home, "sync"));
  ok(runIn(repo, home, "promote", "ladder"));
  assert.ok(fs.existsSync(path.join(repo, "skills", "ladder", "SKILL.md")));
  assert.equal(JSON.parse(fs.readFileSync(catalogPath, "utf8")).skills.ladder.default, true);
  assert.equal(state(home).ladder, true);
  assert.equal(isLink(path.join(home, ".agents", "skills", "ladder")), true);
  ok(runIn(repo, home, "remove", "ladder"));
  assert.equal(fs.existsSync(path.join(repo, "skills", "ladder")), false);
  assert.equal(fs.readFileSync(catalogPath, "utf8"), original, "the catalog is byte-identical again");
  assert.equal("ladder" in state(home), false);
  assert.equal(isLink(path.join(home, ".agents", "skills", "ladder")), false);
});

test("promote and remove in a linked worktree change the repo files only", (t) => {
  const root = tmp(t), clone = path.join(root, "clone"), linked = path.join(root, "linked"), home = tmp(t);
  const gitEnv = env(root);
  assert.equal(spawnSync("git", ["clone", "--quiet", "--no-hardlinks", REPO, clone], { encoding: "utf8", env: gitEnv }).status, 0);
  const added = spawnSync("git", ["-C", clone, "worktree", "add", "--detach", linked, "HEAD"], { encoding: "utf8", env: gitEnv });
  assert.equal(added.status, 0, added.stderr);
  assert.ok(fs.lstatSync(path.join(linked, ".git")).isFile());
  for (const entry of ["harness.mjs", "catalog.json", "rules"]) fs.cpSync(path.join(REPO, entry), path.join(linked, entry), { recursive: true });

  allOn(home);
  const before = snapshot(home), config = fs.readFileSync(configPath(home), "utf8");
  ok(runIn(linked, home, "promote", "ladder"));
  assert.ok(fs.existsSync(path.join(linked, "skills", "ladder")), "the repo files changed");
  assert.equal(JSON.parse(fs.readFileSync(path.join(linked, "catalog.json"), "utf8")).skills.ladder.default, true);
  assert.deepEqual(snapshot(home), before, "the home is untouched");
  assert.equal(fs.readFileSync(configPath(home), "utf8"), config);
  ok(runIn(linked, home, "remove", "ladder"));
  assert.equal(fs.existsSync(path.join(linked, "skills", "ladder")), false);
  assert.equal("ladder" in JSON.parse(fs.readFileSync(path.join(linked, "catalog.json"), "utf8")).skills, false);
  assert.deepEqual(snapshot(home), before);
  assert.equal(fs.readFileSync(configPath(home), "utf8"), config);
});

// A fixed temp name lets a symlink at that path redirect the write into a file of the user's.
test("a stray config.json.tmp cannot be written through", (t) => {
  const home = tmp(t), dir = path.join(home, ".hector"), victim = path.join(dir, "rules.local.md"), temp = path.join(dir, "config.json.tmp");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(victim, "my own rules\n");
  fs.symlinkSync(victim, temp);
  ok(run(home, "sync"));
  assert.equal(fs.readFileSync(victim, "utf8"), "my own rules\n", "the write went through the symlink");
  assert.equal(JSON.parse(fs.readFileSync(configPath(home), "utf8")).version, 1);
  assert.equal(fs.lstatSync(configPath(home)).isSymbolicLink(), false);
});

// catalog.json is the only list of names; a half-written one must stop the command, not half-run it.
test("a broken catalog stops promote and remove before anything moves", (t) => {
  const repo = copyOf(t), home = tmp(t), catalogPath = path.join(repo, "catalog.json"), good = fs.readFileSync(catalogPath, "utf8");
  const item = (over) => JSON.stringify({ skills: { tdd: { default: true, requires: [], description: "d", ...over } }, features: {} });
  const broken = [
    "{}",
    '{"skills": {}}',
    '{"skills": [], "features": {}}',
    '{"skills": {"tdd": {"default": "yes", "requires": [], "description": ""}}, "features": {}}',
    '{"skills": {"tdd": {"default": true, "requires": "x", "description": ""}}, "features": {}}',
    '{"skills": {"tdd": {"default": true, "requires": [1], "description": ""}}, "features": {}}',
    '{"skills": {"tdd": {"default": true, "requires": [], "description": 7}}, "features": {}}',
    '{"skills": {"tdd": {"default": true, "requires": ["nope"], "description": ""}}, "features": {}}',
    '{"skills": {"format": {"default": true, "requires": [], "description": ""}}, "features": {"format": {"default": true, "requires": [], "description": ""}}}',
    item({ requires: ["nope"] }),
    "{",
  ];
  for (const body of broken) {
    fs.writeFileSync(catalogPath, body);
    for (const args of [["remove", "sap"], ["promote", "ladder"]]) {
      const result = runIn(repo, home, ...args);
      assert.equal(result.status, 1, `${body} ${args.join(" ")}\n${result.stdout}`);
      assert.match(result.stderr, /catalog\.json/, result.stderr);
      assert.equal(fs.readFileSync(catalogPath, "utf8"), body);
      assert.ok(fs.existsSync(path.join(repo, "skills", "sap")), `${body}: sap was deleted`);
      assert.ok(fs.existsSync(path.join(repo, "lab", "ladder")), `${body}: ladder was moved`);
      assert.deepEqual(fs.readdirSync(repo).sort().filter((n) => n.startsWith("skills-")), []);
    }
  }
  fs.writeFileSync(catalogPath, good);
  ok(runIn(repo, home, "sync"));
});

test("only a command the adapter generates for this folder is ours", (t) => {
  const home = tmp(t), file = path.join(home, ".claude", "settings.json");
  const ours = (name) => `node "${slash(path.join(REPO, "hooks", name))}"`;
  const looks = [
    `${ours("format.mjs")}.custom`,
    `node "/somewhere/else${slash(REPO)}/hooks/format.mjs"`,
    "format.mjs.custom",
    `${ours("format.mjs")} --check`,
    `node "${slash(path.join(REPO, "hooks", "git-guard.mjs"))}" --strict`,
  ];
  const own = { hooks: { PreToolUse: looks.map((command) => ({ matcher: "Bash", hooks: [{ type: "command", command }] })) } };
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(own));
  ok(run(home, "sync"));
  assert.deepEqual(state(home), DEFAULTS, "a look-alike command counted as our install");
  const after = hookCommands(home);
  for (const command of looks) assert.ok(after.includes(command), command);
  assert.ok(after.includes(ours("git-guard.mjs")), "our own command must still be there");
  ok(run(home, "uninstall"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), own);
  // every hook the adapter generates for this folder still maps to its feature
  allOn(home);
  ok(run(home, "sync"));
  for (const name of ["git-guard.mjs", "format.mjs", "usage.mjs", "routing.mjs"]) assert.ok(hookCommands(home).includes(ours(name)), name);
});

test("remove on a fresh home saves the state it applies", (t) => {
  const repo = copyOf(t), home = tmp(t);
  ok(runIn(repo, home, "remove", "example"));
  assert.equal(fs.existsSync(path.join(repo, "lab", "example")), false);
  assert.deepEqual(state(home), DEFAULTS, "the applied state was not saved");
  ok(runIn(repo, home, "sync"));
  assert.deepEqual(state(home), DEFAULTS, "the sync must keep the saved choice");
  assert.equal(installed(home, "coder"), false, "the sync switched on the whole install");
});

test("a lab skill named like a feature is refused", (t) => {
  const repo = copyOf(t), home = tmp(t), catalogPath = path.join(repo, "catalog.json"), original = fs.readFileSync(catalogPath, "utf8");
  fs.cpSync(path.join(repo, "lab", "example"), path.join(repo, "lab", "format"), { recursive: true });
  ok(runIn(repo, home, "sync"));
  for (const args of [["promote", "format"], ["remove", "format"]]) {
    const result = runIn(repo, home, ...args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, /feature/i, result.stderr);
    assert.ok(fs.existsSync(path.join(repo, "lab", "format")), `${args.join(" ")} moved the lab folder`);
    assert.equal("format" in JSON.parse(fs.readFileSync(catalogPath, "utf8")).skills, false);
    assert.equal(fs.readFileSync(catalogPath, "utf8"), original);
  }
});

test("an uncatalogued skills/ folder does not replace a feature of the same name", (t) => {
  const repo = copyOf(t), home = tmp(t);
  fs.cpSync(path.join(repo, "lab", "example"), path.join(repo, "skills", "format"), { recursive: true });
  const listed = runIn(repo, home, "list");
  ok(listed);
  assert.ok(listed.stdout.includes(`format — ${catalog.features.format.description}`), "the feature was replaced by the folder");
  ok(runIn(repo, home, "off", "format"));
  assert.ok(catalog.features.format.description.length > 0);
});

// A missing catalog item is new; it must take its default before a requirement is checked against it.
test("a missing item is filled in before a requirement is pruned", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  const saved = JSON.parse(fs.readFileSync(configPath(home), "utf8"));
  delete saved.on.grilling;
  fs.writeFileSync(configPath(home), JSON.stringify(saved, null, 2));
  ok(run(home, "off", "format"));
  const after = state(home);
  assert.equal(after.grilling, true, "the new item was not filled in");
  assert.equal(after["grill-me"], true, "grill-me was turned off for a missing item");
  assert.equal(after["grill-with-docs"], true);
  assert.equal(after.format, false);
});

test("a foreign commit-msg section is not an install", (t) => {
  const home = tmp(t);
  gitConfig(home, "hook.hector-root-cause.event", "pre-push");
  gitConfig(home, "hook.hector-root-cause.command", "node /somewhere-else/root-cause.mjs");
  const result = run(home, "sync");
  ok(result);
  assert.deepEqual(state(home), DEFAULTS, "a foreign section made it look like our install");
  assert.match(result.stderr, /not ours|left alone/i);
  assert.equal(installed(home, "coder"), false);
});

test("CLAUDE.md is left alone when no import line changes", (t) => {
  const home = tmp(t), file = path.join(home, ".claude", "CLAUDE.md");
  fs.mkdirSync(path.dirname(file));
  const mixed = "first\r\nsecond\n@~/.hector/AGENTS.md\nthird\r\nfourth\n";
  fs.writeFileSync(file, mixed);
  ok(run(home, "sync"));
  assert.equal(fs.readFileSync(file, "utf8"), mixed, "a file with mixed endings was rewritten");
  ok(run(home, "off", "rules"));
  assert.equal(fs.readFileSync(file, "utf8"), "first\r\nsecond\nthird\r\nfourth\n", "only the import line goes");
  ok(run(home, "on", "rules"));
  assert.equal(fs.readFileSync(file, "utf8"), "first\r\nsecond\nthird\r\nfourth\n@~/.hector/AGENTS.md\n");
});
test("an unchanged choice is not written again", (t) => {
  const home = tmp(t);
  ok(run(home, "sync"));
  const before = fs.statSync(configPath(home)).mtimeMs, bytes = fs.readFileSync(configPath(home), "utf8");
  ok(run(home, "sync"));
  assert.equal(fs.statSync(configPath(home)).mtimeMs, before, "the same state was written again");
  assert.equal(fs.readFileSync(configPath(home), "utf8"), bytes);
});

test("a linked config keeps its link and is written through", (t) => {
  const home = tmp(t), shared = path.join(home, "shared-state.json"), link = configPath(home);
  const saved = { version: 1, on: { ...DEFAULTS } };
  delete saved.on.grilling; // the sync fills it in, so it has to save
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.writeFileSync(shared, JSON.stringify(saved, null, 2) + "\n");
  fs.symlinkSync(shared, link);
  ok(run(home, "sync"));
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true, "the sync replaced the user's link");
  assert.equal(fs.readlinkSync(link), shared);
  assert.equal(JSON.parse(fs.readFileSync(shared, "utf8")).on.grilling, true, "the write did not reach the real file");
  // an edit in the shared file is what the next sync uses
  const edited = JSON.parse(fs.readFileSync(shared, "utf8"));
  edited.on.tdd = false;
  fs.writeFileSync(shared, JSON.stringify(edited, null, 2) + "\n");
  ok(run(home, "sync"));
  assert.equal(installed(home, "tdd"), false, "the sync ignored the shared file");
  ok(run(home, "off", "usage"));
  assert.equal(JSON.parse(fs.readFileSync(shared, "utf8")).on.usage, false);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true, "off replaced the user's link");
});

test("a catalog with a top-level key besides skills and features is refused", (t) => {
  const repo = copyOf(t), home = tmp(t), catalogPath = path.join(repo, "catalog.json");
  const body = JSON.stringify({ metadata: null, skills: catalog.skills, features: catalog.features }, null, 2);
  fs.writeFileSync(catalogPath, body);
  for (const args of [["remove", "sap"], ["promote", "ladder"]]) {
    const result = runIn(repo, home, ...args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, /metadata/, result.stderr);
    assert.equal(fs.readFileSync(catalogPath, "utf8"), body);
    assert.ok(fs.existsSync(path.join(repo, "skills", "sap")), `${args.join(" ")} deleted sap`);
    assert.ok(fs.existsSync(path.join(repo, "lab", "ladder")), `${args.join(" ")} moved ladder`);
  }
});
