# Windows resource embedding: keep the archive out of the Rust compiler/linker.
# Only a newly compiled executable is modified; verification precedes replacement.
param(
    [string]$Executable = (Join-Path $PSScriptRoot 'src-tauri\target\release\silas-setup.exe'),
    [string]$Payload = (Join-Path $PSScriptRoot 'src-tauri\payload.zip')
)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $Executable).Path
$zip = (Resolve-Path -LiteralPath $Payload).Path
if ($exe -eq $zip) { throw 'Payload and executable must be different files.' }
$max = 1GB
$size = (Get-Item -LiteralPath $zip).Length
if ($size -le 0 -or $size -gt $max) { throw 'Invalid payload size.' }

$source = @'
using System;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

public static unsafe class SilasResourceEmbed {
    const int ResourceType = 10;
    const int ResourceId = 1984;
    const ushort Language = 1033;
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr BeginUpdateResourceW(string file, bool deleteExisting);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool UpdateResourceW(IntPtr handle, IntPtr kind, IntPtr name, ushort lang, IntPtr data, uint size);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool EndUpdateResourceW(IntPtr handle, bool discard);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr LoadLibraryExW(string file, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr FindResourceExW(IntPtr module, IntPtr kind, IntPtr name, ushort lang);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern uint SizeofResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr LoadResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr LockResource(IntPtr resource);
    static Exception WinError(string step) {
        return new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), step);
    }
    static string Hash(Stream stream) {
        using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(stream)).Replace("-", "");
    }
    public static string Verify(string executable, long expectedSize) {
        // Map as data/image resources only, never execute a candidate.
        IntPtr module = LoadLibraryExW(executable, IntPtr.Zero, 0x22);
        if (module == IntPtr.Zero) throw WinError("Could not map installer resources");
        try {
            IntPtr resource = FindResourceExW(module, (IntPtr)ResourceType, (IntPtr)ResourceId, Language);
            if (resource == IntPtr.Zero) throw WinError("Missing embedded archive");
            uint size = SizeofResource(module, resource);
            if (size != expectedSize) throw new IOException("Embedded archive size differs");
            IntPtr loaded = LoadResource(module, resource);
            if (loaded == IntPtr.Zero) throw WinError("Could not load archive");
            IntPtr pointer = LockResource(loaded);
            if (pointer == IntPtr.Zero) throw WinError("Could not map archive");
            using (var data = new UnmanagedMemoryStream((byte*)pointer.ToPointer(), size)) return Hash(data);
        } finally { FreeLibrary(module); }
    }
    public static string Embed(string executable, string payload, long size) {
        string expected;
        using (var stream = File.OpenRead(payload)) expected = Hash(stream);
        // File-backed mapping avoids creating an extra managed 180 MiB byte array.
        using (var file = MemoryMappedFile.CreateFromFile(payload, FileMode.Open, null, 0, MemoryMappedFileAccess.Read)) {
            using (var view = file.CreateViewAccessor(0, size, MemoryMappedFileAccess.Read)) {
                byte* pointer = null;
                view.SafeMemoryMappedViewHandle.AcquirePointer(ref pointer);
                IntPtr handle = IntPtr.Zero;
                try {
                    handle = BeginUpdateResourceW(executable, false);
                    if (handle == IntPtr.Zero) throw WinError("Could not open installer resource update");
                    if (!UpdateResourceW(handle, (IntPtr)ResourceType, (IntPtr)ResourceId, Language,
                        (IntPtr)(pointer + view.PointerOffset), checked((uint)size))) throw WinError("Could not embed archive");
                    bool committed = EndUpdateResourceW(handle, false);
                    handle = IntPtr.Zero;
                    if (!committed) throw WinError("Could not finalize resources");
                } finally {
                    if (handle != IntPtr.Zero) EndUpdateResourceW(handle, true);
                    view.SafeMemoryMappedViewHandle.ReleasePointer();
                }
            }
        }
        string actual = Verify(executable, size);
        if (!String.Equals(expected, actual, StringComparison.OrdinalIgnoreCase)) throw new IOException("Embedded payload SHA-256 mismatch");
        return actual;
    }
}
'@
if ($PSVersionTable.PSVersion.Major -ge 6) {
    Add-Type -TypeDefinition $source -Language CSharp -CompilerOptions '/unsafe'
} else {
    $parameters = New-Object System.CodeDom.Compiler.CompilerParameters
    $parameters.CompilerOptions = '/unsafe'
    $parameters.ReferencedAssemblies.Add('System.dll') | Out-Null
    $parameters.ReferencedAssemblies.Add('System.Core.dll') | Out-Null
    Add-Type -TypeDefinition $source -Language CSharp -CompilerParameters $parameters
}
$temp = Join-Path (Split-Path -Parent $exe) ('silas-setup-embed-' + [guid]::NewGuid().ToString() + '.exe')
try {
    [IO.File]::Copy($exe, $temp, $false)
    $hash = [SilasResourceEmbed]::Embed($temp, $zip, $size)
    $stubBackup = $temp + '.unsigned-stub.bak'
    [IO.File]::Replace($temp, $exe, $stubBackup, $true)
    $after = [SilasResourceEmbed]::Verify($exe, $size)
    if ($after -ne $hash) { throw 'Final embedded archive SHA-256 mismatch.' }
    Write-Output "Embedded payload SHA-256: $hash"
    if (Test-Path -LiteralPath $stubBackup -PathType Leaf) { Remove-Item -LiteralPath $stubBackup -Force }
} finally {
    if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp -Force }
}
