//! Paperwren core: storage for settings/recents and housekeeping for
//! managed "Open with" copies. On a computer a whole document is read
//! here (`read_document`, `document_info`), not through the fs plugin:
//! on Linux and macOS the plugin's `**` scope never matches a folder
//! whose name starts with a dot, so a document in `~/.cache/...` could
//! not be opened (#107). On a phone MainActivity transfers `content://`
//! URIs and managed copies. A large PDF is read a piece at a time
//! instead (`read_file_range`), so it is never held whole in memory.
//!
//! Security boundary: the storage commands touch only two
//! directories the app owns (`app_data/store`, and `app_data/imports`
//! or, on Android, `files/imports`, where MainActivity writes copies)
//! and validate keys and relative paths before building a path.
//! The desktop hand-off commands (`open.rs`) are the one exception:
//! they take the absolute path of the user's document, and accept it
//! only if it is an existing file of a document type the app opens, or
//! the very file the person chose. A file on a network share is reached
//! only once the person chose something there (chosen.rs). On a computer
//! these commands are all the page has: the fs plugin is there on a phone
//! only, and the system's picker is shown from here (`pick_files`).
//! The two desktop writes (`save.rs`) are asked for by the reader: a
//! copy saved where the system's save dialog says, and a rename of the
//! document on show within its folder. Listing a folder the reader chose
//! (`folder.rs`) reads names, sizes and dates only, in one call instead of
//! one per file. Reading a document whole or a piece of it
//! (`read_document`, `document_info`, `read_file_range`, `file_size`)
//! and listing the files beside one (`files_beside`) take, on a
//! computer, the same validated document path as the hand-offs; on a
//! phone, only a managed copy inside the imports directory, never
//! another of the app's own files.
//!
//! On a computer none of these takes a path inside the app's own
//! folders (its data, settings, cache, and the webview's data there),
//! once links are resolved: the page has no business reading, listing
//! or renaming them as documents. Managed copies (imports) are the one
//! exception for reading and hand-offs: they are the reader's documents.
//! Folder listing and renaming are desktop commands; a phone answers
//! them with an error, as it does the other hand-offs.

#[cfg_attr(mobile, allow(dead_code))]
mod chosen;
mod error;
// On a phone only part of these is used: the rest are desktop commands.
#[cfg_attr(mobile, allow(dead_code))]
mod folder;
mod imports;
#[cfg_attr(mobile, allow(dead_code))]
mod open;
#[cfg(desktop)]
mod placement;
#[cfg_attr(mobile, allow(dead_code))]
mod save;
mod store;
mod trace;
#[cfg_attr(mobile, allow(dead_code))]
mod waiting;
#[cfg_attr(mobile, allow(dead_code))]
mod windows;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde_json::Value;
use tauri::Manager;

use error::{AppError, AppResult};
use waiting::Waiting;

/// Size cap for managed copies before the oldest are evicted.
const IMPORTS_MAX_BYTES: u64 = 250 * 1024 * 1024;

/// The most one `read_file_range` call answers with. pdf.js asks for a
/// few 64 KiB pieces at a time; a bound here means no request can make
/// the app hold a large file whole.
const RANGE_MAX_BYTES: u32 = 4 * 1024 * 1024;

/// Maximum open file handles kept for repeated `read_file_range` chunks.
const RANGE_CACHE_CAP: usize = 8;

/// Idle time after which a cached `read_file_range` handle is evicted.
const RANGE_CACHE_IDLE: Duration = Duration::from_secs(30);

/// The largest document `read_document` reads whole: the same 250 MiB as
/// `MAX_WHOLE_READ_BYTES` in src/lib/formats.ts. A larger one is refused
/// before any of it is read.
const WHOLE_READ_MAX_BYTES: u64 = 250 * 1024 * 1024;

/// How many files `files_beside` lists: the folder of the document
/// itself, no deeper, and no more names than the page keeps
/// (`FOLDER_LIMITS.files` in src/lib/backend.ts).
#[cfg(desktop)]
const BESIDE_LIMITS: folder::Limits = folder::Limits {
    files: 2000,
    folders: 1,
    depth: 0,
};

#[derive(Clone, Copy, PartialEq, Eq)]
struct FileStamp {
    len: u64,
    modified: Option<SystemTime>,
    #[cfg(unix)]
    id: (u64, u64),
}

impl FileStamp {
    fn from_meta(meta: &std::fs::Metadata) -> Self {
        #[cfg(unix)]
        let id = {
            use std::os::unix::fs::MetadataExt;
            (meta.dev(), meta.ino())
        };
        Self {
            len: meta.len(),
            modified: meta.modified().ok(),
            #[cfg(unix)]
            id,
        }
    }
}

struct RangeEntry {
    raw_path: String,
    canonical: PathBuf,
    stamp: FileStamp,
    file: Arc<std::fs::File>,
    last_used: Instant,
}

/// Small bounded LRU cache of validated open files for `read_file_range`.
/// Repeated 256 KiB chunks reuse the open handle with positional reads
/// instead of re-canonicalizing and re-opening the file on every chunk.
struct RangeCache(Mutex<Vec<RangeEntry>>);

impl RangeCache {
    fn new() -> Self {
        Self(Mutex::new(Vec::new()))
    }

    fn invalidate_path(&self, path: &Path) {
        let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|e| e.canonical != path && Path::new(&e.raw_path) != path);
    }

    fn invalidate_all(&self) {
        let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
        entries.clear();
    }

    /// Close the files not read for `RANGE_CACHE_IDLE`. Without this an
    /// idle file stayed open until the next piece of any PDF was read: on
    /// Windows its folder could not be renamed, nor a USB drive ejected.
    fn prune_idle_at(&self, now: Instant) {
        let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
        prune_idle(&mut entries, now);
    }

    fn read_range<F>(&self, path: &str, offset: u64, length: u64, resolve: F) -> AppResult<Vec<u8>>
    where
        F: FnOnce(&str) -> AppResult<PathBuf>,
    {
        self.read_range_at(path, offset, length, Instant::now(), resolve)
    }

    fn read_range_at<F>(
        &self,
        path: &str,
        offset: u64,
        length: u64,
        now: Instant,
        resolve: F,
    ) -> AppResult<Vec<u8>>
    where
        F: FnOnce(&str) -> AppResult<PathBuf>,
    {
        // Fast path: reuse an already-validated handle when the path still
        // refers to a non-symlink file with the exact same size and mtime
        // (and device/inode on Unix).
        let hit = {
            let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
            prune_idle(&mut entries, now);
            entries
                .iter()
                .find(|e| e.raw_path == path)
                .map(|e| (Arc::clone(&e.file), e.canonical.clone(), e.stamp))
        };
        if let Some((file, canonical, stamp)) = hit {
            let still_same = std::fs::symlink_metadata(path).ok().is_some_and(|m| {
                !m.file_type().is_symlink() && m.is_file() && FileStamp::from_meta(&m) == stamp
            });
            if still_same {
                {
                    let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(entry) = entries.iter_mut().find(|e| e.raw_path == path) {
                        entry.last_used = now;
                    }
                }
                if let Ok(bytes) = read_range_from_file(&file, stamp.len, offset, length) {
                    return Ok(bytes);
                }
            }
            self.invalidate_path(&canonical);
        }

        // Cache miss or stale metadata: resolve and validate through `resolve`.
        let canonical = resolve(path)?;
        let expected_stamp = FileStamp::from_meta(&std::fs::metadata(&canonical)?);

        // Another spelling of the same canonical file may already be cached.
        let by_canonical = {
            let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
            prune_idle(&mut entries, now);
            if let Some(entry) = entries
                .iter_mut()
                .find(|e| e.canonical == canonical && e.stamp == expected_stamp)
            {
                entry.last_used = now;
                Some(Arc::clone(&entry.file))
            } else {
                None
            }
        };
        if let Some(file) = by_canonical {
            if let Ok(bytes) = read_range_from_file(&file, expected_stamp.len, offset, length) {
                return Ok(bytes);
            }
            self.invalidate_path(&canonical);
        }

        let file = Arc::new(std::fs::File::open(&canonical)?);
        let stamp = FileStamp::from_meta(&file.metadata()?);
        {
            let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
            prune_idle(&mut entries, now);
            entries.retain(|e| e.raw_path != path && e.canonical != canonical);
            if entries.len() >= RANGE_CACHE_CAP {
                if let Some((oldest, _)) =
                    entries.iter().enumerate().min_by_key(|(_, e)| e.last_used)
                {
                    entries.swap_remove(oldest);
                }
            }
            entries.push(RangeEntry {
                raw_path: path.to_owned(),
                canonical: canonical.clone(),
                stamp,
                file: Arc::clone(&file),
                last_used: now,
            });
        }
        match read_range_from_file(&file, stamp.len, offset, length) {
            Ok(bytes) => Ok(bytes),
            Err(err) => {
                self.invalidate_path(&canonical);
                Err(err.into())
            }
        }
    }
}

fn prune_idle(entries: &mut Vec<RangeEntry>, now: Instant) {
    entries.retain(|e| now.saturating_duration_since(e.last_used) <= RANGE_CACHE_IDLE);
}

fn read_positional(file: &std::fs::File, offset: u64, buf: &mut [u8]) -> std::io::Result<usize> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileExt;
        file.seek_read(buf, offset)
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::FileExt;
        file.read_at(buf, offset)
    }
}

/// Read up to `length` bytes from `file` starting at `offset`, clamping
/// the initial allocation to the bytes actually remaining in the file.
fn read_range_from_file(
    file: &std::fs::File,
    file_len: u64,
    offset: u64,
    length: u64,
) -> std::io::Result<Vec<u8>> {
    let want = file_len.saturating_sub(offset).min(length) as usize;
    if want == 0 {
        return Ok(Vec::new());
    }
    let mut buf = vec![0u8; want];
    let mut filled = 0;
    while filled < want {
        match read_positional(file, offset + filled as u64, &mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }
    buf.truncate(filled);
    Ok(buf)
}

/// The largest copy `save_as` writes. What the app makes (a filled-in
/// form, pages put together) is far smaller; the bound keeps a page from
/// asking for a write of any size.
#[cfg(desktop)]
const SAVE_MAX_BYTES: usize = 512 * 1024 * 1024;

/// The error a phone gives for a command only a computer has.
#[cfg(not(desktop))]
fn desktop_only() -> AppError {
    AppError::new(error::ErrorKind::Path, "not available on mobile")
}

/// Tells a window that documents are waiting for it in `Waiting`.
#[cfg(desktop)]
const OPEN_EVENT: &str = "paperwren-open";

fn data_dir(app: &tauri::AppHandle, leaf: &str) -> AppResult<PathBuf> {
    Ok(app.path().app_data_dir()?.join(leaf))
}

/// Where the managed copies live. On Android, MainActivity writes them
/// to `Context.filesDir/imports`, and `filesDir` is `<dataDir>/files`,
/// while Tauri's `app_data_dir()` there is `<dataDir>` itself. Looking
/// in `app_data_dir()/imports` found nothing, so copies were never
/// pruned, removed or cleared and the app's data grew without bound.
#[cfg(target_os = "android")]
fn imports_dir(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().app_data_dir()?.join("files").join("imports"))
}

#[cfg(not(target_os = "android"))]
fn imports_dir(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    data_dir(app, "imports")
}

/// A panic ends the app at once (release builds abort), and on a phone
/// it just disappears. Record the kind of failure, without thread names,
/// file paths or document content from a panic message, in the note that
/// MainActivity reads at the next start (`last-crash.txt` in
/// `Context.filesDir`, which is `<dataDir>/files` as for the imports),
/// then let the default hook log it as before.
#[cfg(target_os = "android")]
fn note_panics(files: PathBuf) {
    const MAX_NOTE: u64 = 64 * 1024;
    let _ = std::fs::create_dir_all(&files);
    let note = files.join("last-crash.txt");
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        use std::io::Write;
        let full = matches!(std::fs::metadata(&note), Ok(m) if m.len() > MAX_NOTE);
        if !full {
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&note)
            {
                let _ = file.write_all(b"Rust panic\n\n");
            }
        }
        previous(info);
    }));
}

/// Run blocking filesystem work off the async runtime's workers so a
/// large directory walk can never stall IPC (or the UI on Android).
async fn blocking<T, F>(f: F) -> AppResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> AppResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::new(error::ErrorKind::Io, e.to_string()))?
}

#[tauri::command]
async fn store_get(
    app: tauri::AppHandle,
    key: String,
    documents: Option<bool>,
) -> AppResult<Value> {
    let dir = data_dir(&app, "store")?;
    if documents == Some(true) {
        return blocking(move || store::document_keys(&dir, &key)).await;
    }
    blocking(move || store::get(&dir, &key)).await
}

/// Only a successful write tells a computer's other windows to read the
/// key again (windows.rs). A stale expectation leaves the key untouched.
#[tauri::command]
async fn store_set(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    key: String,
    value: Value,
    expected: Option<store::Expected>,
) -> AppResult<bool> {
    let dir = data_dir(&app, "store")?;
    #[cfg(desktop)]
    let changed_key = key.clone();
    let written = blocking(move || {
        let written = store::set_if(&dir, &key, &value, expected.as_ref())?;
        #[cfg(desktop)]
        if written && chosen::NAMED_IN.contains(&key.as_str()) {
            chosen::keep(&dir, false);
        }
        Ok(written)
    })
    .await?;
    #[cfg(desktop)]
    if written {
        windows::store_written(&app, webview.label(), &changed_key);
    }
    #[cfg(not(desktop))]
    let _ = webview;
    Ok(written)
}

#[tauri::command]
async fn imports_stats(app: tauri::AppHandle) -> AppResult<imports::Stats> {
    let root = imports_dir(&app)?;
    blocking(move || Ok(imports::stats(&root))).await
}

#[tauri::command]
async fn imports_clear(app: tauri::AppHandle) -> AppResult<()> {
    let root = imports_dir(&app)?;
    blocking(move || {
        windows::with_single_window(&app, || {
            app.state::<RangeCache>().invalidate_all();
            imports::clear(&root)
        })
    })
    .await
}

#[tauri::command]
async fn imports_remove(app: tauri::AppHandle, paths: Vec<String>) -> AppResult<u64> {
    let root = imports_dir(&app)?;
    blocking(move || {
        windows::with_single_window(&app, || {
            app.state::<RangeCache>().invalidate_all();
            imports::remove(&root, &paths)
        })
    })
    .await
}

/// `keep` lists the managed copies still referenced by recents,
/// relative to the imports directory.
#[tauri::command]
async fn imports_prune(
    app: tauri::AppHandle,
    keep: Vec<String>,
) -> AppResult<imports::PruneReport> {
    let root = imports_dir(&app)?;
    blocking(move || {
        windows::with_single_window(&app, || {
            app.state::<RangeCache>().invalidate_all();
            Ok(imports::prune(
                &root,
                &keep,
                IMPORTS_MAX_BYTES,
                SystemTime::now(),
            ))
        })
    })
    .await
}

/// The app's own folders, as the file system writes them once links are
/// resolved, so a resolved path can be compared with them. Found once:
/// they do not move while the app runs.
#[cfg(desktop)]
struct Private {
    /// Data, local data (on Windows the webview's data is in it, under
    /// EBWebView), settings, cache; on macOS the webview's data too.
    dirs: Vec<PathBuf>,
    /// The managed copies, inside the data folder.
    imports: Option<PathBuf>,
}

#[cfg(desktop)]
fn private_dirs(app: &tauri::AppHandle) -> &'static Private {
    static PRIVATE: std::sync::OnceLock<Private> = std::sync::OnceLock::new();
    PRIVATE.get_or_init(|| {
        let paths = app.path();
        #[allow(unused_mut)]
        let mut wanted: Vec<PathBuf> = [
            paths.app_data_dir(),
            paths.app_local_data_dir(),
            paths.app_config_dir(),
            paths.app_cache_dir(),
        ]
        .into_iter()
        .flatten()
        .collect();
        #[cfg(target_os = "macos")]
        if let Ok(home) = paths.home_dir() {
            wanted.push(
                home.join("Library")
                    .join("WebKit")
                    .join(&app.config().identifier),
            );
        }
        let mut dirs: Vec<PathBuf> = Vec::new();
        for dir in wanted.iter().filter_map(|d| resolved(d)) {
            if !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
        let imports = imports_dir(app).ok().and_then(|d| resolved(&d));
        Private { dirs, imports }
    })
}

/// `dir` once links are resolved, or, while it is not made yet, its
/// deepest existing ancestor's resolved form with the remaining
/// components appended: a path that does not exist yet still compares
/// against canonicalized private folders.
#[cfg(desktop)]
fn resolved(path: &Path) -> Option<PathBuf> {
    if let Ok(real) = path.canonicalize() {
        return Some(real);
    }
    let mut tail = Vec::new();
    let mut cur = path;
    while let Some(name) = cur.file_name() {
        tail.push(name.to_os_string());
        cur = cur.parent()?;
        if let Ok(mut real) = cur.canonicalize() {
            for part in tail.into_iter().rev() {
                real.push(part);
            }
            return Some(real);
        }
    }
    None
}

/// Whether the resolved path `real` is one of the app's own files (or
/// folders). A managed copy counts as the reader's when `copies` says so.
#[cfg(desktop)]
fn is_private(real: &Path, private: &Private, copies: bool) -> bool {
    if copies {
        if let Some(imports) = &private.imports {
            if real.starts_with(imports) {
                return false;
            }
        }
    }
    private.dirs.iter().any(|dir| real.starts_with(dir))
}

/// An error for a path inside the app's own folders (`is_private`).
#[cfg(desktop)]
fn not_private(app: &tauri::AppHandle, real: &Path, copies: bool) -> AppResult<()> {
    refuse_private(real, private_dirs(app), copies)
}

/// `not_private` against folders the caller names (tests name their own).
#[cfg(desktop)]
fn refuse_private(real: &Path, private: &Private, copies: bool) -> AppResult<()> {
    if is_private(real, private, copies) {
        return Err(AppError::new(
            error::ErrorKind::Path,
            "that is one of the app's own files",
        ));
    }
    Ok(())
}

/// The documents in a folder the reader chose to browse, with the
/// sub-folder each is in and its size and date: one answer, read off the
/// main thread (folder.rs). `extensions` are the types the app opens:
/// any other the page names is dropped. A computer only: a phone lists
/// a folder through MainActivity.
#[tauri::command]
async fn list_folder(
    app: tauri::AppHandle,
    path: String,
    extensions: Vec<String>,
    limits: folder::Limits,
) -> AppResult<folder::Listing> {
    #[cfg(desktop)]
    {
        let extensions: std::collections::HashSet<String> = extensions
            .into_iter()
            .take(500)
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| open::is_allowed_extension(e))
            .collect();
        blocking(move || {
            let root = PathBuf::from(path);
            if !root.is_absolute() {
                return Err(AppError::new(
                    error::ErrorKind::Path,
                    "path is not absolute",
                ));
            }
            // A folder on a share is reached only where the person picked
            // it, or something beside it (chosen.rs).
            if !open::may_reach(&root) {
                return Err(AppError::new(
                    error::ErrorKind::Path,
                    "not a path on this computer",
                ));
            }
            let real = root.canonicalize()?;
            // A mapped network drive resolves to `\\?\UNC\...` (open.rs).
            if !open::may_read(&root, &real) {
                return Err(AppError::new(
                    error::ErrorKind::Path,
                    "not a path on this computer",
                ));
            }
            not_private(&app, &real, false)?;
            folder::scan(&root, &extensions, limits, &private_dirs(&app).dirs)
        })
        .await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, path, extensions, limits);
        Err(desktop_only())
    }
}

/// A document the page may read a piece of. On a computer it is the
/// reader's own document: an absolute path to an existing file of a
/// type the app opens (open.rs), not one of the app's own files. On a
/// phone the page reads only managed copies this way (a `content://`
/// document goes through MainActivity), so only a file inside the
/// imports directory, once links are resolved, is accepted. It touches
/// the disk: call it inside `blocking`. Answers the resolved path, so
/// the file read is the one checked.
fn readable(app: &tauri::AppHandle, path: &str) -> AppResult<PathBuf> {
    #[cfg(desktop)]
    {
        readable_in(path, private_dirs(app))
    }
    #[cfg(not(desktop))]
    {
        let root = imports_dir(app)?.canonicalize()?;
        let file = PathBuf::from(path).canonicalize()?;
        if !file.starts_with(&root) || !file.is_file() {
            return Err(AppError::new(error::ErrorKind::Path, "not a managed copy"));
        }
        Ok(file)
    }
}

/// Up to `length` bytes of a document from `offset`, as raw bytes (no
/// JSON). Fewer at the end of the file, none past it. pdf.js reads a
/// large PDF this way: the pages it draws, and little else. Repeated
/// chunks reuse a bounded open-file LRU cache (`RangeCache`) with
/// positional reads off the async workers.
#[tauri::command]
async fn read_file_range(
    app: tauri::AppHandle,
    path: String,
    offset: u64,
    length: u32,
) -> AppResult<tauri::ipc::Response> {
    let length = u64::from(length.min(RANGE_MAX_BYTES));
    let bytes = blocking(move || {
        app.state::<RangeCache>()
            .read_range(&path, offset, length, |p| readable(&app, p))
    })
    .await?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// The size of a document `read_file_range` may read. Asked once as a
/// document opens, so files left idle by documents read before are
/// closed here too.
#[tauri::command]
async fn file_size(app: tauri::AppHandle, path: String) -> AppResult<u64> {
    blocking(move || {
        app.state::<RangeCache>().prune_idle_at(Instant::now());
        let target = readable(&app, &path)?;
        Ok(std::fs::metadata(&target)?.len())
    })
    .await
}

/// The page is done reading `path` a piece at a time (the document
/// closed, or it is read whole after all): the open file kept for it
/// (`RangeCache`) is closed now, not at the next read of another PDF.
/// On Windows a file held open keeps its folder from being renamed and
/// a USB drive from being ejected. Nothing is checked: it only closes.
#[tauri::command]
async fn close_file_range(app: tauri::AppHandle, path: String) -> AppResult<()> {
    blocking(move || {
        let cache = app.state::<RangeCache>();
        cache.invalidate_path(Path::new(&path));
        cache.prune_idle_at(Instant::now());
        Ok(())
    })
    .await
}

/// The desktop half of `readable`, against folders the caller names.
/// Nothing here looks at the names of the folders on the way: a
/// document under `~/.cache` or `~/.var` is read like any other (#107).
/// What keeps `~/.ssh` and the like out is the document type, checked
/// on the name given and on the file a link leads to (open.rs).
#[cfg(desktop)]
fn readable_in(path: &str, private: &Private) -> AppResult<PathBuf> {
    let found = open::checked(path)?;
    refuse_private(&found.real, private, true)?;
    Ok(found.real)
}

/// The whole of the file at `path`, or an error when it is larger than
/// `cap`. The length is taken from the open file, and the read stops one
/// byte past `cap`, so a file that grows meanwhile is refused too, never
/// read without bound.
fn read_whole(path: &Path, cap: u64) -> AppResult<Vec<u8>> {
    use std::io::Read;
    let too_large = || AppError::new(error::ErrorKind::Io, "file too large");
    let file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    if len > cap {
        return Err(too_large());
    }
    let mut bytes = Vec::with_capacity(len as usize);
    file.take(cap + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > cap {
        return Err(too_large());
    }
    Ok(bytes)
}

/// The whole of a document, as raw bytes (no JSON), up to
/// `WHOLE_READ_MAX_BYTES`. Checked by `readable`, like
/// `read_file_range`. On a computer the page reads every document this
/// way: the fs plugin refused any path through a dot folder on Linux and
/// macOS (#107). Read off the async workers.
#[tauri::command]
async fn read_document(app: tauri::AppHandle, path: String) -> AppResult<tauri::ipc::Response> {
    let bytes = blocking(move || {
        let target = readable(&app, &path)?;
        read_whole(&target, WHOLE_READ_MAX_BYTES)
    })
    .await?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// A document's size and when it last changed.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
struct DocumentInfo {
    size: u64,
    /// Milliseconds since 1970, as the fs plugin's `stat` gave `mtime`;
    /// None where the system does not keep it.
    modified: Option<u64>,
}

impl DocumentInfo {
    fn of(meta: &std::fs::Metadata) -> Self {
        Self {
            size: meta.len(),
            modified: meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64),
        }
    }
}

/// The size and date of a file the reader opened: the size to warn about
/// a very large file before it is read, the date to see that it changed
/// on disk. On a computer any type is answered (`statable_in`), so a
/// dropped file of a type the app does not know is still warned about,
/// and the page never needs the fs plugin's `stat`, which runs on the
/// main thread. On a phone, only what `readable` takes.
#[tauri::command]
async fn document_info(app: tauri::AppHandle, path: String) -> AppResult<DocumentInfo> {
    blocking(move || {
        #[cfg(desktop)]
        let target = statable_in(&path, private_dirs(&app))?;
        #[cfg(not(desktop))]
        let target = readable(&app, &path)?;
        Ok(DocumentInfo::of(&std::fs::metadata(&target)?))
    })
    .await
}

/// A file whose size and date may be told: an absolute path to an
/// existing file that may be reached (`open::may_reach`), not one of the
/// app's own once links are resolved. Its type is not asked: a size and a
/// date say nothing a file's bytes would.
#[cfg(desktop)]
fn statable_in(path: &str, private: &Private) -> AppResult<PathBuf> {
    let given = PathBuf::from(path);
    if !given.is_absolute() {
        return Err(AppError::new(
            error::ErrorKind::Path,
            "path is not absolute",
        ));
    }
    if !open::may_reach(&given) {
        return Err(AppError::new(
            error::ErrorKind::Path,
            "not a path on this computer",
        ));
    }
    let real = given.canonicalize()?;
    if !open::may_read(&given, &real) {
        return Err(AppError::new(
            error::ErrorKind::Path,
            "not a path on this computer",
        ));
    }
    if !real.is_file() {
        return Err(AppError::new(error::ErrorKind::NotFound, "no such file"));
    }
    refuse_private(&real, private, true)?;
    Ok(real)
}

/// The files beside a document the page may read, in its own folder and
/// no deeper, whose extension is one of `extensions` (and a type the app
/// opens): for a picture, the others to step through. The folder is the
/// one of the path as given, so the paths match the ones the page builds.
#[cfg(desktop)]
fn beside_in(
    path: &str,
    extensions: &std::collections::HashSet<String>,
    private: &Private,
) -> AppResult<Vec<folder::Found>> {
    let found = open::checked(path)?;
    refuse_private(&found.real, private, true)?;
    let Some(dir) = found.path.parent() else {
        return Err(AppError::new(error::ErrorKind::Path, "no folder"));
    };
    let real_dir = dir.canonicalize()?;
    if !open::may_read(dir, &real_dir) {
        return Err(AppError::new(
            error::ErrorKind::Path,
            "not a path on this computer",
        ));
    }
    refuse_private(&real_dir, private, false)?;
    folder::list(dir, extensions, BESIDE_LIMITS, &private.dirs)
}

/// The files beside a document (`beside_in`), read off the main thread.
/// A computer only: a phone is handed one file, not the folder around it.
#[tauri::command]
async fn files_beside(
    app: tauri::AppHandle,
    path: String,
    extensions: Vec<String>,
) -> AppResult<Vec<folder::Found>> {
    #[cfg(desktop)]
    {
        let extensions: std::collections::HashSet<String> = extensions
            .into_iter()
            .take(500)
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| open::is_allowed_extension(e))
            .collect();
        blocking(move || beside_in(&path, &extensions, private_dirs(&app))).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, path, extensions);
        Err(desktop_only())
    }
}

/// Documents the app was asked to open (a double-clicked file, "Open
/// with Paperwren", a new window's first tabs) since the asking window
/// last took them: each is handed over once, to one window. Empty on
/// mobile, where the system delivers files through intents instead.
///
/// `refused` names the files a start asked for that cannot be opened, each
/// once and with the reason (gone, a program), so the page says so instead
/// of opening nothing without a word.
#[tauri::command]
fn launch_files(webview: tauri::Webview, waiting: tauri::State<'_, Waiting>) -> Launched {
    Launched {
        files: waiting.take(webview.label()),
        refused: waiting.take_refused(webview.label()),
    }
}

/// What `launch_files` answers.
#[derive(serde::Serialize)]
struct Launched {
    files: Vec<String>,
    refused: Vec<open::Refused>,
}

/// Whether `PAPERWREN_TRACE` asks for start-up timings (trace.rs). The web
/// layer asks once and sends its milestones only when this is true.
#[tauri::command]
fn trace_enabled() -> bool {
    trace::enabled()
}

/// A milestone the web layer reached, written to the trace with the
/// time since the process started.
#[tauri::command]
fn trace_mark(name: String) {
    trace::mark_web(&name);
}

/// Documents to open in the running app: keep them for the window
/// focused last (windows.rs), tell it, and bring it forward. With none,
/// it is only brought forward (Paperwren started again from its icon).
#[cfg(desktop)]
fn hand_over(app: &tauri::AppHandle, files: Vec<String>) {
    use tauri::Emitter;

    let label = windows::target(app);
    if !files.is_empty() {
        app.state::<Waiting>().add(&label, files);
        let target = tauri::EventTarget::webview_window(label.as_str());
        let _ = app.emit_to(target, OPEN_EVENT, ());
    }
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Paperwren was started again while it runs (a double-click on a
/// document in Explorer or a file manager, on Windows and Linux): that
/// second start ends at once and hands its documents here, so they
/// open as tabs in this window instead of in a second one.
///
/// This runs on the main thread, and on Windows the second start waits
/// for it (10 s at most, then it gives up). Checking each file reaches
/// the disk, which on a slow or sleeping network drive takes seconds, so
/// the window is brought forward at once, while the second start's right
/// to focus it holds, and the files are checked off the main thread.
#[cfg(desktop)]
fn second_launch(app: &tauri::AppHandle, argv: Vec<String>, cwd: String) {
    hand_over(app, Vec::new());
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        deliver(
            &app,
            open::launch_files_in(argv.into_iter().skip(1), Path::new(&cwd)),
        );
    });
}

/// Hand a later start's files to the window focused last, and tell it of
/// the ones that cannot be opened.
#[cfg(desktop)]
fn deliver(app: &tauri::AppHandle, launch: open::Launch) {
    use tauri::Emitter;
    if !launch.refused.is_empty() {
        // Said by the window the files would have gone to.
        let label = windows::target(app);
        app.state::<Waiting>().refuse(&label, launch.refused);
        if launch.files.is_empty() {
            let target = tauri::EventTarget::webview_window(label.as_str());
            let _ = app.emit_to(target, OPEN_EVENT, ());
        }
    }
    if !launch.files.is_empty() {
        hand_over(app, launch.files);
    }
}

/// macOS asked the app to open documents. The event comes on the main
/// thread; the files are checked off it (see `second_launch`).
#[cfg(target_os = "macos")]
fn opened(app: &tauri::AppHandle, urls: &[tauri::Url]) {
    let urls = urls.to_vec();
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || deliver(&app, open::opened_files(&urls)));
}

/// Open a document in the system's default app for its type. The
/// checks touch the disk, so they run off the async workers with the
/// hand-off itself. Passes the canonicalized path (`found.real`, with
/// Windows's verbatim prefix stripped for `explorer.exe`).
#[tauri::command]
async fn open_external(app: tauri::AppHandle, path: String) -> AppResult<()> {
    #[cfg(desktop)]
    {
        blocking(move || {
            let found = open::checked_for_hand_off(&path)?;
            not_private(&app, &found.real, true)?;
            let target = open::shell_path(&found.real);
            Ok(open::open_with_default(&target)?)
        })
        .await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, path);
        Err(desktop_only())
    }
}

/// Open the Windows page where the person chooses which app opens which
/// files (Settings, Files). On Windows only: elsewhere a file's own menu
/// in the file manager is the place.
#[tauri::command]
async fn open_default_apps() -> AppResult<()> {
    #[cfg(windows)]
    {
        blocking(|| Ok(open::open_default_apps()?)).await
    }
    #[cfg(not(windows))]
    {
        Err(AppError::new(error::ErrorKind::Path, "only on Windows"))
    }
}

/// Show a document in the system file manager.
#[tauri::command]
async fn reveal_in_folder(app: tauri::AppHandle, path: String) -> AppResult<()> {
    #[cfg(desktop)]
    {
        blocking(move || {
            let found = open::checked(&path)?;
            not_private(&app, &found.real, true)?;
            let target = open::shell_path(&found.real);
            Ok(open::reveal(&target)?)
        })
        .await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, path);
        Err(desktop_only())
    }
}

/// Rename the document on show, in its folder; returns its new path.
/// Neither the document nor the folder it is in may be one of the app's
/// own. A computer only: a phone renames through MainActivity.
#[tauri::command]
async fn rename_file(app: tauri::AppHandle, path: String, name: String) -> AppResult<String> {
    #[cfg(desktop)]
    {
        blocking(move || {
            let found = open::checked(&path)?;
            not_private(&app, &found.real, false)?;
            if let Some(folder) = found.path.parent() {
                not_private(&app, &folder.canonicalize()?, false)?;
            }
            app.state::<RangeCache>().invalidate_path(&found.real);
            let to = save::rename(&path, &name)?;
            // A file let in because the person chose it is still that file.
            if !open::is_document(&to) {
                chosen::note(&to);
            }
            to.to_str()
                .map(str::to_owned)
                .ok_or_else(|| AppError::new(error::ErrorKind::Path, "path is not text"))
        })
        .await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, path, name);
        Err(desktop_only())
    }
}

/// `%XX`-encoded text (the name travels in a header), decoded.
#[cfg_attr(mobile, allow(dead_code))]
fn percent_decoded(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// What the system's picker is to offer (`pick_files`).
#[derive(serde::Deserialize)]
#[cfg_attr(mobile, allow(dead_code))]
struct Pick {
    title: String,
    /// Kinds of file, by name and extensions ("*" for any). None: any file.
    filters: Vec<PickFilter>,
    multiple: bool,
    /// Ask for a folder instead.
    folder: bool,
}

#[derive(serde::Deserialize)]
#[cfg_attr(mobile, allow(dead_code))]
struct PickFilter {
    name: String,
    extensions: Vec<String>,
}

/// Ask for files, or a folder, in the system's picker, and answer their
/// paths; none when the reader cancels. Shown from here, so that what was
/// picked is known to be the person's own choice before the page hears of
/// it (chosen.rs). The dialog plugin's own command would also look at any
/// folder the page tells it to start in, a server's too. A computer only.
#[tauri::command]
async fn pick_files(
    app: tauri::AppHandle,
    window: tauri::Window,
    pick: Pick,
) -> AppResult<Vec<String>> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let mut dialog = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(&pick.title);
        for filter in &pick.filters {
            let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
            dialog = dialog.add_filter(&filter.name, &extensions);
        }
        blocking(move || {
            let picked = if pick.folder {
                dialog.blocking_pick_folder().into_iter().collect()
            } else if pick.multiple {
                dialog.blocking_pick_files().unwrap_or_default()
            } else {
                dialog.blocking_pick_file().into_iter().collect()
            };
            picked
                .into_iter()
                .map(|file| {
                    let path = file
                        .into_path()
                        .map_err(|e| AppError::new(error::ErrorKind::Path, e.to_string()))?;
                    let path = open::shell_path(&path);
                    chosen::note(&path);
                    path.into_os_string()
                        .into_string()
                        .map_err(|_| AppError::new(error::ErrorKind::Path, "path is not text"))
                })
                .collect()
        })
        .await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, window, pick);
        Err(desktop_only())
    }
}

/// Save bytes the app made (the body) as a new file where the reader
/// says, in the system's save dialog, suggesting the name in the
/// `x-name` header. Returns the path, or None when the reader cancels.
/// With `x-new-file`, even a confirmed replacement is refused.
/// `x-lease-only` updates this window's open paths without a picker or write.
///
/// The body is lent to the command by the IPC layer (`Request` holds
/// only a reference). Both the dialog and the disk write run off the
/// async workers via `blocking(...)`; the bytes are copied only once a
/// valid, non-open, non-private destination has been chosen, so cancels
/// and rejected picks never allocate a second copy.
///
/// The dialog belongs to the window that asked (`window`): on Windows it
/// is modal to it, and on Linux it opens over it, not behind.
#[tauri::command]
async fn save_as(
    app: tauri::AppHandle,
    window: tauri::Window,
    request: tauri::ipc::Request<'_>,
) -> AppResult<Option<String>> {
    #[cfg(desktop)]
    {
        let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
            return Err(AppError::new(
                error::ErrorKind::Io,
                "expected the file's bytes",
            ));
        };
        if bytes.len() > SAVE_MAX_BYTES {
            return Err(AppError::new(
                error::ErrorKind::Io,
                "the copy is too large to save",
            ));
        }
        let leases = app.state::<save::Leases>().inner().clone();
        if request.headers().contains_key("x-lease-only") {
            let from = window.label().to_owned();
            let snapshot = bytes.to_vec();
            blocking(move || leases.publish(&from, &snapshot)).await?;
            return Ok(None);
        }
        let name = request
            .headers()
            .get("x-name")
            .and_then(|v| v.to_str().ok())
            .and_then(percent_decoded)
            .and_then(|n| save::valid_name(&n).ok())
            .unwrap_or_else(|| "Untitled".to_owned());
        // The files the reader has open: a copy never goes over one of them.
        let open = request
            .headers()
            .get("x-open")
            .and_then(|v| v.to_str().ok())
            .and_then(percent_decoded)
            .ok_or_else(|| AppError::new(error::ErrorKind::Path, "missing open files"))?;
        let new_file = request.headers().contains_key("x-new-file");
        use tauri_plugin_dialog::DialogExt;
        let mut dialog = app.dialog().file().set_parent(&window).set_file_name(&name);
        if let Some(ext) = save::extension_of(&name) {
            dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
        }
        let check_app = app.clone();
        let picked = blocking(move || {
            let open = save::open_paths(open.as_bytes())?;
            let Some(picked) = dialog.blocking_save_file() else {
                return Ok(None);
            };
            let path = picked
                .into_path()
                .map_err(|e| AppError::new(error::ErrorKind::Path, e.to_string()))?;
            if let Some(real) = resolved(&path) {
                not_private(&check_app, &real, false)?;
            } else {
                not_private(&check_app, &path, false)?;
            }
            if let Some(parent) = path.parent().and_then(resolved) {
                not_private(&check_app, &parent, false)?;
            }
            // The opened file is never changed: the reader is told, and
            // asked again.
            if save::is_open(&path, &open) {
                return Err(save::open_file());
            }
            Ok(Some((path, open)))
        })
        .await?;
        let Some((path, open)) = picked else {
            return Ok(None);
        };
        let owned = bytes.to_vec();
        let write_path = path.clone();
        blocking(move || leases.write(&write_path, &owned, &open, new_file)).await?;
        // Picked in the save window: the copy may be opened from there, on
        // a share too.
        chosen::note(&path);
        Ok(path.to_str().map(str::to_owned))
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, window, request);
        Err(desktop_only())
    }
}

/// Native WebView navigation allowlist: only the app's own origins are
/// permitted in release builds, plus `localhost` / `127.0.0.1` in debug
/// builds for the Vite dev server.
fn navigation_allowed(url: &tauri::Url) -> bool {
    navigation_allowed_for(url, cfg!(debug_assertions))
}

fn navigation_allowed_for(url: &tauri::Url, debug: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host_str()) {
        ("tauri", Some("localhost")) if url.port().is_none() => true,
        ("http" | "https", Some("tauri.localhost")) if url.port().is_none() => true,
        ("http" | "https", Some("localhost" | "127.0.0.1")) if debug => true,
        _ => false,
    }
}

fn navigation_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("navigation-guard")
        .on_navigation(|_webview, url| navigation_allowed(url))
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // The clock for PAPERWREN_TRACE starts here.
    trace::start();
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = {
        // As for additional windows, register before construction so the
        // first publication cannot race ahead of the setup callback.
        let leases = save::Leases::default();
        leases.watch(windows::MAIN);
        builder.manage(leases)
    };
    // First of all: a second start hands over and ends before anything
    // else of it runs.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(second_launch));
    let builder = builder
        .plugin(navigation_guard())
        .plugin(tauri_plugin_dialog::init());
    // A phone's documents are read through it. On a computer the app's own
    // commands read every file (chosen.rs says why).
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_fs::init());
    // Updates on a computer only, and only checked when the reader
    // allows it (the web layer asks first). The Microsoft Store updates
    // its own edition.
    #[cfg(all(desktop, not(feature = "store")))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[cfg(desktop)]
    let builder = builder.manage(windows::Windows::default());
    builder
        .manage(Waiting::at_launch())
        .manage(RangeCache::new())
        // The windows of the configuration exist by the time this runs.
        // On a computer the window starts hidden: it is put back where it
        // was left, then shown (placement.rs). Every window, this one and
        // any opened later, is watched the same way (windows.rs).
        .setup(|_app| {
            trace::mark("window created");
            #[cfg(target_os = "android")]
            if let Ok(dir) = _app.path().app_data_dir() {
                note_panics(dir.join("files"));
            }
            // Before the page can ask for anything, or write the lists this
            // first reads (chosen.rs).
            #[cfg(desktop)]
            if let Ok(store) = data_dir(_app.handle(), "store") {
                if chosen::load(&store) {
                    tauri::async_runtime::spawn_blocking(move || chosen::keep(&store, true));
                }
            }
            #[cfg(desktop)]
            if let Some(window) = _app.get_webview_window(windows::MAIN) {
                windows::watch(&window);
                let store = data_dir(_app.handle(), "store").ok();
                placement::open(&window, store.as_deref());
                trace::mark("window shown");
            }
            Ok(())
        })
        .on_page_load(|_webview, payload| match payload.event() {
            tauri::webview::PageLoadEvent::Started => trace::mark("page load started"),
            tauri::webview::PageLoadEvent::Finished => trace::mark("page load finished"),
        })
        .invoke_handler(tauri::generate_handler![
            store_get,
            store_set,
            imports_stats,
            imports_clear,
            imports_remove,
            imports_prune,
            list_folder,
            read_file_range,
            file_size,
            read_document,
            document_info,
            files_beside,
            launch_files,
            open_external,
            open_default_apps,
            reveal_in_folder,
            rename_file,
            pick_files,
            save_as,
            trace_enabled,
            trace_mark,
            close_file_range,
            windows::new_window,
            windows::window_count
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                opened(_app, urls);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::percent_decoded;

    #[test]
    fn names_in_headers_are_decoded() {
        assert_eq!(
            percent_decoded("R%C3%A9sum%C3%A9%20(signed).pdf").as_deref(),
            Some("Résumé (signed).pdf")
        );
        assert_eq!(percent_decoded("plain.pdf").as_deref(), Some("plain.pdf"));
        assert_eq!(percent_decoded("bad%2"), None);
        assert_eq!(percent_decoded("%FF%FE"), None);
    }

    #[cfg(desktop)]
    #[test]
    fn the_apps_own_folders_are_not_documents() {
        use super::{is_private, resolved, Private};
        use std::fs;

        let root = std::env::temp_dir().join(format!("paperwren-private-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("app.data");
        fs::create_dir_all(data.join("store")).unwrap();
        fs::create_dir_all(data.join("imports").join("ab12")).unwrap();
        fs::create_dir_all(root.join("app.data2")).unwrap();
        fs::create_dir_all(root.join("Documents")).unwrap();
        for file in [
            "app.data/store/settings_v2.json",
            "app.data/imports/ab12/copy.pdf",
            "app.data2/near.pdf",
            "Documents/report.pdf",
        ] {
            fs::write(root.join(file), b"x").unwrap();
        }
        let private = Private {
            // A cache folder not made yet still counts.
            dirs: vec![
                resolved(&data).unwrap(),
                resolved(&root.join("app.cache")).unwrap(),
            ],
            imports: resolved(&data.join("imports")),
        };
        let real = |p: &str| root.join(p).canonicalize().unwrap();

        let store = real("app.data/store/settings_v2.json");
        assert!(is_private(&store, &private, true));
        assert!(is_private(&real("app.data"), &private, false));
        // A managed copy is the reader's to read, never to list or rename.
        let copy = real("app.data/imports/ab12/copy.pdf");
        assert!(!is_private(&copy, &private, true));
        assert!(is_private(&copy, &private, false));
        // A folder whose name only begins the same is not inside.
        assert!(!is_private(&real("app.data2/near.pdf"), &private, true));
        assert!(!is_private(&real("Documents/report.pdf"), &private, false));
        // The cache, made after the folders were found.
        fs::create_dir_all(root.join("app.cache")).unwrap();
        fs::write(root.join("app.cache/x.json"), b"x").unwrap();
        assert!(is_private(&real("app.cache/x.json"), &private, true));
        // A not-yet-created save target inside a private folder still resolves as private.
        let planned = resolved(&root.join("app.data/store/new/file.pdf")).unwrap();
        assert!(is_private(&planned, &private, false));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn whole_reads_stop_at_the_cap() {
        use super::{read_whole, DocumentInfo};
        use crate::error::ErrorKind;
        use std::fs;

        let dir = std::env::temp_dir().join(format!("paperwren-whole-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("doc.txt");
        fs::write(&file, b"0123456789").unwrap();

        assert_eq!(read_whole(&file, 10).unwrap(), b"0123456789");
        let err = read_whole(&file, 9).unwrap_err();
        assert_eq!(err.kind, ErrorKind::Io);
        assert!(err.message.contains("too large"), "{}", err.message);
        let empty = dir.join("empty.txt");
        fs::write(&empty, b"").unwrap();
        assert!(read_whole(&empty, 10).unwrap().is_empty());
        let gone = read_whole(&dir.join("gone.txt"), 10).unwrap_err();
        assert_eq!(gone.kind, ErrorKind::NotFound);

        let info = DocumentInfo::of(&fs::metadata(&file).unwrap());
        assert_eq!(info.size, 10);
        assert!(info.modified.is_some_and(|ms| ms > 0));
        // The shape the page reads (`DocumentInfo` in src/lib/shellFiles.ts).
        assert_eq!(
            serde_json::to_value(DocumentInfo {
                size: 3,
                modified: None
            })
            .unwrap(),
            serde_json::json!({ "size": 3, "modified": null })
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /// #107: a document under a folder whose name starts with a dot
    /// (ZapFast keeps attachments in `~/.cache/zapfast/media`) is read
    /// like any other; what is not a document, and the app's own files,
    /// are still refused.
    #[cfg(desktop)]
    #[test]
    fn a_document_in_a_dot_folder_is_readable() {
        use super::{read_whole, readable_in, resolved, Private, WHOLE_READ_MAX_BYTES};
        use crate::error::ErrorKind;
        use std::fs;

        let root = std::env::temp_dir().join(format!("paperwren-dot-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let media = root.join(".cache").join("zapfast").join("media");
        let keys = root.join(".ssh");
        let data = root.join(".local").join("share").join("app.paperwren.docs");
        let store = data.join("store");
        let copies = data.join("imports").join("ab12");
        for dir in [&media, &keys, &store, &copies] {
            fs::create_dir_all(dir).unwrap();
        }
        let doc = media.join("42-Invoice.pdf");
        fs::write(&doc, b"document bytes").unwrap();
        fs::write(keys.join("id_ed25519"), b"secret").unwrap();
        fs::write(store.join("settings_v2.json"), b"{}").unwrap();
        fs::write(copies.join("copy.pdf"), b"copy").unwrap();
        let private = Private {
            dirs: vec![resolved(&data).unwrap()],
            imports: resolved(&data.join("imports")),
        };
        let text = |p: &std::path::Path| p.to_str().unwrap().to_owned();

        let real = readable_in(&text(&doc), &private).unwrap();
        assert_eq!(
            read_whole(&real, WHOLE_READ_MAX_BYTES).unwrap(),
            b"document bytes"
        );
        // A managed copy is the reader's document.
        assert!(readable_in(&text(&copies.join("copy.pdf")), &private).is_ok());
        // A key in a dot folder is no document type.
        let key = readable_in(&text(&keys.join("id_ed25519")), &private).unwrap_err();
        assert_eq!(key.kind, ErrorKind::Path);
        // The app's own store, though `json` is a type the app shows.
        let own = readable_in(&text(&store.join("settings_v2.json")), &private).unwrap_err();
        assert_eq!(own.kind, ErrorKind::Path);
        // A file that is gone says so, so Recent files can offer to find it.
        let gone = readable_in(&text(&media.join("gone.pdf")), &private).unwrap_err();
        assert_eq!(gone.kind, ErrorKind::NotFound);
        let relative = readable_in(".cache/zapfast/media/42-Invoice.pdf", &private).unwrap_err();
        assert_eq!(relative.kind, ErrorKind::Path);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(desktop)]
    #[test]
    fn files_beside_a_document_in_a_dot_folder() {
        use super::{beside_in, resolved, Private};
        use crate::error::ErrorKind;
        use std::collections::HashSet;
        use std::fs;

        let root = std::env::temp_dir().join(format!("paperwren-beside-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let media = root.join(".cache").join("zapfast").join("media");
        let store = root.join("app.data").join("store");
        fs::create_dir_all(media.join("sub")).unwrap();
        fs::create_dir_all(&store).unwrap();
        for name in ["a.png", "b.JPG", "c.txt", ".hidden.png", "notes"] {
            fs::write(media.join(name), b"x").unwrap();
        }
        fs::write(media.join("sub").join("d.png"), b"x").unwrap();
        fs::write(store.join("pic.png"), b"x").unwrap();
        let private = Private {
            dirs: vec![resolved(&root.join("app.data")).unwrap()],
            imports: None,
        };
        let pictures: HashSet<String> = ["png", "jpg"].iter().map(|s| s.to_string()).collect();
        let text = |p: &std::path::Path| p.to_str().unwrap().to_owned();

        let opened = text(&media.join("a.png"));
        let found = beside_in(&opened, &pictures, &private).unwrap();
        let names: Vec<&str> = found.iter().map(|f| f.name.as_str()).collect();
        // Its own folder only, no hidden file, only the types asked for.
        assert_eq!(names, vec!["a.png", "b.JPG"]);
        // The path is the folder as given, so it matches the opened one.
        assert_eq!(found[0].path, opened);
        // The opened file must itself be a document the page may read.
        let none = beside_in(&text(&media.join("notes")), &pictures, &private).unwrap_err();
        assert_eq!(none.kind, ErrorKind::Path);
        let own = beside_in(&text(&store.join("pic.png")), &pictures, &private).unwrap_err();
        assert_eq!(own.kind, ErrorKind::Path);
        let _ = fs::remove_dir_all(&root);
    }

    /// `document_info` tells the size of a file of any type the reader
    /// opened (so a very large one is warned about), never of the app's
    /// own files, and is not asked to reach a share.
    #[cfg(desktop)]
    #[test]
    fn the_size_of_any_file_the_reader_opened() {
        use super::{resolved, statable_in, Private};
        use crate::error::ErrorKind;
        use std::fs;

        let root = std::env::temp_dir().join(format!("paperwren-stat-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("app.data");
        fs::create_dir_all(data.join("store")).unwrap();
        fs::create_dir_all(root.join("Downloads")).unwrap();
        let disk = root.join("Downloads").join("disk.iso");
        fs::write(&disk, b"0123456789").unwrap();
        fs::write(data.join("store").join("settings_v2.json"), b"{}").unwrap();
        let private = Private {
            dirs: vec![resolved(&data).unwrap()],
            imports: None,
        };
        let text = |p: &std::path::Path| p.to_str().unwrap().to_owned();

        let real = statable_in(&text(&disk), &private).unwrap();
        assert_eq!(fs::metadata(real).unwrap().len(), 10);
        let own = statable_in(
            &text(&data.join("store").join("settings_v2.json")),
            &private,
        );
        assert_eq!(own.unwrap_err().kind, ErrorKind::Path);
        let folder = statable_in(&text(&root.join("Downloads")), &private);
        assert_eq!(folder.unwrap_err().kind, ErrorKind::NotFound);
        let gone = statable_in(&text(&root.join("gone.iso")), &private);
        assert_eq!(gone.unwrap_err().kind, ErrorKind::NotFound);
        let relative = statable_in("Downloads/disk.iso", &private);
        assert_eq!(relative.unwrap_err().kind, ErrorKind::Path);
        #[cfg(windows)]
        {
            let share = statable_in(r"\\server\share\disk.iso", &private);
            assert_eq!(share.unwrap_err().kind, ErrorKind::Path);
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn navigation_allowlist_restricts_origins() {
        use super::navigation_allowed_for;
        let url = |s: &str| tauri::Url::parse(s).unwrap();

        for always_ok in [
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/viewer",
        ] {
            assert!(
                navigation_allowed_for(&url(always_ok), false),
                "{always_ok}"
            );
            assert!(navigation_allowed_for(&url(always_ok), true), "{always_ok}");
        }

        for debug_only in [
            "http://localhost:1420/",
            "https://localhost:1420/",
            "http://127.0.0.1:1420/index.html",
        ] {
            assert!(
                !navigation_allowed_for(&url(debug_only), false),
                "{debug_only}"
            );
            assert!(
                navigation_allowed_for(&url(debug_only), true),
                "{debug_only}"
            );
        }

        for never_ok in [
            "https://example.com/",
            "http://tauri.localhost.evil.com/",
            "http://localhost.evil.com/",
            "http://tauri.localhost:8080/",
            "http://user@tauri.localhost/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
        ] {
            assert!(!navigation_allowed_for(&url(never_ok), false), "{never_ok}");
            assert!(!navigation_allowed_for(&url(never_ok), true), "{never_ok}");
        }
    }

    #[test]
    fn range_cache_reads_reuses_invalidates_and_evicts() {
        use super::{read_range_from_file, RangeCache, RANGE_CACHE_CAP, RANGE_CACHE_IDLE};
        use std::fs;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::time::{Duration, Instant};

        let dir = std::env::temp_dir().join(format!("paperwren-range-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let sample = dir.join("doc.pdf");
        fs::write(&sample, b"0123456789abcdef").unwrap();

        // Allocation is clamped to remaining bytes rather than the 4 MiB request cap.
        let file = fs::File::open(&sample).unwrap();
        let clamped = read_range_from_file(&file, 16, 10, 4 * 1024 * 1024).unwrap();
        assert_eq!(clamped, b"abcdef");
        assert!(clamped.capacity() <= 6);
        let past_eof = read_range_from_file(&file, 32, 1024, 1024).unwrap();
        assert!(past_eof.is_empty());
        drop(file);

        let cache = RangeCache::new();
        let resolves = AtomicUsize::new(0);
        let path_str = sample.to_str().unwrap();
        let t0 = Instant::now();

        let chunk1 = cache
            .read_range_at(path_str, 0, 4, t0, |p| {
                resolves.fetch_add(1, Ordering::Relaxed);
                Ok(std::path::PathBuf::from(p).canonicalize()?)
            })
            .unwrap();
        assert_eq!(chunk1, b"0123");
        assert_eq!(resolves.load(Ordering::Relaxed), 1);

        // Second chunk hits the open-file cache without re-resolving.
        let chunk2 = cache
            .read_range_at(path_str, 4, 4, t0 + Duration::from_secs(1), |p| {
                resolves.fetch_add(1, Ordering::Relaxed);
                Ok(std::path::PathBuf::from(p).canonicalize()?)
            })
            .unwrap();
        assert_eq!(chunk2, b"4567");
        assert_eq!(resolves.load(Ordering::Relaxed), 1);

        // File change (different size) invalidates the cached handle and reads new bytes.
        fs::write(&sample, b"ABCDEFGHIJKLMNOPQRST").unwrap();
        let updated = cache
            .read_range_at(path_str, 0, 5, t0 + Duration::from_secs(2), |p| {
                resolves.fetch_add(1, Ordering::Relaxed);
                Ok(std::path::PathBuf::from(p).canonicalize()?)
            })
            .unwrap();
        assert_eq!(updated, b"ABCDE");
        assert_eq!(resolves.load(Ordering::Relaxed), 2);

        // Idle expiry evicts the entry once idle time exceeds RANGE_CACHE_IDLE.
        let after_idle = t0 + Duration::from_secs(2) + RANGE_CACHE_IDLE + Duration::from_secs(1);
        let _ = cache
            .read_range_at(path_str, 0, 2, after_idle, |p| {
                resolves.fetch_add(1, Ordering::Relaxed);
                Ok(std::path::PathBuf::from(p).canonicalize()?)
            })
            .unwrap();
        assert_eq!(resolves.load(Ordering::Relaxed), 3);

        // LRU cap keeps at most RANGE_CACHE_CAP entries open.
        for i in 0..(RANGE_CACHE_CAP + 4) {
            let p = dir.join(format!("f{i}.pdf"));
            fs::write(&p, format!("file-{i}")).unwrap();
            let got = cache
                .read_range_at(
                    p.to_str().unwrap(),
                    0,
                    16,
                    after_idle + Duration::from_millis(i as u64 + 1),
                    |s| Ok(std::path::PathBuf::from(s).canonicalize()?),
                )
                .unwrap();
            assert_eq!(got, format!("file-{i}").as_bytes());
        }
        assert_eq!(cache.0.lock().unwrap().len(), RANGE_CACHE_CAP);

        cache.invalidate_all();
        assert_eq!(cache.0.lock().unwrap().len(), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    /// A closed document lets go of its file at once (`close_file_range`),
    /// and a file left idle is closed by the next size query, not only by
    /// the next read of another PDF.
    #[test]
    fn range_cache_lets_go_of_a_closed_or_idle_file() {
        use super::{RangeCache, RANGE_CACHE_IDLE};
        use std::fs;
        use std::path::{Path, PathBuf};
        use std::time::{Duration, Instant};

        let dir = std::env::temp_dir().join(format!("paperwren-close-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let a = dir.join("a.pdf");
        let b = dir.join("b.pdf");
        fs::write(&a, b"aaaa").unwrap();
        fs::write(&b, b"bbbb").unwrap();
        let resolve =
            |p: &str| -> crate::error::AppResult<PathBuf> { Ok(PathBuf::from(p).canonicalize()?) };
        let cache = RangeCache::new();
        let t0 = Instant::now();
        let (a_text, b_text) = (a.to_str().unwrap(), b.to_str().unwrap());

        cache.read_range_at(a_text, 0, 4, t0, resolve).unwrap();
        cache.read_range_at(b_text, 0, 4, t0, resolve).unwrap();
        assert_eq!(cache.0.lock().unwrap().len(), 2);

        // The page closes `a` by the path it read it with.
        cache.invalidate_path(Path::new(a_text));
        let left: Vec<String> = cache
            .0
            .lock()
            .unwrap()
            .iter()
            .map(|e| e.raw_path.clone())
            .collect();
        assert_eq!(left, vec![b_text.to_owned()]);
        // Closing it again, or a path never read, changes nothing.
        cache.invalidate_path(Path::new(a_text));
        cache.invalidate_path(&dir.join("never.pdf"));
        assert_eq!(cache.0.lock().unwrap().len(), 1);

        // Still in use: kept. Idle past RANGE_CACHE_IDLE: closed.
        cache.prune_idle_at(t0 + RANGE_CACHE_IDLE);
        assert_eq!(cache.0.lock().unwrap().len(), 1);
        cache.prune_idle_at(t0 + RANGE_CACHE_IDLE + Duration::from_secs(1));
        assert_eq!(cache.0.lock().unwrap().len(), 0);
        let _ = fs::remove_dir_all(&dir);
    }
}
