# 라우팅 비용/재작업 리포트

`skills/coder/route.mjs report`가 `~/.hector-harness/routing.jsonl`을 읽어 kind/base/model별 조언용 요약을 출력한다.
`pick`의 모델 선택은 이 리포트를 쓰지 않는다. 리포트는 전체 기록을 세고, `pick`은 모델마다 30일 안의 마지막 5건만 본다(규칙은 [coder 스킬](../skills/coder/SKILL.md)의 Vibe worker selection 5번). 값을 자동으로 적용하지도 않고, 단가를 추정하지도 않는다.

## 사용법

```bash
node skills/coder/route.mjs report
```

인자를 받지 않는다. `report bogus`처럼 덧붙이면 usage를 stderr에 남기고 exit 1이다.

```json
{"groups":[{"kind":"feature","base":"3","model":"mistral-5-0-flash","samples":2,"firstPass":1,"failures":0,"rework":1,"costSamples":1,"firstPassRate":0.5,"reworkRate":0.5,"failureRate":0,"meanCostUsd":2.5}]}
```

## 비용 기록

`record` 경로에만 붙는 선택 인자다.

```bash
node skills/coder/route.mjs record feature 3 mistral-5-0-flash 0 --cost-usd 1.25
node skills/coder/route.mjs record ab12cd34 1 --cost-usd 1.25
```

- 받는 값: 음수가 아닌 10진수(`0`, `2`, `0.25`). `-1`, `.5`, `1e3`, `Infinity`, `0x10`은 거부된다.
- 모양뿐 아니라 유한한 double이어야 한다. 400자리 `9`처럼 `Number`가 `Infinity`로 바꾸는 값은 거부된다(그대로 쓰면 JSON에 `null`로 남는다).
- 검증은 쓰기 전에 한다. 값이 잘못되면 usage를 stderr에 남기고 exit 1, 원장은 그대로 둔다.
- 플래그를 생략하면 `costUsd` 필드를 쓰지 않는다. 가격을 모르면 null이나 0을 지어내지 않는다.
- `pick`, `known`, `drop`, `run`에는 붙지 않는다.
- Vibe가 보고하는 `cost_usd: 0.0`은 기록하지 않는다. Vibe 3.2.9는 모델 단가를 0으로 두어 `--output-dir`의 `export.json`에 항상 0이 나오고, T3 위임 세션에는 토큰 수만 남는다. 0을 넣으면 평균이 거짓이 된다. 청구서처럼 실제 금액을 아는 경우에만 쓴다.

## 필드

| 필드 | 뜻 |
|---|---|
| `kind`, `base`, `model` | 묶음 기준. `base`는 문자열로 맞춰 묶고 출력한다(`3`과 `"3"`은 한 묶음) |
| `samples` | 그 묶음의 샘플 수. `dropped` 줄은 제외 |
| `firstPass` | `result`가 0인 샘플 수 (수정 없이 통과) |
| `failures` | `result`가 `failed`인 샘플 수 |
| `rework` | `result`가 1 이상인 샘플 수 (수정이 필요했던 실행) |
| `firstPassRate` | `firstPass / samples` |
| `reworkRate` | `rework / samples`. 실패는 들어가지 않으므로 `failureRate`와 같이 본다 |
| `failureRate` | `failures / samples`. `record`와 `run`이 쓴 줄만 있으면 세 비율의 합은 1이다 |
| `costSamples` | `costUsd`가 기록된 샘플 수 |
| `meanCostUsd` | 그 값들의 평균 USD. 기록된 가격이 하나도 없으면 `null` |

묶음 순서는 kind, base, 모델 순서(라우터 초기 순서)다.

## 재작업은 `result`로 센다

`fixes` 필드는 `run`만 남기는 보조 값이고, 리포트는 이를 무시한다. `result`가 그 실행의 결말이기 때문이다.
예를 들어 `result: "0", fixes: 2`인 줄은 재작업이 아니고, `result: "2", fixes: 0`인 줄은 재작업이다.

`dropped`는 샘플이 아니다. 요구 변경, 취소, 인프라 오류로 뺀 실행은 어떤 묶음에도 들어가지 않는다.

## 원장에 남는 위임 정보

`pick`은 이 중 `at`만 쓴다. `at`이 없는 예전 줄은 2026-12-27로 보고, 라우터가 쓰는 형식(`2026-12-27T00:00:00.000Z`)이 아니거나 미래인 날짜의 줄은 선택에서 뺀다. 리포트는 이 값을 쓰지 않는다. 모르는 값은 필드를 뺀다.

| 필드 | 뜻 | 남는 줄 |
|---|---|---|
| `at` | 기록한 시각 (UTC) | 새 줄 전부 |
| `id` | 위임 ID | `record ID`, `drop ID` |
| `startedAt` | 위임(또는 `run`)을 시작한 시각 (UTC). `mode: "wait"` 위임은 시작 시각을 알 수 없어 뺀다 | `record ID`, `drop ID`, `run` |
| `thinking` | 실제로 위임한 thinking. `pick`보다 높을 수 있다 | `record ID`, `drop ID`, `run` |
| `userModel` | 사용자가 모델을 지정했으면 `true` | `record ID`, `drop ID`, `run` |

`record ID`의 `at - startedAt`에는 리뷰와 대기 시간이 들어 있어 작업자의 실행 시간이 아니다. 토큰 수는 T3 위임 응답에 없어서 기록하지 않는다.

## 이전 데이터

위임 정보가 없는 예전 줄도 그대로 읽히고 고치지 않는다.

`costUsd`가 없는 예전 줄은 그대로 읽힌다. 그 줄은 `costSamples`에 들어가지 않을 뿐, 샘플 수와 실패·재작업 계산에는 참여한다.
`pick`과 `record`가 출력하는 `samples`는 선택에 쓴 샘플 수다(모델마다 최대 5건). 리포트의 `samples`와 다를 수 있다.

## 깨진 줄

원장에 JSON 객체가 아닌 줄이 있으면 `pick`, `record`, `drop`, `run`, `report`는 아무것도 쓰지 않고 파일과 줄 번호를 stderr에 남긴 뒤 exit 1이다. 건너뛰면 샘플이 조용히 사라지므로 자동으로 고치지 않는다. 그 줄을 고치거나 지우고 같은 명령을 다시 실행한다. 빈 줄에는 샘플이 없으므로 무시한다.

`run`은 작업자를 시작하기 전과 결과를 쓰기 직전에 검사한다. 작업이 끝난 뒤에 멈췄으면 `run`을 다시 하지 말고, 출력된 `model`과 `result`를 `record KIND BASE MODEL RESULT`로 기록한다.

## 테스트

`test/route-report.test.mjs`는 `HECTOR_ROUTER_DIR`를 임시 디렉터리로 두고 검증한다. 실제 원장은 건드리지 않는다.

```bash
node --test test/route-report.test.mjs test/routing.test.mjs
```
