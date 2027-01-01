//! Desktop hand-offs: files the app was launched with ("Open with
//! Paperwren", a double-clicked document), files macOS asks a running
//! app to open, and handing a document to the system's default app or
//! file manager.
//!
//! These are the only commands that touch a path the user's document
//! lives at. Each one validates that the path is an absolute path to
//! an existing file of a document type Paperwren opens, so a
//! compromised page cannot use them to launch arbitrary programs. The
//! type is checked on the path as given and again once links are
//! resolved: a link named `doc.pdf` that leads to a program, or to a
//! file of no document type, is refused. A file of a type Paperwren does
//! not know is taken only where the person chose that very file
//! (chosen.rs): its content then says what it is. A program never is.
//!
//! On Windows a path on a drive letter is taken. A `\\server\share` path
//! makes the system connect to that server, and sign in to it, before any
//! check could look at the file, so it is taken only on a share the
//! person chose something on themselves (chosen.rs), never on the page's
//! word alone. A mapped network drive (`Z:\`) is a drive letter the
//! reader connected already, so it is taken, though Windows names the
//! resolved file `\\?\UNC\server\share\...` (`may_read`).

use std::path::{Path, PathBuf};

use crate::chosen;
use crate::error::{AppError, AppResult, ErrorKind};

/// Extensions of the documents Paperwren opens (lowercase).
pub const DOCUMENT_EXTENSIONS: &[&str] = &[
    "pdf", "docx", "docm", "dotx", "dotm", "doc", "dot", "odt", "ott", "rtf", "epub", "xlsx",
    "xlsm", "xlsb", "xltx", "xltm", "xls", "xlt", "ods", "ots", "csv", "tsv", "pptx", "pptm",
    "ppsx", "ppsm", "potx", "potm", "ppt", "pps", "pot", "odp", "otp", "md", "markdown", "txt",
    "text", "log", "json", "xml", "yml", "yaml", "ini", "png", "jpg", "jpeg", "jfif", "gif", "webp",
    "bmp", "svg", "avif", "heic", "heif", "tif", "tiff", "cbz", "jsx", "ts", "tsx", "go", "rs",
    "java", "kt", "swift", "c", "h", "cpp", "cc", "hpp", "cs", "sql", "css", "scss", "less", "html",
    "htm", "vue", "toml", "gradle", "dart", "diff", "patch", "properties", "conf", "cfg", "env",
    "csproj", "plist", "vcf", "glb",
    "eml", "msg", "ics", "zip", "pages", "numbers", "key", "xhtml", "mht", "mhtml",
];

/// Source code a system may run when it is opened with its default app
/// (a script): Paperwren shows it, but never hands it on to be opened.
/// A Kotlin script (`kts`) runs with `kotlinc -script` where that is the
/// default app.
pub const SCRIPT_EXTENSIONS: &[&str] = &[
    "js", "mjs", "cjs", "py", "rb", "pl", "php", "sh", "bash", "zsh", "ps1", "bat", "lua", "r",
    "kts",
];

/// Documents Paperwren reads but never hands to the system's default
/// app: pages and SVG pictures run script in a browser, macro-enabled
/// Office documents can run macros, and build files (`csproj`, `gradle`)
/// can run tasks in an IDE or build tool.
const NOT_HANDED_OFF: &[&str] = &[
    "html", "htm", "svg", "docm", "dotm", "xlsm", "xlsb", "xltm", "pptm", "ppsm", "potm", "csproj",
    "gradle",
    "xhtml", "mht", "mhtml",
];

/// Programs and installers. Never read, even where the person chose one
/// under "All files": there is nothing in them to show.
const PROGRAM_EXTENSIONS: &[&str] = &[
    "exe", "com", "scr", "msi", "dll", "sys", "jar", "app", "dmg", "pkg", "deb", "rpm", "appimage",
    "apk",
];

/// The path's extension, lowercase.
pub fn extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
}

fn in_list(ext: &str, list: &[&str]) -> bool {
    list.iter()
        .any(|candidate| ext.eq_ignore_ascii_case(candidate))
}

/// True for an extension (without the dot, any case) of a document or
/// script Paperwren opens.
pub fn is_allowed_extension(ext: &str) -> bool {
    in_list(ext, DOCUMENT_EXTENSIONS) || in_list(ext, SCRIPT_EXTENSIONS)
}

/// True for the extension (without the dot, any case) of a script.
pub fn is_script_extension(ext: &str) -> bool {
    in_list(ext, SCRIPT_EXTENSIONS)
}

/// True for an extension (without the dot, any case) of a script or
/// active/web/macro document type that a rename must not introduce.
pub fn is_active_extension(ext: &str) -> bool {
    is_script_extension(ext)
        || in_list(ext, NOT_HANDED_OFF)
        || ext.eq_ignore_ascii_case("xhtml")
}

/// True when the path's extension is a document type we open.
pub fn is_document(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(is_allowed_extension)
}

/// Files Paperwren can't show, but may hand to the app made for them
/// when the person asks, as a double-click would: film, sound, pictures
/// of other kinds, drawings, books, packed archives. No program, and
/// nothing that holds or starts one (a disk image, a document with
/// macros). The page has the same list (src/lib/fileKinds.ts).
pub const HANDED_ON_ONLY: &[&str] = &[
    "mp4", "m4v", "mov", "avi", "mkv", "webm", "wmv", "flv", "3gp", "3g2", "mpg", "mpeg", "ogv",
    "mts", "m2ts", "vob", "mp3", "m4a", "m4b", "aac", "wav", "ogg", "oga", "opus", "flac", "wma",
    "amr", "aif", "aiff", "mid", "midi", "rar", "7z", "tar", "gz", "tgz", "bz2", "tbz2", "xz",
    "txz", "zst", "cab", "arj", "lzh", "cbr", "cb7", "ttf", "otf", "ttc", "woff", "woff2", "eot",
    "dwg", "dxf", "dwf", "dgn", "stp", "step", "igs", "iges", "sldprt", "sldasm", "rvt", "rfa",
    "skp", "3dm", "stl", "obj", "fbx", "3mf", "blend", "psd", "psb", "ai", "eps", "indd", "idml",
    "cdr", "xd", "sketch", "fig", "afdesign", "afphoto", "afpub", "xcf", "kra", "mobi", "azw",
    "azw3", "azw4", "kfx", "prc", "lit", "djvu", "djv", "cr2", "cr3", "nef", "arw", "dng", "raf",
    "orf", "rw2", "pef", "srw", "jxl", "jp2", "j2k", "jpx",
];

/// True when the system's default app may be asked to open the path:
/// a document, never a script it might run, nor a page or picture that
/// runs script in a browser.
pub fn may_hand_off(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| {
            (in_list(e, DOCUMENT_EXTENSIONS) && !in_list(e, NOT_HANDED_OFF))
                || in_list(e, HANDED_ON_ONLY)
        })
}

/// Whether `path` may be shown as a document when the page asks for
/// `given` (the same path, or one that leads to it): a type Paperwren
/// opens, or the very file the person chose, whose content then decides.
fn right_kind(given: &Path, path: &Path) -> AppResult<()> {
    if is_document(path) {
        return Ok(());
    }
    if extension(path).is_some_and(|ext| in_list(&ext, PROGRAM_EXTENSIONS)) {
        return Err(AppError::new(ErrorKind::Unsupported, "a program"));
    }
    if chosen::file(given) {
        return Ok(());
    }
    Err(AppError::new(ErrorKind::Path, "not a document type"))
}

/// True when `path` is on a drive of this computer: on Windows, a drive
/// letter (`C:\`, `\\?\C:\`), never a share on another computer
/// (`\\server\share`, `\\?\UNC\`) or a device (`\\.\pipe\`). Read
/// from the path's text alone, so nothing is reached to decide it.
/// Elsewhere a network folder is mounted into the tree, and the system
/// has signed in to it already.
pub fn on_this_computer(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        match path.components().next() {
            Some(Component::Prefix(prefix)) => {
                matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
            }
            _ => false,
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        true
    }
}

/// The share `path` is on, as `\\server\share` in lower case; None for a
/// drive letter, a device (`\\.\UNC\` too), and anywhere but on Windows.
/// Read from the path's text alone.
pub fn share_of(path: &Path) -> Option<String> {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return None;
        };
        let (Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share)) = prefix.kind()
        else {
            return None;
        };
        let (server, share) = (server.to_str()?, share.to_str()?);
        // `//?/UNC/server/share` reads as a server named "?": taken at its
        // word, one choice there would cover every server.
        if share.is_empty() || matches!(server, "" | "?" | ".") {
            return None;
        }
        Some(format!(r"\\{server}\{share}").to_lowercase())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
}

/// Whether `path` may be touched at all: it is on this computer, or on a
/// share the person chose something on themselves (chosen.rs).
pub fn may_reach(path: &Path) -> bool {
    on_this_computer(path) || chosen::share(path)
}

/// Whether `real`, where `given` leads once links are resolved, may be
/// read. `given` must be one that may be reached (`may_reach`). On
/// Windows `real` may then be on a drive letter, or a resolved
/// `\\?\UNC\server\share` path: that is how Windows names a file on a
/// mapped network drive (`Z:\report.pdf`) or on a share. The reader
/// connected that drive, or chose that share, so resolving it signs in to
/// nothing new. Read from the paths' text alone.
pub fn may_read(given: &Path, real: &Path) -> bool {
    if !may_reach(given) {
        return false;
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        on_this_computer(real)
            || matches!(
                real.components().next(),
                Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::VerbatimUNC(..))
            )
    }
    #[cfg(not(windows))]
    {
        let _ = real;
        true
    }
}

/// A document's path, checked: as the caller wrote it (`path`), and
/// where it is once every link is resolved (`real`).
#[derive(Debug)]
pub struct Checked {
    pub path: PathBuf,
    pub real: PathBuf,
}

/// An absolute path to an existing document, checked as given and once
/// resolved, or an error. What costs nothing (the path's form and type)
/// is checked before the file system is asked anything.
pub fn checked(path: &str) -> AppResult<Checked> {
    let candidate = PathBuf::from(path);
    if !candidate.is_absolute() {
        return Err(AppError::new(ErrorKind::Path, "path is not absolute"));
    }
    if !may_reach(&candidate) {
        return Err(AppError::new(
            ErrorKind::Path,
            "not a path on this computer",
        ));
    }
    right_kind(&candidate, &candidate)?;
    let real = std::fs::canonicalize(&candidate)?;
    if !may_read(&candidate, &real) {
        return Err(AppError::new(
            ErrorKind::Path,
            "not a path on this computer",
        ));
    }
    if !real.is_file() {
        return Err(AppError::new(ErrorKind::NotFound, "no such file"));
    }
    right_kind(&candidate, &real)?;
    Ok(Checked {
        path: candidate,
        real,
    })
}

/// An absolute path to an existing document (as given), or an error.
pub fn validated(path: &str) -> AppResult<PathBuf> {
    checked(path).map(|found| found.path)
}

/// An existing document that may be handed to the system's default app,
/// by its own name and by the name of the file it leads to.
pub fn checked_for_hand_off(path: &str) -> AppResult<Checked> {
    let found = checked(path)?;
    if !may_hand_off(&found.path) || !may_hand_off(&found.real) {
        return Err(AppError::new(ErrorKind::Path, "a script is not handed on"));
    }
    Ok(found)
}

/// What was named on the command line, in order (`Launch`). A file
/// manager passes the double-clicked file as the first argument.
pub fn launch_files<I, S>(args: I) -> Launch
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    let cwd = std::env::current_dir().unwrap_or_default();
    launch_files_in(args, &cwd)
}

/// A file a start named that cannot be opened, and why, so the page says
/// what is true of it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Refused {
    pub path: String,
    pub kind: ErrorKind,
}

/// The arguments of a start, sorted: the documents to open, and the
/// files that were named but cannot be (gone, or a program), so the page
/// can say so instead of showing nothing. Flags (`-x`, `--x`) are neither.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Launch {
    pub files: Vec<String>,
    pub refused: Vec<Refused>,
}

/// A file the person started Paperwren with, by its whole path. That is a
/// choice of theirs (chosen.rs), so it may be on a share, or have any
/// ending.
///
/// One on a share is not looked at here. At the first start this runs
/// before there is a window, and a server that does not answer would hold
/// it back for as long as Windows waits. The page reads the file next and
/// says what is wrong with it, if anything is.
fn launched(full: &Path) -> AppResult<String> {
    let text = full
        .to_str()
        .ok_or_else(|| AppError::new(ErrorKind::Path, "path is not text"))?;
    chosen::note(full);
    if share_of(full).is_some() {
        right_kind(full, full)?;
    } else {
        validated(text)?;
    }
    Ok(text.to_owned())
}

/// What `args` name, a name without a folder read from `cwd` (where the
/// program was started: a second start passes its own).
pub fn launch_files_in<I, S>(args: I, cwd: &Path) -> Launch
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    let mut launch = Launch::default();
    for arg in args {
        let arg = arg.as_ref();
        let Some(text) = arg.to_str() else {
            // Not text: the page could not name it either.
            launch.refused.push(Refused {
                path: arg.to_string_lossy().into_owned(),
                kind: ErrorKind::Path,
            });
            continue;
        };
        if text.is_empty() || text.starts_with('-') {
            continue;
        }
        let path = Path::new(text);
        let full = if path.is_absolute() || cwd.as_os_str().is_empty() {
            path.to_path_buf()
        } else {
            cwd.join(path)
        };
        match launched(&full) {
            Ok(file) => launch.files.push(file),
            Err(err) => launch.refused.push(Refused {
                path: text.to_owned(),
                kind: err.kind,
            }),
        }
    }
    launch
}

/// The files among the URLs macOS asked the app to open, sorted as a
/// start's arguments are. Finder does not put a double-clicked file on
/// the command line: it sends the app an open event, at launch and while
/// it is running.
#[cfg(target_os = "macos")]
pub fn opened_files(urls: &[tauri::Url]) -> Launch {
    let paths = urls
        .iter()
        .filter(|url| url.scheme() == "file")
        .filter_map(|url| url.to_file_path().ok());
    launch_files_in(paths, Path::new(""))
}

/// Strip Windows's `\\?\` verbatim prefix so `explorer.exe` and shell
/// handlers accept the path: `\\?\C:\x` becomes `C:\x`, and a file on a
/// mapped network drive, `\\?\UNC\server\share\x`, becomes
/// `\\server\share\x`. Device paths and non-Windows paths are returned
/// unchanged.
#[cfg(any(desktop, test))]
pub fn shell_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(text) = path.to_str() {
            if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
                // `\\?\UNC\` with no server after it is not a share.
                if !rest.is_empty() && !rest.starts_with('\\') {
                    return PathBuf::from(format!(r"\\{rest}"));
                }
                return path.to_path_buf();
            }
            if let Some(rest) = text.strip_prefix(r"\\?\") {
                let bytes = rest.as_bytes();
                if bytes.len() >= 3
                    && bytes[0].is_ascii_alphabetic()
                    && bytes[1] == b':'
                    && bytes[2] == b'\\'
                {
                    return PathBuf::from(rest);
                }
            }
        }
    }
    path.to_path_buf()
}

/// Wait for `open` or `xdg-open` to end, on a thread of its own. Each
/// ends within moments, once it has handed the file on; a child nobody
/// waits for stays in the process table as a zombie until the app ends,
/// one more for each Open with or Show in folder. On Windows no wait is
/// needed: dropping the child closes its handles.
#[cfg(all(desktop, unix))]
fn reap(mut child: std::process::Child) {
    let _ =std::thread::Builder::new()
        .name("paperwren-reap".into())
        .spawn(move || {
            let _ = child.wait();
        });
}

/// Open the document in the system's default app for its type.
#[cfg(desktop)]
pub fn open_with_default(path: &Path) -> std::io::Result<()> {
    use std::process::Command;
    #[cfg(target_os = "windows")]
    {
        let path = shell_path(path);
        // explorer hands the file to its registered app; unlike
        // `cmd /C start` it needs no shell quoting.
        Command::new("explorer").arg(&path).spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        reap(Command::new("open").arg(path).spawn()?);
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        reap(Command::new("xdg-open").arg(path).spawn()?);
    }
    Ok(())
}

/// The Windows page where a person chooses which app opens what. Windows
/// 11 goes straight to Paperwren's own list when it is given the name the
/// installer registered (windows/installer.nsh for one person, program-wide
/// in windows/file-types.wxs); Windows 10 shows the whole page. The Store
/// registers its edition itself, under no such name.
#[cfg(any(windows, test))]
fn default_apps_page(for_everyone: bool, store: bool) -> &'static str {
    match (store, for_everyone) {
        (true, _) => "ms-settings:defaultapps",
        (false, false) => "ms-settings:defaultapps?registeredAppUser=Paperwren",
        (false, true) => "ms-settings:defaultapps?registeredAppMachine=Paperwren",
    }
}

/// Open that page. Nothing the web layer says goes into the command.
#[cfg(windows)]
pub fn open_default_apps() -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    // The .msi installs for everyone, under Program Files; the setup .exe
    // for one person, in their own folder.
    let for_everyone = std::env::current_exe()
        .ok()
        .zip(std::env::var_os("ProgramFiles"))
        .is_some_and(|(exe, programs)| exe.starts_with(programs));
    let page = default_apps_page(for_everyone, cfg!(feature = "store"));
    // explorer needs quotes around an address with a "?" in it.
    std::process::Command::new("explorer")
        .raw_arg(format!("\"{page}\""))
        .spawn()?;
    Ok(())
}

/// Show the document, selected, in the system file manager.
#[cfg(desktop)]
pub fn reveal(path: &Path) -> std::io::Result<()> {
    use std::process::Command;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let path = shell_path(path);
        // explorer parses "/select," itself; pass the argument verbatim.
        Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", path.display()))
            .spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        reap(Command::new("open").arg("-R").arg(path).spawn()?);
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let folder = path.parent().unwrap_or(path);
        reap(Command::new("xdg-open").arg(folder).spawn()?);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_document_types_case_insensitively() {
        assert!(is_document(Path::new("/tmp/Report.PDF")));
        assert!(is_document(Path::new("notes.md")));
        assert!(is_document(Path::new("book.EPUB")));
        assert!(is_document(Path::new("scan.tiff")));
        assert!(!is_document(Path::new("setup.exe")));
        assert!(!is_document(Path::new("setup.msi")));
        assert!(!is_document(Path::new("no-extension")));
    }

    #[test]
    fn shows_a_script_but_never_hands_it_on() {
        // Read as text in the app...
        assert!(is_document(Path::new("script.bat")));
        assert!(is_document(Path::new("tool.PS1")));
        assert!(is_document(Path::new("app.py")));
        // ...but never opened with what might run it.
        for script in ["script.bat", "tool.PS1", "app.py", "run.sh", "main.js"] {
            assert!(!may_hand_off(Path::new(script)), "{script}");
        }
        assert!(may_hand_off(Path::new("report.pdf")));
        assert!(may_hand_off(Path::new("main.rs")));
    }

    #[test]
    fn a_kotlin_script_is_a_script() {
        assert!(is_document(Path::new("build.gradle.kts")));
        assert!(is_script_extension("KTS"));
        assert!(!DOCUMENT_EXTENSIONS.contains(&"kts"));
        assert!(!may_hand_off(Path::new("build.gradle.kts")));
        assert!(may_hand_off(Path::new("Main.kt")));
    }

    #[test]
    fn pages_and_svg_are_read_but_not_handed_to_a_browser() {
        for page in [
            "index.html",
            "page.HTM",
            "logo.svg",
            "report.docm",
            "letter.dotm",
            "sheet.XLSM",
            "budget.xltm",
            "book.xlsb",
            "deck.pptm",
            "show.ppsm",
            "theme.potm",
            "app.csproj",
            "build.gradle",
        ] {
            assert!(is_document(Path::new(page)), "{page}");
            assert!(!may_hand_off(Path::new(page)), "{page}");
            assert!(
                is_active_extension(extension(Path::new(page)).unwrap().as_str()),
                "{page}"
            );
        }
        assert!(is_active_extension("xhtml"));
        assert!(is_active_extension("mht"));
        assert!(!may_hand_off(Path::new("page.mhtml")));
        for other in ["film.mp4", "song.MP3", "plan.dwg", "papers.rar"] {
            assert!(!is_document(Path::new(other)), "{other}");
            assert!(may_hand_off(Path::new(other)), "{other}");
        }
        for never in ["setup.exe", "disk.iso", "app.dmg", "notes.one", "run.cmd"] {
            assert!(!may_hand_off(Path::new(never)), "{never}");
        }
        assert!(may_hand_off(Path::new("photo.png")));
        assert!(may_hand_off(Path::new("report.docx")));
        assert!(may_hand_off(Path::new("sheet.xlsx")));
        assert!(may_hand_off(Path::new("deck.pptx")));
    }

    #[cfg(windows)]
    #[test]
    fn shell_path_strips_the_verbatim_prefix() {
        assert_eq!(
            shell_path(Path::new(r"\\?\C:\Users\report.pdf")),
            PathBuf::from(r"C:\Users\report.pdf")
        );
        assert_eq!(
            shell_path(Path::new(r"C:\Users\report.pdf")),
            PathBuf::from(r"C:\Users\report.pdf")
        );
        // A file on a mapped network drive, as Windows resolves it, in
        // the form explorer.exe takes.
        assert_eq!(
            shell_path(Path::new(r"\\?\UNC\server\share\Reports\report.pdf")),
            PathBuf::from(r"\\server\share\Reports\report.pdf")
        );
        // Taken twice (lib.rs, then open_with_default): the same.
        assert_eq!(
            shell_path(&shell_path(Path::new(r"\\?\UNC\server\share\report.pdf"))),
            PathBuf::from(r"\\server\share\report.pdf")
        );
        // No server: left as it is. A device stays a device.
        assert_eq!(
            shell_path(Path::new(r"\\?\UNC\")),
            PathBuf::from(r"\\?\UNC\")
        );
        assert_eq!(
            shell_path(Path::new(r"\\?\GLOBALROOT\Device\x.pdf")),
            PathBuf::from(r"\\?\GLOBALROOT\Device\x.pdf")
        );
    }

    /// A document on a mapped network drive (`Z:\`) resolves to
    /// `\\?\UNC\server\share\...`: it is taken, as it was before c0f469a.
    /// A path given as a share nobody chose, or resolving to a device, is
    /// not.
    #[cfg(windows)]
    #[test]
    fn a_mapped_network_drive_is_on_this_computer() {
        let mapped = Path::new(r"Z:\Reports\report.pdf");
        let long = Path::new(r"\\?\Z:\Reports\report.pdf");
        let share = Path::new(r"\\?\UNC\server\share\Reports\report.pdf");
        assert!(may_read(mapped, share));
        assert!(may_read(long, share));
        assert!(may_read(mapped, Path::new(r"\\?\C:\Reports\report.pdf")));
        // Given as a share: refused before anything is reached, whatever
        // it resolved to.
        for given in [
            r"\\server\share\report.pdf",
            r"\\?\UNC\server\share\report.pdf",
            r"\\.\pipe\report.pdf",
        ] {
            assert!(!may_read(Path::new(given), share), "{given}");
        }
        // A drive letter that leads to a device is not a document.
        assert!(!may_read(mapped, Path::new(r"\\.\pipe\report.pdf")));
        assert!(!may_read(
            mapped,
            Path::new(r"\\?\GLOBALROOT\Device\report.pdf")
        ));
    }

    #[cfg(not(windows))]
    #[test]
    fn elsewhere_a_resolved_path_is_on_this_computer() {
        assert!(may_read(
            Path::new("/mnt/share/report.pdf"),
            Path::new("/mnt/share/report.pdf")
        ));
    }

    #[test]
    fn extensions_are_checked_in_any_case() {
        assert!(is_allowed_extension("PDF"));
        assert!(is_allowed_extension("ps1"));
        assert!(!is_allowed_extension("exe"));
        assert!(!is_allowed_extension(""));
        assert!(is_script_extension("Bat"));
        assert!(!is_script_extension("txt"));
    }

    #[cfg(windows)]
    #[test]
    fn a_path_on_another_computer_is_refused_before_it_is_reached() {
        for remote in [
            r"\\server\share\report.pdf",
            r"//server/share/report.pdf",
            r"\\?\UNC\server\share\report.pdf",
            r"\\.\pipe\report.pdf",
        ] {
            assert!(!on_this_computer(Path::new(remote)), "{remote}");
            let err = validated(remote).unwrap_err();
            assert_eq!(err.kind, ErrorKind::Path, "{remote}");
            assert!(!may_reach(Path::new(remote)), "{remote}");
        }
        assert!(on_this_computer(Path::new(r"C:\Users\report.pdf")));
        assert!(on_this_computer(Path::new(r"\\?\C:\Users\report.pdf")));

        // A drive path written the long way still opens.
        let dir = std::env::temp_dir().join(format!("paperwren-verbatim-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let file = dir.join("long.txt");
        std::fs::write(&file, b"hello").expect("write");
        let canonical = file.canonicalize().expect("canonical");
        assert!(validated(canonical.to_str().expect("utf-8")).is_ok());
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Read from the text alone: none of these servers exists.
    #[cfg(windows)]
    #[test]
    fn a_share_is_known_however_it_is_written() {
        for same in [
            r"\\Server\Team\a\report.pdf",
            r"//server/team/report.pdf",
            r"\\?\UNC\SERVER\team\report.pdf",
            r"\\server\team",
        ] {
            assert_eq!(
                share_of(Path::new(same)).as_deref(),
                Some(r"\\server\team"),
                "{same}"
            );
        }
        for none in [
            r"C:\report.pdf",
            r"\\?\C:\report.pdf",
            r"\\.\UNC\server\team\report.pdf",
            r"\\.\pipe\report.pdf",
            r"//?/UNC/server/team/report.pdf",
            r"//./UNC/server/team/report.pdf",
            r"\server\team",
            "report.pdf",
        ] {
            assert_eq!(share_of(Path::new(none)), None, "{none}");
        }
    }

    /// A start with a file on a share is the person's own choice: it is
    /// handed on without asking the server, and that share alone may then
    /// be reached.
    #[cfg(windows)]
    #[test]
    fn a_start_may_name_a_file_on_a_share() {
        let report = r"\\paperwren-test-start\team\report.pdf";
        assert!(!may_reach(Path::new(report)));
        let launch = launch_files_in(
            [
                report,
                r"\\paperwren-test-start\team\letter",
                r"\\paperwren-test-start\team\setup.exe",
            ],
            Path::new(r"C:\"),
        );
        assert_eq!(
            launch.files,
            vec![report, r"\\paperwren-test-start\team\letter"]
        );
        assert_eq!(launch.refused.len(), 1);
        assert_eq!(launch.refused[0].kind, ErrorKind::Unsupported);
        assert!(may_reach(Path::new(report)));
        assert!(may_read(
            Path::new(report),
            Path::new(r"\\?\UNC\paperwren-test-start\team\report.pdf")
        ));
        assert!(!may_reach(Path::new(
            r"\\paperwren-test-start\private\report.pdf"
        )));
    }

    #[test]
    fn a_file_with_a_strange_name_opens_only_when_chosen() {
        let dir = std::env::temp_dir().join(format!("paperwren-strange-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let text = |name: &str| dir.join(name).to_str().expect("utf-8").to_owned();
        for name in ["letter.dat", "other.dat", "scan", "setup.exe"] {
            std::fs::write(dir.join(name), b"hello").expect("write");
        }
        // On the page's word alone it is not.
        assert_eq!(
            validated(&text("letter.dat")).unwrap_err().kind,
            ErrorKind::Path
        );
        chosen::note(&dir.join("letter.dat"));
        chosen::note(&dir.join("scan"));
        assert!(validated(&text("letter.dat")).is_ok());
        assert!(validated(&text("scan")).is_ok());
        // Its neighbour was not chosen.
        assert!(validated(&text("other.dat")).is_err());
        // Shown, never handed on to be opened by something else.
        assert!(checked_for_hand_off(&text("letter.dat")).is_err());
        // A program is refused however it came.
        chosen::note(&dir.join("setup.exe"));
        assert_eq!(
            validated(&text("setup.exe")).unwrap_err().kind,
            ErrorKind::Unsupported
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn the_default_apps_page_is_paperwrens_own() {
        assert!(default_apps_page(false, false).ends_with("registeredAppUser=Paperwren"));
        assert!(default_apps_page(true, false).ends_with("registeredAppMachine=Paperwren"));
        // The Store's own registration has another name.
        assert_eq!(default_apps_page(true, true), "ms-settings:defaultapps");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_judged_by_the_file_it_leads_to() {
        use std::os::unix::fs::symlink;
        let dir = std::env::temp_dir().join(format!("paperwren-links-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        let secret = dir.join("passwd");
        let script = dir.join("evil.sh");
        let report = dir.join("report.pdf");
        std::fs::write(&secret, b"root:x:0:0").expect("write");
        std::fs::write(&script, b"#!/bin/sh").expect("write");
        std::fs::write(&report, b"%PDF-1.4").expect("write");
        let to_secret = dir.join("doc.pdf");
        let to_script = dir.join("run.pdf");
        let to_report = dir.join("same.pdf");
        symlink(&secret, &to_secret).expect("link");
        symlink(&script, &to_script).expect("link");
        symlink(&report, &to_report).expect("link");
        let text = |p: &Path| p.to_str().expect("utf-8").to_owned();

        // Leads to a file of no document type.
        assert_eq!(
            validated(&text(&to_secret)).unwrap_err().kind,
            ErrorKind::Path
        );
        // ...unless the person chose it themselves.
        chosen::note(&to_secret);
        assert!(validated(&text(&to_secret)).is_ok());
        // Leads to a script: shown, never handed on.
        assert!(validated(&text(&to_script)).is_ok());
        assert!(checked_for_hand_off(&text(&to_script)).is_err());
        // Leads to a document: accepted, under the name it was given.
        assert_eq!(validated(&text(&to_report)).unwrap(), to_report);
        let found = checked_for_hand_off(&text(&to_report)).unwrap();
        assert_eq!(found.real, report.canonicalize().unwrap());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn refuses_relative_paths_and_non_documents() {
        assert!(validated("relative/file.pdf").is_err());
        let exe = std::env::current_exe().expect("test binary path");
        assert!(validated(exe.to_str().expect("utf-8 path")).is_err());
    }

    #[test]
    fn accepts_an_existing_document() {
        let dir = std::env::temp_dir().join(format!("paperwren-open-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let file = dir.join("sample.txt");
        std::fs::write(&file, b"hello").expect("write");
        let text = file.to_str().expect("utf-8 path");
        assert!(validated(text).is_ok());
        assert!(validated(dir.join("missing.txt").to_str().expect("utf-8")).is_err());
        // Only real documents among the launch arguments survive.
        let found = launch_files(["--flag", text, "relative.pdf"]).files;
        assert_eq!(found, vec![text.to_owned()]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_second_start_names_its_documents_from_where_it_was_started() {
        let dir = std::env::temp_dir().join(format!("paperwren-second-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        std::fs::write(dir.join("notes.txt"), b"hello").expect("write");
        let full = dir.join("notes.txt").to_str().expect("utf-8").to_owned();
        // A file manager passes the whole path; a shell may pass only the
        // name, read from the folder the second start ran in.
        let found = launch_files_in(["notes.txt", "-psn_0_1", "missing.txt"], &dir).files;
        assert_eq!(found, vec![full.clone()]);
        let whole = launch_files_in([full.as_str()], Path::new("")).files;
        assert_eq!(whole, vec![full.clone()]);
        std::fs::remove_dir_all(&dir).ok();
    }

    /// A file named at a start that cannot be opened is kept with the
    /// reason, so the page can say so; a flag is not a file.
    #[test]
    fn a_start_keeps_the_files_it_could_not_open() {
        let dir = std::env::temp_dir().join(format!("paperwren-refused-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        std::fs::write(dir.join("notes.txt"), b"hello").expect("write");
        std::fs::write(dir.join("tool.exe"), b"MZ").expect("write");
        std::fs::write(dir.join("letter.dat"), b"hello").expect("write");
        let full = |name: &str| dir.join(name).to_str().expect("utf-8").to_owned();
        let launch = launch_files_in(
            [
                "--flag",
                "-psn_0_1",
                "",
                "notes.txt",
                "missing.pdf",
                "tool.exe",
                "letter.dat",
            ],
            &dir,
        );
        // A strange ending is let in: what is in it decides.
        assert_eq!(launch.files, vec![full("notes.txt"), full("letter.dat")]);
        let refused = |path: &str, kind| Refused {
            path: path.to_owned(),
            kind,
        };
        assert_eq!(
            launch.refused,
            vec![
                refused("missing.pdf", ErrorKind::NotFound),
                refused("tool.exe", ErrorKind::Unsupported),
            ]
        );
        // As the page reads it (`onOpenFiles` in src/lib/backend.ts).
        assert_eq!(
            serde_json::to_value(&launch.refused[1]).expect("json"),
            serde_json::json!({ "path": "tool.exe", "kind": "unsupported" })
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn takes_only_documents_from_open_events() {
        let dir = std::env::temp_dir().join(format!("paperwren-opened-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let file = dir.join("a report.txt");
        std::fs::write(&file, b"hello").expect("write");
        let url = |path: &Path| tauri::Url::from_file_path(path).expect("file url");
        let urls = [
            url(&file),
            url(&dir.join("missing.pdf")),
            tauri::Url::parse("https://example.com/remote.pdf").expect("url"),
        ];
        // The space in the name comes back out of the URL's %20.
        let opened = opened_files(&urls);
        assert_eq!(opened.files, vec![file.to_str().expect("utf-8").to_owned()]);
        // One that cannot be opened is said, not dropped.
        assert_eq!(opened.refused.len(), 1);
        assert_eq!(opened.refused[0].kind, ErrorKind::NotFound);
        std::fs::remove_dir_all(&dir).ok();
    }
}
