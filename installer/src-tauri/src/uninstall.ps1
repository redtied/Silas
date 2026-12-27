param([switch]$LibraryOnly)
$ErrorActionPreference = 'Stop'
$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Silas'
$Reparse = [IO.FileAttributes]::ReparsePoint

function Assert-NoReparse([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    while ($full) {
        if (Test-Path -LiteralPath $full) {
            $item = Get-Item -LiteralPath $full -Force
            if ($item.Attributes -band $Reparse) { throw 'Link or junction in installation path' }
        }
        $parent = [IO.Path]::GetDirectoryName($full)
        if (-not $parent -or $parent -eq $full) { break }
        $full = $parent
    }
}
function Assert-Root([string]$Path) {
    $root = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ($root -notmatch '^[A-Za-z]:\\.+') { throw 'Not a dedicated local directory' }
    foreach ($protected in @($env:USERPROFILE,$env:APPDATA,$env:LOCALAPPDATA,$env:WINDIR,$env:ProgramFiles,$env:ProgramData)) {
        if ($protected) {
            $p = [IO.Path]::GetFullPath($protected).TrimEnd('\')
            if ($p -ieq $root -or $p.StartsWith($root + '\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Protected directory' }
        }
    }
    $profile = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'silas')).TrimEnd('\')
    if ($root -ieq $profile -or $root.StartsWith($profile+'\',[StringComparison]::OrdinalIgnoreCase) -or $profile.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Installation directory overlaps Silas data' }
    Assert-NoReparse $root
    return $root
}
function Resolve-Owned([string]$Root,[string]$Relative) {
    if ([string]::IsNullOrWhiteSpace($Relative) -or [IO.Path]::IsPathRooted($Relative) -or $Relative.IndexOf(':') -ge 0) { throw 'Unsafe manifest path' }
    $segments = $Relative -split '[\\/]'
    if ($segments | Where-Object { $_ -in @('','.','..') -or $_.EndsWith('.') -or $_.EndsWith(' ') }) { throw 'Unsafe manifest segment' }
    if ($segments[0] -in @('SilasData','silas-portable.txt','Partitions','profile-data','settings.json','secrets.bin')) { throw 'Profile data cannot be removed by this script' }
    $path = [IO.Path]::GetFullPath((Join-Path $Root $Relative))
    if (-not $path.StartsWith($Root+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Manifest path outside installation' }
    Assert-NoReparse $path
    if ((Test-Path -LiteralPath $path) -and -not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Owned file was replaced by a directory' }
    return $path
}
function Remove-OwnedFiles([string]$Root,[string[]]$Files) {
    $root = Assert-Root $Root
    $targets = [System.Collections.Generic.List[string]]::new()
    $parents = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $unique = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($rel in $Files) {
        $path = Resolve-Owned $root $rel
        if (-not $unique.Add($path)) { throw 'Duplicate owned file' }
        $targets.Add($path)
        $parent = [IO.Path]::GetDirectoryName($path)
        while ($parent -and $parent.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)) {
            [void]$parents.Add($parent)
            $parent=[IO.Path]::GetDirectoryName($parent)
        }
    }
    # Full validation completed before the first deletion. Never recurse into an owned path.
    foreach ($path in $targets) {
        [void](Resolve-Owned $root $path.Substring($root.Length+1))
        if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force -ErrorAction Stop }
    }
    foreach ($dir in ($parents | Sort-Object Length -Descending)) {
        Assert-NoReparse $dir
        if ((Test-Path -LiteralPath $dir -PathType Container) -and -not (Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1)) {
            [IO.Directory]::Delete($dir,$false)
        }
    }
}
function Remove-MatchingShortcut([string]$Root,[string]$Kind) {
    try {
        $folder = [Environment]::GetFolderPath($Kind)
        if (-not $folder) { return }
        $link = Join-Path $folder 'Silas.lnk'
        if (Test-Path -LiteralPath $link -PathType Leaf) {
            $s=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
            if ($s.TargetPath -and [IO.Path]::GetFullPath($s.TargetPath) -ieq (Join-Path $Root 'Silas.exe')) {
                Remove-Item -LiteralPath $link -Force
            }
        }
    } catch { Write-Warning 'A shortcut could not be removed.' }
}
if ($LibraryOnly) { return }

try {
    $root = Assert-Root $PSScriptRoot
    $key = Get-ItemProperty -LiteralPath $UninstallKey
    if ($key.DisplayName -ne 'Silas' -or [IO.Path]::GetFullPath($key.InstallLocation).TrimEnd('\') -ine $root) { throw 'Silas installation does not match the registry' }
    $manifestPath = Resolve-Owned $root '.silas-install.json'
    if ((Get-Item -LiteralPath $manifestPath).Length -gt 2MB) { throw 'Invalid manifest size' }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.schema -ne 1 -or $manifest.files.Count -lt 2 -or $manifest.files.Count -gt 20000 -or 'Silas.exe' -notin $manifest.files -or
        -not ($manifest.files | Where-Object { ($_ -replace '/','\') -ieq 'resources\app.asar' })) { throw 'Invalid installation manifest' }
    Remove-OwnedFiles $root ([string[]]$manifest.files)
    Remove-MatchingShortcut $root 'Desktop'
    Remove-MatchingShortcut $root 'Programs'
    $browser = 'HKCU:\Software\Clients\StartMenuInternet\Silas'
    $commandKey = Join-Path $browser 'shell\open\command'
    if (Test-Path -LiteralPath $commandKey) {
        $cmd = (Get-Item -LiteralPath $commandKey).GetValue('')
        $exe = Join-Path $root 'Silas.exe'
        if ($cmd -and $cmd.StartsWith(('"'+$exe+'"'),[StringComparison]::OrdinalIgnoreCase)) {
            foreach ($rk in @($browser,'HKCU:\Software\Classes\SilasURL','HKCU:\Software\Classes\SilasHTML')) {
                if (Test-Path -LiteralPath $rk) { Remove-Item -LiteralPath $rk -Recurse -Force -ErrorAction SilentlyContinue }
            }
            Remove-ItemProperty -LiteralPath 'HKCU:\Software\RegisteredApplications' -Name 'Silas' -ErrorAction SilentlyContinue
        }
    }
    # Program data is explicitly never touched by the Windows Settings uninstaller.
    Remove-OwnedFiles $root @('Uninstall Silas.cmd','Uninstall Silas.ps1','.silas-install.json')
    Remove-Item -LiteralPath $UninstallKey -Recurse -Force
    if ((Test-Path -LiteralPath $root -PathType Container) -and -not (Get-ChildItem -LiteralPath $root -Force | Select-Object -First 1)) {
        [IO.Directory]::Delete($root,$false)
    }
} catch {
    Write-Error ("Silas uninstall could not finish: " + $_.Exception.Message)
    exit 1
}
