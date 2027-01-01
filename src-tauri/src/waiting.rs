//! Documents the system handed the app that a window has not taken
//! yet: the ones on the command line, the ones a second launch passed
//! on, and, on macOS, the ones Finder asks for (which can arrive before
//! the window is listening).
//!
//! They are kept by window label (windows.rs). A document goes to one
//! window, the one focused last, and only that window's `launch_files`
//! takes it: every window may hear that documents are waiting, but no
//! document opens twice. Files a start asked for that cannot be opened
//! (`refused`) are kept the same way, so that window can say so.

use std::collections::HashMap;
use std::sync::Mutex;

use crate::open::Refused;

type ByWindow<T> = Mutex<HashMap<String, Vec<T>>>;

pub struct Waiting(ByWindow<String>, ByWindow<Refused>);

impl Waiting {
    /// The documents on this start's command line, kept for `first`.
    pub fn new(first: &str, files: Vec<String>) -> Self {
        let mut all = HashMap::new();
        if !files.is_empty() {
            all.insert(first.to_owned(), files);
        }
        Self(Mutex::new(all), Mutex::new(HashMap::new()))
    }

    /// The documents this start was given, for the first window.
    pub fn at_launch() -> Self {
        #[cfg(desktop)]
        let crate::open::Launch { files, refused } =
            crate::open::launch_files(std::env::args_os().skip(1));
        #[cfg(not(desktop))]
        let (files, refused) = (Vec::new(), Vec::new());
        let waiting = Self::new(crate::windows::MAIN, files);
        waiting.refuse(crate::windows::MAIN, refused);
        waiting
    }

    /// Everything kept for `label`, once: a second call answers none.
    pub fn take(&self, label: &str) -> Vec<String> {
        take_from(&self.0, label)
    }

    /// The refused files kept for `label`, once.
    pub fn take_refused(&self, label: &str) -> Vec<Refused> {
        take_from(&self.1, label)
    }

    /// Keep more for `label`, after any it has not taken yet.
    #[cfg_attr(mobile, allow(dead_code))]
    pub fn add(&self, label: &str, files: Vec<String>) {
        add_to(&self.0, label, files);
    }

    /// Keep files that cannot be opened for `label` to say so.
    #[cfg_attr(mobile, allow(dead_code))]
    pub fn refuse(&self, label: &str, files: Vec<Refused>) {
        add_to(&self.1, label, files);
    }

    /// A window closed: what it never took goes with it.
    #[cfg_attr(mobile, allow(dead_code))]
    pub fn forget(&self, label: &str) {
        take_from(&self.0, label);
        take_from(&self.1, label);
    }
}

fn take_from<T>(map: &ByWindow<T>, label: &str) -> Vec<T> {
    map.lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(label)
        .unwrap_or_default()
}

fn add_to<T>(map: &ByWindow<T>, label: &str, files: Vec<T>) {
    if files.is_empty() {
        return;
    }
    map.lock()
        .unwrap_or_else(|e| e.into_inner())
        .entry(label.to_owned())
        .or_default()
        .extend(files);
}

#[cfg(test)]
mod tests {
    use super::{Refused, Waiting};
    use crate::error::ErrorKind;

    fn files(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| (*n).to_owned()).collect()
    }

    fn refused(name: &str, kind: ErrorKind) -> Vec<Refused> {
        vec![Refused {
            path: name.to_owned(),
            kind,
        }]
    }

    #[test]
    fn each_window_takes_only_its_own_documents_once() {
        let waiting = Waiting::new("main", files(&["/a.pdf"]));
        waiting.add("doc-1", files(&["/b.pdf", "/c.pdf"]));
        waiting.add("main", files(&["/d.pdf"]));
        // Nothing for a window that was never handed one.
        assert!(waiting.take("doc-2").is_empty());
        // In the order they came, for that window alone.
        assert_eq!(waiting.take("doc-1"), files(&["/b.pdf", "/c.pdf"]));
        assert!(waiting.take("doc-1").is_empty());
        assert_eq!(waiting.take("main"), files(&["/a.pdf", "/d.pdf"]));
        assert!(waiting.take("main").is_empty());
    }

    #[test]
    fn a_closed_window_leaves_nothing_behind() {
        let waiting = Waiting::new("main", Vec::new());
        waiting.add("doc-3", files(&["/e.pdf"]));
        waiting.add("doc-3", Vec::new());
        waiting.forget("doc-3");
        assert!(waiting.take("doc-3").is_empty());
        assert!(waiting.0.lock().unwrap().is_empty());
    }

    #[test]
    fn refused_files_go_to_their_window_once() {
        let waiting = Waiting::new("main", files(&["/a.pdf"]));
        let gone = || refused("/gone.pdf", ErrorKind::NotFound);
        waiting.refuse("doc-1", gone());
        assert!(waiting.take_refused("main").is_empty());
        assert_eq!(waiting.take_refused("doc-1"), gone());
        assert!(waiting.take_refused("doc-1").is_empty());
        waiting.refuse("doc-2", refused("/x.exe", ErrorKind::Unsupported));
        waiting.forget("doc-2");
        assert!(waiting.1.lock().unwrap().is_empty());
        assert_eq!(waiting.take("main"), files(&["/a.pdf"]));
    }
}
