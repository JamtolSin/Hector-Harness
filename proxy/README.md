# 로컬 Mistral Vibe 프록시

Windows PowerShell에서 저장소 루트 기준으로 실행한다. [OpenCodex](https://github.com/lidge-jun/opencodex)의 Vibe ACP 경로는 이 PC에서 사용자가 직접 시작하는 대화 전용이다. 모델은 Vibe에서 선택한다. 별도 Mistral API 공급자나 자동 폴백은 설정하지 않는다.

## 새 환경에서 최초 설치

Node.js, npm, uv가 필요하다. 기존 설치에서는 이 단계를 건너뛴다.

```powershell
npm.cmd ci --prefix proxy
uv venv --python 3.12 proxy/.venv
uv pip install --python proxy/.venv/Scripts/python.exe mistral-vibe==3.2.7
node proxy/setup.mjs
```

## 로그인과 실행

1. `proxy\.venv\Scripts\vibe.exe`에서 Mistral 계정으로 브라우저 로그인한다. API 키 입력은 선택하지 않는다. Vibe가 정상 응답하면 종료한다. 로그인은 Windows 사용자 계정에 저장된다.
2. `powershell.exe -NoProfile -ExecutionPolicy Bypass -File proxy/ocx.ps1 start`를 실행한다. 이미 실행 중이면 생략한다.
3. 다른 터미널에서 `node proxy/check.mjs`를 실행한다. 모델 목록과 `Chat 200 OK`를 확인한다. Vibe 사용량을 소비한다.
종료하려면 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File proxy/ocx.ps1 stop`을 실행한다.

## 범위와 제한

- 주소는 `http://127.0.0.1:10100/v1`, 모델 ID는 `mistral-vibe-acp/vibe`다. 로컬 요청은 OpenCodex가 토큰 없이도 허용한다. 신뢰할 수 있는 단일 사용자 PC에서만 사용하고 포트를 외부에 전달하지 않는다.
- Vibe의 자체 도구는 Windows 사용자 권한으로 동작한다. Vibe의 자동 승인 설정과 MCP 권한을 확인한다.
- `config.json`은 최초 설치용이다. 실제 설정은 `.local/ocx/config.json`이며 프록시를 정지한 뒤 수정한다. `.local`에는 인증 정보가 포함되므로 공유하지 않는다.

