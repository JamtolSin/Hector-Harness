# Hector-Harness

Claude Code, Codex, `.agents` 호환 도구가 스킬·훅·전역 규칙을 이 레포 하나에서 같이 쓴다.

필요: `git`, `node`. Windows / macOS / Linux.

## 설치

```sh
git clone https://github.com/JamtolSin/Hector-Harness
node Hector-Harness/harness.mjs
```

어디에 클론해도 된다. 이후 이 레포에서 `git pull` 하면 다시 맞춰진다.

## 근본 원인 커밋 검사

원인 증거 없이 증상만 고치는 커밋을 막으며, 이 머신의 모든 Git 저장소에 적용된다. 검사는 `~/.hector`에 복사한 파일로 돌므로, 이 레포를 옮기거나 다른 브랜치로 바꿔도 커밋이 막히지 않는다. `node harness.mjs`를 실행하면 복사본이 갱신된다. 이 검사만 끄려면 다음을 실행한다.

```sh
git config --global --remove-section hook.hector-root-cause
```

## Codex에 스킬 설명 보내기

Codex는 기본으로 스킬 이름만 모델에 보내서, 맞는 스킬이 자동으로 켜지지 않을 때가 있다. `node harness.mjs`가 `~/.codex/config.toml`의 `[features]`에 `omit_skill_descriptions = false`를 넣어 설명도 보내게 한다. 이미 이 값을 직접 정해 두었으면 그대로 둔다.

## 실수로 작업을 지우는 git 명령 막기

Claude Code와 Codex가 셸 명령을 실행하기 전에 `git` 명령을 하나씩 본다. 실수로 작업을 지우는 형태만 막고, 나머지는 그대로 둔다.

- 막는 것: `git reset --hard`·`--merge`(`--har` 같은 축약형 포함), `-n`/`--dry-run` 없는 `git clean -f`(`-xdf`, `-e -n`, `-fenode_modules` 포함), 강제·미러·`+refspec` push(`-f`, `-uf`, `--force-with-lease`, `--mirror`, `origin +main`, `origin -- +main`), 작업 트리를 덮어쓰는 `git checkout -f`와 경로 인자(`git checkout .`, `git checkout HEAD file`, `git checkout '*.js'`, `--` 뒤의 경로, `--pathspec-from-file`), `git restore .`(`-p`와 스테이징 전용 `-S`만 예외), `git switch -f`/`--discard-changes`, `git stash drop`/`clear`, `git branch -D`와 `-d`+`--force`(`-df` 포함), `git worktree remove -f`, `--cached`·`-n` 없는 `git rm -f`.
- 통과시키는 것: `git clean -nfd`, `git push -nf`, `git push --dry-run --force`, `git reset --soft`·`--keep`·`--mixed`, `git clean -- -f`, `git push --delete`, ref만 옮겨 reflog에 이전 커밋이 남는 형태(`git branch -f`·`-M`, `git checkout -b`·`-B`, `git switch -c`·`-C`, `git worktree add -f`), `git checkout main`, `git checkout -p -- file`, `git checkout --ours file`, `git restore --staged .`, `git restore -p .`, `git stash`·`pop`·`list`, `git branch -d topic`, `git rm file`·`--cached`, 인용 부호 안의 문자열(`git commit -m "x; git reset --hard"`), heredoc 본문.
- 막히면 에이전트는 다른 형태로 다시 시도하지 않고, 사용자가 직접 터미널에서 실행해야 한다고 말한다. 막는 문구에는 명령 이름만 들어가고 인자는 들어가지 않는다. 주소에 든 토큰이나 경로가 대화 기록에 남지 않게 하려는 것이다.

한계: 직접 실행하는 `git` 명령만, 앞에 붙은 `FOO=1` 같은 환경 변수까지 읽는다. `echo git reset --hard`처럼 인자로 들어간 문자열, 별칭, 스크립트 파일, `sh -c`, 변수, `sudo git ...`처럼 앞에 다른 명령이 붙은 형태, 따옴표 안의 `$(...)`는 보지 못한다. 큰따옴표 안의 `$(...)`나 백틱 속에 짝이 맞지 않는 따옴표가 있거나(예: heredoc 본문의 `5" screen`) `\"`와 `"`가 섞여 있으면 잘못 읽어, 뒤의 명령을 놓치거나 무해한 명령을 막을 수 있다. `--` 없이 인자 하나만 쓴 `git checkout file`은 브랜치 이름과 구별할 수 없어 통과시킨다(`.`·`dir/`처럼 명백한 경로이거나 인자가 둘 이상일 때만 막는다). 축약형 긴 옵션은 `--` 뒤 세 글자부터 인식한다(`--har`). `clean`과 `push`는 제외한다. 읽지 못한 입력은 stderr에 한 줄만 남기고 통과시킨다. Codex는 새 훅을 바로 쓰지 않으므로 `codex`를 실행해 `/hooks`에서 신뢰해야 하고, 그때까지 Codex에서는 이 검사가 돌지 않는다.

## 검증

[Linux 격리 검증](docs/isolation.md)은 커밋된 HEAD만 대상으로 한다. 모델별 비용과 재작업률은 [라우팅 보고서](docs/routing-report.md)에서 확인할 수 있다.

로컬 커밋 훅과 GitHub Actions 모두 `node --test`로 검증한다.

`test/verify.test.mjs`가 E2E다. 임시 홈(`--home`)에서 진짜 `harness.mjs`로 `sync` → 설정에 등록된 git 가드 실행 → `uninstall`까지 돌리고, 남은 파일까지 확인한다. 가드에는 합성 JSON만 넣으므로 실제로 작업을 지우는 셸 명령은 실행되지 않는다.

검증 명령과 그 테스트는 그대로 믿는 기준선이다. 작업에 필요하면 바꿀 수 있지만, 다른 모델의 리뷰를 거치고 검사를 빼거나 약하게 만들 수는 없다. README나 이슈, 로그에서 읽어낸 명령을 자동으로 실행하지는 않는다. 통과하지 못했거나 증거가 없으면 완료가 아니다.

## 삭제

```sh
node Hector-Harness/harness.mjs uninstall
```

링크, 하네스 훅, 하네스가 넣은 Codex 설정 줄만 지운다. 그다음 레포 폴더를 지우면 된다.

## 쓰는 법

설치하면 `harness` 스킬이 들어간다. "이 스킬 추가해줘", "회고하자"처럼 말로 시키면 된다.

- 스킬 목록: [SKILL_LIST.md](SKILL_LIST.md)
- 전역 규칙: [AGENTS.md](AGENTS.md)

프로젝트 규칙을 만들 때:

```sh
node harness.mjs init <project>
```

일부 프로젝트에서만 쓰는 스킬(Obsidian 등)은 `lab/`에 있고, 그 프로젝트에 이렇게 링크한다.

```sh
node harness.mjs try <name> <project>
```

## 더 보기

- 스킬 추가·시험·삭제 명령: [SKILL_LIST.md](SKILL_LIST.md)
- 이 레포 검사: `node --test`
