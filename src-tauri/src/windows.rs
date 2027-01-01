//! More than one window, on a computer (#109).
//!
//! The first window is `main`, made from the configuration at start.
//! "New window" makes another from that same entry, labelled `doc-<n>`:
//! hidden, put a step below and to the right of the window it was asked
//! from, given the stored theme's colour, then shown (placement.rs).
//! Only `main` goes back to the place stored under `window`; every
//! window keeps that one place saved as it moves (windowState.ts), so
//! the window moved last is where the next start opens.
//!
//! Every window gets the same watch: which one was focused last, and on
//! Windows the webview hidden while its window is minimised.
//!
//! Documents the system hands the app (a double-click in the file
//! manager, a second launch, Finder) go to the window focused last,
//! kept for it alone (waiting.rs).
//!
//! The windows share one store. After a write the others are told which
//! key changed (`paperwren-store`), and read it again (storeSync.ts).
//! A managed copy may be open in another window, so while more than one
//! is open no copy is deleted on the page's word (`several`).
//!
//! A phone has one window: none of this runs there.

#[cfg(desktop)]
use std::sync::atomic::AtomicBool;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

#[cfg(desktop)]
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, WebviewWindow};

use crate::error::AppResult;

/// The label of the window the configuration makes at start.
pub const MAIN: &str = "main";
/// Labels of the windows made since (capabilities/desktop.json: `doc-*`).
const LABEL_PREFIX: &str = "doc-";
/// Tells the other windows that a key in the store changed.
#[cfg(desktop)]
const STORE_EVENT: &str = "paperwren-store";
/// How far a new window steps from the one it came from, in logical
/// pixels, so both title bars can be seen and grabbed.
#[cfg(desktop)]
const CASCADE: f64 = 32.0;
/// The most documents one new window is handed.
#[cfg(desktop)]
const MAX_FILES: usize = 64;

/// The label of the `n`th window made since start.
pub fn label_for(n: u32) -> String {
    format!("{LABEL_PREFIX}{n}")
}

/// Which window documents go to: the one focused last while it is still
/// open, else the first one, else any (the lowest label, so the choice
/// does not change from call to call). None with no window open.
pub fn target_of(focused: &str, open: &[String]) -> Option<String> {
    if open.iter().any(|label| label == focused) {
        return Some(focused.to_owned());
    }
    if open.iter().any(|label| label == MAIN) {
        return Some(MAIN.to_owned());
    }
    open.iter().min().cloned()
}

/// What is known about the windows: which was focused last, and how
/// many have been made.
pub struct Windows {
    focused: Mutex<String>,
    made: AtomicU32,
    #[cfg(desktop)]
    creating: Mutex<()>,
    #[cfg(desktop)]
    updating: AtomicBool,
}

impl Default for Windows {
    fn default() -> Self {
        Self {
            focused: Mutex::new(MAIN.to_owned()),
            made: AtomicU32::new(0),
            #[cfg(desktop)]
            creating: Mutex::new(()),
            #[cfg(desktop)]
            updating: AtomicBool::new(false),
        }
    }
}

#[cfg_attr(mobile, allow(dead_code))]
impl Windows {
    #[cfg(desktop)]
    fn count(&self, reserve: Option<bool>, read: impl FnOnce() -> usize) -> usize {
        // A failed install must always release its reservation, even if
        // another command is checking whether it can create a window.
        if reserve == Some(false) {
            self.updating.store(false, Ordering::Release);
            return read();
        }
        // Never wait for a webview being built on the event loop.
        let Ok(_guard) = self.creating.try_lock() else {
            return 0;
        };
        let count = read();
        if reserve == Some(true) && (count != 1 || self.updating.swap(true, Ordering::AcqRel)) {
            return 0;
        }
        count
    }

    pub fn focus(&self, label: &str) {
        let mut focused = self.focused.lock().unwrap_or_else(|e| e.into_inner());
        if *focused != label {
            label.clone_into(&mut focused);
        }
    }

    pub fn focused(&self) -> String {
        self.focused
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// A label no window has: the next number, past any `taken` says is
    /// in use.
    pub fn next_label(&self, taken: impl Fn(&str) -> bool) -> String {
        loop {
            let n = self.made.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
            let label = label_for(n);
            if !taken(&label) {
                return label;
            }
        }
    }
}

/// Open another window, with `files` (the reader's documents, by path)
/// as its first tabs. Each must be a document the app may read, as for
/// any hand-off (open.rs). Refuse the whole move on a failure so the
/// original tab stays open. A computer only.
///
/// Async: a window made from a synchronous command on Windows can
/// deadlock the event loop.
#[tauri::command]
pub async fn new_window(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    files: Vec<String>,
) -> AppResult<()> {
    #[cfg(desktop)]
    {
        let check = app.clone();
        let files = crate::blocking(move || {
            checked_tabs(files, |path| crate::not_private(&check, path, true))
        })
        .await?;
        let windows = app.state::<Windows>();
        // Keep the reservation until the new window is visible to the count.
        let _guard = windows.creating.try_lock().map_err(|_| no_window("busy"))?;
        if windows.updating.load(Ordering::Acquire) {
            return Err(no_window("update in progress"));
        }
        open_window(&app, webview.label(), files)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, webview, files);
        Err(crate::desktop_only())
    }
}

/// How many windows are open: the page offers "Install and restart"
/// only while it is the one.
#[tauri::command]
pub fn window_count(app: tauri::AppHandle, reserve: Option<bool>) -> usize {
    #[cfg(desktop)]
    {
        let windows = app.state::<Windows>();
        windows.count(reserve, || app.webview_windows().len())
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, reserve);
        1
    }
}

/// Whether more than one window is open.
#[cfg(desktop)]
pub fn several<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.webview_windows().len() > 1
}

/// Keep the window count stable for the whole cleanup, including
/// the time spent deleting files on the blocking worker.
pub fn with_single_window<T>(
    _app: &tauri::AppHandle,
    clean: impl FnOnce() -> AppResult<T>,
) -> AppResult<T> {
    #[cfg(desktop)]
    {
        let windows = _app.state::<Windows>();
        let busy = || {
            crate::error::AppError::new(crate::error::ErrorKind::IsOpen, "another window is open")
        };
        let _guard = windows.creating.try_lock().map_err(|_| busy())?;
        if _app.webview_windows().len() != 1 || windows.updating.load(Ordering::Acquire) {
            return Err(busy());
        }
        clean()
    }
    #[cfg(not(desktop))]
    clean()
}

/// The window documents handed to the app go to (`target_of`); `main`
/// when none is open yet, so they wait for it.
#[cfg(desktop)]
pub fn target<R: Runtime>(app: &AppHandle<R>) -> String {
    let focused = app
        .try_state::<Windows>()
        .map(|windows| windows.focused())
        .unwrap_or_else(|| MAIN.to_owned());
    let open: Vec<String> = app.webview_windows().into_keys().collect();
    target_of(&focused, &open).unwrap_or_else(|| MAIN.to_owned())
}

/// What a store change says: the key, and the window that wrote it.
#[cfg(desktop)]
#[derive(Clone, serde::Serialize)]
struct StoreChange<'a> {
    key: &'a str,
    from: &'a str,
}

/// `key` was written from the window `from`: every other window is told,
/// so it reads it again. With one window there is no one to tell.
#[cfg(desktop)]
pub fn store_written<R: Runtime>(app: &AppHandle<R>, from: &str, key: &str) {
    if !several(app) {
        return;
    }
    let _ = app.emit_filter(
        STORE_EVENT,
        StoreChange { key, from },
        |target| matches!(target, EventTarget::WebviewWindow { label } if label != from),
    );
}

/// Hear what every window does that the app keeps track of: it was
/// focused (documents go to it next), it closed (what waited for it
/// goes), and on Windows it was minimised or brought back.
#[cfg(desktop)]
pub fn watch<R: Runtime>(window: &WebviewWindow<R>) {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    app.state::<crate::save::Leases>().watch(&label);
    #[cfg(windows)]
    let (minimizing, hidden) = (window.clone(), std::sync::atomic::AtomicBool::new(false));
    window.on_window_event(move |event| {
        match event {
            tauri::WindowEvent::Focused(true) => {
                if let Some(windows) = app.try_state::<Windows>() {
                    windows.focus(&label);
                }
            }
            // The person's own choice of files (chosen.rs). Noted here,
            // before the page has heard of the drop and can ask for them.
            tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                paths.iter().for_each(|path| crate::chosen::note(path));
            }
            tauri::WindowEvent::Destroyed => {
                app.state::<crate::save::Leases>().forget(&label);
                if let Some(waiting) = app.try_state::<crate::waiting::Waiting>() {
                    waiting.forget(&label);
                }
            }
            _ => {}
        }
        #[cfg(windows)]
        hide_while_minimized(&minimizing, &hidden, event);
    });
}

/// On Windows, minimizing a window leaves WebView2 visible, so Chromium
/// keeps document.visibilityState == "visible" and runs timers and
/// compositing in the background. Hiding only the child webview signals
/// SetIsVisible(false) without hiding the window.
#[cfg(windows)]
fn hide_while_minimized<R: Runtime>(
    window: &WebviewWindow<R>,
    hidden: &std::sync::atomic::AtomicBool,
    event: &tauri::WindowEvent,
) {
    let webview = AsRef::<tauri::Webview<R>>::as_ref(window);
    match event {
        tauri::WindowEvent::Resized(size) => {
            // Frameless Windows windows (`decorations: false`) report
            // their iconic strip size (e.g. 159x27) instead of 0x0 on
            // minimize, both well below the 320x480 minimum window size.
            let minimized =
                size.width <= 300 && size.height <= 100 && window.is_minimized().unwrap_or(false);
            if minimized {
                if !hidden.swap(true, Ordering::AcqRel) {
                    let _ = webview.hide();
                }
            } else if hidden.load(Ordering::Acquire)
                && !window.is_minimized().unwrap_or(false)
                && hidden.swap(false, Ordering::AcqRel)
            {
                let _ = webview.show();
            }
        }
        tauri::WindowEvent::Focused(true)
            if hidden.load(Ordering::Acquire)
                && !window.is_minimized().unwrap_or(false)
                && hidden.swap(false, Ordering::AcqRel) =>
        {
            let _ = webview.show();
        }
        _ => {}
    }
}

#[cfg(desktop)]
fn checked_tabs(
    files: Vec<String>,
    allowed: impl Fn(&std::path::Path) -> AppResult<()>,
) -> AppResult<Vec<(String, String)>> {
    if files.len() > MAX_FILES {
        return Err(no_window("too many documents"));
    }
    files
        .into_iter()
        .map(|path| {
            let checked = crate::open::checked(&path)?;
            allowed(&checked.real)?;
            let real = checked
                .real
                .into_os_string()
                .into_string()
                .map_err(|_| no_window("invalid document path"))?;
            Ok((path, real))
        })
        .collect()
}

/// Make the window: from the configuration's entry, under a new label,
/// with its documents waiting for it before its page can ask.
#[cfg(desktop)]
fn open_window(app: &AppHandle, from: &str, files: Vec<(String, String)>) -> AppResult<()> {
    let windows = app
        .try_state::<Windows>()
        .ok_or_else(|| no_window("windows are not tracked"))?;
    let label = windows.next_label(|label| app.get_webview_window(label).is_some());
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|entry| entry.label == MAIN)
        .cloned()
        .ok_or_else(|| no_window("no window in the configuration"))?;
    config.label.clone_from(&label);
    // Shown once it is placed and painted (placement.rs).
    config.visible = false;

    // The new page may publish its initial snapshot during construction.
    let names = files.iter().map(|(path, _)| path.clone()).collect();
    let leases = app.state::<crate::save::Leases>();
    leases.handoff(&label, files)?;
    let waiting = app.state::<crate::waiting::Waiting>();
    waiting.add(&label, names);
    let made = tauri::WebviewWindowBuilder::from_config(app, &config).and_then(|b| b.build());
    let window = match made {
        Ok(window) => window,
        Err(err) => {
            waiting.forget(&label);
            leases.forget(&label);
            return Err(err.into());
        }
    };
    watch(&window);

    let place = app.get_webview_window(from).and_then(|from| cascade(&from));
    if place.is_none() {
        let _ = window.center();
    }
    let store = crate::data_dir(app, "store").ok();
    crate::placement::open_at(&window, store.as_deref(), place.as_ref());
    let _ = window.set_focus();
    Ok(())
}

#[cfg(desktop)]
fn no_window(why: &str) -> crate::error::AppError {
    crate::error::AppError::new(crate::error::ErrorKind::Io, why)
}

/// A step down and to the right of `from`, the same size: none when it
/// fills the screen (maximised, full screen) or is minimised, and the
/// new one opens centred at its default size instead.
#[cfg(desktop)]
fn cascade<R: Runtime>(from: &WebviewWindow<R>) -> Option<crate::placement::Place> {
    let filled = from.is_maximized().unwrap_or(true)
        || from.is_fullscreen().unwrap_or(true)
        || from.is_minimized().unwrap_or(true);
    if filled {
        return None;
    }
    let at = from.outer_position().ok()?;
    let size = from.inner_size().ok()?;
    let step = (CASCADE * from.scale_factor().unwrap_or(1.0)).round() as i32;
    Some(crate::placement::Place {
        x: at.x.saturating_add(step),
        y: at.y.saturating_add(step),
        w: size.width,
        h: size.height,
        maximized: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn labels(list: &[&str]) -> Vec<String> {
        list.iter().map(|l| (*l).to_owned()).collect()
    }

    #[cfg(desktop)]
    #[test]
    fn moving_documents_rejects_the_entire_request_if_one_cannot_be_opened() {
        let file = std::env::temp_dir().join(format!("paperwren-tab-{}.pdf", std::process::id()));
        std::fs::write(&file, b"original").unwrap();
        let path = file.to_str().unwrap().to_owned();
        let checked = checked_tabs(vec![path.clone()], |_| Ok(())).unwrap();
        assert_eq!(checked.len(), 1);
        assert_eq!(checked[0].0, path);
        assert!(checked_tabs(vec![path.clone()], |_| Err(no_window("private"))).is_err());
        assert!(checked_tabs(vec![path.clone(); MAX_FILES + 1], |_| Ok(())).is_err());
        assert!(checked_tabs(vec![path, "relative.pdf".into()], |_| Ok(())).is_err());
        assert!(checked_tabs(Vec::new(), |_| Ok(())).unwrap().is_empty());
        let _ = std::fs::remove_file(file);
    }

    #[cfg(desktop)]
    #[test]
    fn reservation_releases_even_during_a_new_window_check() {
        let windows = Windows::default();
        assert_eq!(windows.count(Some(true), || 2), 0);
        assert_eq!(windows.count(Some(true), || 1), 1);
        assert_eq!(windows.count(Some(true), || 1), 0);
        let guard = windows.creating.lock().unwrap();
        assert_eq!(windows.count(None, || 1), 0);
        assert_eq!(windows.count(Some(false), || 1), 1);
        drop(guard);
        assert_eq!(windows.count(Some(true), || 1), 1);
    }

    #[test]
    fn new_windows_get_labels_no_window_has() {
        let windows = Windows::default();
        assert_eq!(windows.next_label(|_| false), "doc-1");
        assert_eq!(windows.next_label(|_| false), "doc-2");
        // A label still in use is passed over.
        let taken = labels(&["doc-3", "doc-4"]);
        assert_eq!(
            windows.next_label(|label| taken.iter().any(|t| t == label)),
            "doc-5"
        );
        // Never the first window's.
        assert!(windows.next_label(|_| false).starts_with(LABEL_PREFIX));
    }

    #[test]
    fn documents_go_to_the_window_focused_last() {
        let windows = Windows::default();
        assert_eq!(windows.focused(), MAIN);
        windows.focus("doc-2");
        assert_eq!(windows.focused(), "doc-2");

        let open = labels(&["main", "doc-1", "doc-2"]);
        assert_eq!(target_of("doc-2", &open).as_deref(), Some("doc-2"));
        // The window focused last has closed: the first one takes them.
        let open = labels(&["main", "doc-1"]);
        assert_eq!(target_of("doc-2", &open).as_deref(), Some("main"));
        // The first one has closed too: the lowest label, every time.
        let open = labels(&["doc-7", "doc-3"]);
        assert_eq!(target_of("doc-2", &open).as_deref(), Some("doc-3"));
        // None open yet.
        assert_eq!(target_of("main", &[]), None);
    }
}
