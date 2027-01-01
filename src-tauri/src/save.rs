//! Desktop writes, the only ones the app makes outside its own data
//! directory, and each one asked for by the reader:
//!
//! - **Save a copy** of something the app made (a filled-in form, pages
//!   put together). The reader picks the place in the system's save
//!   dialog, opened from here; the web layer never names a path to
//!   write to. It names the files the reader has open, and a copy never
//!   goes over one of them.
//! - **Rename** the document on show, in its own folder. The new name
//!   must be a plain file name of a document type the app opens, and
//!   another file of that name is never replaced, nor a link of that
//!   name (one that leads nowhere included). A rename never makes a
//!   document a script (`notes.txt` to `notes.bat`): the system would
//!   run it when it is opened.

use std::collections::HashMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use crate::error::{AppError, AppResult, ErrorKind};
use crate::open;

/// Longest file name most file systems take, in bytes.
const MAX_NAME: usize = 255;

/// Characters no file name may hold on Windows (and `/` anywhere).
const FORBIDDEN: &[char] = &['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// Names Windows keeps for devices, with or without an extension.
const RESERVED: &[&str] = &[
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// Unicode bidirectional formatting characters and BOM that can spoof a
/// file's visible name or extension (e.g. RLO turning `exe.pdf` around).
fn is_bidi(c: char) -> bool {
    matches!(
        c,
        '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
            | '\u{200E}'
            | '\u{200F}'
            | '\u{061C}'
            | '\u{FEFF}'
    )
}

/// A new name for a file, checked: a plain name (no folder in it) that
/// every desktop system accepts.
pub fn valid_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    let bad = |why: &str| Err(AppError::new(ErrorKind::InvalidName, why));
    if name.is_empty() || name == "." || name == ".." {
        return bad("empty name");
    }
    if name.len() > MAX_NAME {
        return bad("name too long");
    }
    if name
        .chars()
        .any(|c| c.is_control() || is_bidi(c) || FORBIDDEN.contains(&c))
    {
        return bad("name has a character file names cannot hold");
    }
    // Windows drops a trailing dot or space without saying so.
    if name.ends_with('.') || name.ends_with(' ') {
        return bad("name ends with a dot or a space");
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches([' ', '.'])
        .to_ascii_lowercase();
    if RESERVED.contains(&stem.as_str()) {
        return bad("name is kept by the system");
    }
    Ok(name.to_owned())
}

/// Rename the document at `path` to `new_name`, in the same folder.
/// Returns the new path.
pub fn rename(path: &str, new_name: &str) -> AppResult<PathBuf> {
    let from = open::validated(path)?;
    let name = valid_name(new_name)?;
    let folder = from
        .parent()
        .ok_or_else(|| AppError::new(ErrorKind::Path, "no folder"))?;
    let to = folder.join(&name);
    // A file with a strange ending, which the person chose themselves
    // (chosen.rs), may keep it.
    if !open::is_document(&to) && open::extension(&to) != open::extension(&from) {
        return Err(AppError::new(
            ErrorKind::InvalidName,
            "the name must keep a document's extension",
        ));
    }
    // Active, web, macro and script types keep their own extension; nothing
    // else may swap into one.
    if let Some(ext) = open::extension(&to) {
        if open::is_active_extension(&ext)
            && open::extension(&from).as_deref() != Some(ext.as_str())
        {
            return Err(AppError::new(
                ErrorKind::InvalidName,
                "the name may not make the document an active or script type",
            ));
        }
    }
    if to == from {
        return Ok(to);
    }
    // Another file already has the name, or a link does (one that leads
    // nowhere too, which `exists` would miss). A change of case alone on
    // the same directory entry is allowed on case-insensitive systems.
    let is_case_rename = same_file(&from, &to);
    if to.symlink_metadata().is_ok() && !is_case_rename {
        return Err(AppError::new(ErrorKind::Exists, "a file has that name"));
    }
    if is_case_rename {
        std::fs::rename(&from, &to)?;
    } else {
        rename_no_overwrite(&from, &to)?;
    }
    Ok(to)
}

#[cfg(unix)]
fn rename_no_overwrite(from: &Path, to: &Path) -> AppResult<()> {
    // Regular files use hard_link + remove_file so an existing destination
    // (including one created concurrently) atomically fails with AlreadyExists.
    // Symlinks keep the re-check + rename path so macOS does not dereference them.
    let from_is_symlink = from
        .symlink_metadata()
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false);
    if !from_is_symlink {
        match std::fs::hard_link(from, to) {
            Ok(()) => {
                if let Err(err) = std::fs::remove_file(from) {
                    let _ = std::fs::remove_file(to);
                    return Err(err.into());
                }
                return Ok(());
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                return Err(AppError::new(ErrorKind::Exists, "a file has that name"));
            }
            Err(err) if hard_link_unsupported(&err) => {}
            Err(err) => return Err(err.into()),
        }
    }
    if to.symlink_metadata().is_ok() {
        return Err(AppError::new(ErrorKind::Exists, "a file has that name"));
    }
    std::fs::rename(from, to)?;
    Ok(())
}

#[cfg(unix)]
fn hard_link_unsupported(err: &std::io::Error) -> bool {
    err.kind() == std::io::ErrorKind::Unsupported
        || err.kind() == std::io::ErrorKind::PermissionDenied
        // EXDEV is 18 on Linux, macOS, and BSDs (ErrorKind::CrossesDevices is > 1.77.2).
        || err.raw_os_error() == Some(18)
}

#[cfg(not(unix))]
fn rename_no_overwrite(from: &Path, to: &Path) -> AppResult<()> {
    if to.symlink_metadata().is_ok() {
        return Err(AppError::new(ErrorKind::Exists, "a file has that name"));
    }
    std::fs::rename(from, to)?;
    Ok(())
}

/// True only when `a` and `b` refer to the same directory entry (e.g. a
/// case-only rename on Windows or macOS), never when one is a distinct
/// symlink or hard link pointing to the other.
fn same_file(a: &Path, b: &Path) -> bool {
    let (Ok(am), Ok(bm)) = (a.symlink_metadata(), b.symlink_metadata()) else {
        return false;
    };
    if am.file_type().is_symlink() != bm.file_type().is_symlink() {
        return false;
    }
    let same_name_ci = match (
        a.file_name().and_then(|n| n.to_str()),
        b.file_name().and_then(|n| n.to_str()),
    ) {
        (Some(x), Some(y)) => x.to_lowercase() == y.to_lowercase(),
        _ => a.file_name() == b.file_name(),
    };
    if !same_name_ci {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        am.dev() == bm.dev() && am.ino() == bm.ino()
    }
    #[cfg(not(unix))]
    {
        same_canonical_file(a, b)
    }
}

#[cfg(not(unix))]
fn same_canonical_file(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// Whether a copy saved at `path` would go over one of the files the
/// reader has open (`open`, as the web layer knows them): the same file
/// however its path is written (letter case on Windows and macOS,
/// either slash, a link). A place where no file is yet is never one.
#[cfg_attr(mobile, allow(dead_code))]
pub fn is_open(path: &Path, open: &[String]) -> bool {
    let real = path.canonicalize().ok();
    #[cfg(unix)]
    let target = path.metadata().ok();
    open.iter().any(|o| {
        let source = Path::new(o);
        if path == source {
            return true;
        }
        let Some(real) = &real else { return false };
        #[cfg(windows)]
        if open::share_of(source).is_some() {
            return is_share_file(path, real, source);
        }
        if real == source || source.canonicalize().as_ref().ok() == Some(real) {
            return true;
        }
        // Hard links have distinct canonical names. Match the file ID as
        // well, without changing the directory-entry rules for rename.
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            target.as_ref().is_some_and(|a| {
                source
                    .metadata()
                    .is_ok_and(|b| a.dev() == b.dev() && a.ino() == b.ino())
            })
        }
        #[cfg(windows)]
        {
            same_file::is_same_file(path, source).unwrap_or(false)
        }
        #[cfg(not(any(unix, windows)))]
        {
            false
        }
    })
}

/// `is_open` for a file open from a share (`\\server\share\...`). Told
/// from the names alone, so that a server that no longer answers does not
/// hold up every save: a mapped drive, and every way to write a share,
/// resolve to the same one (`real`).
///
/// A server can go by two names (its address, `\\localhost\C$`). So where
/// the file's own name is the same, the two are compared as files too,
/// and only on a share the person chose (`open::may_reach`).
#[cfg(windows)]
fn is_share_file(path: &Path, real: &Path, source: &Path) -> bool {
    let lower = |p: &Path| p.to_str().map(|t| t.replace('/', "\\").to_lowercase());
    if lower(&open::shell_path(real)) == lower(&open::shell_path(source)) {
        return true;
    }
    let name = |p: &Path| {
        p.file_name()
            .and_then(|n| n.to_str())
            .map(str::to_lowercase)
    };
    name(real) == name(source)
        && open::may_reach(source)
        && same_file::is_same_file(path, source).unwrap_or(false)
}

fn invalid_paths() -> AppError {
    AppError::new(ErrorKind::Path, "invalid list of open files")
}

#[derive(Clone, PartialEq, Eq)]
struct Transfer {
    path: String,
    real: String,
    seen: bool,
}

#[derive(Clone, Default, PartialEq, Eq)]
struct WindowLease {
    published: Option<Vec<String>>,
    transfers: Vec<Transfer>,
}

type WindowPaths = HashMap<String, WindowLease>;

/// A window without a valid snapshot blocks replacement. We also retain
/// resolved names so moving a symlink does not release its original target.
#[derive(Clone, Default)]
pub struct Leases(Arc<Mutex<WindowPaths>>);

impl Leases {
    pub fn watch(&self, label: &str) {
        if let Ok(mut windows) = self.0.lock() {
            windows.entry(label.to_owned()).or_default();
        }
    }

    /// Install the destination's lease before its page exists. The empty
    /// snapshot sent on startup says nothing about tabs still in transit.
    pub fn handoff(&self, label: &str, files: Vec<(String, String)>) -> AppResult<()> {
        let mut windows = self.0.lock().map_err(|_| invalid_paths())?;
        let lease = windows.entry(label.to_owned()).or_default();
        lease
            .transfers
            .extend(files.into_iter().map(|(path, real)| Transfer {
                path,
                real,
                seen: false,
            }));
        Ok(())
    }

    pub fn forget(&self, label: &str) {
        if let Ok(mut windows) = self.0.lock() {
            windows.remove(label);
        }
    }

    pub fn publish(&self, label: &str, bytes: &[u8]) -> AppResult<()> {
        // Never put a window back after it has closed.
        {
            let mut windows = self.0.lock().map_err(|_| invalid_paths())?;
            let Some(lease) = windows.get_mut(label) else {
                return Ok(());
            };
            lease.published = None;
        }
        let (mut paths, reported) = resolved_paths(bytes)?;
        let mut windows = self.0.lock().map_err(|_| invalid_paths())?;
        if let Some(lease) = windows.get_mut(label) {
            // Only a snapshot naming the actual tab acknowledges it. Keep
            // its checked target, even if a link moves, until a subsequent
            // snapshot drops the tab or the native window closes.
            lease.transfers.retain_mut(|file| {
                let present = paths[..reported].contains(&file.path);
                if file.seen && !present {
                    return false;
                }
                file.seen = present;
                if !present {
                    paths.push(file.path.clone());
                }
                if !paths.contains(&file.real) {
                    paths.push(file.real.clone());
                }
                true
            });
            lease.published = Some(paths);
        }
        Ok(())
    }

    /// Resolving a mapped drive can take seconds. Do not block a native
    /// window opening or closing while checking it. Refuse to commit if
    /// a window changed its list while those checks were in progress.
    fn confirm(&self, path: &Path, open: &[String]) -> AppResult<MutexGuard<'_, WindowPaths>> {
        let snapshot = self.0.lock().map_err(|_| invalid_paths())?.clone();
        for lease in snapshot.values() {
            if is_open(path, lease.published.as_ref().ok_or_else(invalid_paths)?) {
                return Err(open_file());
            }
        }
        if is_open(path, open) {
            return Err(open_file());
        }
        let windows = self.0.lock().map_err(|_| invalid_paths())?;
        if *windows != snapshot {
            return Err(invalid_paths());
        }
        Ok(windows)
    }

    /// Stage first, then check all windows immediately before committing.
    /// Never hold the registry across the picker or a large staged write.
    pub fn write(
        &self,
        path: &Path,
        bytes: &[u8],
        open: &[String],
        new_file: bool,
    ) -> AppResult<()> {
        if new_file {
            return write_new_copy(path, bytes);
        }
        let staged = write_beside(path, bytes);
        let held = match self.confirm(path, open) {
            Ok(held) => held,
            Err(err) => {
                if let Ok(tmp) = staged {
                    let _ = std::fs::remove_file(tmp);
                }
                return Err(err);
            }
        };
        // A failed staging attempt can only fall back to exclusive
        // creation. That cannot replace another window's file.
        if staged.is_err() {
            drop(held);
        }
        write_copy_with(
            path,
            bytes,
            |_, _| staged,
            |from, to| std::fs::rename(from, to),
        )?;
        Ok(())
    }
}

pub fn open_file() -> AppError {
    AppError::new(ErrorKind::IsOpen, "that is a file you have open")
}

/// Write a copy the reader asked for at `path`: into a file of its own
/// beside it, then moved over the name in one step, so a failure part
/// way (a full disk, the app closed) leaves no half-written copy, nor a
/// half-overwritten file the reader chose to replace. If `path` already
/// exists and staging or renaming fails, the error is returned without
/// truncating the existing file. Only when `path` does not exist and
/// staging beside it fails is exclusive creation attempted.
#[cfg(test)]
fn write_copy(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    write_copy_with(path, bytes, write_beside, |from, to| {
        std::fs::rename(from, to)
    })
}

#[cfg_attr(mobile, allow(dead_code))]
fn write_copy_with<S, R>(path: &Path, bytes: &[u8], stage: S, commit: R) -> std::io::Result<()>
where
    S: FnOnce(&Path, &[u8]) -> std::io::Result<PathBuf>,
    R: FnOnce(&Path, &Path) -> std::io::Result<()>,
{
    match stage(path, bytes) {
        Ok(tmp) => match commit(&tmp, path) {
            Ok(()) => Ok(()),
            Err(err) => {
                let _ = std::fs::remove_file(&tmp);
                Err(err)
            }
        },
        Err(err) => {
            if path.symlink_metadata().is_ok() {
                return Err(err);
            }
            write_new(path, bytes)
        }
    }
}

/// Backups always need a fresh name. Exclusive creation also protects
/// a file another window saved after the picker closed.
#[cfg_attr(mobile, allow(dead_code))]
pub fn write_new_copy(path: &Path, bytes: &[u8]) -> AppResult<()> {
    write_new(path, bytes).map_err(|err| {
        if err.kind() == std::io::ErrorKind::AlreadyExists {
            AppError::new(ErrorKind::Exists, "a file has that name")
        } else {
            err.into()
        }
    })
}

/// Exclusively create `path`, removing the partial file if writing or
/// flushing fails. Never truncates or removes an existing file.
#[cfg_attr(mobile, allow(dead_code))]
fn write_new(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if let Err(err) = written {
        let _ = std::fs::remove_file(path);
        return Err(err);
    }
    Ok(())
}

/// The bytes in a new hidden file in `path`'s folder, flushed to disk;
/// removes the temp file and propagates the I/O error on failure.
#[cfg_attr(mobile, allow(dead_code))]
fn write_beside(path: &Path, bytes: &[u8]) -> std::io::Result<PathBuf> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let folder = path.parent().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "path has no parent folder",
        )
    })?;
    let name = path.file_name().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no file name")
    })?;
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut tmp_name = std::ffi::OsString::from(".");
    tmp_name.push(name);
    tmp_name.push(format!(".{}.{n}.tmp", std::process::id()));
    let tmp = folder.join(tmp_name);
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if let Err(err) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(tmp)
}

/// A source can contain newlines on Unix. Reject malformed input as a
/// whole so a broken header cannot silently turn protection off. A file on
/// a share is taken as it is written: the list is only ever compared, and
/// resolving it would reach a server on the page's word, and wait for it.
pub fn open_paths(bytes: &[u8]) -> AppResult<Vec<String>> {
    Ok(resolved_paths(bytes)?.0)
}

fn resolved_paths(bytes: &[u8]) -> AppResult<(Vec<String>, usize)> {
    let mut paths: Vec<String> = serde_json::from_slice(bytes).map_err(|_| invalid_paths())?;
    let reported = paths.len();
    for i in 0..reported {
        let source = Path::new(&paths[i]);
        let share = open::share_of(source).is_some();
        if paths[i].contains('\0')
            || !source.is_absolute()
            || !(share || open::on_this_computer(source))
        {
            return Err(invalid_paths());
        }
        if share {
            continue;
        }
        if let Ok(real) = source.canonicalize() {
            if real != source {
                paths.push(
                    real.into_os_string()
                        .into_string()
                        .map_err(|_| invalid_paths())?,
                );
            }
        }
    }
    Ok((paths, reported))
}

/// The extension of a suggested file name, for the dialog's filter.
pub fn extension_of(name: &str) -> Option<String> {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| !e.is_empty() && e.len() <= 8 && e.chars().all(|c| c.is_ascii_alphanumeric()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("paperwren-save-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn names_are_checked() {
        assert_eq!(valid_name("  Report 2026.pdf ").unwrap(), "Report 2026.pdf");
        for bad in [
            "", " ", "..", "a/b.pdf", "a\\b.pdf", "a:b.pdf", "x.pdf.", "nul.txt", "CON",
        ] {
            assert!(valid_name(bad).is_err(), "{bad:?} should be refused");
        }
        assert!(valid_name(&"a".repeat(300)).is_err());
        assert!(valid_name("tab\there.pdf").is_err());
    }

    #[test]
    fn renames_in_place_and_never_replaces() {
        let dir = scratch("rename");
        let a = dir.join("first.pdf");
        let b = dir.join("taken.pdf");
        fs::write(&a, b"%PDF-1.4 a").unwrap();
        fs::write(&b, b"%PDF-1.4 b").unwrap();

        let err = rename(a.to_str().unwrap(), "taken.pdf").unwrap_err();
        assert_eq!(err.kind, ErrorKind::Exists);
        assert_eq!(fs::read(&b).unwrap(), b"%PDF-1.4 b");

        // A name without a document's extension, or one in another folder.
        assert!(rename(a.to_str().unwrap(), "first").is_err());
        assert!(rename(a.to_str().unwrap(), "../first.pdf").is_err());

        let to = rename(a.to_str().unwrap(), "Renamed.pdf").unwrap();
        assert_eq!(to, dir.join("Renamed.pdf"));
        assert!(!a.exists());
        assert_eq!(fs::read(&to).unwrap(), b"%PDF-1.4 a");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_rename_never_makes_a_document_a_script() {
        let dir = scratch("script");
        let notes = dir.join("notes.txt");
        fs::write(&notes, b"echo hi").unwrap();
        for script in [
            "notes.bat",
            "notes.PS1",
            "notes.sh",
            "notes.kts",
            "notes.js",
        ] {
            let err = rename(notes.to_str().unwrap(), script).unwrap_err();
            assert_eq!(err.kind, ErrorKind::InvalidName, "{script}");
        }
        assert!(notes.exists());

        // A script keeps its kind under a new name, in any case.
        let tool = dir.join("tool.ps1");
        fs::write(&tool, b"Write-Host hi").unwrap();
        let to = rename(tool.to_str().unwrap(), "Renamed.PS1").unwrap();
        assert_eq!(to, dir.join("Renamed.PS1"));
        // But not another script's.
        assert!(rename(to.to_str().unwrap(), "Renamed.bat").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn never_replaces_a_link_even_one_that_leads_nowhere() {
        let dir = scratch("dangling");
        let a = dir.join("first.pdf");
        fs::write(&a, b"%PDF-1.4 a").unwrap();
        let link = dir.join("taken.pdf");
        std::os::unix::fs::symlink(dir.join("missing.pdf"), &link).unwrap();
        assert!(!link.exists());

        let err = rename(a.to_str().unwrap(), "taken.pdf").unwrap_err();
        assert_eq!(err.kind, ErrorKind::Exists);
        assert!(a.exists());
        assert!(link.symlink_metadata().unwrap().file_type().is_symlink());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_copy_is_written_whole_and_leaves_nothing_beside_it() {
        let dir = scratch("copy");
        let target = dir.join("Copy.pdf");
        write_copy(&target, b"%PDF-1.4 new").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"%PDF-1.4 new");
        // Over a file the reader chose to replace.
        write_copy(&target, b"%PDF-1.4 again").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"%PDF-1.4 again");
        let names: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["Copy.pdf".to_owned()]);
        // Into a folder that is not there: the error is the write's own.
        let err = write_copy(&dir.join("gone").join("x.pdf"), b"x").unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::NotFound);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_backup_never_replaces_an_earlier_copy() {
        let dir = scratch("backup");
        let target = dir.join("notes.json");
        write_new_copy(&target, b"all notes").unwrap();
        let err = write_new_copy(&target, b"one note").unwrap_err();
        assert_eq!(err.kind, ErrorKind::Exists);
        assert_eq!(fs::read(&target).unwrap(), b"all notes");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_backup_never_follows_a_dangling_link() {
        let dir = scratch("backup-link");
        let target = dir.join("missing.json");
        let link = dir.join("notes.json");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let err = write_new_copy(&link, b"one note").unwrap_err();
        assert_eq!(err.kind, ErrorKind::Exists);
        assert!(link.symlink_metadata().unwrap().file_type().is_symlink());
        assert!(!target.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn never_saves_over_an_open_file() {
        let dir = scratch("open");
        let a = dir.join("open.pdf");
        fs::write(&a, b"%PDF-1.4 a").unwrap();
        let gone = dir.join("gone.pdf");
        let open = open_paths(&serde_json::to_vec(&[&a, &gone]).unwrap()).unwrap();
        assert!(open.len() >= 2);

        assert!(is_open(&a, &open));
        // The same file, written another way.
        assert!(is_open(&dir.join(".").join("open.pdf"), &open));
        // Another file, and a place where no file is yet.
        fs::write(dir.join("other.pdf"), b"%PDF-1.4 b").unwrap();
        assert!(!is_open(&dir.join("other.pdf"), &open));
        assert!(!is_open(&dir.join("new.pdf"), &open));
        assert!(!is_open(&a, &[]));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_copy_cannot_replace_another_name_for_a_leased_file() {
        let dir = scratch("hard-link");
        let source = dir.join("original.pdf");
        let alias = dir.join("also.pdf");
        fs::write(&source, b"original").unwrap();
        fs::hard_link(&source, &alias).unwrap();
        let leases = Leases::default();
        leases.watch("other");
        leases
            .publish("other", &serde_json::to_vec(&[&source]).unwrap())
            .unwrap();
        let err = leases.write(&alias, b"copy", &[], false).unwrap_err();
        assert_eq!(err.kind, ErrorKind::IsOpen);
        assert_eq!(fs::read(&alias).unwrap(), b"original");
        assert_eq!(fs::read(&source).unwrap(), b"original");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_move_stays_leased_between_the_source_tab_closing_and_the_new_tab_opening() {
        let dir = scratch("moving");
        let file = dir.join("document.pdf");
        let other = dir.join("unrelated.pdf");
        fs::write(&file, b"original").unwrap();
        let lease = Leases::default();
        let path = file.to_str().unwrap().to_owned();
        let real = file.canonicalize().unwrap().to_str().unwrap().to_owned();
        let tab = serde_json::to_vec(&[&path]).unwrap();
        let another = serde_json::to_vec(&[&other]).unwrap();
        lease.watch("from");
        lease.publish("from", &tab).unwrap();
        lease.handoff("to", vec![(path, real)]).unwrap();
        lease.publish("to", b"[]").unwrap();
        lease.watch("to");
        lease.publish("from", b"[]").unwrap();
        let replace = || lease.write(&file, b"copy", &[], false);
        assert_eq!(replace().unwrap_err().kind, ErrorKind::IsOpen);
        lease.write(&other, b"other", &[], false).unwrap();
        lease.publish("to", &another).unwrap();
        assert_eq!(replace().unwrap_err().kind, ErrorKind::IsOpen);
        lease.publish("to", &tab).unwrap();
        assert_eq!(replace().unwrap_err().kind, ErrorKind::IsOpen);
        assert_eq!(fs::read(&file).unwrap(), b"original");
        lease.publish("to", b"[]").unwrap();
        replace().unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"copy");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_moved_link_retains_its_checked_target_during_and_after_handoff() {
        let dir = scratch("moving-link");
        let original = dir.join("original.pdf");
        let link = dir.join("tab.pdf");
        let next = dir.join("new.pdf");
        fs::write(&original, b"original").unwrap();
        fs::write(&next, b"other").unwrap();
        std::os::unix::fs::symlink(&original, &link).unwrap();
        let lease = Leases::default();
        let path = link.to_str().unwrap().to_owned();
        let real = link.canonicalize().unwrap().to_str().unwrap().to_owned();
        lease.handoff("to", vec![(path, real)]).unwrap();
        fs::remove_file(&link).unwrap();
        std::os::unix::fs::symlink(&next, &link).unwrap();
        lease.publish("to", b"[]").unwrap();
        let replace = || lease.write(&original, b"copy", &[], false);
        assert_eq!(replace().unwrap_err().kind, ErrorKind::IsOpen);
        lease
            .publish("to", &serde_json::to_vec(&[&link]).unwrap())
            .unwrap();
        assert_eq!(replace().unwrap_err().kind, ErrorKind::IsOpen);
        assert_eq!(fs::read(&original).unwrap(), b"original");
        lease.forget("to");
        replace().unwrap();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn leases_are_checked_after_the_picker_and_end_at_window_close() {
        let dir = scratch("leases");
        let path = dir.join("Résumé.pdf");
        fs::write(&path, b"original").unwrap();
        let held = Leases::default();
        held.watch("A");
        held.watch("B");
        held.publish("B", b"[]").unwrap();
        let picked_in_b = open_paths(b"[]").unwrap();
        let sources = serde_json::to_vec(&[&path]).unwrap();
        held.publish("A", &sources).unwrap();
        let replace = || held.write(&path, b"copy", &picked_in_b, false);
        assert_eq!(replace().unwrap_err().kind, ErrorKind::IsOpen);
        assert!(held.publish("A", b"[null]").is_err());
        assert!(replace().is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        held.forget("A");
        held.publish("A", &sources).unwrap();
        replace().unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"copy");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_transient_source_can_include_line_breaks_and_aliases() {
        let dir = scratch("transient");
        let source = dir.join("one\ntwo.pdf");
        let alias = dir.join("alias.pdf");
        fs::write(&source, b"original").unwrap();
        std::os::unix::fs::symlink(&source, &alias).unwrap();
        let paths = open_paths(&serde_json::to_vec(&[&alias]).unwrap()).unwrap();
        fs::remove_file(alias).unwrap();
        let err = Leases::default()
            .write(&source, b"copy", &paths, false)
            .unwrap_err();
        assert_eq!(err.kind, ErrorKind::IsOpen);
        assert_eq!(fs::read(&source).unwrap(), b"original");
        assert!(open_paths(b"relative.pdf").is_err());
        assert!(open_paths(br#"["relative.pdf"]"#).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn an_open_file_is_the_same_in_any_case_or_slash() {
        let dir = scratch("open-case");
        let a = dir.join("Open File.pdf");
        fs::write(&a, b"%PDF-1.4 a").unwrap();
        let open = vec![a.to_string_lossy().replace('\\', "/").to_uppercase()];
        assert!(is_open(&dir.join("open file.PDF"), &open));
        let _ = fs::remove_dir_all(&dir);
    }

    /// P9: one document open from a share made every save fail, in every
    /// window. None of these servers exists: nothing here may ask them.
    #[cfg(windows)]
    #[test]
    fn a_document_open_from_a_share_does_not_block_saving() {
        let dir = scratch("share");
        let report = r"\\paperwren-test-save\team\Reports\report.pdf";
        let open = open_paths(&serde_json::to_vec(&[report]).unwrap()).unwrap();
        assert_eq!(open, vec![report.to_owned()]);
        // A device is still not a file.
        assert!(open_paths(br#"["\\\\.\\pipe\\report.pdf"]"#).is_err());

        let leases = Leases::default();
        leases.watch("main");
        leases
            .publish("main", &serde_json::to_vec(&[report]).unwrap())
            .unwrap();
        let copy = dir.join("report.pdf");
        for bytes in [b"first".as_slice(), b"again"] {
            leases.write(&copy, bytes, &open, false).unwrap();
            assert_eq!(fs::read(&copy).unwrap(), bytes);
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_file_on_a_share_is_known_by_its_names() {
        let source = Path::new(r"\\paperwren-test-save\team\Reports\report.pdf");
        // As a mapped drive, or the share itself, resolves.
        let real = Path::new(r"\\?\UNC\Paperwren-Test-Save\Team\reports\Report.PDF");
        for given in [
            r"Z:\Reports\report.pdf",
            r"//paperwren-test-save/team/Reports/report.pdf",
        ] {
            assert!(is_share_file(Path::new(given), real, source), "{given}");
        }
        // Another file there, and one of the same name on this computer.
        for other in [
            r"\\?\UNC\paperwren-test-save\team\Reports\other.pdf",
            r"\\?\UNC\paperwren-test-save\private\Reports\report.pdf",
            r"\\?\C:\Reports\report.pdf",
        ] {
            assert!(
                !is_share_file(Path::new(other), Path::new(other), source),
                "{other}"
            );
        }
    }

    #[test]
    fn a_strange_ending_may_be_kept_but_not_changed() {
        let dir = scratch("strange");
        let odd = dir.join("letter.dat");
        fs::write(&odd, b"hello").unwrap();
        // Nobody chose it: not the page's to rename.
        assert!(rename(odd.to_str().unwrap(), "note.dat").is_err());
        crate::chosen::note(&odd);
        for other in ["note.exe", "note.bat", "note"] {
            let err = rename(odd.to_str().unwrap(), other).unwrap_err();
            assert_eq!(err.kind, ErrorKind::InvalidName, "{other}");
        }
        let to = rename(odd.to_str().unwrap(), "note.dat").unwrap();
        assert_eq!(fs::read(to).unwrap(), b"hello");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extension_for_the_dialog() {
        assert_eq!(extension_of("x.PDF").as_deref(), Some("pdf"));
        assert_eq!(extension_of("pages.zip").as_deref(), Some("zip"));
        assert_eq!(extension_of("noext"), None);
    }

    #[test]
    fn rejects_bidi_and_padded_reserved_names() {
        for bad in [
            "report\u{202E}fdp.txt",
            "\u{2066}report.pdf",
            "report\u{200E}.pdf",
            "report\u{200F}.pdf",
            "report\u{061C}.pdf",
            "\u{FEFF}report.pdf",
            "con .pdf",
            "CON  .txt",
            "aux .pdf",
            "lpt1 .md",
        ] {
            let err = valid_name(bad).unwrap_err();
            assert_eq!(err.kind, ErrorKind::InvalidName, "{bad:?}");
        }
    }

    #[test]
    fn blocks_unsafe_active_extension_swaps() {
        let dir = scratch("active-swap");
        let notes = dir.join("notes.txt");
        fs::write(&notes, b"hello").unwrap();
        for unsafe_name in [
            "notes.html",
            "notes.HTM",
            "notes.xhtml",
            "notes.svg",
            "notes.docm",
            "notes.XLSM",
            "notes.xlsb",
            "notes.pptm",
            "notes.csproj",
            "notes.gradle",
        ] {
            let err = rename(notes.to_str().unwrap(), unsafe_name).unwrap_err();
            assert_eq!(err.kind, ErrorKind::InvalidName, "{unsafe_name}");
        }
        assert!(notes.exists());

        // Keeping the exact same active extension is still allowed.
        let docm = dir.join("macro.docm");
        fs::write(&docm, b"PK").unwrap();
        let renamed = rename(docm.to_str().unwrap(), "Updated.DOCM").unwrap();
        assert_eq!(renamed, dir.join("Updated.DOCM"));
        // Swapping to a different active extension is refused.
        assert_eq!(
            rename(renamed.to_str().unwrap(), "Updated.xlsm")
                .unwrap_err()
                .kind,
            ErrorKind::InvalidName
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn never_overwrites_a_symlink_pointing_to_the_source_file() {
        let dir = scratch("symlink-same");
        let a = dir.join("first.pdf");
        fs::write(&a, b"%PDF-1.4 a").unwrap();
        let alias = dir.join("alias.pdf");
        std::os::unix::fs::symlink(&a, &alias).unwrap();

        let err = rename(a.to_str().unwrap(), "alias.pdf").unwrap_err();
        assert_eq!(err.kind, ErrorKind::Exists);
        assert!(a.exists());
        assert!(alias.symlink_metadata().unwrap().file_type().is_symlink());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_copy_preserves_existing_file_on_staging_or_rename_failure() {
        let dir = scratch("copy-preserve");
        let target = dir.join("important.pdf");
        fs::write(&target, b"%PDF-1.4 original").unwrap();

        // Staging fails: existing destination stays intact, error propagates.
        let err = write_copy_with(
            &target,
            b"%PDF-1.4 replacement",
            |_, _| Err(std::io::Error::other("disk full")),
            |from, to| std::fs::rename(from, to),
        )
        .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::Other);
        assert_eq!(fs::read(&target).unwrap(), b"%PDF-1.4 original");

        // Rename fails: staged temp file is removed, existing destination stays intact.
        let err = write_copy_with(&target, b"%PDF-1.4 replacement", write_beside, |_, _| {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "locked",
            ))
        })
        .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);
        assert_eq!(fs::read(&target).unwrap(), b"%PDF-1.4 original");
        let names: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["important.pdf".to_owned()]);

        // Non-existent destination falls back to exclusive creation when staging fails.
        let fresh = dir.join("fresh.pdf");
        write_copy_with(
            &fresh,
            b"%PDF-1.4 fresh",
            |_, _| {
                Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "no temp files",
                ))
            },
            |from, to| std::fs::rename(from, to),
        )
        .unwrap();
        assert_eq!(fs::read(&fresh).unwrap(), b"%PDF-1.4 fresh");

        let _ = fs::remove_dir_all(&dir);
    }
}
