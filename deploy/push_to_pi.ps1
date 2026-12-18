<#
.SYNOPSIS
  Deploy Poly Speedrun to the Pi: build the frontend, bundle it with the backend, upload, install.
  The first run also sets the Pi up (venv, .env, systemd, nginx, Cloudflare tunnel).
  Later runs only change what differs. Safe to re-run.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\push_to_pi.ps1
  powershell -ExecutionPolicy Bypass -File deploy\push_to_pi.ps1 -PiHost malcolm@192.168.1.155   # home network, without Cloudflare

  Connects to "pi" in ~/.ssh/config: SSH through Cloudflare (ssh.mcgeld.com), from any network.
  Cloudflare may open a browser sign-in first.

  Needs: npm, OpenSSH (ssh/scp) and tar (built into Windows 10+).
#>
param(
    [string]$PiHost = $(if ($env:PI_HOST) { $env:PI_HOST } else { 'pi' }),
    [string]$AppDir = '/var/www/websites/polyspeedrun'
)

$ErrorActionPreference = 'Stop'
$RemoteBundle = '/tmp/polyspeedrun-bundle.tar.gz'
$RemoteStage = '/tmp/polyspeedrun-stage'

function Say([string]$msg) { Write-Host "==> $msg" -ForegroundColor Yellow }
function Invoke-Native([string]$exe, [string[]]$argv) {
    & $exe @argv
    if ($LASTEXITCODE -ne 0) { throw "$exe exited with code $LASTEXITCODE" }
}

# Windows' bundled bsdtar handles C:\ paths; Git's GNU tar would read "C:" as a remote host.
$Tar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path $Tar)) { $Tar = 'tar' }

$Stage = Join-Path ([IO.Path]::GetTempPath()) ('polyspeedrun-' + [Guid]::NewGuid().ToString('N'))
$Bundle = "$Stage.tar.gz"

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    Say '1/4 Building frontend'
    Push-Location frontend
    try {
        if (-not (Test-Path node_modules)) { Invoke-Native 'npm.cmd' @('install', '--no-fund', '--no-audit') }
        Invoke-Native 'npm.cmd' @('run', 'build')
    } finally { Pop-Location }

    Say '2/4 Bundling'
    New-Item -ItemType Directory -Force -Path "$Stage\frontend" | Out-Null
    foreach ($item in 'app', 'deploy') { Copy-Item -Recurse -Path $item -Destination "$Stage\$item" }
    Get-ChildItem -Path "$Stage\app" -Recurse -Directory -Filter '__pycache__' | Remove-Item -Recurse -Force
    Copy-Item requirements.txt -Destination $Stage
    Copy-Item -Recurse -Path 'frontend\dist' -Destination "$Stage\frontend\dist"
    Invoke-Native $Tar @('-czf', $Bundle, '-C', $Stage, '.')
    Write-Host ("    bundle: {0} KB" -f [math]::Round((Get-Item $Bundle).Length / 1KB))

    Say "3/4 Uploading to $PiHost"
    Invoke-Native 'scp' @('-q', $Bundle, "${PiHost}:$RemoteBundle")
    Invoke-Native 'ssh' @($PiHost, "rm -rf '$RemoteStage' && mkdir -p '$RemoteStage' && tar -xzf '$RemoteBundle' -C '$RemoteStage' && rm -f '$RemoteBundle'")

    Say '4/4 Installing on the Pi (you may be asked for your sudo password)'
    Invoke-Native 'ssh' @('-t', $PiHost, "bash '$RemoteStage/deploy/remote_install.sh' '$RemoteStage' '$AppDir'")
}
finally {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Stage, $Bundle
    Pop-Location
}

Write-Host ""
Write-Host "Deployed: https://polyspeedrun.com/" -ForegroundColor Green
