$ErrorActionPreference = 'Stop'
$env:OPENCODEX_HOME = "$PSScriptRoot\.local\ocx"
$env:CODEX_HOME = "$PSScriptRoot\.local\codex"
$env:OPENCODEX_VIBE_ACP_BIN = "$PSScriptRoot\.venv\Scripts\vibe-acp.exe"
$env:OCX_TELEMETRY = '0'
Remove-Item Env:MISTRAL_API_KEY -ErrorAction SilentlyContinue
& "$PSScriptRoot\node_modules\bun\bin\bun.exe" "$PSScriptRoot\node_modules\@bitkyc08\opencodex\src\cli\index.ts" @args
exit $LASTEXITCODE

