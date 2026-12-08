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

const GLOBAL = ["domain-modeling", "grill-me", "grill-with-docs", "grilling", "harness", "tdd"];

test("sync links exactly the global skills into every agent", (t) => {
  const home = tmp(t);
  run("sync", "--home", home);
  for (const agent of [".claude", ".agents"])
    assert.deepEqual(links(path.join(home, agent, "skills")), GLOBAL, agent);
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
    const onDisk = fs.readdirSync(path.join(REPO, folder), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    assert.deepEqual(listed.map((m) => m[1]).sort(), onDisk, folder);
  }
});
