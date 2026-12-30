# 스킬 목록

이 하네스가 관리하는 스킬. 스킬을 추가·승격·삭제하면 이 파일도 고친다 (`harness` 스킬이 자동으로 한다).

## skills/ (전역: 켠 것만 모든 에이전트에 링크됨)

단계: 구상 → 구현 → 리뷰 → 테스트&검증 → 회고. 훅: 구현에 `hooks/format.mjs`(작성한 파일 포맷)와 `hooks/routing.mjs`(Vibe 모델 선택과 위임 기록 확인), 이 레포의 테스트&검증에 `.githooks/pre-commit`(`node --test`), 회고에 `hooks/usage.mjs`(스킬 사용일 기록).

| 스킬 | 단계 | 하는 일 | 이렇게 시키면 됨 |
|---|---|---|---|
| [harness](skills/harness/SKILL.md) | 단계 밖 | 스킬 추가, playground, 승격, 삭제 | "이 스킬 추가해줘 <git 링크 / SKILL.md>", "my-skill 빈 sandbox에서 테스트", "my-skill 이 프로젝트에서 테스트", "playground 해제", "my-skill 승격", "my-skill 삭제" |
| [find-skills](skills/find-skills/SKILL.md) | 단계 밖 | 필요한 에이전트 스킬 검색·품질 확인·설치 안내 (Skills CLI) | "React 성능 개선에 쓸 스킬 찾아줘" |
| [into](skills/into/SKILL.md) | 단계 밖 | PR·저장소·논문·영상·글 등 자료 종류에 맞는 설명 뼈대를 골라 정리 (퀴즈·쇼츠·롱폼 대본도) | "이 PR 자세히 설명해줘", "이 논문 정리해줘" |
| [grill-me](skills/grill-me/SKILL.md) | 구상 | 질문으로 계획·설계를 구체화 (`grilling` 스킬 필요) | "$grill-me로 이 설계를 검토해줘" |
| [grill-with-docs](skills/grill-with-docs/SKILL.md) | 구상 | 질문으로 설계를 구체화하며 ADR·용어집 작성 (`grilling`, `domain-modeling` 스킬 필요) | "$grill-with-docs로 설계를 검토하고 문서화해줘" |
| [grilling](skills/grilling/SKILL.md) | 구상 | 계획을 결정 트리로 나눠 라운드마다 질문하고 추천 답을 제시 (`grill-me`, `grill-with-docs`가 호출) | "이 계획을 grilling해줘" |
| [domain-modeling](skills/domain-modeling/SKILL.md) | 구상 | 용어를 다듬어 `GLOSSARY.md`에 바로 기록하고, 필요할 때만 ADR 작성 (`grill-with-docs`가 호출) | "이 용어들을 GLOSSARY.md에 정리해줘" |
| [code-review](skills/code-review/SKILL.md) | 리뷰 | 기준 커밋 이후 변경을 Standards(레포 코딩 규칙)·Spec(이슈·스펙) 두 축으로 하위 에이전트가 따로 리뷰 (`tdd`가 참고). Claude Code 내장 `/code-review`와 이름이 같다 | "main 이후 변경을 code-review해줘" |
| [openui-bench](skills/openui-bench/SKILL.md) | 구현 | 문의 폼·결과 표·상태 카드 요청이면 OpenUI를 말하지 않아도 자동 실행. OpenUI Lang으로 만들고 jsdom으로 동작 검증 (기존 UI 코드가 있는 프로젝트는 제외) | "문의 폼 만들어줘" |
| [codebase-design](skills/codebase-design/SKILL.md) | 구상 | deep module 설계 용어(module, interface, seam, adapter)와 원칙, 인터페이스 대안 비교 (`tdd`가 참고) | "이 모듈의 인터페이스를 더 깊게 설계해줘" |
| [tdd](skills/tdd/SKILL.md) | 구현 · 테스트&검증 | 공개 인터페이스를 검증하는 테스트를 먼저 작성하고 red-green 사이클로 기능 구현 또는 버그 수정 (인터페이스 설계는 `codebase-design` 참고) | "$tdd로 실패하는 테스트부터 작성해 이 버그를 고쳐줘" |
| [coder](skills/coder/SKILL.md) | 구현 | 코드 구현을 난이도에 맞는 Vibe 모델(Mistral·DeepSeek·GLM)에 위임. Vibe 한도가 차면 여유가 많은 Codex나 Claude에 위임. 작업 계약(`TASK.md`)을 작업 브랜치에서 증거 붙은 PR까지 진행. 혼자면 작업 1개 = PR 1개, 오케스트레이터 아래면 서브에이전트는 브랜치만 올리고 오케스트레이터가 묶음당 PR 1개. 머지는 사용자 | "coder로 docs/tasks/<id>.md 해줘", "coder 오케스트레이터로 A10~A12 묶음 진행해줘" |
| [ponytail](skills/ponytail/SKILL.md) | 구현 | 필요 없는 것은 만들지 않고 가장 작은 완전한 변경으로 구현. 답 끝에 빠뜨린 것과 위험을 한두 줄로 적음. 레벨 lite/full/ultra | "ponytail로 이거 구현해줘", "/ponytail ultra" |
| [sap](skills/sap/SKILL.md) | 구현 | SAP 작업(CAP·UI5/Fiori·BTP·AI Core·Clean Core)에서만 켜져 [skills.cloud.sap](https://skills.cloud.sap/)의 맞는 스킬 1~2개를 임시 폴더에 받아 읽음. 설치하지 않음. 허용 저장소와 고정 커밋은 스킬 안에 있음 | "CAP 서비스에 엔티티 추가해줘", "UI5 앱 접근성 점검해줘" |
| [retro](skills/retro/SKILL.md) | 회고 | 세션의 실수는 먼저 테스트·린트·검사로 막고, 검사가 불가능할 때만 검토일이 있는 Learned rules 한 줄을 제안. 30일 미사용 스킬과 30일 지난 Learned rules를 정리 후보로 제시. 승인한 것만 반영 (`harness` 스킬로 HARNESS를 찾고 삭제) | "회고하자", "retro 해줘" |

## lab/ (전역 아님: 시험 중이거나 프로젝트 전용)

`프로젝트 전용`은 시험이 끝났지만 일부 프로젝트에서만 쓰는 스킬이다. 필요한 프로젝트에 `node harness.mjs try <name> <project>`로 링크한다 ("obsidian 스킬들 이 vault에 링크해줘"라고 시키면 `harness` 스킬이 반복 실행한다).

| 스킬 | 하는 일 | 상태 |
|---|---|---|
| [example](lab/example/SKILL.md) | 새 스킬 템플릿 | 템플릿 |
| [defuddle](lab/defuddle/SKILL.md) | 웹 페이지에서 본문 Markdown 추출 (Defuddle CLI) | 프로젝트 전용 |
| [json-canvas](lab/json-canvas/SKILL.md) | Obsidian Canvas의 노드·연결·그룹 생성 및 편집 | 프로젝트 전용 |
| [knap](lab/knap/SKILL.md) | 템플릿과 JSON·CSV 데이터로 Markdown 생성 (Knap CLI) | 프로젝트 전용 |
| [obsidian-bases](lab/obsidian-bases/SKILL.md) | Bases의 뷰·필터·수식·요약 작성 | 프로젝트 전용 |
| [obsidian-cli](lab/obsidian-cli/SKILL.md) | 실행 중인 Obsidian의 노트·작업 관리와 플러그인 디버깅 | 프로젝트 전용 |
| [obsidian-headless](lab/obsidian-headless/SKILL.md) | 데스크톱 앱 없이 CLI로 Sync·Publish 관리 | 프로젝트 전용 |
| [obsidian-markdown](lab/obsidian-markdown/SKILL.md) | 위키링크·임베드·콜아웃·속성을 포함한 노트 작성 | 프로젝트 전용 |
| [ladder](lab/ladder/SKILL.md) | 작업 계약(TASK.md)을 에이전트 CLI로 새 worktree에서 실행하고 verify로 판정. 실패 시 승격 사다리 (TDD로 개발 중) | 시험 중 |

## 출처

외부 스킬은 각 폴더에 원본 MIT LICENSE를 보존한다. 업스트림을 갱신할 때는 `harness` 스킬로 다시 추가하고 아래 SHA를 고친다.

- `into` (jha0313): [jha0313/skills_repo@7047d5e](https://github.com/jha0313/skills_repo/tree/7047d5e693b910b53489a55fb1dd361d21098c01/into). 원본 그대로 (README 제외), 스크립트 없음.
- `find-skills` (Vercel): [vercel-labs/skills@1c51a11](https://github.com/vercel-labs/skills/tree/1c51a11654c2a8eded1b2ab21f48c76d18795ab2/skills/find-skills). 원본 그대로, 필요 CLI: Node.js/npm (`npx skills`).
- `defuddle`, `json-canvas`, `knap`, `obsidian-bases`, `obsidian-cli`, `obsidian-headless`, `obsidian-markdown` (Steph Ango): [obsidianmd/obsidian-skills@9c9560a](https://github.com/obsidianmd/obsidian-skills/tree/9c9560a870fd490b0e1a847f2c8401a50e2d931d/plugins/obsidian/skills)
- `ponytail` (DietrichGebert): [dietrichgebert/ponytail@ebd8654](https://github.com/dietrichgebert/ponytail/tree/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/skills/ponytail). 핵심 스킬만 가져왔다 (`ponytail-audit` 등 부가 스킬과 훅은 제외).
- `grilling`, `domain-modeling`, `grill-me`, `grill-with-docs`, `tdd`, `codebase-design`, `code-review` (Matt Pocock): [mattpocock/skills@9169c92](https://github.com/mattpocock/skills/tree/9169c92c5e536f285f006f878095963b4afc675e/skills)
- 수정본: 업스트림을 갱신하면 이 수정을 다시 적용한다.
  - `grill-me`, `grill-with-docs`, `tdd`: 다른 스킬을 부르는 문장을 에이전트 중립으로 바꿨다 (Skill 도구가 없는 에이전트는 `../<skill>/SKILL.md`를 읽는다).
  - `code-review`: 하네스에 없는 `/setup-matt-pocock-skills` 안내를 빼고, 이슈 트래커가 없으면 `docs/agents/issue-tracker.md`를 찾거나 2단계로 스펙을 찾게 했다.

## `harness` 스킬이 쓰는 명령

| 명령 | 동작 |
|---|---|
| `node harness.mjs setup` | 터미널에서 항목을 다시 고르기 |
| `node harness.mjs list` | 항목별 설명과 현재 on/off |
| `node harness.mjs on <name>` / `off <name>` | 이 컴퓨터에서만 켜고 끄기. 레포의 파일은 그대로 |
| `node harness.mjs sandbox <name>` | 빈 sandbox에 `lab/<name>`만 링크. 출력된 `claude --setting-sources project`로 실행. 사용자 스킬·플러그인은 빠지고, `~/.claude/CLAUDE.md` 전역 규칙은 로드됨. Claude Code 전용 |
| `node harness.mjs unsandbox <name>` | sandbox 삭제 |
| `node harness.mjs try <name> [project]` | 그 프로젝트에만 링크 (기본: 현재 폴더) |
| `node harness.mjs untry <name> [project]` | 링크만 제거 |
| `node harness.mjs promote <name>` | `lab/` → `skills/`, 전역 링크 |
| `node harness.mjs unused` | 30일 동안 안 쓴 스킬 목록 (`skills/`, `lab/`) |
| `node harness.mjs remove <name>` | `skills/` 또는 `lab/`에서 삭제 + 링크 정리 |
