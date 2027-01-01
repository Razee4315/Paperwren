//! A folder the reader chose to browse (Home, Add folder), listed in one
//! go: its documents, the sub-folder each was found in, and their sizes
//! and dates.
//!
//! The web layer used to list each sub-folder and then ask for every
//! file's size and date, one call each. The fs plugin runs those calls on
//! the main thread, which on Linux is the thread that draws the window:
//! a folder of a few hundred files froze the app while they queued
//! (#49). Here the walk is one command, run off the main thread, with
//! one answer.
//!
//! The walk is the one the web layer did: breadth first, hidden entries
//! skipped, links not followed (no loops), within the limits it is given.
//! Where a folder holds more than the limits allow, the newest documents
//! are the ones kept: they are what the page shows first, and what a
//! person most often looks for.

use std::cmp::{Ordering, Reverse};
use std::collections::{BinaryHeap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult, ErrorKind};

/// How far a walk goes: documents found, folders read, and depth.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Limits {
    pub files: usize,
    pub folders: usize,
    pub depth: usize,
}

impl Limits {
    /// Never more than this, whatever the web layer asks.
    const CAP: Limits = Limits {
        files: 10_000,
        folders: 2_000,
        depth: 16,
    };

    fn capped(self) -> Self {
        Self {
            files: self.files.min(Self::CAP.files),
            folders: self.folders.min(Self::CAP.folders),
            depth: self.depth.min(Self::CAP.depth),
        }
    }
}

/// Entries looked at in one walk, whatever they are. Finding the newest
/// means looking at every file, and a folder can hold a million.
const MAX_ENTRIES: usize = 200_000;

/// A document found in the folder.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub path: String,
    pub name: String,
    /// The sub-folder it is in, inside the chosen one ("Taxes/2026"),
    /// "" at the top.
    pub folder: String,
    pub size: u64,
    /// Last changed, in milliseconds since 1970; 0 when unknown.
    pub modified: u64,
}

#[derive(Debug, Serialize)]
pub struct Listing {
    pub files: Vec<Found>,
    /// Something could not be read: a folder, or an entry in one.
    pub partial: bool,
    /// The walk stopped at a limit (files, folders or depth). Nothing went
    /// wrong, but there is more in the folder than is listed.
    pub limited: bool,
}

fn extension(name: &str) -> Option<String> {
    let dot = name.rfind('.')?;
    // ".pdf" alone is a hidden file's name, not an extension.
    (dot > 0).then(|| name[dot + 1..].to_ascii_lowercase())
}

/// A document kept so far. The greatest is the first to go when a newer
/// one comes: the oldest, and of two as old, the one later in the walk.
struct Kept {
    /// When it last changed; 0 where the names alone decide (`list`).
    rank: u64,
    /// Which folder of the walk it is in.
    visit: usize,
    file: Found,
}

impl Kept {
    fn key(&self) -> (Reverse<u64>, usize, &str) {
        (Reverse(self.rank), self.visit, &self.file.name)
    }
}

impl PartialEq for Kept {
    fn eq(&self, other: &Self) -> bool {
        self.key() == other.key()
    }
}

impl Eq for Kept {}

impl PartialOrd for Kept {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Kept {
    fn cmp(&self, other: &Self) -> Ordering {
        self.key().cmp(&other.key())
    }
}

/// A folder to go into. With more than there is room for, the ones changed
/// last stay: a new file changes the folder it is put in.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct DirCandidate {
    modified: Reverse<u64>,
    name: String,
    path: PathBuf,
}

/// Size, and when last changed in milliseconds since 1970. Both are a
/// nicety: 0 for an entry that refuses them, which is still listed.
fn size_and_date(entry: &fs::DirEntry) -> (u64, u64) {
    let Ok(meta) = entry.metadata() else {
        return (0, 0);
    };
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    (meta.len(), modified)
}

fn is_private_dir(path: &Path, private_dirs: &[PathBuf]) -> bool {
    if private_dirs.is_empty() {
        return false;
    }
    match path.canonicalize() {
        Ok(real) => private_dirs.iter().any(|dir| real.starts_with(dir)),
        Err(_) => false,
    }
}

/// The documents in `root` whose extension is one of `extensions`, as
/// `scan` finds them, but with the first by name kept where there are more
/// than `limits` allow: pictures are stepped through by name, and a gap in
/// the names would skip some.
pub fn list(
    root: &Path,
    extensions: &HashSet<String>,
    limits: Limits,
    private_dirs: &[PathBuf],
) -> AppResult<Vec<Found>> {
    Ok(walk(root, extensions, limits, private_dirs, false)?.files)
}

/// The documents under `root` whose extension is one of `extensions`
/// (lowercase, without the dot; a set, so each file costs one lookup).
/// The chosen folder must be readable; a deeper one that is not is
/// passed over, and said (`partial`). Any subdirectory whose canonical
/// path starts with an entry in `private_dirs` is skipped. Past `limits`
/// the newest are kept, and that is said too (`limited`).
///
/// A walk that is partial or limited is never evidence that a folder is
/// empty.
pub fn scan(
    root: &Path,
    extensions: &HashSet<String>,
    limits: Limits,
    private_dirs: &[PathBuf],
) -> AppResult<Listing> {
    walk(root, extensions, limits, private_dirs, true)
}

fn walk(
    root: &Path,
    extensions: &HashSet<String>,
    limits: Limits,
    private_dirs: &[PathBuf],
    newest: bool,
) -> AppResult<Listing> {
    if !root.is_absolute() {
        return Err(AppError::new(ErrorKind::Path, "path is not absolute"));
    }
    let limits = limits.capped();
    let private_dirs: Vec<PathBuf> = private_dirs
        .iter()
        .map(|d| d.canonicalize().unwrap_or_else(|_| d.clone()))
        .collect();
    // Never more than the limit, so a folder of any size fits in memory.
    let mut kept: BinaryHeap<Kept> = BinaryHeap::new();
    let mut queue: VecDeque<(PathBuf, String, usize)> = VecDeque::new();
    queue.push_back((root.to_path_buf(), String::new(), 0));
    let mut visited = 0usize;
    let mut seen = 0usize;
    let mut partial = false;
    let mut limited = false;

    'walk: while let Some((dir, label, depth)) = queue.pop_front() {
        if visited >= limits.folders {
            limited = true;
            break;
        }
        let visit = visited;
        visited += 1;
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if visit == 0 => return Err(err.into()),
            Err(_) => {
                partial = true;
                continue;
            }
        };

        let remaining_folders = if depth < limits.depth {
            limits.folders.saturating_sub(visited + queue.len())
        } else {
            0
        };
        // No more than the remaining budget, so an ultra-wide directory
        // stays bounded in memory.
        let mut subdirs: BinaryHeap<DirCandidate> = BinaryHeap::new();

        for entry in entries {
            seen += 1;
            if seen > MAX_ENTRIES {
                limited = true;
                break 'walk;
            }
            let Ok(entry) = entry else {
                partial = true;
                continue;
            };
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                partial = true;
                continue; // A name that is not text cannot be shown or opened.
            };
            if name.starts_with('.') {
                continue;
            }
            // The entry's own type: a link is neither, and is not followed.
            let Ok(kind) = entry.file_type() else {
                partial = true;
                continue;
            };
            if kind.is_dir() {
                limited |= subdirs.len() >= remaining_folders;
                if remaining_folders == 0 {
                    continue;
                }
                let found = DirCandidate {
                    modified: Reverse(size_and_date(&entry).1),
                    name,
                    path: entry.path(),
                };
                if subdirs.len() >= remaining_folders
                    && subdirs.peek().is_some_and(|last| found >= *last)
                {
                    continue;
                }
                if is_private_dir(&found.path, &private_dirs) {
                    continue;
                }
                subdirs.push(found);
                if subdirs.len() > remaining_folders {
                    let _ = subdirs.pop();
                }
            } else if kind.is_file()
                && extension(&name).is_some_and(|ext| extensions.contains(&ext))
            {
                let dated = newest.then(|| size_and_date(&entry));
                let rank = dated.map_or(0, |(_, modified)| modified);
                if kept.len() >= limits.files {
                    limited = true;
                    let key = (Reverse(rank), visit, name.as_str());
                    if !kept.peek().is_some_and(|last| key < last.key()) {
                        continue;
                    }
                }
                let Some(path) = entry.path().to_str().map(str::to_owned) else {
                    continue;
                };
                let (size, modified) = dated.unwrap_or_else(|| size_and_date(&entry));
                kept.push(Kept {
                    rank,
                    visit,
                    file: Found {
                        path,
                        name,
                        folder: label.clone(),
                        size,
                        modified,
                    },
                });
                if kept.len() > limits.files {
                    let _ = kept.pop();
                }
            }
        }

        let mut subdirs = subdirs.into_vec();
        subdirs.sort_by(|a, b| a.name.cmp(&b.name));
        for found in subdirs {
            let sub = if label.is_empty() {
                found.name
            } else {
                format!("{label}/{}", found.name)
            };
            queue.push_back((found.path, sub, depth + 1));
        }
    }

    // In the order of the walk, by name in each folder, whichever were
    // kept: the same folder always gives the same list.
    let mut kept = kept.into_vec();
    kept.sort_by(|a, b| (a.visit, &a.file.name).cmp(&(b.visit, &b.file.name)));
    Ok(Listing {
        files: kept.into_iter().map(|k| k.file).collect(),
        partial,
        limited,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime};

    /// A folder of its own under the system's temporary one.
    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("paperwren-folder-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn touch(path: &Path, bytes: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    /// A document last changed `days` ago.
    fn aged(path: &Path, days: u64) {
        touch(path, b"1");
        let then = SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60);
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(then)
            .unwrap();
    }

    fn names(files: &[Found]) -> Vec<&str> {
        files.iter().map(|f| f.name.as_str()).collect()
    }

    fn exts() -> HashSet<String> {
        ["pdf", "docx", "txt"]
            .iter()
            .map(|s| s.to_string())
            .collect()
    }

    const ROOMY: Limits = Limits {
        files: 2000,
        folders: 400,
        depth: 4,
    };

    #[test]
    fn lists_documents_with_their_folder_size_and_date() {
        let root = scratch("basic");
        touch(&root.join("b.pdf"), b"12345");
        touch(&root.join("a.TXT"), b"1");
        touch(&root.join("song.mp3"), b"1");
        touch(&root.join(".hidden.pdf"), b"1");
        touch(&root.join(".git/x.pdf"), b"1");
        touch(&root.join("Taxes/2026/c.docx"), b"1");

        let found = list(&root, &exts(), ROOMY, &[]).unwrap();
        let names: Vec<(&str, &str)> = found
            .iter()
            .map(|f| (f.name.as_str(), f.folder.as_str()))
            .collect();
        assert_eq!(
            names,
            vec![("a.TXT", ""), ("b.pdf", ""), ("c.docx", "Taxes/2026")]
        );
        let b = found.iter().find(|f| f.name == "b.pdf").unwrap();
        assert_eq!(b.size, 5);
        assert!(b.modified > 0);
        assert!(Path::new(&b.path).is_absolute());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn keeps_within_its_limits() {
        let root = scratch("limits");
        for i in 0..10 {
            touch(&root.join(format!("{i}.pdf")), b"1");
        }
        touch(&root.join("one/two/deep.pdf"), b"1");
        let few = Limits {
            files: 3,
            folders: 400,
            depth: 4,
        };
        assert_eq!(list(&root, &exts(), few, &[]).unwrap().len(), 3);
        let shallow = Limits {
            files: 2000,
            folders: 400,
            depth: 1,
        };
        assert!(list(&root, &exts(), shallow, &[])
            .unwrap()
            .iter()
            .all(|f| f.name != "deep.pdf"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn distinguishes_an_empty_folder_from_an_incomplete_walk() {
        let root = scratch("partial");
        let shallow = Limits { depth: 0, ..ROOMY };
        let empty = scan(&root, &exts(), shallow, &[]).unwrap();
        assert!(!empty.partial && !empty.limited);
        assert!(empty.files.is_empty());
        touch(&root.join("sub/page.pdf"), b"1");
        // Stopped by a limit: nothing failed, and it does not say so.
        let cut = scan(&root, &exts(), shallow, &[]).unwrap();
        assert!(cut.limited && !cut.partial);
        assert!(cut.files.is_empty());
        let one = Limits { files: 1, ..ROOMY };
        assert!(!scan(&root, &exts(), one, &[]).unwrap().limited);
        touch(&root.join("sub/second.pdf"), b"2");
        let cut = scan(&root, &exts(), one, &[]).unwrap();
        assert!(cut.limited && !cut.partial);
        assert_eq!(cut.files.len(), 1);
        // As the page reads it (`listDesktopFolder` in src/lib/backend.ts).
        let sent = serde_json::to_value(&cut).unwrap();
        assert_eq!(sent["limited"], serde_json::json!(true));
        assert_eq!(sent["partial"], serde_json::json!(false));
        let _ = fs::remove_dir_all(&root);
    }

    /// P33: a cut list lost the newest files when their names came last.
    #[test]
    fn a_cut_list_keeps_the_newest_wherever_they_are() {
        let root = scratch("newest");
        for (path, days) in [
            ("a-old.pdf", 900),
            ("b-old.pdf", 800),
            ("z-new.pdf", 2),
            ("one/c-old.pdf", 700),
            ("one/y-new.pdf", 1),
            ("one/two/x-new.pdf", 3),
        ] {
            aged(&root.join(path), days);
        }
        let three = Limits { files: 3, ..ROOMY };
        let found = scan(&root, &exts(), three, &[]).unwrap();
        // In the order of the walk, as a list that was not cut is.
        assert_eq!(
            names(&found.files),
            vec!["z-new.pdf", "y-new.pdf", "x-new.pdf"]
        );
        assert!(found.limited && !found.partial);
        let all = scan(&root, &exts(), ROOMY, &[]).unwrap();
        assert!(!all.limited);
        assert_eq!(all.files.len(), 6);
        // The pictures beside one are stepped through by name instead.
        let beside = list(&root, &exts(), three, &[]).unwrap();
        assert_eq!(names(&beside), vec!["a-old.pdf", "b-old.pdf", "z-new.pdf"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn with_too_many_folders_the_ones_changed_last_are_read() {
        let root = scratch("newest-folders");
        for (name, days) in [("a", 30), ("b", 1), ("c", 20), ("d", 2)] {
            touch(&root.join(name).join("doc.pdf"), b"1");
            let then = SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60);
            fs::File::open(root.join(name))
                .unwrap()
                .set_modified(then)
                .unwrap();
        }
        let tight = Limits {
            folders: 3,
            ..ROOMY
        };
        let found = scan(&root, &exts(), tight, &[]).unwrap();
        let folders: Vec<&str> = found.files.iter().map(|f| f.folder.as_str()).collect();
        assert_eq!(folders, vec!["b", "d"]);
        assert!(found.limited && !found.partial);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_that_cannot_be_read_is_said_apart_from_a_limit() {
        use std::os::unix::fs::PermissionsExt;
        let root = scratch("locked");
        touch(&root.join("a.pdf"), b"1");
        touch(&root.join("locked/b.pdf"), b"1");
        let locked = root.join("locked");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        // A test run as root can read it all the same.
        if fs::read_dir(&locked).is_err() {
            let found = scan(&root, &exts(), ROOMY, &[]).unwrap();
            assert_eq!(names(&found.files), vec!["a.pdf"]);
            assert!(found.partial && !found.limited);
        }
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_a_folder_it_cannot_read() {
        let missing = std::env::temp_dir().join("paperwren-folder-missing-xyz");
        let err = list(&missing, &exts(), ROOMY, &[]).unwrap_err();
        assert_eq!(err.kind, ErrorKind::NotFound);
        let err = list(Path::new("relative/dir"), &exts(), ROOMY, &[]).unwrap_err();
        assert_eq!(err.kind, ErrorKind::Path);
    }

    #[test]
    fn skips_private_subdirectories() {
        let root = scratch("private-sub");
        let private = root.join("AppData").join("app.paperwren.docs");
        touch(&private.join("store/settings.txt"), b"1");
        touch(&root.join("AppData/app.paperwren.docs2/ok.pdf"), b"1");
        touch(&root.join("Docs/report.pdf"), b"1");

        let found = list(&root, &exts(), ROOMY, &[private.canonicalize().unwrap()]).unwrap();
        let mut names: Vec<(&str, &str)> = found
            .iter()
            .map(|f| (f.name.as_str(), f.folder.as_str()))
            .collect();
        names.sort();
        assert_eq!(
            names,
            vec![
                ("ok.pdf", "AppData/app.paperwren.docs2"),
                ("report.pdf", "Docs"),
            ]
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn bounds_wide_directories() {
        let root = scratch("wide");
        for i in 0..25 {
            touch(&root.join(format!("d{i:02}/doc.pdf")), b"1");
        }
        let tight = Limits {
            files: 100,
            folders: 4, // root + 3 subdirectories
            depth: 4,
        };
        let found = scan(&root, &exts(), tight, &[]).unwrap();
        assert_eq!(found.files.len(), 3);
        assert!(found.limited);

        // Files of one age: the first by name, every time.
        let wide_files = scratch("wide-files");
        for i in 0..20 {
            touch(&wide_files.join(format!("f{i:02}.pdf")), b"1");
        }
        let few = Limits {
            files: 3,
            folders: 10,
            depth: 2,
        };
        let found = list(&wide_files, &exts(), few, &[]).unwrap();
        assert_eq!(names(&found), vec!["f00.pdf", "f01.pdf", "f02.pdf"]);

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&wide_files);
    }

    #[test]
    fn an_extension_needs_a_name_before_it() {
        assert_eq!(extension("Report.PDF").as_deref(), Some("pdf"));
        assert_eq!(extension("archive.tar.gz").as_deref(), Some("gz"));
        assert_eq!(extension(".pdf"), None);
        assert_eq!(extension("README"), None);
    }
}
