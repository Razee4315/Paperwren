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

use std::cmp::Ordering;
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
    pub partial: bool,
}

fn extension(name: &str) -> Option<String> {
    let dot = name.rfind('.')?;
    // ".pdf" alone is a hidden file's name, not an extension.
    (dot > 0).then(|| name[dot + 1..].to_ascii_lowercase())
}

struct FileCandidate {
    name: String,
    entry: fs::DirEntry,
}

impl PartialEq for FileCandidate {
    fn eq(&self, other: &Self) -> bool {
        self.name == other.name
    }
}

impl Eq for FileCandidate {}

impl PartialOrd for FileCandidate {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for FileCandidate {
    fn cmp(&self, other: &Self) -> Ordering {
        self.name.cmp(&other.name)
    }
}

struct DirCandidate {
    name: String,
    path: PathBuf,
}

impl PartialEq for DirCandidate {
    fn eq(&self, other: &Self) -> bool {
        self.name == other.name
    }
}

impl Eq for DirCandidate {}

impl PartialOrd for DirCandidate {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for DirCandidate {
    fn cmp(&self, other: &Self) -> Ordering {
        self.name.cmp(&other.name)
    }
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

/// The documents under `root` whose extension is one of `extensions`
/// (lowercase, without the dot; a set, so each file costs one lookup).
/// The chosen folder must be readable; a deeper one that is not is
/// passed over. Any subdirectory whose canonical path starts with an
/// entry in `private_dirs` is skipped.
pub fn list(
    root: &Path,
    extensions: &HashSet<String>,
    limits: Limits,
    private_dirs: &[PathBuf],
) -> AppResult<Vec<Found>> {
    Ok(scan(root, extensions, limits, private_dirs)?.files)
}

/// A partial walk is never evidence that a folder is empty.
pub fn scan(
    root: &Path,
    extensions: &HashSet<String>,
    limits: Limits,
    private_dirs: &[PathBuf],
) -> AppResult<Listing> {
    if !root.is_absolute() {
        return Err(AppError::new(ErrorKind::Path, "path is not absolute"));
    }
    let limits = limits.capped();
    let private_dirs: Vec<PathBuf> = private_dirs
        .iter()
        .map(|d| d.canonicalize().unwrap_or_else(|_| d.clone()))
        .collect();
    let mut found: Vec<Found> = Vec::new();
    let mut queue: VecDeque<(PathBuf, String, usize)> = VecDeque::new();
    queue.push_back((root.to_path_buf(), String::new(), 0));
    let mut visited = 0usize;
    let mut first = true;
    let mut partial = false;

    while let Some((dir, label, depth)) = queue.pop_front() {
        if found.len() >= limits.files || visited >= limits.folders {
            partial = true;
            break;
        }
        visited += 1;
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if first => return Err(err.into()),
            Err(_) => {
                partial = true;
                continue;
            }
        };
        first = false;

        let remaining_files = limits.files.saturating_sub(found.len());
        let remaining_folders = if depth < limits.depth {
            limits.folders.saturating_sub(visited + queue.len())
        } else {
            0
        };

        // Keep only the alphabetically smallest entries up to the remaining
        // budgets, bounding memory on ultra-wide directories while keeping
        // deterministic ordering.
        let mut files: BinaryHeap<FileCandidate> = BinaryHeap::new();
        let mut subdirs: BinaryHeap<DirCandidate> = BinaryHeap::new();

        for entry in entries {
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
                partial |= subdirs.len() >= remaining_folders;
                if remaining_folders == 0 {
                    continue;
                }
                if subdirs.len() >= remaining_folders
                    && subdirs.peek().is_some_and(|top| name >= top.name)
                {
                    continue;
                }
                let path = entry.path();
                if is_private_dir(&path, &private_dirs) {
                    continue;
                }
                subdirs.push(DirCandidate { name, path });
                if subdirs.len() > remaining_folders {
                    let _ = subdirs.pop();
                }
            } else if kind.is_file()
                && remaining_files > 0
                && extension(&name).is_some_and(|ext| extensions.contains(&ext))
            {
                partial |= files.len() >= remaining_files;
                if files.len() >= remaining_files
                    && files.peek().is_some_and(|top| name >= top.name)
                {
                    continue;
                }
                files.push(FileCandidate { name, entry });
                if files.len() > remaining_files {
                    let _ = files.pop();
                }
            }
        }

        for candidate in files.into_sorted_vec() {
            let Some(path) = candidate.entry.path().to_str().map(str::to_owned) else {
                continue;
            };
            // Size and date are a nicety: a file that refuses them is
            // still listed.
            let meta = candidate.entry.metadata().ok();
            let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let modified = meta
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            found.push(Found {
                path,
                name: candidate.name,
                folder: label.clone(),
                size,
                modified,
            });
        }

        if found.len() >= limits.files {
            partial |= !queue.is_empty() || !subdirs.is_empty();
            break;
        }

        for dir_entry in subdirs.into_sorted_vec() {
            let sub = if label.is_empty() {
                dir_entry.name
            } else {
                format!("{label}/{}", dir_entry.name)
            };
            queue.push_back((dir_entry.path, sub, depth + 1));
        }
    }
    Ok(Listing {
        files: found,
        partial,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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
        assert!(!empty.partial);
        assert!(empty.files.is_empty());
        touch(&root.join("sub/page.pdf"), b"1");
        let cut = scan(&root, &exts(), shallow, &[]).unwrap();
        assert!(cut.partial);
        assert!(cut.files.is_empty());
        let one = Limits { files: 1, ..ROOMY };
        assert!(!scan(&root, &exts(), one, &[]).unwrap().partial);
        touch(&root.join("sub/second.pdf"), b"2");
        assert!(scan(&root, &exts(), one, &[]).unwrap().partial);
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
    fn bounds_wide_directories_deterministically() {
        let root = scratch("wide");
        for i in 0..25 {
            touch(&root.join(format!("d{i:02}/doc.pdf")), b"1");
        }
        let tight = Limits {
            files: 100,
            folders: 4, // root + 3 lexicographically first subdirectories
            depth: 4,
        };
        let found = list(&root, &exts(), tight, &[]).unwrap();
        let folders: Vec<&str> = found.iter().map(|f| f.folder.as_str()).collect();
        assert_eq!(folders, vec!["d00", "d01", "d02"]);

        // Wide directory of files: keeps exact lexicographically first N files.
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
        let names: Vec<&str> = found.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["f00.pdf", "f01.pdf", "f02.pdf"]);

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
