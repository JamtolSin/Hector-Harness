// Run: node --test
// Each test drives harness.mjs through its CLI against a throwaway --home, never the real one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  run("sync", "--home", home);
  assert.deepEqual(links(path.join(home, ".codex", "skills")), skillDirs("skills"));
  assert.ok(fs.existsSync(path.join(home, ".codex", "AGENTS.md")));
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
