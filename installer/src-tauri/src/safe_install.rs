use std::collections::BTreeSet;
use std::fs;
use std::io::{self, Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::fs::MetadataExt;
use std::path::{Component, Path, PathBuf, Prefix};
use std::time::{SystemTime, UNIX_EPOCH};

const REPARSE: u32 = 0x400;
pub const MANIFEST: &str = ".silas-install.json";
pub const UNINSTALL_PS: &str = "Uninstall Silas.ps1";
pub const UNINSTALL_CMD: &str = "Uninstall Silas.cmd";
// Deliberate ceilings above the current embedded payload's size and file count.
pub const MAX_ARCHIVE_ENTRIES: usize = 20_000;
pub const MAX_ARCHIVE_FILE: u64 = 1024 * 1024 * 1024;
pub const MAX_ARCHIVE_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
pub const MAX_COMPRESSED_PAYLOAD: usize = 1024 * 1024 * 1024;
pub const MAX_MANIFEST: u64 = 2 * 1024 * 1024;

pub fn checked_archive_total(total: u64, next: u64) -> Result<u64, String> {
    if next > MAX_ARCHIVE_FILE { return Err(error("Installation archive entry exceeds size limit")); }
    total.checked_add(next).filter(|n| *n <= MAX_ARCHIVE_TOTAL).ok_or_else(|| error("Installation archive exceeds total size limit"))
}

pub fn copy_entry_bounded<R: Read, W: Write>(reader: &mut R, out: &mut W, expected: u64) -> Result<(), String> {
    checked_archive_total(0, expected)?;
    let actual = io::copy(&mut (&mut *reader).take(expected), out).map_err(io_error)?;
    if actual != expected { return Err(error("Truncated installation archive entry")); }
    // Force EOF/CRC handling without writing more than the declared size.
    if reader.read(&mut [0u8; 1]).map_err(io_error)? != 0 { return Err(error("Installation archive entry exceeds declared size")); }
    Ok(())
}

pub fn read_bounded_regular(path: &Path, max: u64) -> Result<Vec<u8>, String> {
    check_no_reparse(path)?;
    let file = fs::OpenOptions::new().read(true).custom_flags(0x0020_0000).open(path).map_err(io_error)?; // FILE_FLAG_OPEN_REPARSE_POINT
    let metadata = file.metadata().map_err(io_error)?;
    if !metadata.is_file() || metadata.file_attributes() & REPARSE != 0 || metadata.len() > max { return Err(error("Invalid or oversized installation metadata")); }
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes).map_err(io_error)?;
    if bytes.len() as u64 > max { return Err(error("Oversized installation metadata")); }
    Ok(bytes)
}


fn error(text: &str) -> String { text.to_owned() }
fn io_error(e: io::Error) -> String { e.to_string() }

fn normal_name(name: &std::ffi::OsStr) -> bool {
    let Some(s) = name.to_str() else { return false };
    if s.is_empty() || s.ends_with(['.', ' ']) || s.chars().any(|c| c < ' ' || ":<>\x22/\\|?*".contains(c)) { return false; }
    let stem = s.split('.').next().unwrap_or("").trim_end_matches([' ', '.']).to_ascii_uppercase();
    let mut chars = stem.chars();
    let prefix: String = chars.by_ref().take(3).collect();
    let suffix = chars.next();
    let serial_device = matches!(prefix.as_str(), "COM" | "LPT") && suffix.is_some_and(|c| c.is_ascii_digit() || matches!(c, '¹' | '²' | '³')) && chars.next().is_none();
    !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$") && !serial_device
}

pub fn relative_path(path: &Path) -> Result<PathBuf, String> {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(name) if normal_name(name) => result.push(name),
            _ => return Err(error("Unsafe relative file path")),
        }
    }
    if result.as_os_str().is_empty() { return Err(error("Empty relative file path")); }
    let first = result.components().next().unwrap().as_os_str().to_string_lossy().to_ascii_lowercase();
    if matches!(first.as_str(), "silasdata" | "silas-portable.txt" | "partitions" | "profile-data" | "secrets.bin" | "settings.json") {
        return Err(error("The installer cannot modify browser profile data"));
    }
    Ok(result)
}

pub fn check_no_reparse(path: &Path) -> Result<(), String> {
    for entry in path.ancestors() {
        if entry.as_os_str().is_empty() { break; }
        match fs::symlink_metadata(entry) {
            Ok(meta) if meta.file_attributes() & REPARSE != 0 => return Err(error("Link or junction in installation path")),
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(io_error(e)),
        }
    }
    Ok(())
}

pub fn same_path(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()),
        _ => a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()),
    }
}

fn inside_or_equal(path: &Path, ancestor: &Path) -> bool {
    path.ancestors().any(|item| same_path(item, ancestor))
}

pub fn check_root(dir: &Path) -> Result<(), String> {
    let mut parts = dir.components();
    if !matches!(parts.next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_))) ||
        !matches!(parts.next(), Some(Component::RootDir)) {
        return Err(error("Choose an absolute local-drive folder"));
    }
    let mut count = 0;
    for component in parts {
        match component {
            Component::Normal(name) if normal_name(name) => {
                let text = name.to_string_lossy();
                if text.chars().any(|c| "%!^&'".contains(c)) { return Err(error("Choose a folder without shell metacharacters")); }
                count += 1;
            }
            _ => return Err(error("Unsafe installation path")),
        }
    }
    if count == 0 { return Err(error("Never install to a drive root")); }
    for key in ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"] {
        if let Some(value) = std::env::var_os(key) {
            let protected = PathBuf::from(value);
            if inside_or_equal(&protected, dir) || (key == "WINDIR" && inside_or_equal(dir, &protected)) {
                return Err(error("Choose a dedicated application folder, not a system or personal folder"));
            }
            if key == "APPDATA" {
                let data = protected.join("silas");
                if inside_or_equal(dir, &data) || inside_or_equal(&data, dir) {
                    return Err(error("The installation folder cannot overlap browser data"));
                }
            }
        }
    }
    check_no_reparse(dir)?;
    if dir.exists() && !dir.is_dir() { return Err(error("Installation path is not a directory")); }
    Ok(())
}

pub fn is_existing_app(dir: &Path) -> bool {
    check_root(dir).is_ok()
        && !dir.join("SilasData").exists()
        && !dir.join("silas-portable.txt").exists()
        && dir.join("Silas.exe").is_file()
        && dir.join("resources").join("app.asar").is_file()
        && check_no_reparse(&dir.join("Silas.exe")).is_ok()
        && check_no_reparse(&dir.join("resources").join("app.asar")).is_ok()
}

pub fn validate_install_folder(dir: &Path, registered: Option<&Path>) -> Result<(), String> {
    check_root(dir)?;
    if !dir.exists() { return Ok(()); }
    if fs::read_dir(dir).map_err(io_error)?.next().is_none() { return Ok(()); }
    if registered.is_some_and(|p| same_path(p, dir)) && is_existing_app(dir) { return Ok(()); }
    Err(error("Choose an empty dedicated folder or update the registered Silas installation"))
}

pub fn checked_file(root: &Path, rel: &Path) -> Result<PathBuf, String> {
    let rel = relative_path(rel)?;
    let path = root.join(rel);
    check_no_reparse(&path)?;
    Ok(path)
}

pub fn validate_files(files: &[PathBuf]) -> Result<(), String> {
    let mut unique = BTreeSet::new();
    for file in files {
        let safe = relative_path(file)?;
        if !unique.insert(safe.to_string_lossy().to_ascii_lowercase()) { return Err(error("Duplicate install path")); }
    }
    Ok(())
}

pub fn create_scratch(parent: &Path, label: &str) -> Result<PathBuf, String> {
    check_no_reparse(parent)?;
    fs::create_dir_all(parent).map_err(io_error)?;
    check_no_reparse(parent)?;
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    for i in 0..16 {
        let dir = parent.join(format!(".silas-{label}-{}-{nonce}-{i}", std::process::id()));
        match fs::create_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {},
            Err(e) => return Err(io_error(e)),
        }
    }
    Err(error("Cannot allocate staging directory"))
}

pub fn check_tree_no_reparse(root: &Path) -> Result<(), String> {
    check_no_reparse(root)?;
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let meta = fs::symlink_metadata(entry.path()).map_err(io_error)?;
            if meta.file_attributes() & REPARSE != 0 { return Err(error("Link or junction in data directory")); }
            if meta.is_dir() { pending.push(entry.path()); }
        }
    }
    Ok(())
}

pub fn clean_scratch(root: &Path) -> Result<(), String> {
    if !root.exists() { return Ok(()); }
    let name = root.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !name.starts_with(".silas-stage-") && !name.starts_with(".silas-backup-") {
        return Err(error("Refusing to remove a non-staging directory"));
    }
    check_tree_no_reparse(root)?;
    fs::remove_dir_all(root).map_err(io_error)
}

fn parent_dirs(root: &Path, files: &[PathBuf]) -> BTreeSet<PathBuf> {
    let mut dirs = BTreeSet::new();
    for file in files {
        if let Ok(rel) = relative_path(file) {
            for ancestor in rel.ancestors().skip(1) {
                if !ancestor.as_os_str().is_empty() { dirs.insert(root.join(ancestor)); }
            }
        }
    }
    dirs
}

fn remove_empty_parents(root: &Path, files: &[PathBuf]) {
    let mut dirs: Vec<_> = parent_dirs(root, files).into_iter().collect();
    dirs.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
    for dir in dirs {
        if check_no_reparse(&dir).is_ok() { let _ = fs::remove_dir(dir); }
    }
}

pub fn install_transaction(root: &Path, stage: &Path, backup: &Path, files: &[PathBuf]) -> Result<(), String> {
    validate_files(files)?;
    check_root(root)?;
    check_tree_no_reparse(stage)?;
    check_no_reparse(backup)?;
    // Preflight every target before changing installed files.
    for rel in files {
        let from = checked_file(stage, rel)?;
        let dest = checked_file(root, rel)?;
        if !from.is_file() || (dest.exists() && !dest.is_file()) { return Err(error("File conflicts with an existing directory")); }
        if let Some(parent) = dest.parent() {
            if parent.exists() && !parent.is_dir() { return Err(error("A file blocks an installation directory")); }
        }
    }
    fs::create_dir_all(root).map_err(io_error)?;
    let mut changes: Vec<(PathBuf, bool, bool)> = Vec::new();
    let result: Result<(), String> = (|| {
        for rel in files {
            let dest = checked_file(root, rel)?;
            let from = checked_file(stage, rel)?;
            let saved = checked_file(backup, rel)?;
            fs::create_dir_all(dest.parent().ok_or_else(|| error("Missing parent"))?).map_err(io_error)?;
            check_no_reparse(&dest)?;
            let existed = dest.is_file();
            if existed {
                fs::create_dir_all(saved.parent().unwrap()).map_err(io_error)?;
                fs::rename(&dest, &saved).map_err(io_error)?;
            }
            changes.push((rel.clone(), existed, false));
            fs::rename(&from, &dest).map_err(io_error)?;
            changes.last_mut().unwrap().2 = true;
        }
        Ok(())
    })();
    if let Err(failure) = result {
        let mut rollback_error = false;
        for (rel, existed, installed) in changes.iter().rev() {
            let Ok(dest) = checked_file(root, rel) else { rollback_error = true; continue; };
            let Ok(saved) = checked_file(backup, rel) else { rollback_error = true; continue; };
            if *installed && fs::remove_file(&dest).is_err() { rollback_error = true; continue; }
            if *existed && fs::rename(&saved, &dest).is_err() { rollback_error = true; }
        }
        remove_empty_parents(root, files);
        return if rollback_error { Err(format!("Update failed: {failure}. Recovery files kept at {}", backup.display())) }
               else { Err(format!("Update failed; original files restored: {failure}")) };
    }
    Ok(())
}

pub fn remove_owned(root: &Path, files: &[PathBuf]) -> Result<(), String> {
    check_root(root)?;
    validate_files(files)?;
    // Validate the entire manifest before deleting anything. Never remove unrelated files.
    let mut targets = Vec::new();
    for rel in files {
        let path = checked_file(root, rel)?;
        if path.exists() && !path.is_file() { return Err(error("An installed file was replaced by a directory")); }
        targets.push(path);
    }
    for path in targets {
        match fs::remove_file(path) {
            Ok(()) => {},
            Err(e) if e.kind() == io::ErrorKind::NotFound => {},
            Err(e) => return Err(io_error(e)),
        }
    }
    remove_empty_parents(root, files);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> PathBuf {
        create_scratch(&std::env::temp_dir(), "stage").unwrap()
    }
    fn put(path: &Path, text: &str) { fs::create_dir_all(path.parent().unwrap()).unwrap(); fs::write(path, text).unwrap(); }
    #[test] fn rejects_traversal_and_data() {
        for path in ["../secret", "C:\\secret", "resources/nul.txt", "resources/a:b", "SilasData/a", "Partitions/a"] {
            assert!(relative_path(Path::new(path)).is_err(), "{path}");
        }
        assert!(check_root(Path::new("C:\\")).is_err());
    }
    #[test] fn bounded_payload_and_windows_device_paths() {
        for path in ["resources/COM¹.txt", "resources/LPT².bin", "resources/NUL .txt"] { assert!(relative_path(Path::new(path)).is_err(), "{path}"); }
        assert_eq!(checked_archive_total(5, 6).unwrap(), 11);
        assert!(checked_archive_total(MAX_ARCHIVE_TOTAL, 1).is_err());
        assert!(checked_archive_total(0, MAX_ARCHIVE_FILE + 1).is_err());
        let mut out = Vec::new();
        assert!(copy_entry_bounded(&mut &b"abcde"[..], &mut out, 3).is_err());
        assert_eq!(&out, b"abc");
        assert!(copy_entry_bounded(&mut &b"ab"[..], &mut Vec::new(), 3).is_err());
        assert!(copy_entry_bounded(&mut &b"abc"[..], &mut Vec::new(), 3).is_ok());
        let root = fixture();
        put(&root.join("meta.txt"), "1234");
        assert!(read_bounded_regular(&root.join("meta.txt"), 3).is_err());
        assert_eq!(read_bounded_regular(&root.join("meta.txt"), 4).unwrap(), b"1234");
        clean_scratch(&root).unwrap();
    }
    #[test] fn refuses_unrelated_existing_folder() {
        let root = fixture();
        put(&root.join("personal.txt"), "keep");
        assert!(validate_install_folder(&root, None).is_err());
        assert_eq!(fs::read_to_string(root.join("personal.txt")).unwrap(), "keep");
        clean_scratch(&root).unwrap();
    }
    #[test] fn update_and_uninstall_preserve_unowned_files() {
        let fixture = fixture();
        let root = fixture.join("app");
        let stage = fixture.join("stage");
        let backup = fixture.join("backup");
        fs::create_dir_all(&backup).unwrap();
        put(&root.join("Silas.exe"), "old");
        put(&root.join("resources/app.asar"), "old archive");
        put(&root.join("personal.txt"), "keep");
        put(&fixture.join("profile/settings.json"), "keep data");
        put(&stage.join("Silas.exe"), "new");
        put(&stage.join("resources/app.asar"), "new archive");
        let files = vec![PathBuf::from("Silas.exe"), PathBuf::from("resources/app.asar")];
        assert!(validate_install_folder(&root, Some(&root)).is_ok());
        install_transaction(&root, &stage, &backup, &files).unwrap();
        assert_eq!(fs::read_to_string(root.join("Silas.exe")).unwrap(), "new");
        assert_eq!(fs::read_to_string(backup.join("Silas.exe")).unwrap(), "old");
        remove_owned(&root, &files).unwrap();
        assert!(root.join("personal.txt").is_file());
        assert_eq!(fs::read_to_string(fixture.join("profile/settings.json")).unwrap(), "keep data");
        clean_scratch(&fixture).unwrap();
    }
    #[test] fn preflight_conflict_preserves_installed_version() {
        let fixture = fixture();
        let root = fixture.join("app");
        let stage = fixture.join("stage");
        let backup = fixture.join("backup");
        fs::create_dir_all(&backup).unwrap();
        put(&root.join("Silas.exe"), "old");
        fs::create_dir_all(root.join("conflict.dll")).unwrap();
        put(&stage.join("Silas.exe"), "new");
        put(&stage.join("conflict.dll"), "other");
        assert!(install_transaction(&root, &stage, &backup, &[PathBuf::from("Silas.exe"), PathBuf::from("conflict.dll")]).is_err());
        assert_eq!(fs::read_to_string(root.join("Silas.exe")).unwrap(), "old");
        clean_scratch(&fixture).unwrap();
    }
}
