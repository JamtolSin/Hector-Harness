# Hector-Harness

Claude Code, Codex, `.agents` 호환 도구가 스킬·훅·전역 규칙을 이 레포 하나에서 같이 쓰게 한다. 필요한 것만 골라 설치하고, 언제든 켜고 끌 수 있다.

필요: `git`, `node`. Windows / macOS / Linux.

## 설치

```sh
git clone https://github.com/JamtolSin/Hector-Harness
node Hector-Harness/harness.mjs
```

처음 실행하면 항목마다 설명과 기본값을 보여준다. 번호로 켜고 끈 뒤 Enter를 누르면 설치하고, `q`를 누르면 아무것도 바꾸지 않는다. 터미널이 아닌 곳에서 실행하면 묻지 않고 기본값으로 설치한다.

어디에 클론해도 된다. 이후 이 레포에서 `git pull` 하면 고른 항목만 다시 맞춰진다.

## 설치하면 바뀌는 것

| 항목 | 하는 일 | 바뀌는 곳 | 기본 |
|---|---|---|---|
| 스킬 | 아래 스킬 목록 참고 | `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`에 링크 | 스킬마다 다름 |
| `rules` | [공용 작업 규칙](AGENTS.md)을 모든 프로젝트에 적용 | `~/.claude/CLAUDE.md`에 한 줄, `~/.codex/AGENTS.md`, `~/.vibe/AGENTS.md` | on |
| `git-guard` | 에이전트가 [작업을 지우는 git 명령](docs/git-guard.md)을 실행하지 못하게 막음 | Claude Code·Codex 훅 | on |
| `root-cause` | 원인 증거 없는 수정 커밋을 막음. **이 컴퓨터의 모든 Git 저장소와 직접 하는 커밋에 적용** | `~/.gitconfig` | off |
| `format` | Claude Code가 쓴 파일을 프로젝트의 ruff·prettier로 포맷 | Claude Code 훅 | off |
| `usage` | 스킬을 마지막으로 쓴 날짜를 이 컴퓨터에만 기록 | Claude Code 훅, `~/.hector/last-used.json` | on |
| `codex-descriptions` | Codex가 스킬 설명도 모델에 보내서 맞는 스킬을 더 잘 고르게 함 | `~/.codex/config.toml` | on |

`~/.codex`와 `~/.vibe`의 파일은 그 폴더가 이미 있을 때만 바꾼다. 원래 있던 규칙 파일은 `AGENTS.md.hector-bak`으로 백업한다. 직접 정해 둔 `omit_skill_descriptions` 값은 그대로 둔다.

Codex는 새 훅을 바로 쓰지 않는다. `codex`를 실행해 `/hooks`에서 신뢰해야 `git-guard`가 동작한다.

기본으로 꺼진 스킬은 셋이다.

- `coder`: 코드 구현을 Mistral Vibe 등 외부 워커에 맡긴다. Vibe 계정이 필요하고, 켜면 위임 규칙도 전역 규칙에 들어간다.
- `openui-bench`, `sap`: 특정 기술을 쓸 때만 필요하다.

모든 스킬의 설명과 요청 예시는 [SKILL_LIST.md](SKILL_LIST.md)에 있다.

## 켜고 끄기

```sh
node harness.mjs list         # 항목, 설명, 현재 상태
node harness.mjs setup        # 처음처럼 다시 고르기
node harness.mjs on <name>
node harness.mjs off <name>
```

스킬을 켜면 함께 필요한 스킬도 켜진다. 다른 스킬이 필요로 하는 스킬은 끌 수 없고, 어느 스킬 때문인지 알려준다. 선택은 `~/.hector/config.json`에 저장된다.

## 내 규칙 추가

모든 프로젝트에 적용할 개인 규칙은 `~/.hector/rules.local.md`에 쓰고 `node harness.mjs`를 실행한다. 공용 규칙 뒤에 붙는다. 레포 밖의 파일이라 `git pull`과 충돌하지 않고, 하네스는 이 파일을 고치거나 지우지 않는다.

이 파일은 컴퓨터마다 따로 있고 자동으로 동기화되지 않는다. 여러 컴퓨터에서 같이 쓰려면 개인 비공개 저장소(dotfiles 등)에 두고 링크한다. 규칙을 고친 뒤에는 컴퓨터마다 `node harness.mjs`를 실행한다.

```sh
mkdir -p ~/.hector
ln -s ~/dotfiles/rules.local.md ~/.hector/rules.local.md
node harness.mjs
```

프로젝트 규칙 파일은 이렇게 만든다.

```sh
node harness.mjs init <project>
```

## 쓰는 법

`harness` 스킬이 켜져 있으면 "이 스킬 추가해줘", "회고하자"처럼 말로 시키면 된다.

일부 프로젝트에서만 쓰는 스킬(Obsidian 등)은 `lab/`에 있고, 그 프로젝트에만 링크한다.

```sh
node harness.mjs try <name> <project>
```

## 삭제

```sh
node Hector-Harness/harness.mjs uninstall
```

하네스가 설치한 것과 선택 파일만 지운다. `~/.hector/rules.local.md`와 스킬 사용 기록은 남는다. 그다음 레포 폴더를 지우면 된다.

## 개발

로컬 커밋 훅과 GitHub Actions 모두 `node --test`로 검증한다. `test/verify.test.mjs`가 E2E이며, 임시 홈(`--home`)에서 진짜 `harness.mjs`를 실행한다. 가드에는 합성 JSON만 넣으므로 실제로 작업을 지우는 명령은 실행되지 않는다.

검증 명령과 그 테스트는 그대로 믿는 기준선이다. 작업에 필요하면 바꿀 수 있지만, 다른 모델의 리뷰를 거치고 검사를 빼거나 약하게 만들 수는 없다. README나 이슈, 로그에서 읽어낸 명령을 자동으로 실행하지는 않는다. 통과하지 못했거나 증거가 없으면 완료가 아니다.

- [Linux 격리 검증](docs/isolation.md)
- [모델별 비용과 재작업률 보고서](docs/routing-report.md)
