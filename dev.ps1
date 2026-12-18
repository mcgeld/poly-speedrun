<#
.SYNOPSIS
  Local development: starts the backend (auto-reload) in a second window and the Vite
  dev server here, then opens the page in your browser. Ctrl+C stops Vite; close the
  other window to stop the backend.
#>
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$port = '8043'
if (Test-Path .env) {
    $m = Select-String -Path .env -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($m) { $port = $m.Matches[0].Groups[1].Value }
}

$uvicorn = Join-Path $PSScriptRoot '.venv\Scripts\uvicorn.exe'
if (-not (Test-Path $uvicorn)) { throw 'No .venv: run  py -3 -m venv .venv; .venv\Scripts\pip install -r requirements.txt' }
if (-not (Test-Path 'frontend\node_modules')) {
    Push-Location frontend; try { npm.cmd install } finally { Pop-Location }
}

Start-Process powershell -WorkingDirectory $PSScriptRoot -ArgumentList @(
    '-NoExit', '-Command',
    "`$Host.UI.RawUI.WindowTitle = 'polyspeedrun backend :$port'; & '$uvicorn' app.main:app --reload --port $port"
)

Set-Location frontend
npm.cmd run dev -- --open
