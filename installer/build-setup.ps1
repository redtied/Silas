param(
  [string]$OutputDir = (Join-Path $PSScriptRoot '..\release'),
  [string]$PayloadDir = ''
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$setupVersion = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
$tauriVersion = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).version
$cargo = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'src-tauri\Cargo.toml') -Raw
if ($setupVersion -ne $version -or $tauriVersion -ne $version -or $cargo -notmatch ('(?m)^version = "' + [regex]::Escape($version) + '"\s*$')) {
  throw 'Setup versions must match the browser package version.'
}
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
$output = (Resolve-Path -LiteralPath $OutputDir).Path
if (-not $PayloadDir) { $PayloadDir = Join-Path $output 'win-unpacked' }
$source = (Resolve-Path -LiteralPath $PayloadDir).Path
if (-not (Test-Path -LiteralPath (Join-Path $source 'Silas.exe') -PathType Leaf)) { throw 'Pack the browser before building the setup.' }
$old = $env:SILAS_PAYLOAD_SRC
try {
  $env:SILAS_PAYLOAD_SRC = $source
  & (Join-Path $PSScriptRoot 'make-payload.ps1')
  Push-Location $PSScriptRoot
  try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Tauri setup build failed ($LASTEXITCODE)" }
  } finally { Pop-Location }
} finally { $env:SILAS_PAYLOAD_SRC = $old }
$built = Join-Path $PSScriptRoot 'src-tauri\target\release\silas-setup.exe'
if (-not (Test-Path -LiteralPath $built -PathType Leaf)) { throw 'Tauri setup executable not found.' }
$dest = Join-Path $output "Silas-$version-win-x64-setup.exe"
Copy-Item -LiteralPath $built -Destination $dest -Force
Get-Item -LiteralPath $dest | Select-Object Name,Length
