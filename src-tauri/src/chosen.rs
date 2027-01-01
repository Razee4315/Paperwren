//! What the person chose themselves: a file or a folder picked in the
//! system's dialog, dropped on the window, or named when Paperwren was
//! started (a double-click in Explorer, "Open with", a command line).
//!
//! The page asks for documents by their path, and for most paths the
//! checks in open.rs are enough. Two kinds need the person's own choice
//! first, so that a page gone wrong cannot reach them by itself:
//!
//! - **A network share** (`\\server\share\...`, on Windows). Touching one
//!   makes Windows connect to that server and sign in to it, which hands
//!   the person's login to whoever runs it. One choice covers the share,
//!   not the file alone: that server has had the login by then, and a
//!   rename, the next picture and a folder on Home all need its
//!   neighbours.
//! - **A file whose name says nothing** (`letter.dat`, no ending at all).
//!   It may still be a document: its content decides. Only that very
//!   file.
//!
//! So that Recent files and the folders on Home open after a restart,
//! these are kept in `store/chosen.paths.json`. The page writes the store,
//! but never that file: a key holds no dot (store.rs). It names only what
//! Recent files and the folders on Home still name (`keep`), so clearing
//! those clears it too.

use std::collections::BTreeSet;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use serde_json::Value;

use crate::{open, store};

/// The file's name, which no store key can have.
const FILE: &str = "chosen.paths.json";

/// The stored lists that name paths the person may open again. The same
/// names as `STORAGE_KEYS` in src/lib/types.ts and `KEY` in
/// src/state/folders.ts.
pub const NAMED_IN: &[&str] = &["recents_v2", "folders_v1"];

#[derive(Default)]
struct Chosen {
    /// Every path chosen since the app started.
    session: BTreeSet<String>,
    /// Shares, and files opened only because they were chosen: what the
    /// next start has to know too.
    lasting: BTreeSet<String>,
    /// What the file holds now.
    kept: BTreeSet<String>,
}

impl Chosen {
    const fn new() -> Self {
        Self {
            session: BTreeSet::new(),
            lasting: BTreeSet::new(),
            kept: BTreeSet::new(),
        }
    }

    fn note(&mut self, path: &Path) {
        if let Some(share) = open::share_of(path) {
            self.lasting.insert(share);
        }
        if let Some(file) = name_of(path) {
            if open::is_document(path) {
                self.session.insert(file);
            } else {
                self.lasting.insert(file);
            }
        }
    }

    fn has_share(&self, path: &Path) -> bool {
        open::share_of(path).is_some_and(|share| self.lasting.contains(&share))
    }

    fn has_file(&mut self, path: &Path) -> bool {
        let Some(file) = name_of(path) else {
            return false;
        };
        if self.lasting.contains(&file) {
            return true;
        }
        // A link with a document's name that leads to a file without one:
        // it was the choice that let it in, so the choice is kept.
        if self.session.contains(&file) {
            self.lasting.insert(file);
            return true;
        }
        false
    }
}

static CHOSEN: Mutex<Chosen> = Mutex::new(Chosen::new());

fn chosen() -> MutexGuard<'static, Chosen> {
    CHOSEN.lock().unwrap_or_else(|e| e.into_inner())
}

/// A path as it is compared. Windows does not tell letter case or the two
/// slashes apart, and its dialog may write a path the long way
/// (`\\?\C:\`). None for a path that is not text, which the page could not
/// name either.
fn name_of(path: &Path) -> Option<String> {
    if !path.is_absolute() {
        return None;
    }
    #[cfg(windows)]
    {
        let short = open::shell_path(path);
        Some(short.to_str()?.replace('/', "\\").to_lowercase())
    }
    #[cfg(not(windows))]
    {
        Some(path.to_str()?.to_owned())
    }
}

/// The person chose `path` themselves. Nothing is reached to note it.
pub fn note(path: &Path) {
    chosen().note(path);
}

/// Whether the person chose something on the share `path` is on.
pub fn share(path: &Path) -> bool {
    chosen().has_share(path)
}

/// Whether the person chose this very file.
pub fn file(path: &Path) -> bool {
    chosen().has_file(path)
}

/// What the page's stored lists name, as `Chosen` writes it.
fn named(dir: &Path) -> BTreeSet<String> {
    fn collect(value: &Value, out: &mut BTreeSet<String>) {
        match value {
            Value::String(text) => {
                let path = Path::new(text);
                out.extend(open::share_of(path));
                out.extend(name_of(path));
            }
            Value::Array(list) => list.iter().for_each(|v| collect(v, out)),
            Value::Object(map) => map.values().for_each(|v| collect(v, out)),
            _ => {}
        }
    }
    let mut out = BTreeSet::new();
    for key in NAMED_IN {
        if let Ok(value) = store::get(dir, key) {
            collect(&value, &mut out);
        }
    }
    out
}

/// Read what earlier starts kept. True when nothing was kept yet, and
/// `keep` should write the file.
///
/// The first start of a version that knows this file finds none. The
/// lists an older version left are then taken at their word, once and
/// before any page runs: a file opened from a share every day would
/// otherwise have to be chosen again.
pub fn load(dir: &Path) -> bool {
    let mut first = false;
    let kept: BTreeSet<String> = match store::read(&dir.join(FILE)) {
        Ok(Value::Array(list)) => list
            .into_iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect(),
        Ok(Value::Null) => {
            first = true;
            named(dir)
                .into_iter()
                .filter(|name| {
                    let path = Path::new(name);
                    open::share_of(path).as_ref() == Some(name) || !open::is_document(path)
                })
                .collect()
        }
        // Damaged: each is asked for again when it is next opened.
        _ => BTreeSet::new(),
    };
    let mut all = chosen();
    all.lasting.extend(kept.iter().cloned());
    if !first {
        all.kept = kept;
    }
    first
}

/// Write down what the page's lists still name of what was chosen, when
/// that changed. Called after those lists are written. `always` writes the
/// file even when it would hold nothing (`load` found none).
pub fn keep(dir: &Path, always: bool) {
    // One at a time, so the last to read the lists is the last to write. The
    // choices themselves stay free meanwhile: a drop is noted on the main
    // thread, which must not wait for the disk.
    static WRITING: Mutex<()> = Mutex::new(());
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let (lasting, before) = {
        let all = chosen();
        (all.lasting.clone(), all.kept.clone())
    };
    if !always && lasting.is_empty() && before.is_empty() {
        return;
    }
    let kept: BTreeSet<String> = lasting.intersection(&named(dir)).cloned().collect();
    if (always || kept != before)
        && store::replace(dir, "chosen", &dir.join(FILE), &serde_json::json!(kept)).is_ok()
    {
        chosen().kept = kept;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("paperwren-chosen-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(windows)]
    const ODD: &str = r"C:\Mail\letter.dat";
    #[cfg(not(windows))]
    const ODD: &str = "/mail/letter.dat";

    #[test]
    fn only_the_very_file_chosen_is_let_in() {
        let mut all = Chosen::default();
        assert!(!all.has_file(Path::new(ODD)));
        all.note(Path::new(ODD));
        assert!(all.has_file(Path::new(ODD)));
        assert!(!all.has_file(&Path::new(ODD).with_file_name("other.dat")));
        // A name without a folder says nothing.
        all.note(Path::new("letter.dat"));
        assert!(!all.has_file(Path::new("letter.dat")));
    }

    #[test]
    fn a_document_chosen_by_its_name_is_kept_only_when_that_mattered() {
        let mut all = Chosen::default();
        let pdf = Path::new(ODD).with_file_name("report.pdf");
        all.note(&pdf);
        // open.rs takes it by its name: nothing to remember.
        assert!(all.lasting.is_empty());
        // It asked after all (a link to a file of no known type).
        assert!(all.has_file(&pdf));
        assert_eq!(all.lasting.len(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn a_choice_covers_its_share_and_no_other() {
        let mut all = Chosen::default();
        all.note(Path::new(r"\\Server\Team\Reports\report.pdf"));
        for same in [
            r"\\server\team\other.pdf",
            r"//SERVER/Team/Reports/report.pdf",
            r"\\?\UNC\server\team\Reports\report.pdf",
        ] {
            assert!(all.has_share(Path::new(same)), "{same}");
        }
        for other in [
            r"\\server\private\report.pdf",
            r"\\server2\team\report.pdf",
            r"\\server\team2\report.pdf",
            r"\\.\UNC\server\team\report.pdf",
            r"C:\Reports\report.pdf",
        ] {
            assert!(!all.has_share(Path::new(other)), "{other}");
        }
        // A folder picked on a share counts as well.
        all.note(Path::new(r"\\nas\scans"));
        assert!(all.has_share(Path::new(r"\\nas\scans\2026\a.pdf")));
    }

    #[cfg(windows)]
    #[test]
    fn a_path_is_the_same_in_any_case_or_slash() {
        let mut all = Chosen::default();
        all.note(Path::new(r"\\?\C:\Mail\Letter.dat"));
        assert!(all.has_file(Path::new(r"C:\mail\letter.DAT")));
        assert!(all.has_file(Path::new(r"C:/Mail/Letter.dat")));
    }

    /// The whole life of a choice: kept while Recent files names it, and
    /// gone from the disk once it does not.
    #[test]
    fn what_recent_files_forget_is_forgotten() {
        let dir = scratch("keep");
        let odd = dir.join("kept for a test.dat");
        let other = dir.join("never opened.dat");
        let text = |p: &Path| p.to_str().unwrap().to_owned();
        let on_disk = || fs::read_to_string(dir.join(FILE)).unwrap();
        let recents = |paths: &[&Path]| {
            let list: Vec<Value> = paths
                .iter()
                .map(|p| json!({"name": "x", "reopen": {"kind": "path", "path": text(p)}}))
                .collect();
            store::set(&dir, NAMED_IN[0], &json!(list)).unwrap();
        };

        // First start of this version: the older list is taken once.
        recents(&[&odd, &dir.join("report.pdf")]);
        assert!(load(&dir));
        assert!(file(&odd));
        assert!(!file(&dir.join("report.pdf")));
        keep(&dir, true);
        assert!(on_disk().contains("kept for a test.dat"));
        assert!(!on_disk().contains("report.pdf"));

        // From then on a path the page writes into the list means nothing.
        recents(&[&odd, &other]);
        assert!(!load(&dir));
        assert!(!file(&other));
        keep(&dir, false);
        assert!(!on_disk().contains("never opened"));

        // Chosen, but in no list: only for as long as the app runs.
        note(&other);
        recents(&[&odd]);
        keep(&dir, false);
        assert!(file(&other));
        assert!(!on_disk().contains("never opened"));

        // Recent files cleared: nothing of it stays on the disk.
        recents(&[]);
        keep(&dir, false);
        assert_eq!(on_disk(), "[]");
        assert!(!load(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_on_a_share_is_kept_as_soon_as_home_lists_it() {
        let dir = scratch("folder");
        store::replace(&dir, "chosen", &dir.join(FILE), &json!([])).unwrap();
        note(Path::new(r"\\paperwren-test-nas\scans"));
        store::set(
            &dir,
            NAMED_IN[1],
            &json!([{"id": r"\\paperwren-test-nas\scans", "source": {"kind": "path"}}]),
        )
        .unwrap();
        keep(&dir, false);
        let kept = store::read(&dir.join(FILE)).unwrap();
        assert!(kept
            .as_array()
            .unwrap()
            .contains(&json!(r"\\paperwren-test-nas\scans")));
        let _ = fs::remove_dir_all(&dir);
    }

    /// The page can write every key of the store, and must not be able to
    /// write this.
    #[test]
    fn no_store_key_reaches_the_file() {
        let dir = scratch("key");
        let key = FILE.strip_suffix(".json").unwrap();
        assert!(store::set(&dir, key, &json!(["x"])).is_err());
        assert!(store::get(&dir, key).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
