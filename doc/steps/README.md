# 하네스 만들기: 단계별 지시문

설계: [`doc/pi-herdr-harness-v1.html`](../pi-herdr-harness-v1.html)

한 번에 한 단계만 시킨다. 단계가 끝나면 diff와 확인 결과를 내가 보고 커밋한 뒤 다음 단계로 간다.
설계가 바뀌면 설계 문서부터 고친다.

| 단계 | 파일 | 만드는 것 |
|---|---|---|
| 0 | [00-guardrails.md](00-guardrails.md) | `.gitignore`, 이 레포의 `AGENTS.md` |
| 1 | [01-pi-package.md](01-pi-package.md) | pi 패키지 뼈대 |
| 2 | [02-agents.md](02-agents.md) | 역할 프롬프트 3개, `models.md`, `gates.md` |
| 3 | [03-records.md](03-records.md) | 빈 양식, 비공개 기록 폴더 만드는 방법 |
| 4 | [04-playwright.md](04-playwright.md) | 브라우저 확인 연결 |
| 5 | [05-first-run.md](05-first-run.md) | 실습 앱에서 한 바퀴 |

## 쓰는 법

1. `Hector-Harness` 폴더에서 herdr를 열고 pi(Claude)나 Claude Code를 띄운다.
2. 해당 단계 파일의 "지시문" 블록을 그대로 붙여 넣는다. `<...>` 칸은 채워서 넣는다.
3. 에이전트가 계획을 보고하면 확인해 주고, 끝나면 "확인할 것"을 직접 본다.
4. 내가 커밋한다.

## 모든 단계 공통 규칙 (각 지시문에도 들어 있음)

- 설계에 없는 파일이나 기능을 더하지 않는다. 필요해 보이면 먼저 묻는다.
- 프롬프트 파일은 10줄 안팎, 에이전트가 읽는 파일은 영어로 쓴다.
- 공개 레포다. 실제 프로젝트 이름, 경로, 계정, 개인 정보를 넣지 않는다. 예시는 가상의 것만 쓴다.
- 커밋과 푸시는 내가 한다.
