# Builds payload.zip for the installer from release\win-unpacked.
# First: npm run build; npx electron-builder --win --dir
# Run from the project root: powershell -File installer\make-payload.ps1
# (ASCII only on purpose: Windows PowerShell 5.1 reads BOM-less files as ANSI and breaks Cyrillic.)
$src = if ($env:SILAS_PAYLOAD_SRC) { $env:SILAS_PAYLOAD_SRC } else { Join-Path $PSScriptRoot '..\release\win-unpacked' }
$dst = Join-Path $PSScriptRoot 'src-tauri\payload.zip'
if (-not (Test-Path (Join-Path $src 'Silas.exe'))) { throw 'release\win-unpacked\Silas.exe not found - build the app first' }
if (Test-Path $dst) { Remove-Item $dst -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory((Resolve-Path $src).Path, $dst, [System.IO.Compression.CompressionLevel]::Optimal, $false)
'{0:N1} MB' -f ((Get-Item $dst).Length / 1MB)
