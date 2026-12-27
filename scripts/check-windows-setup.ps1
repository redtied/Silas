param([string]$ReleaseDir = 'release')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$setup = (Resolve-Path -LiteralPath (Join-Path $ReleaseDir "Silas-$version-win-x64-setup.exe")).Path
$process = Start-Process -FilePath $setup -ArgumentList '--qa-self-test' -WindowStyle Hidden -PassThru -Wait
$report = Join-Path $env:TEMP "silas-installer-qa-$($process.Id).json"
if (-not (Test-Path -LiteralPath $report -PathType Leaf)) { throw "Missing embedded-installer test report (exit $($process.ExitCode))" }
$result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
if ($process.ExitCode -ne 0 -or -not $result.success -or $result.version -ne $version) { throw "Installer test failed: $($result.error)" }
Write-Output "PASS: fresh installation, update, and removal of the actual payload preserve synthetic profile and unrelated files"
