# Builds a signed release locally: the installer, its updater signature and
# latest.json (the file the in-app updater reads from GitHub Releases).
#
#   npm run release                     # uses %USERPROFILE%\.tauri\vagrantui.key
#   npm run release -- -Notes "What's new"
#
# Upload the three files from src-tauri\target\release\bundle\nsis to a GitHub
# release named v<version>, or push a tag and let .github/workflows/release.yml
# do it for you.
param([string]$Notes = "")

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

if (-not $env:TAURI_SIGNING_PRIVATE_KEY) {
  $key = Join-Path $env:USERPROFILE '.tauri\vagrantui.key'
  if (-not (Test-Path $key)) {
    throw "No signing key at $key. Create one with: npx tauri signer generate -w `"$key`""
  }
  $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $key -Raw).Trim()
}

npm run tauri build
if ($LASTEXITCODE) { exit $LASTEXITCODE }

$version = (Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version
$repo = 'damhau/vagrantui'
$bundle = 'src-tauri/target/release/bundle/nsis'
$setup = "Vagrantui_${version}_x64-setup.exe"
$signature = (Get-Content "$bundle/$setup.sig" -Raw).Trim()

$manifest = [ordered]@{
  version   = $version
  notes     = $Notes
  pub_date  = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  platforms = [ordered]@{
    'windows-x86_64' = [ordered]@{
      signature = $signature
      url       = "https://github.com/$repo/releases/download/v$version/$setup"
    }
  }
} | ConvertTo-Json -Depth 5
# UTF-8 without BOM: the updater's JSON parser rejects a byte-order mark.
[IO.File]::WriteAllText((Join-Path (Get-Location) "$bundle/latest.json"), $manifest, (New-Object Text.UTF8Encoding $false))

Write-Host ""
Write-Host "Release v$version ready in $bundle :" -ForegroundColor Green
Get-ChildItem $bundle -File | Where-Object { $_.Name -like "*$version*" -or $_.Name -eq 'latest.json' } |
  ForEach-Object { Write-Host ("  {0,-40} {1,8:N1} MB" -f $_.Name, ($_.Length / 1MB)) }
Write-Host "Portable exe: src-tauri\target\release\vagrantui.exe"
