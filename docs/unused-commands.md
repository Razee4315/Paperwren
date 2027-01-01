# Unused Tauri commands (plan D)

`src-tauri/tauri.conf.json` enables `build.removeUnusedCommands`. The lockfiles
pin the CLI to 2.12.6, Tauri to 2.12.7, tauri-build to 2.7.6 and tauri-plugin
to 2.7.4. See the official
[size guide](https://v2.tauri.app/concept/size/#remove-unused-commands) and
[configuration reference](https://v2.tauri.app/reference/config/#buildconfig).
The CLI activates command filtering during a production build; plain Cargo does
not activate it just by reading this setting.

The tables record the original permission review. Platform overlays
`tauri.windows.conf.json`, `tauri.macos.conf.json` and `tauri.android.conf.json`
do not replace the shared build setting or capabilities.
[Desktop](../src-tauri/capabilities/desktop.json) grants the same commands to
`main` and `doc-*` windows on Windows, macOS and Linux so a new document window
works like the first. [Mobile](../src-tauri/capabilities/mobile.json) covers
only `main` on Android and iOS.

## Desktop permission mapping

Prefixes in the table are literal permission prefixes; each comma-separated
suffix is a separate permission with that prefix. No command or path access is
added. The `fs:` and `dialog:` rows are history: a computer has none of them any
more, see "No fs or dialog plugin on a computer".

| Before in `capabilities/desktop.json` | After | Use (file:line) |
| --- | --- | --- |
| `core:default` | `core:event:allow-listen`, `core:event:allow-unlisten` | `src/lib/backend.ts:1443` open-file handoff; `src/lib/backend.ts:1328` native drop listeners; `src/lib/windowState.ts:121-122` resize/move subscriptions; `src/lib/fullscreen.ts:341` fullscreen follow; `src/ui/WindowControls.tsx:53` resize subscription; `src/screens/viewer/FileChanged.tsx:27` focus-change listener; `src/lib/closeGuard.ts:21` `onCloseRequested` unsaved-work guard. SDK event helpers use these commands for subscription and cleanup. |
| `core:default` | `core:window:allow-inner-size`, `core:window:allow-outer-position` | `src/lib/windowState.ts:65` and `:66`, persist normal window bounds. |
| `core:default` | `core:window:allow-is-fullscreen`, `core:window:allow-is-minimized`, `core:window:allow-is-maximized` | `src/lib/windowState.ts:93`, `:92`, `:96`; `src/lib/fullscreen.ts:61`, `:64`, `:70`, `:330`; `src/ui/WindowControls.tsx:46`. |
| `core:default` | `core:window:allow-internal-toggle-maximize` | Double-click a `data-tauri-drag-region`, e.g. `src/screens/home/Home.tsx:577`, `src/screens/TabStrip.tsx:257`, `src/screens/viewer/Shell.tsx:1091`. Injected Tauri 2.12 `src/window/scripts/drag.js:103,124` uses this distinct command. |
| `core:default` | `core:menu:allow-new` | `src/lib/macMenu.ts:60` predefined items, `:63` menu items, `:72` submenus, `:135` menu. SDK constructors use `plugin:menu\|new`, including inline item arrays; they do not call append/insert. |
| `core:default` | `core:menu:allow-set-enabled` | `src/lib/macMenu.ts:145`, document-dependent menu state. |
| `core:default` | `core:menu:allow-set-as-app-menu` | `src/lib/macMenu.ts:156`. |
| `core:default` | `core:menu:allow-set-as-windows-menu-for-nsapp` | `src/lib/macMenu.ts:157`. |
| `core:default` | `core:resources:allow-close` | `src/lib/macMenu.ts:155,161`, menu replacement/obsolete menu cleanup through SDK `Resource.close()`. |
| `core:window:allow-set-title` | unchanged | `src/lib/backend.ts:1257`, document title. |
| `core:window:allow-minimize` | unchanged | `src/ui/WindowControls.tsx:77` via dispatcher at `:20`. |
| `core:window:allow-toggle-maximize` | unchanged | `src/ui/WindowControls.tsx:86` via dispatcher at `:20`; maximize AND restore button. |
| `core:window:allow-close` | unchanged | `src/ui/WindowControls.tsx:100`; `src/lib/macMenu.ts:50` closes window when Cmd+W has no document to close. |
| `core:default` | `core:window:allow-destroy` | `src/lib/closeGuard.ts:24`, closes the window after the reader confirms Discard in the `onCloseRequested` (`:21`) unsaved-work guard. |
| `core:window:allow-start-dragging` | unchanged | Same drag regions above; Tauri's injected drag helper `drag.js:103`. |
| `core:window:allow-maximize`, `core:window:allow-set-size`, `core:window:allow-set-position` | removed | Restoration now directly calls Rust window methods in `src-tauri/src/placement.rs:131`. No frontend maximize/unmaximize/setSize/setPosition calls remain. Native menu Zoom is a predefined native action, not window IPC. |
| `core:window:allow-set-fullscreen` | unchanged | `src/lib/fullscreen.ts:61,64`, reading and slideshow fullscreen. |
| `core:window:allow-set-background-color` | unchanged | `src/lib/windowBackground.ts:67`, Windows theme changes. |
| none | `core:webview:allow-set-webview-zoom` | `src/lib/webviewZoom.ts`, `change`: Settings, Appearance, Text size. Without it the choice does nothing, and only in a packaged build. |
| `core:webview:allow-print` | unchanged | `src/lib/print.ts:231`, `window.print()`; Tauri's macOS `src/webview/scripts/print.js:6` invokes the command. |
| `dialog:allow-open` | unchanged | `src/lib/backend.ts:1265,1280,1368`, document/picture/multiple-file/folder picker. |
| `updater:default` | `updater:allow-check`, `updater:allow-download`, `updater:allow-install` | `src/lib/updates.ts` checks pending writes again between download and installation. |
| `process:allow-restart` | unchanged | `src/lib/updates.ts:81`, relaunch after installing. |
| scoped `fs:default` | scoped `fs:allow-read-file` with identical explicit allow paths | `src/lib/backend.ts:1172`, document bytes, only where the app's `read_document` refuses a path by its own rules (see "Desktop reads since #107"). Removes mkdir and unused read/open/seek/watch/etc. commands plus implicit grants to app directories. |
| `fs:default` nested deny rules | `fs:deny-webview-data-linux`, `fs:deny-webview-data-windows`, scoped `fs:scope` deny (`$APPDATA/store`, `$APPDATA/store/**`) | Security invariants: protect Linux WebKit data, Windows EBWebView data, and the app's private JSON store (`$APPDATA/store/**`). These are scope-only denies, not command grants. |
| scoped `fs:allow-stat` | unchanged, same paths | `src/lib/backend.ts:1158`, modification date for the changed-file notice, only where the app's `document_info` refuses a path by its own rules (on Windows a path given as `\\server\share`). Never for a size: `requestForPath` asks `document_info` only, since `stat` runs on the main thread. |
| scoped `fs:allow-read-dir` | unchanged, same paths | `src/lib/backend.ts:1479`, adjacent-picture navigation, only where the app's `files_beside` refuses a path by its own rules. Folder browsing uses the custom `list_folder` command. |

All other command grants inherited through `core:default` are removed, including
path, app, image, tray and unused window/webview/menu/event commands. Neither
frontend path API imports nor opener plugin calls exist. `getCurrentWindow()` and
`getCurrentWebview()` use injected metadata; they need no get-all command.
Channels used by menu actions/updater progress use Tauri's always-retained channel
handler and require no added capability.

## Mobile permission mapping

| Before in `capabilities/mobile.json` | After | Use (file:line) |
| --- | --- | --- |
| `core:default` | `core:event:allow-listen`, `core:event:allow-unlisten` | `src/lib/backend.ts:1443,1446,1448` non-Android fallback handoff and cleanup; native drop helper at `:1328`. Kept conservatively: Android normally takes the intent bridge and skips the open-file listener, but the same capability covers iOS and fallback branches. |
| `dialog:allow-open` | unchanged | `src/lib/backend.ts:1265,1280,1368`, fallback system pickers when the Android bridge is unavailable, also iOS. |
| scoped `fs:default` | scoped `fs:allow-read-file` | `src/lib/backend.ts:1712`; explicit paths are `content://**`, `$APPDATA/imports/**`, `$APPDATA/imports/*`, `$APPDATA/files/imports/**`, `$APPDATA/files/imports/*`. Implicit default access to other app directories and mkdir/read helpers is removed. See "Android managed copies" below for the `files/` paths. |
| `fs:default` nested deny rules | `fs:deny-webview-data-linux`, `fs:deny-webview-data-windows` | Preserve inherited denies exactly; platform restrictions make them inert on Android/iOS. |

### Android managed copies

On Android, Tauri's `$APPDATA` (`app_data_dir()`, from `PathPlugin.kt`) is the
activity's `dataDir`, `/data/user/0/app.paperwren.docs`. `MainActivity.kt`
writes managed copies to `File(filesDir, "imports")`, and `filesDir` is
`<dataDir>/files`. So the copies are at `$APPDATA/files/imports/<hash>/<name>`,
the same folder `imports_dir` in `src-tauri/src/lib.rs` uses for Android.

The first narrowed scope allowed only `$APPDATA/imports/**`. That denies every
Android managed copy, and only in a packaged build: Recent files from "Open
with" and older picks would fail to open. `$APPDATA/files/imports/**` and
`$APPDATA/files/imports/*` are added. `$APPDATA/imports/**` stays for older
layouts and iOS. No other app-private folder is readable.

The read is `readFile` at `src/lib/backend.ts:1712`. Check on a phone with a
CI build: open a PDF from another app (WhatsApp, Gmail), close the app,
reopen it from Recent files, and check logcat for a denied fs scope.

Since this change, a file picked with "Open file" is opened where it is, as a
`content://` document, when Android lets the app keep access to it
(`keepDocument`, `src/lib/backend.ts:1026`). That read uses the existing
`content://**` scope. No permission is added.

All other inherited core grants are removed. No updater/process plugins are
registered on mobile. Android's picker, folder, print, save and other extras use
the native JavaScript bridge. Mobile still has no set-title, stat or read-dir
grants. Changes to Android folder reads and bridge validation do not add
Tauri commands or expand these scopes.

## Custom commands and direct Rust calls

The 22 app commands registered at `src-tauri/src/lib.rs` stay unrestricted by
plugin ACLs. There is no app ACL manifest; Tauri 2.7.4 macro code explicitly
keeps all app handlers when no app manifest exists. No build.rs change is needed.

| Registered command | Frontend call |
| --- | --- |
| `store_get`, `store_set` | `src/lib/backend.ts` lists document IDs through `store_get`. A stale value makes `store_set` return false. |
| `imports_stats`, `imports_clear`, `imports_remove`, `imports_prune` | `src/lib/backend.ts:1736,1737,1739,1742` |
| `list_folder` | `src/lib/backend.ts:1073` |
| `read_file_range`, `file_size`, `close_file_range` | `src/lib/pdfRange.ts:103,95,124` |
| `read_document`, `document_info`, `files_beside` | `src/lib/backend.ts:1171,1162,1473` (desktop only; #107) |
| `launch_files` | `src/lib/backend.ts:1420` (answers `{ files, refused }`) |
| `open_external`, `reveal_in_folder` | `src/lib/backend.ts:1553,1556` |
| `pick_files` | `src/lib/backend.ts`, `pickPaths`: every picker on a computer. |
| `open_default_apps` | `src/lib/backend.ts`, `openDefaultApps` (Windows only). It opens a fixed `ms-settings:` page and takes nothing from the page. |
| `rename_file`, `save_as` | `src/lib/backend.ts` uses `x-new-file` to refuse existing backup names. `x-lease-only` updates each window's open files without writing. Saves send a JSON list in `x-open` and recheck all windows before replacing a file. |
| `trace_enabled`, `trace_mark` | `src/lib/trace.ts:22,40` |
| `new_window`, `window_count` | `src/lib/windows.ts` can reserve a single desktop window while installing. |

Rust registers dialog/fs, the navigation guard, and (on desktop)
single-instance/updater/process at `src-tauri/src/lib.rs:1199-1209`.
Single-instance and `navigation-guard` have no frontend commands.
`save_as` uses `app.dialog().file().set_parent(&window)` and
`blocking_save_file()` (`lib.rs:1089`), so frontend `dialog:allow-save` is
unnecessary. Rust uses ordinary filesystem
operations for storage/imports/folder/save, not plugin-fs IPC. `hand_over`
(`lib.rs:879`) emits from Rust to the window used last (windows.rs) and directly unminimizes/shows/focuses it;
no frontend emit/unminimize/show/focus grants are needed. `placement.rs:94-207`
directly reads monitors/theme, sets position/size/background, centers/maximizes
and shows the window. Pruning IPC wrappers does not remove these Rust APIs.

## Desktop reads since #107

On Linux and macOS, tauri-plugin-fs 2.7.1 matches its scope with
`require_literal_leading_dot` on (`commands.rs:1636`,
`unwrap_or(cfg!(unix))`), so the `**` scope above never matches a folder whose
name starts with a dot. `readFile`, `stat` and `readDir` refused every path
under `~/.cache`, `~/.var` and the like (#107).

A computer now reads a document through three app commands registered in
`src-tauri/src/lib.rs` (`generate_handler!`, lines 1257-1259). App commands need
no capability entry (see above). `read_document` and `files_beside` check the path with `readable()`: an
absolute path to an existing file of a document type the app opens, on this
computer (a mapped network drive too), not one of the app's own files once
links are resolved. `document_info` takes a file of any type (`statable_in`):
a size and a date say nothing the bytes would. The folder names on the way do not matter.

| App command | Frontend call | Replaces on a computer |
| --- | --- | --- |
| `read_document` (raw bytes, at most 250 MiB) | `src/lib/backend.ts:1171` | `fs:allow-read-file` at `:1172` |
| `document_info` (size, modified) | `src/lib/backend.ts:1162` | `fs:allow-stat` at `:1158` |
| `files_beside` (one folder, no deeper, the types asked for) | `src/lib/backend.ts:1473` | `fs:allow-read-dir` at `:1479` |

Where a command refuses a path by its own rules (`kind: "path"`), the page used
to ask the fs plugin instead. It no longer does: see the next section. Android
is unchanged: it still reads `content://` documents and managed copies through
`fs:allow-read-file`.

Check in a CI build on Linux: open a PDF under 8 MiB, a DOCX and a picture from
`~/.cache/x/`, step to the next picture, reopen them from Recent files after a
restart, and change one on disk to see the changed-file notice.

## No fs or dialog plugin on a computer

`capabilities/desktop.json` grants the page no `fs:` and no `dialog:`
permission. Until 1.15.0 it had `fs:allow-read-file`, `fs:allow-stat` and
`fs:allow-read-dir` for `**`, as a way round whatever the app's own commands
refused, and `dialog:allow-open` for the picker.

Both undid the refusal of network paths. On Windows, touching
`\\server\share\x.pdf` makes Windows connect to that server and offer it the
person's login. The fs plugin resolves any path the page names before it checks
its scope, so a deny rule comes too late. The dialog plugin looks at the
`defaultPath` the page gives it before it shows anything.

The app's commands now do both jobs:

| Was | Now |
| --- | --- |
| `readFile` after `read_document` refused; the digital ID | `read_document` |
| `stat` after `document_info` refused; the digital ID | `document_info` |
| `readDir` after `files_beside` refused | `files_beside` |
| the dialog plugin's `open`, for files and folders | `pick_files` |

They take what the fallback was for: a file of any type the person chose (picked,
dropped, or named at a start), and a file on a share the person chose something
on. `src-tauri/src/chosen.rs` keeps that list. It hears of picked files in
`pick_files` and `save_as` (`src-tauri/src/lib.rs`), of dropped ones in
`src-tauri/src/windows.rs`, and of files named at a start in
`src-tauri/src/open.rs`. The page cannot write it.

The dialog plugin stays registered: both commands use it from Rust. The fs
plugin is registered on a phone only. `mobile.json` is unchanged.

Check in a CI build on Windows, macOS and Linux, and watch for "not allowed"
errors: open one file, several, a picture and a folder with the picker; open a
file with a strange ending through "All files", by dropping it and with "Open
with"; restart and open each from Recent files; pick a digital ID; step through
the pictures of a folder. On Windows do the same with a file on
`\\server\share`, and with a folder picked there for Home.

## Closing range reads

`read_file_range` keeps up to 8 files open (`RangeCache`, `src-tauri/src/lib.rs`)
so the next piece of a large PDF does not open the file again. They were closed
only when another PDF was read, so on Windows the folder of a closed PDF could
not be renamed and a USB drive stayed "in use". The app command
`close_file_range` (registered at `src-tauri/src/lib.rs:1304`) closes the file
of one path; `file_size` and `close_file_range` also close files idle for 30 s.
The page calls it from `src/lib/pdfRange.ts:124` when the last reader of a path
closes: when the document closes, when it is read again, or when it turned out
too small or not a PDF to be read in pieces (`largePdfSource`). An app command
needs no capability entry. It checks nothing, since it only closes.

Check in a CI build on Windows: open a PDF over 8 MiB from a folder, close its
tab, and rename the folder in Explorer within a few seconds; open one from a
USB drive, close it, and eject the drive.

## Validation and release gate

Permission expansion against the installed ACL manifest gives **117 -> 29**
allowed plugin/core commands for desktop (28 from the initial pruning plus
`core:window:allow-destroy` for the `onCloseRequested` unsaved-work guard) and
**100 -> 4** for mobile (excluding the unchanged app handlers). Each resulting
command set is a subset of its original; explicit file allow scopes and
inherited deny scopes (plus the explicit `$APPDATA/store/**` deny) are preserved.
These are command counts, not binary measurements.

Passed one `cargo check --manifest-path src-tauri/Cargo.toml` with
a shared `CARGO_TARGET_DIR`
and `REMOVE_UNUSED_COMMANDS` pointing to this worktree's absolute `src-tauri`
directory. The latter is Tauri's documented internal CLI switch, used only in
the checking process to exercise filtering too. No persistent environment or
build-script override is introduced. The check completed successfully in 31.57 s,
regenerated the desktop ACL/schema, and reported removal of unused core, fs,
dialog, updater and process handlers. Mobile JSON permission identifiers also
resolve against the generated manifests; Android itself was not compiled.

No app/release build, automated tests, installed-app launch, native dialogs or
Android compilation are run here, per the owner. A web preview cannot validate
native ACLs and is not useful for this configuration-only change. The lead must
compare like-for-like CI release sizes and retain D only if the saving is at
least **300 KB**, per the approved plan. Size impact is currently unmeasured.

A missed permission can appear only in a packaged app. Click through on the
pruned CI build and check for denied-command errors:

- Windows: minimize, maximize/restore repeatedly, close; drag each title bar and
  double-click it. Change themes and resize with no unpainted background.
- Every desktop: move/resize, close/reopen, restore maximized and normal bounds,
  and restart after disconnecting a monitor. Enter/exit fullscreen from normal
  and maximized state using F11/buttons/Escape; enter/exit slideshow fullscreen.
- Desktop: open one/multiple documents and pictures through the picker, drop
  files, navigate adjacent pictures, browse a folder and reopen old recents
  after restart. Confirm metadata and changed-file detection still work.
- Desktop: open a file while closed, then open another through a second launch
  or Finder while running. Confirm handoff brings the existing window forward.
- macOS: native menu creation/actions, document-dependent enabled state, switch
  language to rebuild the menu, Cmd+W with/without a document, Window menu Zoom,
  green-button fullscreen and print sheet; print on Windows/Linux as well.
- Supported desktop updater builds: check with no update and an available
  update, download/install with progress, then restart. Check failure/retry too.
- Every platform: settings/recents/notes persist; imported-copy stats, remove,
  prune and clear work; with PAPERWREN_TRACE enabled, milestones still arrive.
- Every desktop: save a tool-created copy, cancel saving, rename, open in default
  app and reveal in folder. These exercise preserved custom commands.
- Android phone: picker single/multiple/picture, open-with content URI and
  managed copy, reopen after restart, browse a tree, save/share/rename/print via
  the bridge. Confirm no new file access beyond picked/import paths. iOS, if
  shipped: fallback picker and file reading/event cleanup need device coverage.

## Digital ID picker (#28)

Signing with a digital ID (Fill & sign) adds two frontend calls.

| Permission | Call (file:line) | Scope it relies on |
| --- | --- | --- |
| `dialog:allow-open` | `pickDigitalId` on a phone: the system picker. A computer uses `pick_files`. | None (the dialog has no scope). |
| `fs:allow-read-file` | `pickDigitalId` on a phone without the newer bridge. It is read into memory once, not copied to imports and not added to Recent files. A computer reads it with `read_document`. | Android: `content://**`, which the picker returns. |

A picked ID outside those scopes fails only in a packaged build. Check on a
CI build: on Windows, macOS and Linux pick an ID from Documents and from a
USB drive; on Android pick one from Downloads and from a cloud provider, and
watch logcat for a denied fs scope.

Conservative keeps: mobile listen/unlisten and dialog open cover bridge-absent
and iOS fallback behavior; WebView deny permissions remain even where inert.
No other uncertain command is dropped on an assumption about framework internals.
