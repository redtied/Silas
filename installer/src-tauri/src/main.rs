#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod safe_install;
use safe_install::{MANIFEST, UNINSTALL_CMD, UNINSTALL_PS};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};


#[cfg(any(test, debug_assertions))]
fn embedded_payload() -> Result<&'static [u8], String> {
    Ok(include_bytes!("../payload.zip"))
}

// Release builds carry the ZIP as a standard PE RCDATA resource. Keeping the
// archive out of rustc/LTO avoids compiling hundreds of megabytes as constants.
// The Win32 module remains mapped throughout the process; the slice is read-only.
#[cfg(not(any(test, debug_assertions)))]
fn embedded_payload() -> Result<&'static [u8], String> {
    use std::{ffi::c_void, slice};
    type Handle = *mut c_void;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(name: *const u16) -> Handle;
        fn FindResourceExW(module: Handle, kind: *const u16, name: *const u16, language: u16) -> Handle;
        fn SizeofResource(module: Handle, resource: Handle) -> u32;
        fn LoadResource(module: Handle, resource: Handle) -> Handle;
        fn LockResource(resource: Handle) -> *const c_void;
    }
    const RT_RCDATA: usize = 10;
    const RESOURCE_ID: usize = 1984;
    const LANGUAGE: u16 = 1033;
    // SAFETY: integer resource IDs are Win32 MAKEINTRESOURCE pointers, not
    // dereferenced. The returned bytes belong to the loaded current executable;
    // its resource image remains valid until process shutdown.
    unsafe {
        let module = GetModuleHandleW(std::ptr::null());
        if module.is_null() { return Err("Installer executable unavailable".into()); }
        let resource = FindResourceExW(module, RT_RCDATA as *const u16, RESOURCE_ID as *const u16, LANGUAGE);
        if resource.is_null() { return Err("Installation archive resource is missing".into()); }
        let size = SizeofResource(module, resource) as usize;
        if size == 0 || size > safe_install::MAX_COMPRESSED_PAYLOAD {
            return Err("Invalid installation archive size".into());
        }
        let handle = LoadResource(module, resource);
        if handle.is_null() { return Err("Installation archive resource unavailable".into()); }
        let data = LockResource(handle);
        if data.is_null() { return Err("Installation archive resource could not be mapped".into()); }
        Ok(slice::from_raw_parts(data.cast::<u8>(), size))
    }
}

const UNINSTALL_SCRIPT: &str = include_str!("uninstall.ps1");
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Silas";
const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Deserialize)]
struct InstallOptions {
    dir: String,
    desktop: bool,
    startmenu: bool,
}

#[derive(Clone, Serialize)]
struct Progress {
    done: usize,
    total: usize,
    file: String,
}

#[derive(Serialize, Deserialize)]
struct InstallManifest {
    schema: u32,
    version: String,
    files: Vec<PathBuf>,
    desktop: bool,
    startmenu: bool,
}

fn io_error(e: std::io::Error) -> String { e.to_string() }

#[tauri::command]
fn default_dir() -> String {
    std::env::var_os("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join("Programs").join("Silas").to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[tauri::command]
fn payload_size() -> u64 {
    let size = || -> Result<u64, String> {
        let mut archive = payload_archive()?;
        let mut total = 0;
        for i in 0..archive.len() { total = safe_install::checked_archive_total(total, archive.by_index(i).map_err(|e| e.to_string())?.size())?; }
        Ok(total)
    };
    size().unwrap_or(0)
}

fn known_folder(kind: &str) -> Option<PathBuf> {
    let code = match kind {
        "Desktop" => "[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); [Environment]::GetFolderPath('Desktop')",
        "Programs" => "[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); [Environment]::GetFolderPath('Programs')",
        _ => return None,
    };
    let output = Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", code])
        .creation_flags(CREATE_NO_WINDOW).output().ok()?;
    if !output.status.success() { return None; }
    let path = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if path.is_empty() { None } else { Some(PathBuf::from(path)) }
}

fn create_shortcut(target: &Path, shortcut: &Path) -> Result<(), String> {
    if shortcut.exists() { return Ok(()); } // Never replace a shortcut that the user already has.
    let mut link = mslnk::ShellLink::new(target).map_err(|e| e.to_string())?;
    link.set_working_dir(target.parent().map(|p| p.to_string_lossy().into_owned()));
    link.set_icon_location(Some(target.to_string_lossy().into_owned()));
    link.create_lnk(shortcut).map_err(|e| e.to_string())
}

fn remove_shortcut_if_match(target: &Path, shortcut: &Path) {
    // Pass paths via environment, not by inserting user paths into shell source.
    let script = "if (Test-Path -LiteralPath $env:SILAS_LINK -PathType Leaf) { $s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:SILAS_LINK); if ($s.TargetPath -and [IO.Path]::GetFullPath($s.TargetPath) -ieq [IO.Path]::GetFullPath($env:SILAS_TARGET)) { Remove-Item -LiteralPath $env:SILAS_LINK -Force } }";
    let _ = Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("SILAS_LINK", shortcut).env("SILAS_TARGET", target)
        .creation_flags(CREATE_NO_WINDOW).output();
}

fn registered_dir() -> Option<PathBuf> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(UNINSTALL_KEY).ok()?;
    let name: String = key.get_value("DisplayName").ok()?;
    if name != "Silas" { return None; }
    let text: String = key.get_value("InstallLocation").ok()?;
    let dir = PathBuf::from(text);
    safe_install::check_root(&dir).ok()?;
    Some(dir)
}

fn read_manifest(dir: &Path) -> Result<Option<InstallManifest>, String> {
    let path = safe_install::checked_file(dir, Path::new(MANIFEST))?;
    if !path.exists() { return Ok(None); }
    let bytes = safe_install::read_bounded_regular(&path, safe_install::MAX_MANIFEST)?;
    let manifest: InstallManifest = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if manifest.schema != 1 || manifest.files.is_empty() || manifest.files.len() > 20_000 {
        return Err("Invalid installation manifest".into());
    }
    safe_install::validate_files(&manifest.files)?;
    if !manifest.files.iter().any(|p| p == Path::new("Silas.exe")) ||
        !manifest.files.iter().any(|p| p == Path::new("resources").join("app.asar").as_path()) {
        return Err("Installation manifest lacks required program files".into());
    }
    Ok(Some(manifest))
}

fn zip_file_path<R: std::io::Read>(file: &zip::read::ZipFile<'_, R>) -> Result<PathBuf, String> {
    let path = file.enclosed_name().ok_or_else(|| "Unsafe archive path".to_owned())?;
    if file.unix_mode().is_some_and(|mode| !matches!(mode & 0o170000, 0 | 0o040000 | 0o100000)) {
        return Err("Links and special files are not accepted in an installation archive".into());
    }
    if file.is_dir() && file.size() != 0 { return Err("Invalid directory entry".into()); }
    safe_install::relative_path(&path)
}

fn payload_archive() -> Result<zip::ZipArchive<Cursor<&'static [u8]>>, String> {
    let payload = embedded_payload()?;
    if payload.len() > safe_install::MAX_COMPRESSED_PAYLOAD { return Err("Installation archive is too large".into()); }
    let archive = zip::ZipArchive::new(Cursor::new(payload)).map_err(|e| e.to_string())?;
    if archive.len() > safe_install::MAX_ARCHIVE_ENTRIES { return Err("Too many installation archive entries".into()); }
    Ok(archive)
}

fn list_payload() -> Result<Vec<PathBuf>, String> {
    let mut archive = payload_archive()?;
    let mut total = 0;
    let mut paths = Vec::new();
    for index in 0..archive.len() {
        let file = archive.by_index(index).map_err(|e| e.to_string())?;
        let rel = zip_file_path(&file)?;
        total = safe_install::checked_archive_total(total, file.size())?;
        if !file.is_dir() {
            if [MANIFEST, UNINSTALL_PS, UNINSTALL_CMD].iter().any(|name| rel == Path::new(name)) {
                return Err("Archive contains reserved installation metadata".into());
            }
            paths.push(rel);
        }
    }
    safe_install::validate_files(&paths)?;
    if !paths.iter().any(|p| p == Path::new("Silas.exe")) ||
        !paths.iter().any(|p| p == Path::new("resources").join("app.asar").as_path()) {
        return Err("Missing required browser files".into());
    }
    Ok(paths)
}

fn unpack_stage(stage: &Path, progress: impl Fn(Progress)) -> Result<Vec<PathBuf>, String> {
    let files = list_payload()?;
    let mut archive = payload_archive()?;
    let total = archive.len();
    for index in 0..total {
        let mut file = archive.by_index(index).map_err(|e| e.to_string())?;
        let rel = zip_file_path(&file)?;
        let dest = safe_install::checked_file(stage, &rel)?;
        if file.is_dir() { fs::create_dir_all(&dest).map_err(io_error)?; }
        else {
            fs::create_dir_all(dest.parent().ok_or("Missing parent")?).map_err(io_error)?;
            let mut out = fs::OpenOptions::new().create_new(true).write(true).open(&dest).map_err(io_error)?;
            let expected = file.size();
            safe_install::copy_entry_bounded(&mut file, &mut out, expected)?;
        }
        if index % 12 == 0 || index + 1 == total {
            progress(Progress { done: index + 1, total, file: rel.to_string_lossy().into_owned() });
        }
    }
    Ok(files)
}

fn register_install(dir: &Path, exe: &Path) -> Result<(), String> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(UNINSTALL_KEY).map_err(io_error)?;
    key.set_value("DisplayName", &"Silas").map_err(io_error)?;
    key.set_value("DisplayVersion", &VERSION).map_err(io_error)?;
    key.set_value("Publisher", &"Silas").map_err(io_error)?;
    key.set_value("InstallLocation", &dir.to_string_lossy().to_string()).map_err(io_error)?;
    key.set_value("DisplayIcon", &exe.to_string_lossy().to_string()).map_err(io_error)?;
    // Fixed script, installed beside the manifest. No user path is interpreted as shell source.
    let command = format!("powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"{}\"", dir.join(UNINSTALL_PS).display());
    key.set_value("UninstallString", &command).map_err(io_error)?;
    key.set_value("NoModify", &1u32).map_err(io_error)?;
    key.set_value("NoRepair", &1u32).map_err(io_error)?;
    Ok(())
}

fn install_files(app: &AppHandle, options: &InstallOptions) -> Result<String, String> {
    let dir = PathBuf::from(options.dir.trim());
    let registered = registered_dir();
    safe_install::validate_install_folder(&dir, registered.as_deref())?;
    let prior = read_manifest(&dir)?;
    let parent = dir.parent().ok_or("Choose a dedicated installation folder")?;
    let stage = safe_install::create_scratch(parent, "stage")?;
    let backup = safe_install::create_scratch(parent, "backup")?;
    // Stage the entire archive and metadata before touching existing program files.
    let prepared = (|| -> Result<Vec<PathBuf>, String> {
        let files = unpack_stage(&stage, |event| { let _ = app.emit("progress", event); })?;
        let mut owned = files.clone();
        if let Some(prior) = &prior {
            for rel in &prior.files {
                if !owned.iter().any(|p| p.to_string_lossy().eq_ignore_ascii_case(&rel.to_string_lossy())) {
                    // Previous owned files are still tracked, but never removed during an update.
                    owned.push(rel.clone());
                }
            }
        }
        let manifest = InstallManifest { schema: 1, version: VERSION.to_owned(), files: owned, desktop: options.desktop, startmenu: options.startmenu };
        safe_install::validate_files(&manifest.files)?;
        fs::write(stage.join(MANIFEST), serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?).map_err(io_error)?;
        fs::write(stage.join(UNINSTALL_PS), UNINSTALL_SCRIPT).map_err(io_error)?;
        fs::write(stage.join(UNINSTALL_CMD), "@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%~dp0Uninstall Silas.ps1\"\r\n").map_err(io_error)?;
        let mut transaction = files;
        transaction.extend([PathBuf::from(UNINSTALL_PS), PathBuf::from(UNINSTALL_CMD), PathBuf::from(MANIFEST)]);
        Ok(transaction)
    })();
    let transaction = match prepared {
        Ok(files) => files,
        Err(e) => { let _ = safe_install::clean_scratch(&stage); let _ = safe_install::clean_scratch(&backup); return Err(e); }
    };
    // A locked executable causes an error/rollback; never force-close the browser and risk data loss.
    if let Err(e) = safe_install::install_transaction(&dir, &stage, &backup, &transaction) {
        return Err(format!("{e}. Staging: {}; backup: {}", stage.display(), backup.display()));
    }
    let exe = dir.join("Silas.exe");
    if let Err(e) = register_install(&dir, &exe) { return Err(format!("Files installed, but registration failed: {e}; backup at {}", backup.display())); }
    if options.desktop {
        if let Some(folder) = known_folder("Desktop") { let _ = create_shortcut(&exe, &folder.join("Silas.lnk")); }
    }
    if options.startmenu {
        if let Some(folder) = known_folder("Programs") { let _ = create_shortcut(&exe, &folder.join("Silas.lnk")); }
    }
    let _ = safe_install::clean_scratch(&stage);
    let _ = safe_install::clean_scratch(&backup);
    Ok(exe.to_string_lossy().into_owned())
}

#[tauri::command]
async fn install(app: AppHandle, opts: InstallOptions) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || install_files(&app, &opts)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn installed_dir() -> Option<String> {
    let dir = registered_dir()?;
    if safe_install::is_existing_app(&dir) || read_manifest(&dir).ok().flatten().is_some() {
        Some(dir.to_string_lossy().into_owned())
    } else { None }
}

fn remove_browser_registration(dir: &Path) {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let browser = r"Software\Clients\StartMenuInternet\Silas";
    let expected = dir.join("Silas.exe");
    let registered_command: Option<String> = hkcu.open_subkey(format!("{browser}\\shell\\open\\command"))
        .ok().and_then(|k| k.get_value("").ok());
    if !registered_command.is_some_and(|s| s.to_ascii_lowercase().contains(&expected.to_string_lossy().to_ascii_lowercase())) { return; }
    for key in [browser, r"Software\Classes\SilasURL", r"Software\Classes\SilasHTML"] {
        let _ = hkcu.delete_subkey_all(key);
    }
    if let Ok(key) = hkcu.open_subkey_with_flags(r"Software\RegisteredApplications", winreg::enums::KEY_SET_VALUE) {
        let _ = key.delete_value("Silas");
    }
}

fn uninstall_files(remove_data: bool) -> Result<(), String> {
    let dir = registered_dir().ok_or("Silas installation not registered")?;
    safe_install::check_root(&dir)?;
    // A legacy installation has no manifest: only remove archive-owned names, never the whole directory.
    let manifest = read_manifest(&dir)?;
    if manifest.is_none() && !safe_install::is_existing_app(&dir) { return Err("Cannot verify installed Silas folder".into()); }
    let files = match manifest { Some(m) => m.files, None => list_payload()? };
    let profile = if remove_data {
        let appdata = PathBuf::from(std::env::var_os("APPDATA").ok_or("Cannot locate profile directory")?);
        safe_install::check_no_reparse(&appdata)?;
        let data = appdata.join("silas");
        if data.exists() { safe_install::check_tree_no_reparse(&data)?; }
        Some(data)
    } else { None };

    // Locking failures are reported; the manifest is retained for retry. No forced process termination.
    safe_install::remove_owned(&dir, &files)?;
    let exe = dir.join("Silas.exe");
    for folder in ["Desktop", "Programs"] {
        if let Some(folder) = known_folder(folder) { remove_shortcut_if_match(&exe, &folder.join("Silas.lnk")); }
    }
    remove_browser_registration(&dir);
    safe_install::remove_owned(&dir, &[PathBuf::from(UNINSTALL_PS), PathBuf::from(UNINSTALL_CMD), PathBuf::from(MANIFEST)])?;
    let _ = fs::remove_dir(&dir); // Succeeds only if the folder contains nothing else.
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(UNINSTALL_KEY);
    if let Some(profile) = profile {
        if profile.exists() {
            // Only allowed via the explicit "remove data" checkbox. Validate again immediately before removal.
            safe_install::check_tree_no_reparse(&profile)?;
            fs::remove_dir_all(&profile).map_err(io_error)?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn uninstall(remove_data: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || uninstall_files(remove_data)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn launch(exe: String) -> Result<(), String> {
    let dir = registered_dir().ok_or("Silas installation not registered")?;
    let target = safe_install::checked_file(&dir, Path::new("Silas.exe"))?;
    if !target.is_file() || !safe_install::same_path(&target, Path::new(&exe)) { return Err("Only the installed Silas executable can be launched".into()); }
    Command::new(&target).current_dir(&dir).spawn().map(|_| ()).map_err(io_error)
}

/// Non-interactive check of the actual embedded release archive, without registry, shortcuts or real profiles.
fn qa_self_test(keep_fixture: bool) -> Result<Option<PathBuf>, String> {
    let scratch = safe_install::create_scratch(&std::env::temp_dir(), "stage")?;
    let result = (|| -> Result<(), String> {
        let root = scratch.join("app");
        let profile = scratch.join("synthetic-profile");
        fs::create_dir(&profile).map_err(io_error)?;
        fs::write(profile.join("settings.json"), b"synthetic settings").map_err(io_error)?;
        safe_install::validate_install_folder(&root, None)?;
        let stage1 = safe_install::create_scratch(&scratch, "stage")?;
        let backup1 = safe_install::create_scratch(&scratch, "backup")?;
        let files = unpack_stage(&stage1, |_| {})?;
        safe_install::install_transaction(&root, &stage1, &backup1, &files)?;
        if !root.join("Silas.exe").is_file() || !root.join("resources/app.asar").is_file() { return Err("Fresh installation failed".into()); }
        safe_install::clean_scratch(&stage1)?;
        safe_install::clean_scratch(&backup1)?;
        // CI may keep only this disposable fresh installation for a real browser launch.
        if keep_fixture { return Ok(()); }
        fs::write(root.join("unrelated-user-file.txt"), b"preserve").map_err(io_error)?;
        if safe_install::validate_install_folder(&root, None).is_ok() { return Err("Mixed-use folder accepted".into()); }
        safe_install::validate_install_folder(&root, Some(&root))?;
        let stage2 = safe_install::create_scratch(&scratch, "stage")?;
        let backup2 = safe_install::create_scratch(&scratch, "backup")?;
        let update = unpack_stage(&stage2, |_| {})?;
        safe_install::install_transaction(&root, &stage2, &backup2, &update)?;
        safe_install::clean_scratch(&stage2)?;
        safe_install::clean_scratch(&backup2)?;
        safe_install::remove_owned(&root, &update)?;
        if root.join("Silas.exe").exists() || root.join("resources/app.asar").exists()
            || fs::read(root.join("unrelated-user-file.txt")).map_err(io_error)? != b"preserve"
            || fs::read(profile.join("settings.json")).map_err(io_error)? != b"synthetic settings" {
            return Err("Update/uninstall preservation regression".into());
        }
        Ok(())
    })();
    match result {
        Ok(()) if keep_fixture => Ok(Some(scratch)),
        Ok(()) => { safe_install::clean_scratch(&scratch)?; Ok(None) },
        Err(e) => Err(format!("{e}; test directory kept at {}", scratch.display())),
    }
}

#[cfg(test)]
#[test]
fn embedded_payload_transaction_passes() {
    qa_self_test(false).expect("embedded installer payload must stage, install, update and uninstall safely");
}

fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--qa-self-test")) {
        let keep_fixture = std::env::args_os().nth(2).as_deref() == Some(std::ffi::OsStr::new("--keep-installed-fixture"))
            && std::env::var("GITHUB_ACTIONS").ok().as_deref() == Some("true");
        let result = qa_self_test(keep_fixture);
        let report = std::env::temp_dir().join(format!("silas-installer-qa-{}.json", std::process::id()));
        let body = serde_json::json!({"version": VERSION, "success": result.is_ok(), "error": result.as_ref().err(), "fixture": result.as_ref().ok().and_then(|path| path.as_ref())});
        if let Ok(mut file) = fs::OpenOptions::new().create_new(true).write(true).open(report) {
            use std::io::Write;
            let _ = file.write_all(body.to_string().as_bytes());
        }
        std::process::exit(if result.is_ok() { 0 } else { 1 });
    }
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![default_dir, payload_size, install, launch, installed_dir, uninstall])
        .run(tauri::generate_context!())
        .expect("Silas Setup failed");
}
