//! The desktop window opens where, and as large as, it was left.
//! (Only the first window, `main`. One opened while the app runs takes
//! a step from the window it came from: `open_at`, windows.rs.)
//!
//! The configuration creates it hidden (`visible: false`); it is put
//! back here, before anything is on screen, and then shown. Placing it
//! from the page meant a window that was seen at its default size and
//! then jumped, and a first screen that waited for the moves.
//!
//! The page keeps the place saved as the window moves (windowState.ts),
//! under the store key `window`: `{ x, y, w, h, maximized }` in physical
//! pixels, the outer position and the inner size. A place is used only
//! while enough of it is on a screen to grab (a monitor may have been
//! unplugged since); otherwise the window keeps its default size,
//! centred.
//!
//! It is also given the colour of the theme last used before it is
//! shown, so a dark theme does not open as a light window: the colour
//! the webview shows until the page paints (on Windows the window's
//! too). The page applies the same theme before its first paint
//! (index.html).

use std::path::Path;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use serde_json::Value;
use tauri::{PhysicalPosition, PhysicalSize, Runtime, WebviewWindow};

use crate::store;

const PLACE_KEY: &str = "window";
/// `STORAGE_KEYS.settings` in types.ts.
#[cfg(any(windows, target_os = "linux", test))]
const SETTINGS_KEY: &str = "settings_v2";
/// How much of the window must be on a screen to count as reachable
/// (the same rule as `reachable` in windowState.ts).
const GRIP: i64 = 80;
/// If showing the window has not worked by then, it is tried again: a
/// window that never appears is worse than one in the wrong place.
const SHOW_FALLBACK: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub maximized: bool,
}

/// A saved place, or None when it is missing or not a usable one (the
/// same checks as `normalizePlace` in windowState.ts).
pub fn place_of(value: &Value) -> Option<Place> {
    let n = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite())
            .map(f64::round)
    };
    let (x, y, w, h) = (n("x")?, n("y")?, n("w")?, n("h")?);
    let coord = |v: f64| (v.abs() <= 1_000_000.0).then_some(v as i32);
    let length = |v: f64| (200.0..=100_000.0).contains(&v).then_some(v as u32);
    Some(Place {
        x: coord(x)?,
        y: coord(y)?,
        w: length(w)?,
        h: length(h)?,
        maximized: value.get("maximized") == Some(&Value::Bool(true)),
    })
}

/// A monitor's rectangle in physical pixels.
#[derive(Debug, Clone, Copy)]
pub struct Screen {
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
}

/// True when enough of the title bar is on one of the screens to grab.
pub fn reachable(place: &Place, screens: &[Screen]) -> bool {
    let (x, y, w) = (place.x as i64, place.y as i64, place.w as i64);
    screens.iter().any(|s| {
        x + w - GRIP > s.x && x + GRIP < s.x + s.w && y >= s.y - 8 && y + GRIP / 2 < s.y + s.h
    })
}

/// Put the hidden window back where it was left, then show it. Whatever
/// fails on the way, the window is shown: a fallback task on Tauri's
/// blocking pool waits for the word that it was, and shows it itself if
/// that word has not come by SHOW_FALLBACK. Told at once (and aborted if
/// not yet started), it finishes without spawning a dedicated OS thread.
pub fn open<R: Runtime>(window: &WebviewWindow<R>, store_dir: Option<&Path>) {
    let saved = store_dir
        .and_then(|dir| store::get(dir, PLACE_KEY).ok())
        .as_ref()
        .and_then(place_of);
    open_at(window, store_dir, saved.as_ref());
}

/// The same for a window given its place: painted, put at `place` (when
/// there is one), then shown. A window opened while the app runs takes
/// a step from the one it came from (windows.rs), not the stored place:
/// two windows would open on top of each other.
pub fn open_at<R: Runtime>(
    window: &WebviewWindow<R>,
    store_dir: Option<&Path>,
    place: Option<&Place>,
) {
    let shown = Arc::new((Mutex::new(false), Condvar::new()));
    let fallback = {
        let shown = Arc::clone(&shown);
        let window = window.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let (done, told) = &*shown;
            let guard = done.lock().unwrap_or_else(|e| e.into_inner());
            let (guard, _) = told
                .wait_timeout_while(guard, SHOW_FALLBACK, |ok| !*ok)
                .unwrap_or_else(|e| e.into_inner());
            let ok = *guard;
            drop(guard);
            if !ok {
                let _ = window.show();
            }
        })
    };

    if let Some(dir) = store_dir {
        paint(window, dir);
    }
    if let Some(place) = place {
        put_back(window, place);
    }

    // Only a show that worked is told: after a failed one the helper
    // still tries again when its time is up.
    if window.show().is_ok() {
        let (done, told) = &*shown;
        *done.lock().unwrap_or_else(|e| e.into_inner()) = true;
        told.notify_all();
        fallback.abort();
    }
}

fn put_back<R: Runtime>(window: &WebviewWindow<R>, place: &Place) {
    let screens: Vec<Screen> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| Screen {
            x: m.position().x as i64,
            y: m.position().y as i64,
            w: m.size().width as i64,
            h: m.size().height as i64,
        })
        .collect();
    if reachable(place, &screens) {
        let at = PhysicalPosition::new(place.x, place.y);
        // Moved first, so that a move onto a screen of another scale has
        // been made (and the window rescaled for it) before the size is
        // set; then moved again in case that rescale shifted it.
        let _ = window.set_position(at);
        let _ = window.set_size(PhysicalSize::new(place.w, place.h));
        let _ = window.set_position(at);
    } else {
        let _ = window.center();
    }
    // The size above stays the one a maximised window goes back to. On
    // Windows and Linux a hidden window is only marked maximised, and
    // opens that way when shown; on macOS the zoom runs just after.
    if place.maximized {
        let _ = window.maximize();
    }
}

/// The page colour (`--bg` in global.css) of the theme the page will
/// draw, from the stored settings as `normalizeSettings` and
/// `resolveTheme` in settings.ts read them: a retired theme maps to the
/// one that replaced it, and "system" (also what a missing or unknown
/// one means) follows the system's dark mode.
#[cfg(any(windows, target_os = "linux", test))]
fn color_for_theme(theme: Option<&str>, system_dark: bool) -> (u8, u8, u8) {
    match theme {
        Some("light" | "paper" | "glass") => (0xf3, 0xf1, 0xec),
        Some("sepia") => (0xed, 0xe3, 0xd0),
        Some("dark" | "black" | "aurora") => (0x16, 0x18, 0x1b),
        Some("plain-light") => (0xff, 0xff, 0xff),
        Some("plain-dark") => (0x0e, 0x0e, 0x10),
        _ if system_dark => (0x0e, 0x0e, 0x10),
        _ => (0xff, 0xff, 0xff),
    }
}

#[cfg(any(windows, target_os = "linux", test))]
fn stored_color_for(dir: &Path, system_dark: bool) -> (u8, u8, u8) {
    let settings = store::get(dir, SETTINGS_KEY).unwrap_or(Value::Null);
    color_for_theme(settings.get("theme").and_then(Value::as_str), system_dark)
}

#[cfg(any(windows, target_os = "linux"))]
fn stored_color<R: Runtime>(window: &WebviewWindow<R>, dir: &Path) -> (u8, u8, u8) {
    stored_color_for(dir, window.theme().ok() == Some(tauri::Theme::Dark))
}

/// Give the hidden window the colour of the stored theme. On Windows the
/// window and the webview both take it (the page sets the window's
/// again as the theme changes, windowBackground.ts). On Linux only the
/// webview: the window under it is never seen. On macOS a webview
/// colour needs a private WebKit key, so it is left as it is.
fn paint<R: Runtime>(window: &WebviewWindow<R>, dir: &Path) {
    #[cfg(any(windows, target_os = "linux"))]
    {
        let (r, g, b) = stored_color(window, dir);
        let color = Some(tauri::window::Color(r, g, b, 255));
        #[cfg(windows)]
        let _ = window.set_background_color(color);
        #[cfg(target_os = "linux")]
        let _ = AsRef::<tauri::Webview<R>>::as_ref(window).set_background_color(color);
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    let _ = (window, dir);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "paperwren-placement-{tag}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn place_of_parses_valid_places_and_rejects_bad_ones() {
        assert_eq!(
            place_of(&json!({ "x": 100.4, "y": -50.6, "w": 1080.2, "h": 780.7, "maximized": true })),
            Some(Place {
                x: 100,
                y: -51,
                w: 1080,
                h: 781,
                maximized: true,
            })
        );
        // Missing or non-bool `maximized` defaults to false.
        assert_eq!(
            place_of(&json!({ "x": 0, "y": 0, "w": 200, "h": 200, "maximized": "yes" })),
            Some(Place {
                x: 0,
                y: 0,
                w: 200,
                h: 200,
                maximized: false,
            })
        );

        // Rejects missing fields, wrong types, out-of-range coords or sizes.
        for bad in [
            json!(null),
            json!({ "x": 0, "y": 0, "w": 800 }),
            json!({ "x": "0", "y": 0, "w": 800, "h": 600 }),
            json!({ "x": 1_000_001, "y": 0, "w": 800, "h": 600 }),
            json!({ "x": 0, "y": -1_000_001, "w": 800, "h": 600 }),
            json!({ "x": 0, "y": 0, "w": 199, "h": 600 }),
            json!({ "x": 0, "y": 0, "w": 800, "h": 199 }),
            json!({ "x": 0, "y": 0, "w": 100_001, "h": 600 }),
        ] {
            assert_eq!(place_of(&bad), None, "{bad}");
        }
    }

    #[test]
    fn reachable_checks_titlebar_grip_across_monitors() {
        let primary = Screen {
            x: 0,
            y: 0,
            w: 1920,
            h: 1080,
        };
        let left = Screen {
            x: -1920,
            y: 0,
            w: 1920,
            h: 1080,
        };

        // Normal window on primary monitor.
        let p = Place {
            x: 100,
            y: 100,
            w: 1080,
            h: 780,
            maximized: false,
        };
        assert!(reachable(&p, &[primary]));
        assert!(!reachable(&p, &[]));

        // Slight negative y tolerance (-8 px for frameless shadow/border).
        assert!(reachable(
            &Place { y: -8, ..p },
            &[primary]
        ));
        assert!(!reachable(
            &Place { y: -9, ..p },
            &[primary]
        ));

        // Left edge grip: x + w - GRIP > s.x (needs > 80 px visible on screen).
        assert!(reachable(
            &Place { x: -999, w: 1080, ..p }, // -999 + 1080 - 80 = 1 > 0
            &[primary]
        ));
        assert!(!reachable(
            &Place { x: -1000, w: 1080, ..p }, // -1000 + 1080 - 80 = 0 (not > 0)
            &[primary]
        ));

        // Right edge grip: x + GRIP < s.x + s.w.
        assert!(reachable(
            &Place { x: 1839, ..p }, // 1839 + 80 = 1919 < 1920
            &[primary]
        ));
        assert!(!reachable(
            &Place { x: 1840, ..p }, // 1840 + 80 = 1920 (not < 1920)
            &[primary]
        ));

        // Bottom edge grip: y + GRIP / 2 < s.y + s.h.
        assert!(reachable(
            &Place { y: 1039, ..p }, // 1039 + 40 = 1079 < 1080
            &[primary]
        ));
        assert!(!reachable(
            &Place { y: 1040, ..p }, // 1040 + 40 = 1080 (not < 1080)
            &[primary]
        ));

        // Window on a secondary monitor to the left: reachable while plugged in,
        // unreachable once unplugged.
        let on_left = Place {
            x: -1600,
            y: 120,
            w: 1000,
            h: 700,
            maximized: false,
        };
        assert!(reachable(&on_left, &[primary, left]));
        assert!(!reachable(&on_left, &[primary]));
    }

    #[test]
    fn stored_color_maps_current_retired_and_system_themes() {
        let dir = scratch("color");

        // Missing settings falls back to system dark/light.
        assert_eq!(stored_color_for(&dir, false), (0xff, 0xff, 0xff));
        assert_eq!(stored_color_for(&dir, true), (0x0e, 0x0e, 0x10));

        for (theme, expected) in [
            ("light", (0xf3, 0xf1, 0xec)),
            ("paper", (0xf3, 0xf1, 0xec)),
            ("glass", (0xf3, 0xf1, 0xec)),
            ("sepia", (0xed, 0xe3, 0xd0)),
            ("dark", (0x16, 0x18, 0x1b)),
            ("black", (0x16, 0x18, 0x1b)),
            ("aurora", (0x16, 0x18, 0x1b)),
            ("plain-light", (0xff, 0xff, 0xff)),
            ("plain-dark", (0x0e, 0x0e, 0x10)),
        ] {
            store::set(&dir, SETTINGS_KEY, &json!({ "theme": theme })).unwrap();
            assert_eq!(stored_color_for(&dir, false), expected, "{theme}");
            assert_eq!(stored_color_for(&dir, true), expected, "{theme}");
        }

        // Explicit "system" or unknown theme follows system dark mode.
        for theme in ["system", "unknown-theme"] {
            store::set(&dir, SETTINGS_KEY, &json!({ "theme": theme })).unwrap();
            assert_eq!(stored_color_for(&dir, false), (0xff, 0xff, 0xff), "{theme}");
            assert_eq!(stored_color_for(&dir, true), (0x0e, 0x0e, 0x10), "{theme}");
        }

        // Corrupt JSON falls back cleanly to system mode.
        fs::write(dir.join(format!("{SETTINGS_KEY}.json")), b"{corrupt").unwrap();
        assert_eq!(stored_color_for(&dir, true), (0x0e, 0x0e, 0x10));
        assert_eq!(stored_color_for(&dir, false), (0xff, 0xff, 0xff));

        let _ = fs::remove_dir_all(&dir);
    }
}
