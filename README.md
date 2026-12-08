# Hector-Harness

에이전트(Claude Code, Codex, `.agents` 호환 도구)마다 스킬·훅·AGENTS.md를 따로 설치하지 않고, 이 레포 하나에서 공통으로 관리한다.

필요한 것: `git`, `node` (npm 패키지는 없음). Windows / macOS / Linux.

## 설치

```sh
git clone https://github.com/JamtolSin/Hector-Harness "$HOME/Hector-Harness"
node "$HOME/Hector-Harness/harness.mjs"
```

PowerShell, bash, zsh 어디서나 그대로 붙여 넣으면 된다.

## 삭제

```sh
node "$HOME/Hector-Harness/harness.mjs" uninstall
```

링크, import 줄, Codex 사본, 하네스 훅이 제거된다 (내 훅과 설정은 유지). 남는 것은 `settings.json.bak` 백업과 빈 `skills` 폴더뿐이다. 그 다음 레포 폴더를 지우면 끝.

## sync가 하는 일

| 이 레포 | 에이전트 쪽 |
|---|---|
| `skills/<name>/SKILL.md` | `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`(Codex 설치 시)에 링크 |
| `AGENTS.md` (전역 규칙) | Claude: `~/.claude/CLAUDE.md`에 import 한 줄 · Codex: `~/.codex/AGENTS.md`에 생성된 사본 (직접 수정 금지) |
| `adapters/claude/settings.json`의 `hooks` | `~/.claude/settings.json`에 병합. 내가 따로 넣은 훅은 유지된다 (백업: `settings.json.bak`) |

- 링크라서 기존 스킬을 고치면 바로 반영된다.
- 이 레포에서 `git pull`/`checkout`을 하면 자동으로 sync가 돈다 (`.githooks`). 새 스킬은 링크되고, 지운 스킬은 링크가 정리된다.
- 이미 있는 실제 폴더나 다른 곳을 가리키는 링크는 건드리지 않고 경고만 한다.

## 스킬 추가 / 삭제

- 추가: `skills/<name>/SKILL.md`를 만들고 (front matter에 `name`, `description` 필수) `node harness.mjs`
- 삭제: `skills/<name>` 폴더를 지우고 `node harness.mjs`

## Playground (`lab/`)

`lab/`에 있는 스킬은 전역에 링크되지 않는다. 다른 세션의 컨텍스트를 늘리지 않고 시험해 볼 수 있다.

```sh
cp -r lab/example lab/my-skill                 # 템플릿 복사 후 SKILL.md 수정
node harness.mjs try my-skill ~/git/some-proj  # 그 프로젝트에만 링크 (.claude/skills, .agents/skills)
node harness.mjs untry my-skill ~/git/some-proj
node harness.mjs promote my-skill              # 마음에 들면 skills/로 옮기고 전역 sync
```

프로젝트 경로를 생략하면 현재 폴더가 대상이다. `promote` 전에 `untry`를 먼저 할 것.

## 프로젝트 규칙 템플릿

```sh
node harness.mjs init <project>   # AGENTS.md + CLAUDE.md 템플릿 복사 (있으면 건너뜀)
```

## 테스트 모드

```sh
node harness.mjs --home /tmp/h   # 실제 홈 대신 /tmp/h/.claude, /tmp/h/.codex ... 에 적용
```

에이전트를 거기에 붙여 돌리려면 `CLAUDE_CONFIG_DIR=/tmp/h/.claude`, `CODEX_HOME=/tmp/h/.codex`를 쓴다. `uninstall --home /tmp/h`로 되돌린다.

## 하지 않는 것

- **루프 / 그래프 오케스트레이션.** 에이전트에 이미 있는 기능이고 (Claude Code `/loop`, 서브에이전트 등), 코어에 넣으면 프레임워크가 된다. 필요하면 `lab/`에 스킬로 만들어 시험한다.
- 에이전트별 설정 관리 전반. 공통으로 쓸 수 있는 것(스킬, 규칙, 훅)만 다룬다.
