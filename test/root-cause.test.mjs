import { test as nodeTest, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check } from "../hooks/root-cause.mjs";
import { allOn } from "./full-install.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS = path.join(REPO, "harness.mjs");
const HOOK = path.join(REPO, "hooks", "root-cause.mjs");
const SHARDS = 4, shard = process.env.HECTOR_TEST_SHARD;
const SHARD_FOR_TEST = [3, 2, 3, 1, 1, 3, 3, 0, 1, 2, 3, 2, 0, 2, 0, 0, 2, 2, 2, 0, 3, 2, 2, 1, 1];
const shardFor = (index) => SHARD_FOR_TEST[index] ?? index % SHARDS;
let testIndex = 0;
function test(name, options, fn) {
  const index = testIndex++;
  if (shard === undefined || shardFor(index) !== Number(shard)) return;
  return typeof options === "function" ? nodeTest(name, options) : nodeTest(name, options, fn);
}
if (shard === undefined) {
  const execFileAsync = promisify(execFile);
  describe("root-cause test shards", { concurrency: SHARDS }, () => {
    for (let index = 0; index < SHARDS; index++) {
      nodeTest(`shard ${index + 1}`, { timeout: 120000 }, async (t) => {
        const env = { ...process.env, HECTOR_TEST_SHARD: String(index) };
        for (const key of ["NODE_TEST_CONTEXT", "NODE_TEST_IPC", "NODE_TEST_ID"]) delete env[key];
        const expected = Array.from({ length: testIndex }, (_, i) => i).filter((i) => shardFor(i) === index).length;
        try {
          const { stdout, stderr } = await execFileAsync(process.execPath, ["--test-reporter=spec", fileURLToPath(import.meta.url)], {
            env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 110000,
          });
          assert.equal(Number(stdout.match(/ℹ tests (\d+)/)?.[1]), expected, stderr || stdout);
          t.diagnostic(stdout);
        } catch (e) {
          throw new Error(`shard ${index + 1} failed\n${e.stdout || ""}\n${e.stderr || e.message}`);
        }
      });
    }
  });
}
const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hector-root-cause-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

function fixture(t, install = true, withInitial = true) {
  const root = tmp(t), home = path.join(root, "home"), repo = path.join(root, "repo");
  fs.mkdirSync(home); fs.mkdirSync(repo);
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[key];
  const run = (...args) => spawnSync("git", args, { cwd: repo, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(run("init", "-q").status, 0);
  git("config", "user.name", "Hook Test"); git("config", "user.email", "hook@example.com");
  const sync = () => execFileSync(process.execPath, [HARNESS, "sync", "--home", home, "--quiet"], { env, stdio: "pipe" });
  allOn(home); // a full install, also when the test syncs later on
  if (install) sync();
  const initial = {
    "code.js": "export const value = 1;\n",
    "code.test.js": "export const value = 1;\n",
    "script.sh": "echo ok\n",
    "sample.py": "def run():\n    return 1\n",
    "config.yml": "enabled: true\n",
    "docs.md": "# Demo\n",
  };
  for (const [file, body] of Object.entries(initial)) fs.writeFileSync(path.join(repo, file), body);
  git("add", ".");
  let serial = 0;
  const commit = (message, args = []) => {
    const file = path.join(root, `message-${serial++}.txt`);
    fs.writeFileSync(file, message);
    return run("commit", "-F", file, ...args);
  };
  if (withInitial) assertAllowed(commit("Initial feature"));
  return {
    root, repo, env, run, git, commit, sync,
    stage(file, body) { fs.writeFileSync(path.join(repo, file), body); git("add", "--", file); },
  };
}

function assertAllowed(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  return result;
}
function assertRefused(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 1, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.match(result.stderr, /Commit refused:/);
  assert.match(result.stderr, /Cause not found\? Do not commit\. Report what you tried\. Do not use --no-verify\./);
  return result;
}

const ENGLISH = `fix: correct parser behavior

Cause: The parser treated a quoted delimiter as a separator.
Repro: Run the parser with a quoted delimiter in the input.
Before: The parser split one quoted field into two fields.
After: The parser keeps the quoted field as one field.`;
const KOREAN = `고침: 파서 동작 교정

원인: 따옴표 구분자를 일반 구분자로 잘못 처리했습니다.
재현: 따옴표가 포함된 입력으로 파서를 실행했습니다.
수정 전: 하나의 필드가 둘로 나뉘는 문제가 있었습니다.
수정 후: 따옴표 안의 필드가 하나로 유지됩니다.`;

test("fix refuses missing and guessed causes, and accepts English and Korean evidence", (t) => {
  const f = fixture(t);
  f.stage("code.js", "export const value = 2;\n");
  assertRefused(f.commit("fix: correct parser behavior"));
  assertRefused(f.commit(ENGLISH.replace("The parser treated a quoted delimiter as a separator.", "Probably the parser treated the delimiter as a separator.")));
  assertAllowed(f.commit(ENGLISH));
  f.stage("code.js", "export const value = 3;\n");
  assertAllowed(f.commit(KOREAN));
});

test("every symptom pattern is refused with a neutral subject", (t) => {
  const cases = [
    ["strong retry in message", "code.js", "export const value = 2;\n", "Handle input\n\nPlease try again."],
    ["retry in identifier", "code.js", "export const maxRetry = 3;\n", "Handle input"],
    ["stopgap in message", "code.js", "export const value = 4;\n", "Handle input\n\nUse a workaround here."],
    ["stopgap in code", "code.js", "export const value = 5; // 임시방편\n", "Handle input"],
    ["empty catch", "code.js", "try { run() } catch {}\n", "Handle input"],
    ["comment-only catch", "code.js", "try { run() } catch (e) { /* ignore */ }\n", "Handle input"],
    ["empty promise catch", "code.js", "run().catch(() => {});\n", "Handle input"],
    ["null promise catch", "code.js", "run().catch(() => null);\n", "Handle input"],
    ["undefined promise catch", "code.js", "run().catch(() => { return undefined; });\n", "Handle input"],
    ["python except pass", "sample.py", "def run():\n    try:\n        work()\n    except ValueError: pass\n", "Handle input"],
    ["bare python except pass", "sample.py", "def run():\n    try:\n        work()\n    except: pass\n", "Handle input"],
    ["bare python except", "sample.py", "def run():\n    try:\n        work()\n    except:\n        pass\n", "Handle input"],
    ["shell || true", "script.sh", "echo ok\nrun || true\n", "Handle input"],
    ["yaml || true", "config.yml", "enabled: true\ncommand: run || true\n", "Handle input"],
  ];
  for (const [name, file, body, message] of cases.slice(0, -2))
    assert.equal(check(message, [{ path: file, added: body.split("\n"), head: "" }]).allow, false, name);
  const f = fixture(t);
  for (const [name, file, body, message] of cases.slice(-2)) {
    f.stage(file, body);
    assertRefused(f.commit(message));
    f.git("restore", "--staged", "--", file);
  }
  f.stage("code.test.js", "export const retryCount = 2;\n");
  assertAllowed(f.commit("Handle test input"));
  f.stage("code.js", "export const value = 10; // || true\n");
  assertAllowed(f.commit("Handle input"));
});

test("Not-A-Fix and stopgap exits enforce their conditions", (t) => {
  const f = fixture(t);
  f.stage("code.js", "export const retryCount = 2;\n");
  assertAllowed(f.commit("Handle input\n\nNot-A-Fix: This change only clarifies a local variable name."));
  f.stage("code.js", "export const value = 3;\n");
  assertRefused(f.commit("fix: rename variable\n\nNot-A-Fix: This change only clarifies a local variable name."));
  f.git("restore", "--staged", "--", "code.js");

  f.stage("code.js", "export const value = 4; // workaround\n");
  assertRefused(f.commit("Handle input\n\nStopgap-Approved-By-User: The user explicitly approved this workaround."));
  assertRefused(f.commit("Handle input\n\nRemove-When: Remove this after the parser is corrected."));
  assertAllowed(f.commit("Handle input\n\nStopgap-Approved-By-User: The user explicitly approved this workaround.\nRepro: Run the parser with the quoted input document.\nRemove-When: Remove this after the parser is corrected."));
});

test("plain features, prefix and fixture pass silently; docs and revert pass", (t) => {
  const f = fixture(t);
  for (const [n, subject] of [[2, "Add output formatting"], [3, "prefix: update builder"], [4, "fixture: update data"], [9, "task fix-add attempt 1"]]) {
    f.stage("code.js", `export const value = ${n};\n`);
    const result = f.commit(subject);
    assertAllowed(result); assert.equal(result.stderr, "");
  }
  f.stage("docs.md", "# Demo\n\nretry workaround\n");
  assertAllowed(f.commit("fix: document retry workaround"));
  f.stage("code.js", "export const value = 5;\n");
  assertAllowed(f.commit("Add parser output"));
  assertAllowed(f.run("revert", "--no-edit", "HEAD"));
});

test("git commit -- path examines only the selected path", (t) => {
  const f = fixture(t);
  f.stage("code.js", "export const retryCount = 2;\n");
  f.stage("docs.md", "# Demo\n\nUpdated docs.\n");
  assertAllowed(f.commit("fix: update docs", ["--", "docs.md"]));
  const show = f.run("show", "--pretty=format:", "--name-only", "HEAD");
  assert.match(show.stdout, /docs\.md/); assert.doesNotMatch(show.stdout, /code\.js/);
  assertRefused(f.commit("Handle input"));
});

test("a repo core.hooksPath hook runs beside the config hook", (t) => {
  const f = fixture(t);
  const hooks = path.join(f.repo, ".githooks"), marker = path.join(f.root, "local-hook.log");
  fs.mkdirSync(hooks);
  const local = path.join(hooks, "commit-msg");
  fs.writeFileSync(local, `#!/bin/sh\nprintf '%s\\n' "$1" >> "${marker.replace(/\\/g, "/")}"\n`);
  fs.chmodSync(local, 0o755);
  f.git("config", "core.hooksPath", ".githooks");
  const listed = f.run("hook", "list", "commit-msg");
  assertAllowed(listed); assert.match(listed.stdout, /hector-root-cause/); assert.match(listed.stdout, /hook from hookdir/);
  f.stage("code.js", "export const value = 2;\n");
  assertAllowed(f.commit("Add local hook coverage"));
  assert.ok(fs.readFileSync(marker, "utf8").includes("COMMIT_EDITMSG"));
  f.stage("code.js", "export const value = 3;\n");
  assertRefused(f.commit("fix: no evidence"));
});

test("a merge in progress passes without evidence", (t) => {
  const f = fixture(t);
  const main = f.run("branch", "--show-current").stdout.trim();
  assertAllowed(f.run("checkout", "-b", "side"));
  f.stage("code.js", "export const value = 2;\n"); assertAllowed(f.commit("Side feature"));
  assertAllowed(f.run("checkout", main));
  f.stage("code.js", "export const value = 3;\n"); assertAllowed(f.commit("Main feature"));
  assert.equal(f.run("merge", "side").status, 1);
  f.stage("code.js", "export const value = 4;\n");
  assertAllowed(f.commit("fix: resolve merge conflict"));
});

test("paths with spaces ignore trailing tabs and user diff prefix config", (t) => {
  const f = fixture(t);
  f.git("config", "diff.noprefix", "true"); f.git("config", "diff.mnemonicPrefix", "true");
  f.stage("my file.md", "# Docs\n\nretry workaround\n");
  assertAllowed(f.commit("fix: docs only"));
  f.stage("my file.js", "export const value = 2; // try again\n");
  const result = assertRefused(f.commit("Handle input"));
  assert.match(result.stderr, /- retry: my file\.js:1(?:\r?\n|$)/);
});

test("multiline swallowed errors refuse empty blocks and allow real statements", (t) => {
  const python = (header, body) => `def run():\n    try:\n        work()\n    ${header}\n${body}\n`;
  const refused = [
    ["python except", "sample.py", python("except ValueError:", "        pass"), 4],
    ["python tuple except", "sample.py", python("except (A, B) as e:", "        # comment\n        pass"), 4],
    ["javascript catch", "code.js", "try {\n    run()\n} catch (e) {\n}\n", 3],
    ["javascript catch comments", "code.js", "try {\n    run()\n} catch (e) {\n    // comment\n    /* block */\n}\n", 3],
    ["promise catch", "code.js", "run().catch(() => {\n})\n", 1],
    ["promise catch comment", "code.js", "run().catch(() => {\n    // comment\n})\n", 1],
    ["promise catch return", "code.js", "run().catch(() => {\n    return null;\n})\n", 1],
  ];
  const f = fixture(t);
  for (const [name, file, body, line] of refused) {
    assert.equal(check("Handle input", [{ path: file, added: body.split("\n"), head: "" }]).allow, false, name);
    if (!["python except", "python tuple except", "javascript catch"].includes(name)) continue;
    f.stage(file, body);
    const result = assertRefused(f.commit("Handle input"));
    assert.ok(result.stderr.includes(`${file}:${line}`), `${name}: did not report the first matched line\n${result.stderr}`);
    f.git("restore", "--staged", "--", file);
  }

  const allowed = [
    ["python except real statement", "sample.py", python("except ValueError:", "        handle()")],
    ["python tuple except real statement", "sample.py", python("except (A, B) as e:", "        # comment\n        handleTuple()")],
    ["bare python except real statement", "sample.py", python("except:", "        handleBare()")],
    ["javascript catch real statement", "code.js", "try {\n    run()\n} catch (e) {\n    log(e)\n}\n"],
    ["promise catch real statement", "code.js", "run().catch(() => {\n    log(e)\n})\n"],
  ];
  for (const [name, file, body] of allowed)
    assert.equal(check("Handle input", [{ path: file, added: body.split("\n"), head: "" }]).allow, true, name);
});

test("expanded FIX subjects refuse without evidence and accept valid evidence", () => {
  const files = [{ path: "code.js", added: ["export const value = 2;"] }];
  const subjects = ["fixing: parser", "bugs: parser", "bug-fix: parser", "resolve issue", "resolves error", "resolved crash", "resolved failure"];
  for (const subject of subjects) {
    assert.equal(check(subject, files).allow, false, subject);
    assert.equal(check(ENGLISH.replace(/^fix:.*$/m, subject), files).allow, true, subject);
  }
  for (const subject of ["resolve documentation", "issue resolved", "resolving error", "resolved"])
    assert.equal(check(subject, files).allow, true, subject);
});

test("cherry-pick and rebase replay old fix commits without evidence", (t) => {
  const f = fixture(t, false);
  const main = f.run("branch", "--show-current").stdout.trim();
  const base = f.run("rev-parse", "HEAD").stdout.trim();
  assertAllowed(f.run("checkout", "-b", "cherry-old"));
  f.stage("code.js", "export const value = 2;\n"); assertAllowed(f.commit("fix: x"));
  assertAllowed(f.run("checkout", "-b", "rebase-old", base));
  f.stage("script.sh", "echo old\n"); assertAllowed(f.commit("fix: x"));
  assertAllowed(f.run("checkout", main));
  f.sync();
  assertAllowed(f.run("cherry-pick", "cherry-old"));
  assertAllowed(f.run("rebase", main, "rebase-old"));
});

test("the installed command works normally and with git but no node in PATH", (t) => {
  const f = fixture(t);
  f.stage("code.js", "export const value = 2;\n");
  assertAllowed(f.commit("Add normal PATH coverage"));
  const entries = process.env.PATH.split(path.delimiter).filter((dir) =>
    !["node", "node.exe", "node.cmd", "node.bat"].some((name) => fs.existsSync(path.join(dir, name))));
  let pathEntries = entries;
  if (os.platform() !== "win32" && !entries.some((dir) => fs.existsSync(path.join(dir, "git")))) {
    // Dropping node dirs can also drop git (e.g. /usr/bin holds both); keep git via a symlink.
    const gitDir = path.join(f.root, "git-bin");
    fs.mkdirSync(gitDir);
    const realGit = process.env.PATH.split(path.delimiter).map((dir) => path.join(dir, "git")).find((p) => fs.existsSync(p));
    fs.symlinkSync(realGit, path.join(gitDir, "git"));
    pathEntries = [gitDir, ...entries];
  }
  const env = { ...f.env, PATH: pathEntries.join(path.delimiter) };
  assert.equal(spawnSync("git", ["--version"], { env }).status, 0);
  const node = spawnSync("node", ["--version"], { env });
  assert.ok(node.error || node.status !== 0, "node is still in PATH");
  let serial = 0;
  const commit = (message) => {
    const file = path.join(f.root, `path-message-${serial++}.txt`);
    fs.writeFileSync(file, message);
    return spawnSync("git", ["commit", "-F", file], { cwd: f.repo, env, encoding: "utf8" });
  };
  f.stage("code.js", "export const value = 3;\n");
  assertAllowed(commit("Add no-node PATH coverage"));
  f.stage("code.js", "export const value = 4;\n");
  assertRefused(commit("fix: no node in PATH"));
});

const performanceCheck = (text, file = "x.js", subject = "Handle input") => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hector-perf-")), input = path.join(dir, "input.json");
  fs.writeFileSync(input, JSON.stringify({ text, file, subject }));
  const script = `import fs from "node:fs"; import { check } from ${JSON.stringify(pathToFileURL(HOOK).href)}; const { text, file, subject } = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); const start = performance.now(); const result = check(subject, [{ path: file, added: text.split("\\n") }]); console.log(JSON.stringify({ ms: performance.now() - start, allow: result.allow }));`;
  try { return spawnSync(process.execPath, ["--input-type=module", "-e", script, input], { encoding: "utf8", timeout: 5000 }); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test("swallowed-error scanning is linear and does not erase real code between comments", () => {
  const repeated = performanceCheck(`catch {\n${"/* a */".repeat(20000)}\n}`);
  assert.equal(repeated.status, 0, repeated.error?.message || repeated.stderr);
  const repeatedResult = JSON.parse(repeated.stdout);
  assert.ok(repeatedResult.ms < 1000, `20,000 comments took ${repeatedResult.ms}ms`);
  assert.equal(repeatedResult.allow, false);

  const megabyte = performanceCheck(`catch { ${"/* a */".repeat(Math.ceil(1024 * 1024 / 7))} throw err; }`);
  assert.equal(megabyte.status, 0, megabyte.error?.message || megabyte.stderr);
  const megabyteResult = JSON.parse(megabyte.stdout);
  assert.ok(megabyteResult.ms < 1000, `1 MB line took ${megabyteResult.ms}ms`);
  assert.equal(megabyteResult.allow, true);
  assert.equal(check("Handle input", [{ path: "x.js", added: ["catch { /*first*/ work(); /*last*/ }"] }]).allow, true);
});

test("angle-bracket placeholders count as missing for every key", () => {
  const code = [{ path: "code.js", added: ["const value = 2;"] }];
  const evidence = {
    Cause: "The established cause is documented.",
    Repro: "Run the documented reproduction steps.",
    Before: "The old behavior was observably different.",
    After: "The new behavior is observably different.",
  };
  const message = (subject, values) => subject + "\n\n" + Object.entries(values).map(([key, value]) => `${key}: ${value}`).join("\n");
  assert.equal(check(message("fix: x", evidence), code).allow, true);
  for (const key of Object.keys(evidence)) {
    const values = { ...evidence, [key]: `<${key} placeholder>` };
    assert.equal(check(message("fix: x", values), code).allow, false, key);
  }

  const stopgapCode = [{ path: "code.js", added: ["// workaround"] }];
  const stopgap = {
    "Stopgap-Approved-By-User": "The user approved this short summary.",
    Repro: "Run the documented reproduction steps.",
    "Remove-When": "Remove this after the cause is fixed.",
  };
  assert.equal(check(message("Handle input", stopgap), stopgapCode).allow, true);
  for (const key of Object.keys(stopgap)) {
    const values = { ...stopgap, [key]: `<${key} placeholder>` };
    assert.equal(check(message("Handle input", values), stopgapCode).allow, false, key);
  }
  assert.equal(check(message("Handle input", { "Not-A-Fix": "<reason placeholder>" }), stopgapCode).allow, false);
});

test("weak retry counts only newly added behavior in files already in HEAD", (t) => {
  const f = fixture(t, false);
  f.stage("existing-retry.js", "export const retryCount = 1;\n");
  assertAllowed(f.commit("Add existing retry handling"));
  f.sync();
  f.stage("code.js", "export const value = 2;\n");
  assertAllowed(f.commit("Handle input\n\nretry in the message"));
  f.stage("code.js", "export const value = 3;\n");
  assertRefused(f.commit("Handle input\n\ntry again"));
  f.git("restore", "--staged", "--", "code.js");
  f.stage("new.js", "export const retryCount = 1;\n");
  assertAllowed(f.commit("Add new file"));
  f.stage("existing-retry.js", "export const retryCount = 2;\n");
  assertAllowed(f.commit("Update existing retry handling"));
  f.stage("code.js", "export const retryCount = 2;\n");
  assertRefused(f.commit("Handle input"));
  f.git("restore", "--staged", "--", "code.js");
  f.stage("code.js", "export const value = 4;\n");
  assertAllowed(f.commit("Handle input\n\n재시도"));

  const unborn = fixture(t, true, false);
  unborn.stage("new.js", "export const retryCount = 1;\n");
  assertAllowed(unborn.commit("Handle input"));
});

test("return-only JS and Python handlers count as swallowed errors", (t) => {
  const python = (header, body) => `def run():\n    try:\n        work()\n    ${header}\n${body}\n`;
  const cases = [
    ["code.js", "try { run() } catch (e) { return; }\n"],
    ["code.js", "try { run() } catch (e) { return null; }\n"],
    ["code.js", "run().catch(() => { return undefined; });\n"],
    ["code.js", "run().catch(() => { return \"\"; });\n"],
    ["sample.py", python("except ValueError:", "        return None")],
    ["sample.py", python("except:", "        return")],
  ];
  for (const [file, body] of cases)
    assert.equal(check("Handle input", [{ path: file, added: body.split("\n"), head: "" }]).allow, false, body);
  for (const body of ["try { run() } catch (e) { return value; }\n", "try { run() } catch (e) { return \" \"; }\n", "run().catch(() => { return \" \"; });\n"])
    assert.equal(check("Handle input", [{ path: "code.js", added: body.split("\n"), head: "" }]).allow, true, body);

  const f = fixture(t);
  for (const [file, body] of [cases[0], cases[4]]) {
    f.stage(file, body); assertRefused(f.commit("Handle input"));
    f.git("restore", "--staged", "--", file);
  }
});

test("fixed and Merge exemptions are narrowed", () => {
  const files = [{ path: "code.js", added: ["export const value = 2;"] }];
  assert.equal(check("Add fixed width layout", files).allow, true);
  assert.equal(check("fixed: parser", files).allow, false);
  assert.equal(check("parser: fixed issue", files).allow, false);
  assert.equal(check("Merge data sources fix", files).allow, false);
  assert.equal(check("Merge branch fix", files).allow, true);
});

test("a 65 MB markdown file is excluded from the diff from a subfolder", { timeout: 120000 }, (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.repo, "big.md"), "a".repeat(65 * 1024 * 1024));
  f.git("add", "--", "big.md");
  fs.mkdirSync(path.join(f.repo, "sub"));
  const message = path.join(f.root, "big-message.txt");
  fs.writeFileSync(message, "fix: large docs");
  const result = spawnSync("git", ["commit", "-F", message], { cwd: path.join(f.repo, "sub"), env: f.env, encoding: "utf8" });
  assertAllowed(result);
});

test("refusals print hunk line numbers and never print code", (t) => {
  const f = fixture(t);
  f.stage("code.js", "export const retryCount = \"secret-value\";\n");
  const result = assertRefused(f.commit("Handle input"));
  assert.match(result.stderr, /- retry: code\.js:1(?:\r?\n|$)/);
  assert.doesNotMatch(result.stderr, /retryCount|secret-value/);
  f.git("restore", "--staged", "--", "code.js");
  f.stage("sample.py", "def run():\n    try:\n        return 1\n    except ValueError:\n        pass\n");
  const python = assertRefused(f.commit("Handle input"));
  assert.match(python.stderr, /- swallowed error: python except: sample\.py:4(?:\r?\n|$)/);
  assert.doesNotMatch(python.stderr, /except ValueError|pass/);
});

test("stopgap requires approval summary, Repro and Remove-When", (t) => {
  const f = fixture(t);
  f.stage("code.js", "export const value = 2; // workaround\n");
  const partial = "Handle input\n\nStopgap-Approved-By-User: The user approved this short summary.\nRemove-When: Remove this after the cause is fixed.";
  assertRefused(f.commit(partial));
  assertAllowed(f.commit(partial + "\nRepro: Run the parser with the quoted input document."));
  f.stage("code.js", "export const value = 3;\n");
  const result = assertRefused(f.commit("fix: no evidence"));
  assert.match(result.stderr, /short summary of the approval, no private details/i);
});

test("long repeated pattern starts stay linear in check", () => {
  for (const [token, file] of [["catch (", "x.js"], ["catch {", "x.js"], [".catch((", "x.js"], [".catch(function (", "x.js"], ["except ", "x.py"]]) {
    const result = performanceCheck(token.repeat(60000), file);
    assert.equal(result.status, 0, `${token}: ${result.error?.message || result.stderr}`);
    const { ms } = JSON.parse(result.stdout);
    assert.ok(ms < 1000, `${token} took ${ms}ms`);
  }
  const resolve = performanceCheck("const value = 1;", "x.js", "resolve ".repeat(60000) + "issue");
  assert.equal(resolve.status, 0, resolve.error?.message || resolve.stderr);
  assert.ok(JSON.parse(resolve.stdout).ms < 1000, "resolve subject took too long");
});

test("swallowed errors use hunk context only when the match contains an added line", (t) => {
  const f = fixture(t, false);
  f.stage("handler.js", "try { work() } catch (e) {\n    throw e;\n}\n");
  assertAllowed(f.commit("Add handler"));
  f.sync();
  f.stage("handler.js", "try { work() } catch (e) {\n    return null;\n}\n");
  const result = assertRefused(f.commit("Handle input"));
  assert.match(result.stderr, /- swallowed error: empty catch: handler\.js:1(?:\r?\n|$)/);
  f.git("restore", "--staged", "--", "handler.js");
  f.stage("handler.js", "try { work() } catch (e) {\n    log(e);\n}\n");
  assertAllowed(f.commit("Handle input"));
});

test("empty string and template returns are swallowed through check", () => {
  const cases = [
    ["x.js", "catch (e) { return ''; }"],
    ["x.js", "catch (e) { return ``; }"],
    ["x.js", "run().catch(() => \"\");"],
    ["x.js", "run().catch(() => '');"],
    ["x.js", "run().catch(() => ``);"],
    ["x.py", "except ValueError:\n    return \"\""],
    ["x.py", "except ValueError:\n    return ''"],
  ];
  for (const [file, text] of cases)
    assert.equal(check("Handle input", [{ path: file, added: text.split("\n") }]).allow, false, text);
  assert.equal(check("Handle input", [{ path: "x.js", added: ["run().catch(() => \"x\");"] }]).allow, true);
  assert.equal(check("Handle input", [{ path: "x.py", added: ["except ValueError:", "    return \"x\""] }]).allow, true);
});

test("empty amend diff inspects HEAD change and uses the parent for weak retry", (t) => {
  const f = fixture(t);
  f.stage("code.js", "export const retryCount = 2;\n");
  assertAllowed(f.commit(ENGLISH));
  let serial = 0;
  const amend = (message) => {
    const file = path.join(f.root, `amend-${serial++}.txt`);
    fs.writeFileSync(file, message);
    return spawnSync("git", ["commit", "--amend", "-F", file], { cwd: f.repo, env: f.env, encoding: "utf8" });
  };
  assertRefused(amend("fix: no evidence"));
  assert.match(f.git("log", "-1", "--format=%B"), /Cause:/);
  assertRefused(amend("Handle input"));
  assertAllowed(amend(ENGLISH.replace(/^fix:.*$/m, "Handle input")));
});

test("root commit amend compares against the empty tree", (t) => {
  const f = fixture(t, true, false);
  f.stage("code.js", "export const value = 1;\n");
  assertAllowed(f.commit(ENGLISH));
  const message = path.join(f.root, "root-amend.txt");
  fs.writeFileSync(message, "fix: no evidence");
  const result = spawnSync("git", ["commit", "--amend", "-F", message], { cwd: f.repo, env: f.env, encoding: "utf8" });
  assertRefused(result);
});

test("an empty first commit passes", (t) => {
  const f = fixture(t, true, false);
  f.git("rm", "-rq", "--cached", ".");
  assertAllowed(f.commit("Start", ["--allow-empty"]));
});
