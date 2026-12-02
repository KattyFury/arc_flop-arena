# FLOP Arena installer for Windows (PowerShell). Needs Docker Desktop. Run:  irm https://arena.0xhieu.xyz/install.ps1 | iex
# It only writes inside one folder (default %USERPROFILE%\flop-arena): a compose file and a .env with a random secret.
$ErrorActionPreference = 'Stop'

$Hub = if ($env:FLOP_ARENA_HUB) { $env:FLOP_ARENA_HUB } else { 'https://arena.0xhieu.xyz' }
$Dir = if ($env:FLOP_ARENA_DIR) { $env:FLOP_ARENA_DIR } else { Join-Path $HOME 'flop-arena' }
$Port = if ($env:FLOP_ARENA_PORT) { $env:FLOP_ARENA_PORT } else { '8787' }

function Stop-Here($msg) { Write-Host $msg -ForegroundColor Yellow; return }

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Stop-Here "Docker is not installed. Install Docker Desktop first (guide: $Hub/install), then run this again."; return }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Stop-Here 'Docker is installed but not running. Open Docker Desktop, wait until it says it is running, then run this again.'; return }
docker compose version *> $null
if ($LASTEXITCODE -ne 0) { Stop-Here "This needs Docker Compose v2 (the 'docker compose' command). Update Docker Desktop and run this again."; return }

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Set-Location $Dir
Write-Host "Installing FLOP Arena in $Dir"

Invoke-WebRequest -UseBasicParsing "$Hub/docker-compose.install.yml" -OutFile 'docker-compose.yml'
if (Test-Path 'app') { Remove-Item -Recurse -Force 'app' }
New-Item -ItemType Directory -Force -Path 'app' | Out-Null
Invoke-WebRequest -UseBasicParsing "$Hub/app.tgz" -OutFile 'app.tgz'
tar -xzf 'app.tgz' -C 'app'
if ($LASTEXITCODE -ne 0) { Stop-Here "Could not unpack the app. Check your internet connection and try again."; return }
Remove-Item 'app.tgz'

if (-not (Test-Path '.env')) {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $secret = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
  Set-Content -Path '.env' -Value @("APP_SECRET=$secret", "ARENA_PORT=$Port") -Encoding ascii
  Write-Host 'Made a private secret in .env. Keep that file: it opens your wallet. Never share it.'
}

Write-Host 'Setting up the app (a few minutes the first time)...'
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Stop-Here 'The setup failed. Check your internet connection and try again.'; return }

Write-Host 'Waiting for it to start...'
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  try { Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$Port/api/health" | Out-Null; $ok = $true; break } catch { Start-Sleep -Seconds 2 }
}
if (-not $ok) { Stop-Here "It did not start in time. Run 'docker compose logs' in $Dir to see why."; return }

Write-Host ''
Write-Host "Your Arena is running: http://localhost:$Port" -ForegroundColor Green
Write-Host 'Update later: run the same install command again. Your agents and wallet are kept.'
Start-Process "http://localhost:$Port"
