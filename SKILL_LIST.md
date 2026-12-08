# 스킬 목록

이 하네스가 관리하는 스킬. 스킬을 추가·승격·삭제하면 이 파일도 고친다 (`harness` 스킬이 자동으로 한다).

## skills/ (전역: 모든 에이전트에 링크됨)

| 스킬 | 하는 일 | 이렇게 시키면 됨 |
|---|---|---|
| [harness](skills/harness/SKILL.md) | 스킬 추가, playground, 승격, 삭제 | "이 스킬 추가해줘 <git 링크 / SKILL.md>", "my-skill 빈 sandbox에서 테스트", "my-skill 이 프로젝트에서 테스트", "playground 해제", "my-skill 승격", "my-skill 삭제" |

## lab/ (playground: 전역 아님)

| 스킬 | 하는 일 | 상태 |
|---|---|---|
| [example](lab/example/SKILL.md) | 새 스킬 템플릿 | 템플릿 |
| [tdd](lab/tdd/SKILL.md) | 공개 인터페이스를 검증하는 테스트를 먼저 작성하고 red-green 사이클로 기능 구현 또는 버그 수정 | “$tdd로 실패하는 테스트부터 작성해 이 버그를 고쳐줘” |

## `harness` 스킬이 쓰는 명령

| 명령 | 동작 |
|---|---|
| `node harness.mjs sandbox <name>` | 빈 sandbox에 `lab/<name>`만 링크. 출력된 `claude --setting-sources project`로 실행. 사용자 스킬·플러그인은 빠지고, `~/.claude/CLAUDE.md` 전역 규칙은 로드됨. Claude Code 전용 |
| `node harness.mjs unsandbox <name>` | sandbox 삭제 |
| `node harness.mjs try <name> [project]` | 그 프로젝트에만 링크 (기본: 현재 폴더) |
| `node harness.mjs untry <name> [project]` | 링크만 제거 |
| `node harness.mjs promote <name>` | `lab/` → `skills/`, 전역 링크 |
| `node harness.mjs remove <name>` | `skills/` 또는 `lab/`에서 삭제 + 링크 정리 |
