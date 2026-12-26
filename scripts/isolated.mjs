#!/usr/bin/env node
// 격리 Linux 검증: 커밋된 HEAD 스냅샷을 bwrap 샌드박스 안에서 재구성해 명령을 실행한다.
// 사용법(저장소 루트에서): node scripts/isolated.mjs -- COMMAND [ARGS...]
// 종료 코드: 0 또는 명령의 종료 코드. 2 = 준비 실패(사용법 오류, bwrap 없음,
// 네임스페이스 실패, 스냅샷 실패, 샌드박스 안 재귀 실행) — 실패 닫힘.
// bwrap(bubblewrap)만 추가로 필요하다(선택 의존성).
import { spawnSync } from "node:child_process";

const SETUP = 2; // 준비 실패
const INIT = 99; // 샌드박스 안 초기화 실패 마커: 이 코드로 나오면 2로 바꾼다
const MOUNTS = [
  "--unshare-all", // 모든 네임스페이스 분리: 네트워크는 루프백만 남는다
  "--die-with-parent",
  "--new-session",
  "--clearenv", // 호스트 환경변수(시크릿 포함)가 안으로 새지 않는다
  "--proc", "/proc",
  "--dev", "/dev",
  "--tmpfs", "/work", // 스냅샷 작업 공간: 휘발성, 호스트에 기록이 남지 않는다
  "--tmpfs", "/tmp",
  "--tmpfs", "/home", // 깨끗한 HOME
  "--ro-bind", "/usr", "/usr",
  "--symlink", "usr/bin", "/bin",
  "--symlink", "usr/lib", "/lib",
  "--symlink", "usr/lib64", "/lib64",
  "--ro-bind", process.execPath, "/runtime/node", // 지금 실행 중인 node 바이너리
  "--setenv", "PATH", "/runtime:/usr/bin:/bin",
  "--setenv", "HOME", "/home",
  "--setenv", "TMPDIR", "/tmp",
  "--setenv", "HECTOR_ISOLATED", "1", // 샌드박스 안 재귀 실행 거부용 마커
];
const fail = (msg) => {
  process.stderr.write(`isolated: ${msg}\n`);
  process.exit(SETUP);
};

const dash = process.argv.indexOf("--");
const command = dash === -1 ? [] : process.argv.slice(dash + 1);
if (command.length === 0) fail("usage: node scripts/isolated.mjs -- COMMAND [ARGS...]");

if (process.env.HECTOR_ISOLATED === "1") fail("refusing recursive run inside an isolated sandbox");

const bwrap = spawnSync("bwrap", ["--version"]);
if (bwrap.error) fail("bwrap not found; isolated verification needs bubblewrap installed");

// 스냅샷은 커밋된 HEAD만 담는다: 언트래킹 파일과 .git은 빠지고, 추출은 샌드박스 안에서만.
const archive = spawnSync("git", ["archive", "HEAD"], { maxBuffer: 256 * 1024 * 1024 });
if (archive.error || archive.status !== 0)
  fail(`git archive HEAD failed; run from a git repository with at least one commit (${archive.error?.message ?? archive.stderr?.toString().trim()})`);

// 네임스페이스 설정 실패와 명령 실패를 구분한다: 같은 마운트로 탐침을 먼저 돌린다.
const probe = spawnSync("bwrap", [...MOUNTS, "/bin/sh", "-c", "exit 0"]);
if (probe.error || probe.status !== 0) fail("namespace setup failed (bwrap probe); check unprivileged user namespaces");

// 샌드박스 안 초기화: tar 추출 → 새 git init → 합성 스냅샷 커밋 1개(HEAD·파일 이력 필요 테스트용) → 명령 exec.
// shortcut: 명령 자체가 99를 반환하면 초기화 실패로 오보된다. 겹칠 때 마커 값을 바꿔라.
const init = [
  "cd /work",
  "tar -xf - || exit 99",
  "git init -q || exit 99",
  "git add -f . || exit 99",
  'git -c user.name="Hector Harness" -c user.email=harness@localhost commit -qm snapshot || exit 99',
  "unset PWD OLDPWD", // cd가 심는 변수까지 비워야 환경이 문서대로 4개만 남는다
  'exec "$@"',
].join("\n");
const result = spawnSync("bwrap", [...MOUNTS, "/bin/sh", "-c", init, "isolated", ...command], {
  input: archive.stdout,
  maxBuffer: 256 * 1024 * 1024,
});
if (result.error) fail(`bwrap failed to run: ${result.error.message}`);
process.stdout.write(result.stdout || "");
process.stderr.write(result.stderr || "");
if (result.status === null) fail(`sandbox terminated by signal ${result.signal}`);
if (result.status === INIT) fail("sandbox snapshot setup failed");
process.exit(result.status);
