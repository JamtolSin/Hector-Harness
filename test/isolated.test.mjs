// Run: node --test
// scripts/isolated.mjs 검증. bwrap 샌드박스를 실제로 띄우는 검사는 옵트인
// (HECTOR_TEST_ISOLATION=1)이고 밖(호스트)에서만 돈다 — bwrap은 선택 의존성이라
// 없는 호스트에서 node --test가 깨지면 안 된다. 사용법 오류, bwrap 누락, 재귀
// 봉쇄 검사는 항상 돈다(재귀 봉쇄는 샌드박스 안에서도, bwrap 없이도 성립한다).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(REPO, "scripts", "isolated.mjs");
const INSIDE = process.env.HECTOR_ISOLATED === "1";
const OPTIN = process.env.HECTOR_TEST_ISOLATION === "1";
const outside = (name, fn) =>
  test(
    name,
    {
      skip:
        !OPTIN || INSIDE
          ? "opt-in sandbox check: set HECTOR_TEST_ISOLATION=1 outside the sandbox"
          : false,
    },
    fn
  );

const isolated = (args, env = {}) =>
  spawnSync(process.execPath, [SCRIPT, "--", ...args], {
    cwd: REPO,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
const insideNode = (code, env = {}) => isolated(["node", "-e", code], env);

test("usage without a command fails closed with exit 2", () => {
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: REPO, encoding: "utf8" });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /usage/);
});

test("missing bwrap fails closed with exit 2 before anything else", (t) => {
  const emptyBin = fs.mkdtempSync(path.join(os.tmpdir(), "hector-empty-bin-"));
  t.after(() => fs.rmSync(emptyBin, { recursive: true, force: true }));
  // 안에서 돌 때는 마커를 지운다: 재귀 봉쇄가 bwrap 진단보다 먼저라서.
  const env = { ...process.env, PATH: emptyBin };
  env.HECTOR_ISOLATED = undefined;
  const r = isolated(["node", "-e", "0"], env);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /bwrap/);
  assert.doesNotMatch(r.stderr, /recursive/);
});

test("recursive isolated runs are refused with exit 2", () => {
  const r = insideNode("0", { HECTOR_ISOLATED: "1" });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /refusing recursive/);
});

test("sandbox environment is exactly ours", { skip: !INSIDE && "not inside the sandbox" }, () => {
  // NODE_TEST_*는 node --test 러너가 테스트 자식에 심는 것이라 샌드박스 누출이 아니다.
  const foreign = Object.keys(process.env).filter(
    (k) => !k.startsWith("NODE_TEST_") && !["PATH", "HOME", "TMPDIR", "HECTOR_ISOLATED"].includes(k)
  );
  assert.deepEqual(foreign, []);
  assert.equal(process.env.HECTOR_ISOLATED, "1");
  assert.equal(process.env.HOME, "/home");
  assert.match(process.env.PATH, /^\/runtime:/);
});

outside("snapshot has committed files only; untracked files and host paths stay out", (t) => {
  const sentinel = `untracked-sentinel-${process.pid}`;
  fs.writeFileSync(path.join(REPO, sentinel), "host only", { flag: "wx" });
  t.after(() => fs.rmSync(path.join(REPO, sentinel), { force: true }));
  const r = insideNode(`const fs = require("fs");
    process.stdout.write(JSON.stringify({
      untracked: fs.existsSync(${JSON.stringify(sentinel)}),
      tracked: fs.existsSync("README.md"),
      freshGit: fs.existsSync(".git"),
      hostRepo: fs.existsSync(${JSON.stringify(REPO)}),
      hostHome: fs.existsSync(${JSON.stringify(os.homedir())}),
    }));`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    untracked: false,
    tracked: true,
    freshGit: true,
    hostRepo: false,
    hostHome: false,
  });
});

outside("snapshot carries a fresh single-commit history", () => {
  const r = isolated(["git", "log", "--oneline"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split("\n").length, 1);
  assert.match(r.stdout.trim(), /snapshot/);
});

outside("no host environment leaks into the sandbox", () => {
  const r = insideNode("process.stdout.write(JSON.stringify(process.env))", {
    HECTOR_LEAK_SENTINEL: "do-not-leak",
    TOKEN_LIKE_SECRET: "abc123",
  });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.HECTOR_LEAK_SENTINEL, undefined);
  assert.equal(env.TOKEN_LIKE_SECRET, undefined);
  assert.deepEqual(Object.keys(env).sort(), ["HECTOR_ISOLATED", "HOME", "PATH", "TMPDIR"]);
  assert.equal(env.HECTOR_ISOLATED, "1");
  assert.match(env.PATH, /^\/runtime:/);
});

outside("network is loopback only", () => {
  // 외부 주소는 RFC 5737 TEST-NET-1(문서 전용 대역) — 제3자 IP에 접속을 시도하지 않는다.
  const r = insideNode(`const net = require("net"), os = require("os");
    const names = Object.keys(os.networkInterfaces());
    const loop = new Promise((resolve) => {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const client = net.connect(server.address().port, "127.0.0.1");
        client.on("connect", () => { client.destroy(); server.close(() => resolve("up")); });
        client.on("error", () => server.close(() => resolve("down")));
      });
      server.on("error", () => resolve("down"));
    });
    const external = new Promise((resolve) => {
      const client = net.connect({ host: "192.0.2.1", port: 443 });
      const timer = setTimeout(() => { client.destroy(); resolve("connected"); }, 3000);
      client.on("connect", () => { clearTimeout(timer); client.destroy(); resolve("connected"); });
      client.on("error", () => { clearTimeout(timer); resolve("unreachable"); });
    });
    Promise.all([loop, external]).then(([lo, ext]) =>
      process.stdout.write(JSON.stringify({ names, lo, ext })));`);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.names.length > 0 && out.names.every((n) => n === "lo" || n.startsWith("lo:")), JSON.stringify(out));
  assert.equal(out.lo, "up", "loopback must work inside the sandbox");
  assert.equal(out.ext, "unreachable", "external network must be unreachable");
});

outside("sandbox writes never reach the host repository", () => {
  const state = () =>
    JSON.stringify({
      tree: fs.readdirSync(REPO).sort(),
      git: spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout,
    });
  const before = state();
  const r = insideNode(`const fs = require("fs");
    fs.writeFileSync("/work/probe.txt", "x");
    fs.mkdirSync(require("os").homedir() + "/probe", { recursive: true });
    fs.writeFileSync("/tmp/probe.txt", "x");
    fs.writeFileSync("repo-write.txt", "x");`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(state(), before);
});

outside("command stdout, stderr and exit codes pass through", () => {
  const ok = insideNode("process.stdout.write('out-ok')");
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, "out-ok");
  const failing = insideNode("process.stderr.write('boom'); process.exit(1)");
  assert.equal(failing.status, 1, failing.stderr);
  assert.match(failing.stderr, /boom/);
  const seven = insideNode("process.exit(7)");
  assert.equal(seven.status, 7, seven.stderr);
});
