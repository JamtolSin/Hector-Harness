# 0단계: 안전장치 먼저

공개 레포라서, 기록이 생기기 전에 막는 장치부터 만든다.

## 지시문

```text
doc/pi-herdr-harness-v1.html이 설계야. 이번에는 0단계만 해.

목표
1. .gitignore: 작업 기록과 테스트 출력이 이 레포에 올라가지 않게 막는다.
   대상: tasks/ · runs/ · retro/ · decisions.md · metrics.md · harness-data/ ·
         test-results/ · playwright-report/ · *.trace.zip · .env* · node_modules/
2. AGENTS.md: 이 레포에서 일하는 에이전트가 지킬 규칙. 영어, 15줄 이내.
   담을 것:
   - This repo is public. Use fictional examples only. No real project names, paths, accounts or personal data.
   - Work records go to ~/harness-data/<project>/, never to this repo.
   - Prompt files stay around 10 lines. Agent-facing files are in English.
   - Do not add files or features that the design does not have. Ask first.
   - Do not commit or push. The owner does.

먼저 할 일: 만들 두 파일의 내용을 보여 주고 내 확인을 받아.

끝 기준: 위 대상 이름으로 임시 파일·폴더를 만들었을 때 git status에 하나도 안 잡힌다.
         확인이 끝나면 임시 파일은 지운다.

하지 말 것
- 설계에 없는 파일 추가
- 커밋·푸시
```

## 확인할 것

- [ ] `git status`에 `.gitignore`, `AGENTS.md`, `doc/`만 보인다
- [ ] 임시로 만든 `tasks/`, `runs/`, `decisions.md` 같은 것이 남아 있지 않다
- [ ] AGENTS.md에 공개 레포 규칙과 기록 위치가 들어 있다

## 커밋

`.gitignore` · `AGENTS.md` · `doc/` 를 함께 커밋한다.
