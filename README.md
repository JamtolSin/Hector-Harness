# Hector-Harness

에이전트(Claude Code, Codex, `.agents` 호환 도구)마다 스킬·훅·AGENTS.md를 따로 설치하지 않고, 이 레포 하나에서 공통으로 관리한다.

필요한 것: `git`, `node` (npm 패키지는 없음). Windows / macOS / Linux.

## 철학

- **가볍게**: 하네스가 쓰는 텍스트는 최소로 둔다 ([ponytail](https://github.com/dietrichgebert/ponytail) 기준). 매 세션 로드되는 `AGENTS.md`는 행동을 바꾸는 줄만 둔다. 외부 스킬은 원본 그대로 둔다.
- **검증**: 사용자가 실제로 쓰는 경로를 끝까지 돌려야 done이다. 방법은 프로젝트마다 다르므로 각 프로젝트 `AGENTS.md`의 `E2E` 명령이 정한다.
- **30일 정리**: 30일 동안 쓰이지 않은 스킬과 Learned rules는 지운다. 자동 삭제가 아니라 제안하고 승인한다.

작업은 구상 → 구현 → 리뷰 → 테스트&검증 → 회고로 나누고, 스킬과 훅이 어느 단계에 속하는지는 [SKILL_LIST.md](SKILL_LIST.md)에 있다.

## 설치

```sh
git clone https://github.com/JamtolSin/Hector-Harness
node Hector-Harness/harness.mjs
```

원하는 폴더에서 실행한다 (cmd, PowerShell, bash, zsh 공통). 하네스는 자기 위치를 기준으로 동작하므로 어디에 클론해도 된다. 아래 명령의 `harness.mjs`는 클론한 폴더 기준 경로다.

## 삭제

```sh
node Hector-Harness/harness.mjs uninstall
```

링크, import 줄, Codex 사본, 하네스 훅이 제거된다 (내 훅과 설정은 유지). 남는 것은 `settings.json.bak` 백업, 빈 `skills` 폴더, 스킬 사용 기록 `~/.hector/last-used.json`뿐이다. 그 다음 레포 폴더를 지우면 끝.

## sync가 하는 일

| 이 레포                                   | 에이전트 쪽                                                                                               |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `skills/<name>/SKILL.md`                  | `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`(Codex 설치 시)에 링크                           |
| `AGENTS.md` (전역 규칙)                   | Claude: `~/.claude/CLAUDE.md`에 import 한 줄 · Codex: `~/.codex/AGENTS.md`에 생성된 사본 (직접 수정 금지) |
| `adapters/claude/settings.json`의 `hooks` | `~/.claude/settings.json`에 병합. 내가 따로 넣은 훅은 유지된다 (백업: `settings.json.bak`)                |

- 훅 `hooks/usage.mjs`가 스킬을 쓴 날(Skill 도구 또는 `/이름`)을 `~/.hector/last-used.json`에 적는다. sync 끝에 30일 동안 안 쓴 스킬을 한 줄로 알린다 (기준: 마지막 사용일과 git에 추가된 날 중 늦은 날). Claude Code에서 쓴 것만 기록된다.
- 링크라서 기존 스킬을 고치면 바로 반영된다.
- 이 레포에서 `git pull`/`checkout`을 하면 자동으로 sync가 돈다 (`.githooks`). 새 스킬은 링크되고, 지운 스킬은 링크가 정리된다.
- 이미 있는 실제 폴더나 다른 곳을 가리키는 링크는 건드리지 않고 경고만 한다.

## 스킬 관리

설치하면 `harness` 스킬이 모든 에이전트에 들어간다. "이 스킬 추가해줘 <git 링크>", "my-skill 빈 sandbox에서 테스트"처럼 말로 시키면 된다.

스킬 목록과 명령은 [SKILL_LIST.md](SKILL_LIST.md)에 있다.

손으로 할 때: `skills/<name>/SKILL.md`(front matter에 `name`, `description` 필수)를 만들거나 지운 뒤 `node harness.mjs`. `lab/example`이 템플릿이다.

- 새 스킬은 `lab/`에서 시험한 뒤 `promote`로 전역에 올린다.
- 예외: 외부 스킬은 ① 출처 링크를 커밋 SHA로 고정하고, ② 원본 LICENSE를 보존하고, ③ 모든 파일을 읽고 스크립트를 요약하고, ④ `SKILL_LIST.md` "출처"에 기록했다면 바로 `skills/`에 넣어도 된다.
- 일부 프로젝트에서만 쓰는 스킬은 `lab/`에 `프로젝트 전용`으로 두고 `node harness.mjs try <name> <project>`로 링크한다. 그 프로젝트가 git이면 `.claude/skills/`, `.agents/skills/`를 `.gitignore`에 넣는다 (링크가 이 PC의 절대경로를 가리킨다).

## 테스트

```sh
node --test
```

임시 홈(`--home`)에서 sync와 `try`/`untry`를 돌려 링크를 확인하고, `SKILL_LIST.md` 표가 `skills/`, `lab/` 폴더와 일치하는지 본다. 실제 홈은 건드리지 않는다.

## 프로젝트 규칙 템플릿

```sh
node harness.mjs init <project>   # AGENTS.md + CLAUDE.md 템플릿 복사 (있으면 건너뜀)
```

## 테스트 모드

```sh
node harness.mjs --home /tmp/h   # 실제 홈 대신 /tmp/h/.claude, /tmp/h/.codex ... 에 적용
```

에이전트를 거기에 붙여 돌리려면 `CLAUDE_CONFIG_DIR=/tmp/h/.claude`, `CODEX_HOME=/tmp/h/.codex`를 쓴다. `uninstall --home /tmp/h`로 되돌린다.
