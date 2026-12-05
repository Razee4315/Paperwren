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
//! file of no document type, is refused. On Windows only a path on a
//! drive letter is taken: a `\\server\share` path would make the system
//! connect to that server, and sign in to it, before any check could
//! look at the file. A mapped network drive (`Z:\`) is a drive letter the
//! reader connected already, so it is taken, though Windows names the
//! resolved file `\\?\UNC\server\share\...` (`resolved_on_this_computer`).

use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult, ErrorKind};

/// Extensions of the documents Paperwren opens (lowercase).
pub const DOCUMENT_EXTENSIONS: &[&str] = &[
    "pdf", "docx", "docm", "dotx", "doc", "odt", "rtf", "epub", "xlsx", "xlsm", "xlsb", "xltx",
    "xls", "ods", "csv", "tsv", "pptx", "pptm", "ppsx", "ppt", "pps", "odp", "md", "markdown",
    "txt", "text", "log", "json", "xml", "yml", "yaml", "ini", "png", "jpg", "jpeg", "gif", "webp",
    "bmp", "svg", "avif", "heic", "heif", "tif", "tiff", "cbz", "jsx", "ts", "tsx", "go", "rs",
    "java", "kt", "swift", "c", "h", "cpp", "cc", "hpp", "cs", "sql", "css", "scss", "less", "html",
    "htm", "vue", "toml", "gradle", "dart", "diff", "patch", "properties", "conf", "cfg", "env",
    "csproj", "plist", "vcf", "glb",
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
    "html", "htm", "svg", "docm", "xlsm", "xlsb", "pptm", "csproj", "gradle",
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

/// True when the system's default app may be asked to open the path:
/// a document, never a script it might run, nor a page or picture that
/// runs script in a browser.
pub fn may_hand_off(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| in_list(e, DOCUMENT_EXTENSIONS) && !in_list(e, NOT_HANDED_OFF))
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

/// Whether `real`, where `given` leads once links are resolved, may be
/// read. `given` must be on this computer (`on_this_computer`). On
/// Windows `real` may then be on a drive letter, or a resolved
/// `\\?\UNC\server\share` path: that is how Windows names a file on a
/// mapped network drive (`Z:\report.pdf`). The reader connected that
/// drive, so resolving it signs in to nothing new. A path given as
/// `\\server\share` is still refused before it is reached. Read from
/// the paths' text alone.
pub fn resolved_on_this_computer(given: &Path, real: &Path) -> bool {
    if !on_this_computer(given) {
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
    if !on_this_computer(&candidate) {
        return Err(AppError::new(
            ErrorKind::Path,
            "not a path on this computer",
        ));
    }
    if !is_document(&candidate) {
        return Err(AppError::new(ErrorKind::Path, "not a document type"));
    }
    let real = std::fs::canonicalize(&candidate)?;
    if !resolved_on_this_computer(&candidate, &real) {
        return Err(AppError::new(
            ErrorKind::Path,
            "not a path on this computer",
        ));
    }
    if !real.is_file() {
        return Err(AppError::new(ErrorKind::NotFound, "no such file"));
    }
    if !is_document(&real) {
        return Err(AppError::new(ErrorKind::Path, "not a document type"));
    }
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

/// The arguments of a start, sorted: the documents to open, and the
/// files that were named but cannot be (gone, of a type the app does
/// not open, or on Windows a `\\server\share` path), so the page can
/// say so instead of showing nothing. Flags (`-x`, `--x`) are neither.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Launch {
    pub files: Vec<String>,
    pub refused: Vec<String>,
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
            launch.refused.push(arg.to_string_lossy().into_owned());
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
        match full.to_str() {
            Some(full) if validated(full).is_ok() => launch.files.push(full.to_owned()),
            _ => launch.refused.push(text.to_owned()),
        }
    }
    launch
}

/// The documents among the URLs macOS asked the app to open. Finder
/// does not put a double-clicked file on the command line: it sends
/// the app an open event, at launch and while it is running.
#[cfg(target_os = "macos")]
pub fn opened_files(urls: &[tauri::Url]) -> Vec<String> {
    urls.iter()
        .filter(|url| url.scheme() == "file")
        .filter_map(|url| url.to_file_path().ok())
        .filter_map(|path| {
            let text = path.to_str()?.to_owned();
            validated(&text).ok().map(|_| text)
        })
        .collect()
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
            "sheet.XLSM",
            "book.xlsb",
            "deck.pptm",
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
    /// A path given as a share, or resolving to a device, is not.
    #[cfg(windows)]
    #[test]
    fn a_mapped_network_drive_is_on_this_computer() {
        let mapped = Path::new(r"Z:\Reports\report.pdf");
        let long = Path::new(r"\\?\Z:\Reports\report.pdf");
        let share = Path::new(r"\\?\UNC\server\share\Reports\report.pdf");
        assert!(resolved_on_this_computer(mapped, share));
        assert!(resolved_on_this_computer(long, share));
        assert!(resolved_on_this_computer(
            mapped,
            Path::new(r"\\?\C:\Reports\report.pdf")
        ));
        // Given as a share: refused before anything is reached, whatever
        // it resolved to.
        for given in [
            r"\\server\share\report.pdf",
            r"\\?\UNC\server\share\report.pdf",
            r"\\.\pipe\report.pdf",
        ] {
            assert!(!resolved_on_this_computer(Path::new(given), share), "{given}");
        }
        // A drive letter that leads to a device is not a document.
        assert!(!resolved_on_this_computer(
            mapped,
            Path::new(r"\\.\pipe\report.pdf")
        ));
        assert!(!resolved_on_this_computer(
            mapped,
            Path::new(r"\\?\GLOBALROOT\Device\report.pdf")
        ));
    }

    #[cfg(not(windows))]
    #[test]
    fn elsewhere_a_resolved_path_is_on_this_computer() {
        assert!(resolved_on_this_computer(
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

    /// A file named at a start that cannot be opened is kept, so the page
    /// can say so; a flag is not a file.
    #[test]
    fn a_start_keeps_the_files_it_could_not_open() {
        let dir = std::env::temp_dir().join(format!("paperwren-refused-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        std::fs::write(dir.join("notes.txt"), b"hello").expect("write");
        std::fs::write(dir.join("tool.exe"), b"MZ").expect("write");
        let full = dir.join("notes.txt").to_str().expect("utf-8").to_owned();
        let launch = launch_files_in(
            [
                "--flag",
                "-psn_0_1",
                "",
                "notes.txt",
                "missing.pdf",
                "tool.exe",
            ],
            &dir,
        );
        assert_eq!(launch.files, vec![full]);
        assert_eq!(launch.refused, vec!["missing.pdf", "tool.exe"]);
        #[cfg(windows)]
        {
            let share = launch_files_in([r"\\server\share\report.pdf"], &dir);
            assert!(share.files.is_empty());
            assert_eq!(share.refused, vec![r"\\server\share\report.pdf"]);
        }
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
            url(&std::env::current_exe().expect("test binary path")),
            tauri::Url::parse("https://example.com/remote.pdf").expect("url"),
        ];
        // The space in the name comes back out of the URL's %20.
        assert_eq!(
            opened_files(&urls),
            vec![file.to_str().expect("utf-8").to_owned()]
        );
        std::fs::remove_dir_all(&dir).ok();
    }
}
