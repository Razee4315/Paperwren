# Behaviour notes

What changed in how Paperwren behaves, flow by flow, for reviewers and testers. Written 2026-11-16 for the performance, UI and state-machine project on `px/main`.

How to read an entry:

- **Before** is what the app did before the change, recorded from the implementation reports (`audit/px/REPORT-*.md`) and the commit messages. It is the behaviour of 1.8.0 unless the entry says otherwise.
- **Now** is what the code does on `px/main`.
- **Visible change** says whether a reader can notice it.
- **Confirm on** lists where it still has to be checked. Everything in this file was checked at most in the Vite dev server in headless Chrome. Nothing here has been run in a packaged desktop app or on a phone unless an entry says so. "Windows release" means a CI-built Windows installer; "phone" means an Android device.

Item ids (0.1, 4.3, SM-01, X-04, U-13, P-04, M-2 and so on) point to `audit/px/PLAN.md` and the audits behind it. Commit hashes are on `px/main`.

Contents: [start-up and window](#start-up-and-window), [memory and tabs](#memory-and-tabs), [rendering](#rendering), [reading position](#reading-position), [close paths and unsaved work](#close-paths-and-unsaved-work), [recents and toasts](#recents-and-toasts), [stored values](#stored-values), [scan](#scan), [notes](#notes), [tools](#tools), [settings](#settings), [keyboard and shortcuts](#keyboard-and-shortcuts), [accessibility and contrast](#accessibility-and-contrast), [motion](#motion), [build and packaging](#build-and-packaging).

---

## Start-up and window

### Home and saved folders

First-run artwork and Home spacing take up less room. Phone shortcuts and file names scale with the reader's text size. Show folders stays beside the scrolling folder shortcuts. Select a folder to browse it or use Remove folder to forget it. Removing the active folder returns to Recent and leaves its files in place.

**Confirm on** Phone and desktop. Try a narrow screen, larger text and long folder names. Search and filter inside a subfolder and confirm that parent files stay out of the results. Remove active and inactive folders and check that they stay gone after reopening the app.

Pictures to PDF asks before discarding a draft. On phone and desktop, add photos, change their order or page size and press Back. Keep editing should preserve the draft. After saving, Back should leave without asking until the draft changes again.

### A document opened on the very first start

- **Before:** if the welcome was already on screen when the document arrived (a slower computer, or a file dropped on the welcome), the document opened in a background tab and Home was shown.
- **Now:** the document is shown and the welcome ends.
- **Visible change:** yes, on a computer, on the first start only.
- **Confirm on:** a new Windows, macOS or Linux profile. Double-click a document before Paperwren has ever been started.

### Window placement (2.1, B-2; `952fcf3`)

- **Before:** the window was created visible at 1080 by 780. The page then read its saved place from the store, checked the monitors, resized, moved and maximised it. Measured on 1.8.0 for Windows: the window jumped to its saved place at about 800 ms and maximised about 50 ms later. The first render waited about 159 ms for that chain, or 400 ms at most.
- **Now:** the desktop window is created hidden (`visible: false` in the Windows, macOS and Linux configs; Android is untouched). In setup, `src-tauri/src/placement.rs` reads `store/window.json` (the same file and format as before, so saved places carry over), checks the place against the current monitors with the same rule (physical pixels, enough of the title bar on a screen), moves, sizes, maximises if it was maximised, and shows the window. A place on no screen keeps the default size, centred. If anything fails the window is shown anyway, and a thread shows it after 1.5 s if the first show did not work. The page no longer waits for placement before its first render. `windowState.ts` still saves the place on move and resize (500 ms debounce).
- **Visible change:** yes. No jump, and Home is expected about 150 ms sooner.
- **Confirm on:** Windows release (no jump, shortcuts work without a first click, Explorer double-click opens a file both when the app is closed and when it is running, a second monitor with another DPI, restart after a monitor is unplugged). macOS (a maximised window's zoom may animate after show). Linux (X11 and Wayland). The hidden window must always appear: test with a corrupted `window.json`.

### First colour of the window and page (2.1, U-13; `ba6b600`)

- **Before:** on Windows the window was a fixed cream (`#e7e4dd`) until the page painted, and the page applied the saved theme only after settings loaded, so its first paint used the default light theme. A dark or "system on a dark PC" reader saw a light window for 0.9 to 1.0 s before the dark Home (6 recordings at 29 fps).
- **Now:** before showing the window, `placement.rs` reads the theme from `store/settings_v2.json` (retired names mapped; "system" resolved against the system's dark mode as `settings.ts` does) and gives that theme's `--bg` to the window and webview on Windows, and to the webview on Linux. macOS is left as it was (a WKWebView background colour needs a private key). `index.html` has a small inline script in the head that reads `localStorage["paperwren.theme-hint"]` and sets `data-theme` before anything is painted. `SettingsProvider` starts from the hinted theme and keeps the hint written whenever the theme is known or changes. Tauri adds a hash for the inline script to the CSP, as it does for the open-with script already in that file.
- **Visible change:** yes, for dark and system-dark readers: no light flash.
- **Confirm on:** Windows release (first frame in the theme colour, both a themed and a "system" start). Linux. macOS: the webview may still be white before first paint. Known limits: the very first start after this update has no hint (once); a theme changed in a session leaves the native colour at the start theme until restart; a custom theme (if added) needs its colour known to Rust.

### Managed-copy sweep (2.4, P-25; `c2fd3f6`)

- **Before:** the sweep that deletes imported copies no longer in recents ran straight after recents loaded.
- **Now:** it runs when the browser is idle (`requestIdleCallback`, with a 4 s timer fallback), is cancelled on cleanup, and reads the current recents when it starts.
- **Visible change:** no.
- **Confirm on:** Windows release and phone: imported copies of removed files still go; no file opened right after start is lost.

### Settings loads on demand; viewer tools load on demand (2.2, 2.3; `d5d6399`, `91a68ce`)

- **Before:** the entry chunk held Settings, the file menu and, through them, signature and marks code; the PDF chunk held Fill and sign, Mark up and Read text. The signature marker was searched for across the whole file on the main thread before the worker started.
- **Now:** Settings is lazy (empty Suspense fallback, warmed after Home). Home's file actions and rename UI sit in their own modules. Fill and sign, Mark up and Read text load when opened. The signature scan runs after the first page, on worker-owned bytes in overlapping 64 KiB slices; editing or saving a marked copy waits for its result.
- **Visible change:** barely. The first open of Settings or a tool may show a very short empty moment.
- **Confirm on:** Windows release and phone, on a slow connection to storage: open Settings at once after start; open Fill and sign, Mark up and Read text on a PDF; open a signed PDF and edit it straight away (it must wait for the scan, then behave as before); a 22 MB PDF.

### Tauri 2.12 patch updates and wry 0.57.2 (0.2; `7a233a8`, `edd5e2d`)

- **Before:** tauri 2.12.0, wry as locked before. A drag-region click could lose its mouse-up.
- **Now:** lock-only updates (tauri 2.12.5 and related crates, wry 0.57.2, updater 2.13.3). No `Cargo.toml` change.
- **Visible change:** no intended change.
- **Confirm on:** Windows release, macOS, Linux, phone: window drag and double-click on the title bar, GTK resizing, updater check and install, Android lifecycle.

---

## Memory and tabs

### A closed PDF lets go of its pages (1.1, B-1; `255dd80`)

- **Before:** closing a PDF left all its pages alive: each open and close added about 2,100 detached DOM nodes and about 14 MB (4.5 GB after 10 minutes of scripted use). The viewer never released the document in pdf.js, so a `copy` listener on `document` and pdf.js's static text-layer map kept every page.
- **Now:** the viewer's cleanup calls `setDocument(null)`, clears the link service's document and passes pdf.js's `abortSignal`, which ends the viewer's scroll listener and `ResizeObserver`.
- **Visible change:** no.
- **Confirm on:** Windows release (repeat the 255-page open-and-close loop; nodes must stay flat), phone (many opens and closes).

### Hidden PDF tabs release their pages; kept tabs count bytes (1.3, P-04; `677e817`)

- **Before:** up to four tabs behind the shown one kept their document, every drawn page's canvas, text layer and links, and a worker. The only limit was the count of four. Memory did not come back after closing tabs.
- **Now:** ten seconds after a PDF tab is hidden (behind another tab or under Settings), each drawn page is destroyed the way pdf.js's own page buffer does it. The document, layout and scroll position stay. When the tab is shown again, the visible pages are drawn again. Switching between two documents within ten seconds redraws nothing. Kept tabs are still the latest four, but they also stop at about 200 MB between them (24 MB plus twice the file size per tab); the most recent is always kept. A tab left out reopens where it was left, as a fifth tab did before.
- **Visible change:** yes. An old tab may redraw its pages for a moment when revisited (approved). With large PDFs, fewer tabs stay alive.
- **Confirm on:** Windows release. Pre-existing and unchanged: an evicted tab reopens about one page lower. New: marks on a password-protected PDF are in memory only, so they are lost if its tab is evicted (this was already true for a fifth tab). Leave guards (below) keep a tab with such marks drawn.

### Attachments, picture URLs and the HEIC decoder (1.2, P-08, P-09, P-10, SM-23; `271301f`)

- **Before:** a file opened from a PDF's attachments stayed in a module map until exit; a fallback picture URL was created outside the effect that would revoke it; the HEIC worker was never ended (still alive 60 s after the picture closed).
- **Now:** the HEIC worker ends after its last queued result and is recreated on demand. Attachment ownership is tracked across desktop tabs, phone screens and tool handoffs, and the bytes are deleted after the last owner leaves (keys are monotonic). One effect owns the original and fallback picture URLs, revokes replaced ones and ignores late decode results.
- **Visible change:** no.
- **Confirm on:** Windows release and phone: open an attachment, close its tab, check memory; open a HEIC picture and several others; hand an attachment to a tool and back.

### Presenter clock (3.5, P-27; `6ced253`, `1fbdbae`)

- **Before:** the presenter's clock ticked while paused (2 state updates a second).
- **Now:** the clock runs only while presenting, unpaused, with the viewer active and the page visible. It ticks every 500 ms so seconds never repeat or skip. It restarts and refreshes on visibility change; elapsed time still counts hidden time.
- **Visible change:** no.
- **Confirm on:** Windows release and phone (screen off and on during a slideshow).

---

## Rendering

### Resize (3.1, M-1; `fb1745e`)

- **Before:** the root component read the raw window width, so every resize event redrew Root, Home and every kept document. The window buttons and full screen each asked `is_maximized` and `is_fullscreen` on every event (126 IPC calls in a 2 s drag).
- **Now:** Root reads only what side by side needs (where the halves meet, whether each is narrow), so it changes only when one of those does. Home and each document sit behind a memo with stable props. The maximise icon and full screen ask the window once as a resize starts and once 150 ms after it settles (`src/lib/settle.ts`).
- **Visible change:** no, apart from smoother resizing.
- **Confirm on:** Windows release: the maximise and restore icon is right after dragging, double-clicking the title bar, Win+arrow snapping and keyboard maximise (the icon now updates at burst edges). Split view still follows the window width; a window too narrow for two documents.

### Providers split into state and actions (3.2, M-2; `9abd748`, `50541cc`, `7c22ba7`)

- **Before:** settings, recents and navigation were each one context value; every change redrew Root, Home and every kept document. Opening any menu registered with Back and redrew everything; the file context each document handed to its bar and viewer was a new object on each render. The PDF view read every setting.
- **Now:** settings, recents and navigation are small stores (`src/state/store.ts`) with narrow hooks. Old hooks still work. Navigation gives three contexts (actions, screens, whole state). The viewer's file context is memoised. The PDF view reads its six settings and the theme only (`useTheme` follows the theme setting and the device's dark mode).
- **Visible change:** no intended change. A missed subscription would show stale UI.
- **Confirm on:** Windows release and phone: change theme, language, page colour, reopen-last and custom keys, and check Home and a kept tab behind both follow (a custom key applies on the very next press). Browser Back, Android Back and Esc close a menu first, then the document. Side by side, focus by click. A theme change in Settings reaches a PDF kept behind it when paper is set to match the theme.

### Workbook scrolling (3.3, P-16; `741814b`)

- **Before:** grid state followed every scroll event.
- **Now:** at most one scroll sync per animation frame; state is set only when the visible row or column bounds change. Pending frames are cancelled on geometry change and unmount. Saved scroll position still reads the real scroller.
- **Visible change:** no intended change.
- **Confirm on:** Windows release and phone with a large XLSX: scroll fast, no blank window; pinch and frozen panes.

### Overlay opening (M-2; `50541cc`)

- **Before:** opening the file menu redrew about 800 components (770 ms at 6x in the dev server).
- **Now:** about 90 (292 ms). See PERFORMANCE.md section 6.
- **Visible change:** menus open faster on weak machines.
- **Confirm on:** a weak Windows PC if available.

---

## Reading position

### Position held apart and written less often (3.2, P-12; `3dafcc9`)

- **Before:** each pause while reading (400 ms after scrolling stops) replaced the whole recents list in context and wrote it (14.4 KB; a read first on desktop). Home, Root and every open document redrew at each pause.
- **Now:** `setPosition` keeps the position apart; `positionOf(id)` reads it. All pending positions go into the list together, in one change and one write: when the document stops being the one on show (another tab, Home, Settings, closing it), when the app is put away (`visibilitychange` to hidden, `pagehide`), or after 5 s without a new position. So that a window closed within those seconds still reopens where the reader was, each kept position is also noted in one `localStorage` key, taken off once the list holding it is written, and put in the list at the next start. A rename moves a kept position to the new id.
- **Visible change:** no. Home shows the new page at once when you go Home.
- **Confirm on:** Windows release (close the window by the X within 5 s of scrolling and reopen: same page; check the `localStorage` key survives a WebView2 close), phone (background the app, kill it, reopen; `visibilitychange` on backgrounding), Linux and macOS (quit with Cmd+Q).

---

## Close paths and unsaved work

### One "can I leave?" check for every close path (4.1, SM-01; `666dcfc`)

- **Before:** Ctrl+W, the tab X and Back on the reader dropped unsaved work without asking (confirmed in code). Only the bar's close arrow, or Back for Fill and sign and Mark up, reached a guard.
- **Now:** `src/state/leave.ts` is one registry. A screen or tool with unsaved work holds a guard in its scope (a document tab or one screen of the stack). Every way out asks the guards of what it takes away: system Back, Alt+Left, the mouse back button, back arrows, Ctrl+W on a screen, the tab X, middle-click and Delete on a tab, "Close others" and "Close after", Back from a tool to the tools list, and on desktop the window closing (`onCloseRequested`, held only while something would be lost, then `destroy()`). A guard shows its own existing "Leave without saving?" dialog (Fill and sign, Mark up, the PDF reader) or the shared one in `ui/LeaveHost`. Discard runs the leaving that was asked for. A tab with work is brought into view before its question and stays drawn when more tabs are opened. Guards: Fill and sign (filled fields, added items), Mark up and the PDF reader (marks on a password-protected file), Organize pages (new order not saved), Scan (pages not saved), the Notes editor (writes the note first; holds if that write fails). New permission: `core:window:allow-destroy` in `desktop.json`.
- **Visible change:** yes: a question appears where work was lost silently.
- **Confirm on:** Windows release: close the window with unsaved Fill and sign work (X button, Alt+F4, taskbar close), choose Keep editing and then Discard. macOS: Cmd+W, Cmd+Q and the red button. Linux. Phone: system Back and the gesture with a password PDF highlight, Back again closes the question; Android "back to the app that opened it". Check that a locked-file tab is not evicted while it holds marks.

### One keyboard-owner check (4.1, SM-07; `666dcfc`)

- **Before:** with Fill and sign or Mark up open, Ctrl+O opened a new tab underneath, and Ctrl+W and the viewer zoom keys reached the document under the tool. Past four tabs the editor's tab could be unmounted with its work. Mark up's Ctrl+Z and Ctrl+Y still worked while its Save or Leave question was open.
- **Now:** `ownsKeys(depth)` in `src/ui/Overlay.tsx` is the single check. Ctrl+O and Ctrl+W act only with nothing over the app; zoom keys do not reach a document under a modal tool; Mark up's undo keys stop while its question is open.
- **Visible change:** yes, in those cases the keys do nothing.
- **Confirm on:** Windows release, macOS, Linux: each key with a dialog, menu, Fill and sign and Mark up open.

---

## Recents and toasts

### Recents wait for their first read (4.3, SM-03; `1062171`)

- **Before:** a change asked for before the stored list had been read (record, unavailable, pin, rename) was applied to an empty list and, on a phone, written over the whole stored list.
- **Now:** such a change is held and made once the list is read, on the list as stored.
- **Visible change:** no (the race is rare).
- **Confirm on:** phone: open a file from another app at launch; the recents list keeps all old entries.

### Desktop focus refresh (SM-03; `1062171`)

- **Before:** a read of the store that a local change overtook replaced the list, so the change disappeared from the UI until the next focus.
- **Now:** such a read is dropped and read again after that change's write.
- **Visible change:** no.
- **Confirm on:** Windows release with two windows: pin or remove in one, focus the other.

### Undo and the stored copy share one lifetime (4.3, X-02; `1062171`)

- **Before:** Remove and Clear released managed copies and Android URI grants after a fixed 6 s timer, while the Undo toast stayed up as long as it was held (pointer, keyboard or TalkBack focus). Undo after that restored an entry that would not open.
- **Now:** remove and clear keep the copies and grants until the list is restored (Undo) or settled (the Undo message went: the toast's `onExpire`). Callers with no Undo (Remove in the open-error dialog, a broken first open, Locate) settle at once. Recents turned off from another window keep the 6 s timer.
- **Visible change:** yes: Undo always works while it is on screen.
- **Confirm on:** phone with TalkBack: remove a file shared into the app, hold focus on Undo past 6 s, activate it, open the file. Also Settings, "Clear recents", then Undo.

### Toasts do not erase an Undo (4.3, X-19; `1062171`)

- **Before:** any newer message replaced a toast that had an Undo.
- **Now:** a message with an action steps aside for a newer message and comes back with the time it had left (at least 2.5 s). Only a newer message of the same words ends it. At most two wait. `toast()` takes `action.onExpire`, called once when the message goes without its action being taken.
- **Visible change:** yes: "Removed from recents" can come back after another message.
- **Confirm on:** all platforms with a screen reader (the persistent polite region announces each message once).

---

## Stored values

### One helper for stored values (4.4, 3.4; `8f96266`, `9f3b006`)

- **Before:** early changes could overwrite stored data (settings wrote defaults plus one key over the stored settings if changed before the first read); bookmark changes were not serialised; a slider wrote once per step (10 writes for 10 steps); a failed write was silent. `backend.storeSet` resolved whatever happened, so the existing failure paths never fired.
- **Now:** `src/lib/storedValue.ts` (`createStoredValue`) gives each value a load gate, one queue (reads and writes one after another), one trailing write per burst (settings: 250 ms), writes applied to the value as stored when it is shared between windows, and a refresh that is dropped when a local change is on its way. A failed write keeps its changes waiting, is said once through `onStoreFailed` with Try again (a toast, "Couldn't change saved data"), and is tried again when the app is put away (`pagehide`, `visibilitychange`). `storeSet` now rejects on failure (`createCheckedWriter`). Stored formats and keys are unchanged; existing data loads as before. Adopted by:
  - **Settings** (SM-11, M-4): ten slider steps make one write.
  - **Bookmarks** (SM-12): clearing and its Undo write at once and fail as a whole.
  - **Saved folders** (SM-13): `add()` after the picker reads the list as it is then.
  - **Kept signatures and stamps** (X-18): "Forget kept ..." and Undo go through them; a failure is said.
  - **Document marks** (SM-14, X-03): nothing is written before the marks are read; a mark made sooner is added to them; the write for the document left is made in an effect, not during render; a failed write keeps the marks unsaved and says so, with Try again.
  - **Recents** (X-18): a failed write is said; reading positions stay in their local fallback until the list with them is written.
- **Visible change:** yes: a failed save now shows a message with Try again. Otherwise none.
- **Confirm on:** Windows release (full disk or read-only store, if you can fake one), phone (storage full), Linux. Two windows on desktop: change a setting in each.

---

## Scan

### Taking several photos

The camera session counts pages as they are taken. Android opens the system camera again after 2.5 seconds. Done stops the sequence and returns to the pages. Cancelling a shot pauses the sequence and keeps earlier pages. Touch browsers with camera access keep a live viewfinder. A page with an uncertain crop shows Check the edges.

**Confirm on** Android and a touch browser. Take three photos, cancel the next shot, tap Done, adjust one crop and save the PDF. Check the order and confirm camera files are released.

### Finding the page

Both detectors now check the contrast along the proposed edges. The scanner adjusts each side before intersecting it with its neighbours. If the evidence is weak it keeps the entire photo for manual adjustment.

**Confirm on** Phone and desktop. Try tilted sheets, pale desks, a dark background and a page with a printed box. Check that the crop retains writing near the margins.

### Save waits for finished pages; leaving stops the queue (4.2, SM-02, SM-16; `4516ee8`)

- **Before:** Save read a ref that was updated only at React render, so it could fail while a page was still being made. Leaving the tool revoked thumbnails but left queued decoding and rendering running. Closing a scan job terminated its worker without settling its pending requests.
- **Now:** the page ref is updated synchronously; Save waits for the queue. Queued work checks that the tool is mounted at decode, detection and render boundaries; active and queued render jobs close on unmount; Save returns without handing off a file after unmount. `ScanJob.close` rejects the current request, and queued requests reject on reaching the closed worker. In the dev server, Save clicked at "Finishing 2 pages…" with delayed renders produced one 10,041-byte PDF, and a five-page batch stopped after its first render on leaving.
- **Visible change:** no, apart from Save working in that moment.
- **Confirm on:** phone (camera, Back, native save) and Windows release. A decode already running finishes before the check; later work stops.

### Scan holds a leave guard (4.1)

- **Before:** closing with unsaved pages was silent.
- **Now:** Back, Ctrl+W and the tab X ask "Leave without saving?" while there are unsaved pages.
- **Visible change:** yes.
- **Confirm on:** phone and desktop.

---

## Notes

### Failed save or delete keeps the note (X-01, X-08; `4c82e18`, `576c781`)

- **Before:** the autosave caught a write failure and resolved; Back then closed unconditionally and the draft was lost. Delete swallowed failure and closed the editor, and repeated confirmation clicks could issue overlapping deletes.
- Back closes once the latest draft is stored. A failed save keeps the editor open with "Couldn't save this note" and Try again. As of Batch 1, leaving without saving requires Discard. Close and delete share a guard. A failed delete keeps the editor and its dialog open. A successful delete stops the last autosave.
- **Visible change:** yes.
- **Confirm on Windows and Android** by filling the disk or revoking storage. Try a slow delete twice. See PW-05 for the window-close checks.

### Add to Notes cannot make duplicates (X-05; `1d9da3a`)

- **Before:** OCR and Marks "Add to Notes" created a new id on each click without guarding the awaited write, so slow storage allowed duplicate notes.
- **Now:** a synchronous in-flight ref and a disabled, `aria-busy` button cover the whole write.
- **Visible change:** no.
- **Confirm on:** phone with slow storage. Not run end to end in the dev server.

### Notes: focus rings and delayed status (5.2, 6.5)

- **Before:** the Notes fields lost their global focus outline; open, backup, restore, export and handoff showed no ongoing feedback.
- **Now:** Notes inputs keep the global outline. Those jobs run through `taskFeedback.ts`: guarded by name, with a non-modal status shown through the toast host after a delay. Notes open results carry a request identity.
- **Visible change:** yes: focus rings; a short status on slow jobs. Handoff status uses the generic "Loading" wording.
- **Confirm on:** native export, restore and handoff on Windows release, macOS and phone.

---

## Tools

### Reading photographs and screenshots

Read text keeps a fresh copy of the image for each attempt. It enlarges small pictures and retries sparse text if the initial pass finds no words. When rows of text show a clear tilt, it straightens the picture. For sideways text it tries both directions and keeps the one with more confident words. An empty result offers Try again and can be read again after reopening the document.

**Confirm on** Android and desktop. Read sideways and tilted images, check that saved highlights line up on reopen, read a small PNG in two languages, reopen an empty read, and check a PDF with a mix of printed and scanned pages.

### Small tool transitions (4.5; `b60c6b1`, `1d9da3a`, `616eb28`)

| Flow | Before | Now | Visible | Confirm on |
|---|---|---|---|---|
| Fill and sign signature target (SM-04) | Forgetting the last kept signature closed the chooser without clearing the field target; a later toolbar signature landed in that old field | Toolbar selection clears any old target; forgetting the last signature clears it | yes: the next toolbar signature goes into placement | Windows release, phone |
| Read aloud (SM-05) | A piece fetched for a superseded run was dropped | It goes back behind pieces queued by Back; pause or skip during extraction loses nothing | yes | each platform's speech engine |
| Compress (SM-06) | Outcome and progress survived replacing the selected file and described the old file | They are cleared when the file changes | yes | any |
| OCR (SM-15) | A worker error rejected only start-up, leaving reads pending; stored OCR loading late replaced a running UI | Failure terminates the worker and rejects start-up and all waiting reads (the existing failure path); stored OCR is ignored once Start is pressed | yes, a dead worker now fails instead of hanging | Windows release and phone, real language data |
| Updater (SM-17) | Download and install blocked its modal with no network timeout | Feed request limited to 30 s, download to 5 minutes, using the plugin's cancellation | yes: a stalled network now ends in the existing failure message | Windows release, macOS, Linux AppImage: updater check, download, install and relaunch. A hang in the native installer is not covered |
| File changed bar (SM-20) | Late base and dismiss results could apply after a new file or read | Generation guards drop them | no | desktop, edit a file outside the app |
| Signature and stamp Done (SM-21, X-10) | No guard across font and store awaits; repeated taps placed twice | Synchronous guard, disabled `aria-busy` button, late placement after unmount ignored | yes | real Fill and sign flow on desktop and phone (not exercised in its real context) |
| PDF lifecycle on new bytes (SM-10; `ddcb4c9`) | A mounted viewer could keep a destroyed proxy while replacement data loaded | The proxy, error, password and metadata are cleared when data changes; empty input takes the failure path; late outline and signature-save results are ignored | no | replace a file on disk while open |

### Print (4.5, SM-19; `4c82e18`)

- **Before:** a second print request was silently ignored. Host-page printing waited for visibility change or ten minutes; web printing left its fallback timer alive after `afterprint`.
- **Now:** a second request shows "A print job is already in progress". The host fallback is 60 s and also listens for `afterprint`; listeners and timers are removed and the print root clears in `finally`.
- **Visible change:** yes.
- **Confirm on:** Windows release, macOS print sheet, Linux (WebKitGTK), phone. A host render longer than 60 s is not covered. No native print dialog was opened.

### Truthful clear results (4.6, X-04, X-07; `26bb06c`)

- **Before:** "Clear stored copies" swallowed a deletion failure, zeroed the counts, marked managed recents unavailable and announced success. Bulk bookmark, mark, signature and stamp clear buttons had no pending guard; signature and stamp clear and Undo swallowed errors and could show false zero counts.
- **Now:** one synchronous pending guard covers clear and Undo; controls are disabled while pending. On failure the counts and managed availability stay, a failure message shows and the confirmation stays available. Counts go to zero only after the write completed. Undo errors report failure.
- **Visible change:** yes.
- **Confirm on:** native `imports_clear` and Undo on Windows release, macOS, Linux, phone.

### Page, extract and rename fields (6.5; `2f2aeed`, `881e53a`)

- **Before:** a page draft vanished on blur or an invalid submit and decimals rounded; extract and rename validation appeared while typing.
- **Now:** an invalid page draft is kept with an explanation (integers, or a range). Extract and rename validate after the field is left, with an associated message; rename reserves status space and labels busy work. After review: rename shows its error at once again (a name with a slash cannot become valid by typing more), and a range that cannot become right is said at once, while one ending in `-`, `,` or a space waits for the field to be left.
- **Visible change:** yes.
- **Confirm on:** each platform with a screen reader. Page fields that hand authored labels to `onGoText` keep that callback's parsing.

### A copy of a signed PDF says it loses the signature (#91, `fix/signature-loss-warning`)

- **Before:** only Fill & sign, Mark up, Crop and the viewer's "save with marks" said that a copy of a digitally signed PDF would not keep the signature. Remove a password, Add a password, Compress, Merge, Organize, Extract, Page numbers, Watermark and Read text's "Save a searchable PDF" said nothing, and each writes the whole file anew. Checked in the dev server: Remove a password on a signed, locked PDF saved a copy whose old `/ByteRange` no longer points at the signature, so the signature is broken there; the panel showed no warning.
- **Now:** each of those tool panels looks at the picked PDFs for a signature (the same `/ByteRange` search as before, in 64 KiB slices, once per file) and, for each signed one, says "“name” has a digital signature. The copy won't keep it valid. The original file is unchanged." above the button, as the password note does. Merge names each signed file and drops the line when that file is taken out. Read text looks when "Save a searchable PDF" is pressed, with the bytes it reads for the copy anyway, and for a signed PDF asks first in a dialog with the existing warning and "A new PDF is made; the file you opened stays as it was." Cancel saves nothing. Pictures of pages say nothing (no PDF is written); Fill & sign and Mark up keep saying it in their own save dialogs.
- **Visible change:** yes, a line in the panel, and a question before a searchable copy of a signed PDF.
- **Checked in the dev server** (headless Chrome, desktop and phone width): every tool above with `fixtures/signed/signed.pdf`, Remove a password with `fixtures/signed/signed-locked.pdf` (password "wren"), Merge with one signed and one plain PDF, and Read text with a signed scan (Cancel, then Save).
- **Confirm on:** a phone (the line wraps under the file list in each tool), and a large signed PDF (the scan yields between slices; the panel stays usable while it runs). Right-to-left languages: the file name inside the quoted sentence.

### What a copy of a PDF keeps (December state review; `fix/pdf-tools-fidelity`)

- **Before:** Organize, Merge, Extract and Split built a new file with pdf-lib's `copyPages`, which moves pages only. The copy lost the form's field list (the fields still showed, but Fill & sign could not write them and still said "Saved as"), bookmarks, attached files, page labels, layers, language and title. Fill & sign skipped any field pdf-lib could not find without a word.
- **Now:** Organize changes the file itself (`organizePdf`, `src/lib/pdfKeep.ts`): pages reordered, turned and taken out in one flat page list; everything else stays. Fields, bookmarks, links, named destinations and an opening view that pointed at a page taken out go with it, and so do objects only those pages used. Merge, Extract and Split copy pages with their own copier, which points links and fields at the copied pages instead of pulling in pages left out. They rebuild the form's field list from the widgets on the pages taken; a field name another file already uses gets `_2` (then `_3`...), so two merged forms fill in apart. Bookmarks to the pages taken, attached files, page labels and layers come along; the first file gives the title, author, subject, keywords and language. Not carried by Merge, Extract and Split: tags for assistive technology, document-level scripts, the opening view. Fill & sign lists a field the form leaves out when its widget is on a page (copies made by older versions fill in again), accepts a list's export value and a radio button's on-state name, and refuses to save with "Some fields couldn't be filled in, so no copy was saved" if any value still cannot be written. Read-only fields were already never offered.
- **Visible change:** yes. Copies keep their fields, bookmarks and attachments, and a copy with pages taken out is smaller.
- **Confirm on:** Windows release and phone: organize, merge, extract and split a filled-in form, a PDF with bookmarks and one with an attached file, then open the copy in Paperwren and in another reader (Acrobat, a browser) and fill in the copy. A signed PDF still loses its signature in any copy, as before.

### Images to PDF takes HEIC, TIFF and SVG (December state review; `fix/pdf-tools-fidelity`)

- **Before:** any file the sniffer called a picture was added, then anything other than JPEG or PNG went through `createImageBitmap` with no type. HEIC (on Android and Windows), multi-page TIFF and SVG failed with "Couldn't save a copy".
- **Now:** each picture is read when it is added, the way the picture viewer reads it (`src/screens/tools/pagePictures.ts`): a TIFF gives a page for each of its pages, an SVG is drawn with its longer side at 2,000 px into a PNG, a HEIC the webview cannot draw goes to Android's decoder or to libheif in a worker. A picture none of these can read is refused when it is added, with "{name} isn't a picture". A read that fails later says "{name} couldn't be read".
- **Visible change:** yes.
- **Confirm on:** phone (HEIC from the camera through Android's decoder; a large TIFF scan), Windows release (HEIC through libheif). Checked in the dev server in headless Chrome only.

### Arabic-Indic digits in page fields (December state review; `fix/pdf-tools-fidelity`)

- **Before:** Extract, Pictures and Watermark page lists and the page numbers "Start at" field refused ٠-٩ and ۰-۹, so an Urdu or Arabic keyboard could not name a page.
- **Now:** they read as 0-9, and the Arabic comma separates pages like a comma, as the compress size field already did.
- **Visible change:** yes.
- **Confirm on:** phone with an Urdu or Arabic keyboard.

---

## Settings

### Saved data, theme and keys (4.4, 5.1, 5.5)

- **Settings writes:** see [stored values](#stored-values).
- **Clear and undo:** see [truthful clear results](#truthful-clear-results-46-x-04-x-07-26bb06c).
- **Ctrl+, opens Settings** (5.5): see [keyboard and shortcuts](#keyboard-and-shortcuts).
- **Settings loads lazily:** see [start-up](#settings-loads-on-demand-viewer-tools-load-on-demand-22-23-d5d6399-91a68ce).
- **Visible change:** a failed settings save now says so.
- **Confirm on:** all platforms.

---

## Keyboard and shortcuts

### Browser keys that leaked (5.5; `f1a16d3`)

- **Before:** nothing stopped the web view's own keys. Plan item 5.5 treated Ctrl+P, Ctrl+U, Ctrl+S and Ctrl+Shift+I outside a viewer as unverified; reload and devtools defaults were also open.
- **Now:** one handler at `window`, after the document-level app handlers, catches unhandled browser keys: it prevents accidental reload (every variant), the web view's print, save, view-source and find, and release-build devtools. Viewer and custom shortcuts still win; field editing and clipboard keys still work (except reload). Devtools keys stay available in development. No capability or Rust change: Wry's browser accelerator option is not exposed by Tauri 2.12.5's builder or config.
- **Visible change:** yes: those keys now do nothing in the desktop app.
- **Confirm on:** Windows release (F5, Ctrl+R, Ctrl+Shift+R, Ctrl+P, Ctrl+S, Ctrl+U, Ctrl+F outside a viewer, F12, Ctrl+Shift+I), Linux (WebKitGTK inspector), macOS (Cmd+R, Cmd+P). The guard was only simulated in the dev server.

### Ctrl+, (Cmd+,) opens Settings (5.5, U-30; `f1a16d3`)

- **Before:** no fixed shortcut for Settings.
- **Now:** Ctrl+, on Windows and Linux, Cmd+, on macOS, with keyboard ownership (it does nothing over a dialog). Existing custom bindings are kept. The shortcut is listed using the existing translated "Settings" label.
- **Visible change:** yes.
- **Confirm on:** Windows release, macOS (also the app menu), Linux; a non-US keyboard layout where the comma needs a modifier.

### Keys and the top layer (SM-07)

See [one keyboard-owner check](#one-keyboard-owner-check-41-sm-07-666dcfc).

### Arrow keys in groups and the tab strip (5.2, 5.4; `a94deca`, `bfcc93c`, `7b46bb6`)

- **Before:** radio groups and button toolbars had no arrow-key movement; all tabs and their close buttons were separate Tab stops.
- **Now:** `KeyboardGroups` (mounted from `main.tsx`) gives radio groups and button toolbars roving focus with arrows, Home and End, RTL aware, skipping disabled items; text-field keys are left alone; toolbar movement does not change a radio selection. Groups that mount later are set up when focus enters them (the global observer was dropped because it ran a query for every PDF page and list row). The tab strip has one tab stop, arrows with Home and End and automatic activation, Delete to close, middle click to close, and focus restoration after removal.
- **Visible change:** yes.
- **Confirm on:** each platform with a screen reader and a keyboard; Arabic and Urdu (mirrored arrows). Physical middle click on desktop.

---

## Accessibility and contrast

### Contrast (5.1; `6689f88`)

- **Before:** several text and control colours were under WCAG 1.4.3 (4.5:1) and 1.4.11 (3:1): danger, success and accent on tinted surfaces; control borders at 1.20 to 1.25:1; file-icon lettering as low as 1.93:1 in the dark themes; code colours in the plain themes inherited the wrong palette and comments were 2.83 to 4.04:1; some counts and the inactive pane header used `opacity`.
- **Now:** a `--line-control` token at 3:1 or more for control borders and scrollbar thumbs; `--on-format` for file-icon lettering; all five source-code palettes defined per theme; danger, success and accent darkened in Paper and Sand; format fills darkened minimally; `opacity` removed from counts, unavailable rows and the inactive pane header. Ratios are in `docs/tokens.md`.
- **Visible change:** yes: stronger borders, crisper counts, corrected syntax colours and icon lettering. Before and after screenshots (1280 by 800, not in git): `audit/px/shots/5.1/`.
- **Confirm on:** Windows release (the default plain-dark and plain-light themes), phone (OLED dark), a tinted theme on each platform.

### Keyboard focus, names and announcements (5.2; `a94deca`)

- **Before:** Notes lost focus rings; the tab strip ring was clipped; the welcome dots were small and had no focus containment; search fields spell-checked; OCR lines were not keyboard reachable; dialog bodies had no description; the Tools outcome was not announced.
- **Now:** Notes fields and tab buttons have visible rings (inset on tabs). The welcome is portalled beside `#root` with `useModalFocus` (making `#root` inert) and its dots have 24 px targets and roving focus. Search fields in Home, Notes and the viewer shell turn off spellcheck and autocomplete. OCR picture and text lines are named native buttons. Dialog bodies are described; the Tools outcome has a persistent polite live region. The toast region was already polite and is unchanged (error toasts are polite too; the API has no error severity).
- **Visible change:** yes: focus rings and larger invisible dot targets.
- **Confirm on:** NVDA and JAWS on Windows, VoiceOver on macOS, Orca on Linux, TalkBack on a phone: OCR line activation, announcements, the welcome focus trap.

### High-contrast (forced colours) themes (5.3; `5d8b87a`)

- **Before:** no `forced-colors` rule: the selected state was invisible in a Windows contrast theme.
- **Now:** one global block maps tokens to system colours; selected, pressed and current states get a `Highlight` fill and a keyboard ring; switch tracks and thumbs, segmented controls, the tab strip and the welcome dots have their own boundaries. All rules are inside `forced-colors: active`.
- **Visible change:** only in a contrast theme.
- **Confirm on:** a real Windows contrast theme (Aquatic, Desert, Dusk, Night sky), macOS Increase contrast, old Android WebViews. Checked only with emulated `forced-colors` in Chrome.

### Tab strip reachability (5.4, U-14, U-15; `bfcc93c`, `3856228`)

- **Before:** tabs shrank to 72 px and were then clipped; selecting an off-screen tab did not show it.
- **Now:** 220 px tabs shrink to 120 px, then the strip scrolls horizontally with a thin scroll bar; the whole active tab is revealed on selection, tab change and resize; the wheel follows reading direction; RTL drag spacing is corrected. `aria-controls` and viewer panel ids are not wired yet.
- **Visible change:** yes.
- **Confirm on:** Windows release (native window drag from the strip, many tabs, packaged font), macOS, Linux.

### Search results and loading text (6.5)

- **Before:** the find panel could show cards for an earlier query, and used one empty message before and after the search finished.
- **Now:** cards show only for the current query and options; stale refreshes are cancelled; "Loading" and the no-match guidance are distinct (one new translated guidance string).
- **Visible change:** yes.
- **Confirm on:** each platform with a large document.

### Contrast themes, field focus, chips and phone taps (December UI review; `ui/forced-colours-focus`)

- **Before:** in a contrast theme the label on every filled accent button was hidden: Chrome draws a Canvas plate behind text, and the label is HighlightText. This hit the primary `Button` (Go, Save, Open and so on in dialogs), "Open file" in the desktop bar, the Home floating "Open file", "New note" and the welcome "Next". A switch that was on filled its whole row with Highlight, because the selected-state rule matched `aria-checked`. Text fields (Home search, the page field, Find, the go-to-page and password fields, Rename) showed focus only by a 1px border turning accent, at 1.35 to 1.72:1 against the resting border. The format names on the empty Home were in their family colour, 3.86 to 4.61:1 in the light themes (sepia lowest). On a phone the viewer zoom buttons were 40 by 40, the page pill 88 by 38, the Settings section chips 32 tall and the Home filter chips 34 tall. Settings section chips had a `--line` border, under 3:1. A 3D model's phone bar had its zoom at the start, since the bar had nothing else in it. A tablet Home put six tool shortcuts in four columns (four and two).
- **Now:** those five buttons keep their own Highlight fill and HighlightText label in a contrast theme (`forced-color-adjust: none`, the colours were already system colours). The selected-state rule in `global.css` skips `role="switch"`, so the row stays plain and the track shows the state (Highlight track, HighlightText knob). The keyboard ring on a focused switch stays Highlight. A focused text field gets a 2px accent ring: the accent border plus a 1px accent shadow. The format names are `--text-2` with a small dot in the family colour, as on the filter chips: 7.56:1 or more in all five themes. On a phone the zoom buttons are 44 by 44 and the zoom capsule and page pill 44 tall. The Settings and Home chips keep their look but take a 44px tap through an invisible area above and below; their rows got 1 to 2px more padding so the area is not clipped. Settings section chips use `--line-control`. A bar with only the zoom keeps it at the end. From 600px wide, Home shows the shortcuts in three columns.
- **Visible change:** yes: in a contrast theme, the field focus ring, the empty-Home format names, the phone viewer bar (4px taller controls) and the tablet Home.
- **Confirm on:** a real Windows contrast theme (Aquatic, Night sky): every filled button, a switch on and off, with and without keyboard focus. A phone: tap the edges of the zoom buttons, page pill and both chip rows; a phone held sideways (rail). A tablet Home. Checked only in the dev server, in headless Chrome with emulated `forced-colors`.

---

## Motion

Spec: [MOTION.md](MOTION.md). Tokens: [docs/tokens.md](docs/tokens.md).

### Tokens (6.1; `77e34a0`, `d4be09c`)

- **Before:** raw durations and easings in about 25 places; two identical easing tokens.
- **Now:** `--t-instant`, `--t-progress` and `--ease-exit` added, duplicate removed, values moved to tokens (some rounded: 160 to 180, 260 to 240, 90 to 80 ms).
- **Visible change:** barely.
- **Confirm on:** none needed beyond a look.

### Reduced motion in scripted scrolling (6.2, X-16; `659c185`)

- **Before:** six calls scrolled smoothly regardless of the preference (paged turns, tap to turn, OCR sync, theme carousel).
- **Now:** all use `scrollBehavior()`: `auto` under reduced motion, `smooth` otherwise.
- **Visible change:** only with reduced motion on.
- **Confirm on:** Windows ("Show animations" off), macOS (Reduce motion), phone (Remove animations): real page turns and OCR sync.

### Exits for menu, dialog and toast (6.3; `c828a72`, `881e53a`)

- **Before:** sheets, dialogs and menus vanished at once; toasts were removed at once; a short sheet drag snapped back.
- **Now:** menu, dialog and toast leave with a 120 ms fade of an inert copy (`useExitPresence`); focus and input are released at once. Reduced motion, a hidden page and dialogs holding a canvas skip the copy. A short sheet drag returns with a transform transition. Copies carry no `data-testid`. **The sheet exit was not shipped** (it failed the 6x budget).
- **Visible change:** yes.
- **Confirm on:** phone (Android Back during an exit, focus return in a real WebView), Windows release (focus returns to the opener, no double-click needed).

### Layout animation moved to transform and opacity (6.4; `bc0ae01`)

- **Before:** the OCR sweep and beam, the divider grip, the scrubber knob and the welcome dots animated size or position; the mark jump pulsed a `filter`; placeholder lines animated background.
- **Now:** these use `scaleY`, `translateY`, `scaleX` and opacity; a separate SVG outline pulses for a mark jump (the mark itself is unchanged); the beam's shadow and the found-line background tween are gone. The phone docked reading bars still animate margins (deferred).
- **Visible change:** yes, slightly.
- **Confirm on:** phone (the reading bars, OCR sweep), Windows release (OCR, divider, mark jump from a bookmark).

### Pending and validation feedback, loader delay, press states (6.5; `2f2aeed`)

- **Before:** the folder spinner mounted at once; no ongoing feedback for slow jobs; press and hover gaps on shared controls.
- **Now:** the folder spinner shows after 200 ms in reserved space (`useDelayed`); slow jobs show a delayed status; press feedback on shared controls, Home, Notes, Settings, onboarding, tools and the scanner; hover rules there are gated by hover capability.
- **Visible change:** yes.
- **Confirm on:** a phone (touch hover), Windows release.

---

## Build and packaging

### Microsoft Store edition

- **Before:** Windows had one edition, the GitHub installer, which offers to check GitHub for updates.
- **Now:** a second edition is packed as an MSIX for the Microsoft Store, with its own app id and its own data. It has no updater: Settings has no Updates tab, nothing asks about updates, and Privacy says the app never connects to the internet. The GitHub edition is unchanged. See `docs/microsoft-store.md`.
- **Visible change:** only in the Store edition.
- **Confirm on:** Windows 10 and 11 from the Store. Double-click a document with the app closed and with it running, sign and save a copy, print, read aloud, and check that recent files come back. Install both editions side by side and confirm that each opens its own window. CI covers opening, saving and a second start.

### Build check for a PDF look-alike (0.1; `3cda332`)

- **Before:** nothing checked. Tauri 2.12 serves a script that has `%PDF` in its first 1,024 bytes as a PDF, so the app stays blank. Our code held the literal.
- **Now:** `scripts/check-dist.mjs` runs as `postbuild` (so in CI, validation and the Tauri release `beforeBuildCommand`) and fails the build if any script, style or page has the marker in its first 1,024 bytes. The source builds the header from character codes.
- **Visible change:** no.
- **Confirm on:** CI (all three workflows). The planned macOS header-size check (16 KiB) was not added: Rust rewrites the HTML after Vite, so the CSP size cannot be known at that point.

### Pruned Tauri commands and narrower permissions (D; `76c3e1a`)

- **Before:** `core:default`, `fs:default` and `updater:default` granted 117 commands on desktop and 100 on mobile.
- **Now:** `build.removeUnusedCommands` is on and the capabilities list 28 and 4 exact permissions. `mobile.json` also allows `$APPDATA/files/imports/**` and `$APPDATA/files/imports/*` so Android managed copies remain readable. Window restore now happens in Rust, so the frontend no longer holds maximize, set-size or set-position. Two custom app commands (`read_file_range`, `file_size`) were added for streamed PDF reading. Full mapping: `docs/unused-commands.md`.
- **Visible change:** no intended change; a missed permission fails only in a packaged app.
- **Confirm on:** a CI build on every platform, using the click-through checklist in `docs/unused-commands.md` (window buttons, drag and double-click, full screen and slideshow, pickers, drop, recents after restart, second launch hand-over, macOS menu, updater, Android picker and share).

---

## Issue fixes, storage, streaming and hardening (2026-11-20)

### Storage usage and Android picker copies (#95 follow-up)

- **Before:** every file chosen via Android's picker was copied into `files/imports/`, `importsPrune` ran only once at start-up, abandoned temp files waited 24 hours, `store::set(null)` left 4-byte `"null"` files behind, and thumbnails of entries evicted by the recents limit stayed on disk. `mobile.json` also omitted `$APPDATA/files/imports/**`.
- **Now:** when Android's picker grants a persistable URI (`keepDocument` returns true), the file opens directly as a `uri` without copying; stray non-recent grants are tracked in `picked_grants_v1` and released so Android's persistable grant quota is not exhausted. `importsPrune` also runs 5 s after opens/closes during long phone sessions, keeping open documents protected; `STALE_TEMP` is 1 hour and empty hash folders older than 10 minutes are removed. `store::set(null)` deletes the file and `recents.tsx` forgets thumbnails for evicted entries.
- **Visible change:** Android app storage stays bounded; picked files open immediately and rename in place; cloud-picked files need their provider available when reopened.
- **Confirm on:** Android CI APK (pick file, restart, reopen, check `files/imports` stays empty; open many files from WhatsApp and check cap; test saved folders) and Windows release.

### Large PDF streaming, CamScanner stability, orientation reset and ephemeral `ACTION_VIEW` (#94, #97, #98)

- **Before:** PDFs were read whole over IPC and then cloned back via `pdf.getData()` after page 1 for signature scanning, crashing on 350 MB PDFs (#97) and large picture PDFs (#94). Phone canvases capped at 16 MP with uncapped images. Rotating landscape to portrait could clamp scroll and reset to page 1. External `ACTION_VIEW` launches stayed in Android Recents and threw `Illegal invocation` on a detached `leaveToCaller` bridge call.
- **Now:** PDFs above 2 MiB on Android (8 MiB on desktop) stream via byte-range commands (`read_file_range`/`file_size` in Rust, `readRange`/`fileSize` in `MainActivity.kt`) using `PDFDataRangeTransport`, and files over 16 MiB defer the signature scan until an editor or Save with marks opens. Phone canvas cap is 4 MP (`2^22`) with a 16 MP viewer image cap (`4096×4096`). Resize preserves the pre-rotation page across orientation flips. External `ACTION_VIEW`/`ACTION_SEND` launches exclude the task from Android Recents (restored on launcher `ACTION_MAIN`), open files over 250 MiB by URI without copying, wait for incoming files before `reopenLast`, and invoke `window.__paperwrenAndroidExtras.leaveToCaller` with its receiver bound.
- **Visible change:** large PDFs open immediately without crashing; rotation keeps the page; external Android opens leave cleanly on Back and stay out of Recents. Pictures over 16.7 MP are omitted in the phone viewer rather than crashing the renderer.
- **Confirm on:** Windows release (350 MB PDF, marks key preserved, tools on >16 MB PDF) and Android CI APK (350 MB PDF from WhatsApp, CamScanner PDF, rotate on page N, Back to calling app, Recents overview).

### Settings side menu, duplicate Android scrollbars, scrubber touch and highlights toggle (#93, #94, #99, #100)

- **Before:** clicking a lower Settings section walked the highlight through every intermediate heading and landed on About; Android PDFs showed both native and custom scrollbars; grazing the scrubber edge hijacked scrolling; highlights on PDF pages could not be hidden while keeping notes open.
- **Now:** Settings pins the clicked section during smooth scroll and at the foot of the page until manual scroll input. Touch PDF containers hide native scrollbars under `(hover: none) and (pointer: coarse)` and `html.touch`. `Scrubber` uses a narrower 22 px inline-end target, ignores momentum and multi-touch, and requires a deliberate 80 ms hold or 4 px vertical drag. `MarksPanel` adds a translated Hide/Show highlights toggle (`data-marks-hidden`) that hides page overlays while keeping notes interactive and blocking invisible mark taps.
- **Visible change:** yes, on all four flows.
- **Confirm on:** Windows release (Settings side menu and chip row with/without reduced motion, Highlights toggle in side panel) and Android CI APK (single scrollbar, edge scrolling, Highlights toggle sheet).

### Security, privacy, memory and reliability hardening

- **Before:** incoming Android `file://` and own-`FileProvider` intents were not rejected; `list_folder` and `rename_file` lacked mobile guards; `open::validated` did not canonicalize before checking extensions or reject Windows UNC paths; `save::rename` allowed renaming into script extensions or over dangling symlinks; `docx-preview` and SheetJS lacked a strict ZIP-bomb total-size check; `PasswordDialog` retained typed passwords in state and unlocked docs could persist bookmarks; several viewers/tools lacked `ownsKeys()`, in-flight guards, abort checks, or canvas cleanup (`FillPage`, `PageThumb`, `ReadText`, `ImagesTool`); inline SVG textures (31 KiB) and `* { scrollbar-color }` sat in `global.css`.
- **Now:** Android refuses non-`content://` and own-authority incoming intents, narrows camera `FileProvider` to `Pictures/`, restricts release `isAppOrigin` to `tauri.localhost`, escapes `\u2028`/`\u2029` in `evaluateJavascript`, and bounds `decodePicture`/`saveChunk`/`ACTION_SEND_MULTIPLE`. Rust gates `list_folder`/`rename_file` to desktop, rejects Windows UNC/device paths, canonicalizes before extension checks, blocks app-private dirs and script renames, uses `symlink_metadata`, caps store/save payloads, skips `sync_all` on `thumb_*`, and adds `frame-src 'none'; media-src 'none'` to CSP. Frontend adds strict `validateZip` before `docx-preview`/SheetJS, sanitizes DOCX styles/hrefs and workbook links, tightens `LinkGuard`/DOMPurify/ODF, clears `PasswordDialog` state, disables persistent bookmarks on password-protected docs, enforces `ownsKeys()` and inactive `FindBar` gating, releases offscreen tool canvases and `ImageBitmap`s, moves textures to `public/textures/*.svg`, removes `* { scrollbar-color }`, and fixes Android transform-only entrances and `forced-colors` rules.
- **Visible change:** Windows `\\server\share` UNC paths and Android `file://` intents are now refused (mapped drives and `content://` still work); password-protected documents no longer save bookmarks; hidden-tab keys and double-clicks no longer misfire.
- **Confirm on:** CI (`validate.yml` + `ci.yml` across Linux, Windows, macOS, Android, Playwright) and packaged desktop/Android builds.

---

## Performance, efficiency and modernization pass (2026-11-22)

### Async WebCrypto document marks key (OPT-01)

- **Before:** opening a PDF (or picking one in Mark up / Read text) computed its marks store key by running a pure-JS `sha512()` synchronously on the main thread over up to 2 MiB (`contentKey(sample)`), taking ~667 ms of JS self-time at 6x CPU throttle and causing a >50 ms long task even at 1x.
- **Now:** `contentKeyAsync(sample)` hashes the exact same sample off the main thread with `crypto.subtle.digest("SHA-512", ...)` and falls back to synchronous `contentKey(sample)` where WebCrypto is unavailable (e.g. non-secure origins). Existing marks keys are byte-for-byte identical.
- **Visible change:** no.
- **Confirm on:** Windows release (open PDFs with existing marks and verify marks load identically, including large streamed PDFs) and Android CI APK.

### Overlay open without forced layout or style recalc (OPT-02)

- **Before:** opening any menu or dialog triggered a full-document `UpdateLayoutTree` (~327 ms at 6x) because `useModalFocus` set `#root[inert]` synchronously in `useLayoutEffect` immediately before `useExitPresence` called `getComputedStyle(el).getPropertyValue("--t-fast")`, and `MenuPanel` called `setAt()` in `useLayoutEffect` forcing a second synchronous React render and layout (~220 ms combined at 6x).
- **Now:** `useExitPresence` reads and caches `--t-fast` from `:root` lazily during unmount cleanup rather than on mount; `MenuPanel` sets `el.style.left`/`top` directly before `useModalFocus` with no second React render; `useModalFocus` keeps focus, `ownsKeys`, `Tab` trap, and `Escape` synchronous in `useLayoutEffect`, sets `#root[inert]` in `useEffect` right after first paint, and still removes `inert` synchronously before restoring focus to the opener.
- **Visible change:** no; menus and dialogs open at the exact same position and with the exact same focus/keyboard/inert behavior.
- **Confirm on:** Windows release (open/close File menu, nested Dialog over editor, keyboard Tab/Esc, focus return to opener) and Playwright E2E (`tools.spec.ts` `inert` assertions).

### Theme switch without forced style recalculation (OPT-03)

- **Before:** changing the theme called `paintWindowBackground()`, which invoked `getComputedStyle(document.documentElement).getPropertyValue("--canvas")` right after updating `dataset.theme`, forcing a full-document `UpdateLayoutTree` (~563 ms across 2,194 elements at 6x) before React finished updating, and also sent `set_background_color` immediately on startup even though Rust `placement.rs` already painted the initial window.
- **Now:** `paintWindowBackground(theme)` maps the five resolved themes directly to their `--canvas` RGB triples (falling back to `getComputedStyle` only for unknown themes), deduplicates identical colours, caches the `@tauri-apps/api/window` module import, skips writing `dataset.theme` when it already matches the initial hint, and defers only the first startup canvas sync by 250 ms.
- **Visible change:** no.
- **Confirm on:** Windows release (switch through all five themes in Settings and resize the window after each switch; verify first frame on cold start).

### Home recents scroll compositing and row memoization (OPT-04)

- **Before:** scrolling Home's `.scroll` container over `.page`'s `--page-bg` paper texture forced main-thread repaints every wheel tick (1,335 ms Paint + 430 ms Layerize + 305 ms Commit over 2 s at 6x, 47 frames >33 ms); each PDF recent row created its own `IntersectionObserver`; filtering, sorting, row JSX, and `relativeTime` date formatting ran on every Home render (including opening menus).
- **Now:** `.scroll` has its own compositor layer (`will-change: scroll-position`, `transform: translateZ(0)`, `contain: layout style paint`) and `.row` uses `contain: layout style`; `RowPicture` shares one `IntersectionObserver` across all rows; `visible`/`pinned`/`recent` and `RecentRow` are memoized (keyed with language and minute-bucketed `now`), and `relativeTime` caches today/yesterday day strings per minute.
- **Visible change:** no; Home's paper texture and rows look identical, and scrolling stays smooth.
- **Confirm on:** Windows release (scroll long recents list across Paper, Sand, Ink, Plain Light, Plain Dark; verify PDF thumbnails still lazy-load; switch language and open sort/file menus) and Android CI APK.

### Minimized and unfocused idle wakeups stopped (OPT-05)

- **Before:** on Windows, minimizing the window kept WebView2 visible (`document.visibilityState === "visible"` and `document.hasFocus() === true`), and losing native focus could also leave `FileChanged` polling `plugin:fs|stat` every 2 s (30 polls/min, ~2,550 `io_other_ops/min`, 3.02% unfocused / 1.21% minimized idle CPU across 4 processes). `FileChanged` also armed intervals on non-`path` files, and `backend.ts` re-awaited dynamic `import()` on every IPC call.
- **Now:** on Windows, `src-tauri/src/lib.rs` hides only the child `tauri::Webview` (`SetIsVisible(false)`) when minimized (`Resized(0,0)` + `is_minimized()`) and restores it (`show()`) on restore or focus, transitioning Chromium's `visibilityState` to `"hidden"` without affecting the taskbar icon. `FileChanged` skips non-`path` files in Tauri, subscribes to native `onFocusChanged` (stopping the 2 s timer whenever unfocused and checking once immediately on focus return), and `backend.ts` caches resolved Tauri module imports.
- **Visible change:** no; when the window returns to focus after another app edits an open file, the changed-file banner appears immediately as before.
- **Confirm on:** Windows release (minimize and restore from taskbar and Explorer open-with; edit an open file while Paperwren is unfocused/minimized then refocus; verify idle CPU and `stat` polls drop to 0 while unfocused/minimized) and macOS/Linux/Android CI builds.

### On-demand PDF signature scan, lazy CropPages, and thumbnail side panel (OPT-06)

- **Before:** opening any PDF <=16 MiB eagerly copied the whole document back via `pdf.getData()` and ran up to 256 `setTimeout(0)` slices (allocating a `TextEncoder` per slice) even on ordinary PDFs with no signature spots; `CropPages` was statically bundled inside `PdfView`; `PdfThumbs` ran `scrollIntoView` twice synchronously on mount (77.8 ms forced layout at 6x even on page 1) and never cancelled offscreen `RenderTask`s; PDF recent thumbnails used byte-by-byte string concatenation; `loadEngine()` repeated dynamic imports on every call.
- **Now:** the page offer checks annotations and text for a signature spot first and runs `signatureScan` only if a signature spot is present (for <=16 MiB) or an editing/saving tool opens; `BYTE_RANGE` bytes are encoded once at module load; `CropPages` loads lazily on demand; `PdfThumbs` skips initial `scrollIntoView` on page 1, defers follow/non-page-1 scrolls to `requestAnimationFrame`, avoids spreading the `wanted` `Set`, and cancels in-flight renders when thumbnails scroll out of view; thumbnail base64 encodes in 32 KiB chunks; `loadEngine()` caches its promise.
- **Visible change:** no; unsigned forms still show the Sign offer, signed PDFs still suppress the Sign offer and warn before rewriting, and thumbnail navigation behaves identically.
- **Confirm on:** Windows release (open ordinary PDF, unsigned form, signed PDF, open Crop pages, open side panel on page 1 and page 50 and scroll thumbs fast) and Playwright E2E (`tools.spec.ts` sign offer and crop tests).

### Closed overlay gating, batched Settings load, and lazy metadata (OPT-07)

- **Before:** closed `Sheet` and `Dialog` trees in `FileMenu`, `Shell`, `ZoomControl`, `Settings`, `Home`, and `PdfView` built their JSX children on every render (including `canWebShare()` allocating a probe `File` per render); `Settings` fired 4 sequential async `setState`s on mount (and lacked layout/scroll containment); `SlidesView` re-rendered all slide thumbnails on step; Office metadata and image EXIF parsed eagerly on open; `recents.tsx` scheduled 3 URI-heal timers even with no `uri` entries; `Marking` scheduled a scroll rAF even with no active text selection; `formatNumber` called `JSON.stringify({})` on every default call.
- **Now:** closed `Sheet`/`Dialog` children are gated behind their open flag; `canWebShare()` is cached once; `Settings` batches its 4 mount reads via `Promise.all` into one render and isolates layout/scroll with CSS containment and compositor promotion; `SlideCanvas` is wrapped in `React.memo`; `useOfficeDetails` and `ImageView` compute metadata/EXIF lazily (and cached) only when Details opens; `recents.tsx` schedules heal retries only when unverified/opaque `uri` entries exist; `Marking` skips scroll/resize rAFs while there is no selection; `formatNumber` fast-paths calls without options.
- **Visible change:** no.
- **Confirm on:** Windows release (open Settings, File menu, Details on Office and JPEG/EXIF files, scroll PDF with and without text selected, step slides in PPTX) and Android CI APK.

### Workbook scroll containment and allocation removal (OPT-08)

- **Before:** scrolling a workbook allocated `` `${r},${c}` `` strings for every cell in `mergeIndex` (even when a sheet had no merges), allocated a `drawn` Set per pane, concatenated a full font+text cache key string per visible cell in `textWidth` and re-assigned `ctx.font` on every miss, ran `hasRtl(value)` twice per cell, and rendered grid cells without CSS containment (6x `xlsx-scroll`: 447 ms Paint, 362 ms Style, 264 ms Layout, 21 frames >33 ms).
- **Now:** `mergeIndex` uses numeric `key(r, c)` with a zero-cost fast path when a sheet has no merges (and skips the `drawn` Set); `hasRtl` runs once per cell; `textWidth` uses a two-level font-to-text cache that avoids font-key string concatenation on repeated fonts and skips redundant `ctx.font` assignments; `.cell` uses `contain: strict` and `.colHead`/`.rowHead` use `contain: layout style paint`.
- **Visible change:** no.
- **Confirm on:** Windows release (scroll large XLSX with merged cells, spilled text, frozen panes, notes, and RTL cells) and Android CI APK.

### Streamed PDF IPC chunks, zero-alloc extension checks, and trailing resize sync (OPT-09)

- **Before:** opening a large streamed PDF on desktop requested 64 KiB `read_file_range` chunks while concurrently reading 2 MiB for `readSample()` over `http://ipc.localhost` (48 IPC calls, 2,909 ms total on a 12.6 MB PDF); `open.rs` allocated lowercase `String`s twice per extension check; `WindowControls` and `fullscreen.ts` used `atEdges(150)` which fired both leading and trailing `is_maximized`/`is_fullscreen` IPC calls across resize bursts (38 calls, 1,588 ms across 5 resize cycles).
- **Now:** desktop `RANGE_CHUNK` is 256 KiB (mobile remains 64 KiB); streamed `readSample()` starts after page 1 draws so page 1 has full IPC bandwidth; `open.rs` checks extensions with zero-allocation `eq_ignore_ascii_case`; `WindowControls` and `fullscreen.ts` use trailing-only `afterQuiet(200)` on resize events while clicking the Maximise/Restore button still syncs immediately.
- **Visible change:** no; during an active edge drag the maximise icon updates once the drag settles (200 ms), and clicking Maximise/Restore updates immediately.
- **Confirm on:** Windows release (open >8 MB streamed PDF and verify page 1 speed and saved marks; resize window repeatedly, drag-snap, double-click title bar, and click Maximise/Restore) and macOS/Linux/Android CI builds.

### Compatible Tauri, JS, and Rust dependency updates (OPT-11)

- **Before:** Tauri JS/Rust plugins sat at 2.12.0/2.12.5 (`plugin-fs` 2.5.2, `plugin-dialog` 2.7.3, `plugin-updater` 2.13.3) with minor/patch drift across `marked`, `highlight.js`, `dompurify`, `katex`, `docx-preview`, and Rust lockfile crates.
- **Now:** updated compatible minor/patch packages to `tauri` 2.12.7, `tao` 0.37.3, `wry` 0.57.3, `plugin-fs` 2.7.1, `plugin-dialog` 2.8.4, `plugin-updater` 2.14.1, `@tauri-apps/api` 2.12.5, `@tauri-apps/cli` 2.12.6, `marked` 18.2.1, `highlight.js` 11.12.0, `dompurify` 3.4.18, `katex` 0.19.1, `docx-preview` 0.4.1, and compatible Cargo.lock crates (dropping duplicate `windows-sys` 0.59/0.60).
- **Visible change:** no.
- **Confirm on:** CI (`validate.yml` across Windows, macOS, Linux, Android, Playwright) and packaged release builds.

### Windows frameless iconic minimize guard (`de20917`)

- **Before:** Windows undecorated (`decorations: false`) windows report an iconic strip size (`159 × 27`) on `WM_SIZE` when minimized rather than `(0, 0)`, so OPT-05's original `(0, 0)` guard did not trigger `tauri::Webview::hide()` on Windows release builds.
- **Now:** `src-tauri/src/lib.rs` matches `size.width <= 300 && size.height <= 100 && wv.is_minimized().unwrap_or(false)` (below the `360 × 480` minimum window size) to hide the child webview, and guards `show()` on `!wv.is_minimized()`.
- **Visible change:** no; taskbar icon stays intact and restoring brings the webview back immediately.
- **Confirm on:** Windows release (verified: minimized PDF `plugin:fs|stat` polls dropped from 30/min to 0/min, `ctx/s` from 47.6 to 12.3, `main` CPU to 0%).

### TypeScript 7, Vite 8, and Vitest 5 toolchain upgrade (OPT-12, OPT-13; `d8ac2ea`, `f3b16e9`)

- **Before:** frontend used TypeScript 5.9.3 (`tsc --noEmit` 20.62 s), Vite 5.4.21 + `@vitejs/plugin-react` 4.7.0 (`vite build` 25.08 s, dev start 5.38 s), and Vitest 2.1.9 with 8 `npm audit` vulnerabilities (2 critical, 3 high, 3 moderate).
- **Now:** upgraded to TypeScript 7.0.2 (removed deprecated `baseUrl`), Vite 8.3.8 (Rolldown + Oxc minifier, preserving explicit `build.target: "chrome89"`), `@vitejs/plugin-react` 6.3.0, and Vitest 5.1.1 (0 `npm audit` vulnerabilities; 199 -> 148 packages).
- **Visible change:** no.
- **Confirm on:** CI (`validate.yml` run `44960868394`: all unit tests, Rust tests, Playwright E2E, Windows/macOS/Linux/Android builds green) and Android old-WebView smoke test.

### Offscreen tab/Home `content-visibility: hidden` and Settings mount layout guard (`247b997`)

- **Before:** hidden desktop viewer tabs (`.shell[data-away]`) and covered `Home` (`.page`) stayed in Blink's active style and layout tree, causing theme switches (`2,194` elements), modal `#root[inert]` menus (`1,202` elements), and multi-tab resizes to restyle and lay out hidden screens. `Settings`'s `SectionList` also read `row.scrollWidth` and triggered `onScroll()` on initial mount, forcing a 301 ms synchronous layout before first paint at 6x.
- **Now:** `.shell[data-away]` sets `content-visibility: hidden;` (preserving its fixed box, scroll position, bitmaps, and `ResizeObserver` refit on show). `Home` receives `away={deep}` and applies `data-away` (`visibility: hidden; pointer-events: none; content-visibility: hidden;`) 250 ms after being covered (past the 180 ms screen slide-in) and clears it synchronously on render when returning to Home. `SectionList` skips `onScroll()` on mount and skips scrolling the chip row until `current` actually changes.
- **Visible change:** no.
- **Confirm on:** Windows release (verified: 6x `file-menu` 591 -> 189 ms, `switch-theme` 657 -> 244 ms, `switch-tab` 317 -> 100 ms, `open-settings` 368 -> 269 ms; Playwright E2E hidden-tab scroll/redraw/resize and Home visibility tests passed on CI), macOS WKWebView, Linux WebKitGTK, and Android WebView.

### Opening a file from several places

- **Before** Android could show one local document several times in Recent. The web preview stored every supported file in a folder as soon as it listed the folder.
- **Now** Android checks local document IDs or matching file descriptors and keeps one picker entry with the pin and reading position. The web preview keeps a file for reopening only when it enters Recent. It removes unused copies after Undo expires and reports the stored size in Settings.
- **Confirm on** Android with the system picker, a saved folder and two distinct files with the same name and size. Remove the folder and reopen the picked file. In a browser, check storage after browsing, reopening, deleting copies and turning Recent off.

### Zero-copy Android opening (`#103`)

- **Before:** external `ACTION_VIEW`/`ACTION_SEND` files <= 250 MB were always copied into `filesDir/imports/<hash>/<name>` before opening, `requestForPicked` fell back to `importPicked` when persistable grants failed, and `imports.rs` kept unreferenced fresh copies under 10 minutes outside the 250 MB cap.
- **Now:** `MainActivity.kt` always delivers external files in place via `content://` (reporting `persisted`) with `importPicked` retired as a non-copying stub; `requestForPicked` keeps Android documents in place without copying; `ViewerScreen` and `PdfView` skip recents, position persistence, and thumbnails for session-only (`ephemeral`) grants; and `imports.rs` bounds unreferenced fresh copies (>30 s) inside `max_bytes`.
- **Visible change:** yes — opening files from other Android apps or pickers no longer fills private app storage, and un-reopenable session-only opens stay out of Recent files.
- **Confirm on:** Android phone (open PDFs and docs from WhatsApp, Gmail, Samsung My Files, and Files by Google with Recent files both on and off; confirm app data size stays flat after opening large files).

### PDF page preservation across orientation changes and page view switches (`#103`)

- **Before:** rotating from landscape to portrait could update `steadyWidth` before `currentScaleValue` finished resetting scroll or across delayed inset resizes, overwriting `steady` with page 1 and snapping back to page 1; switching between horizontal and vertical page views could also drift on layout transitions.
- **Now:** `PdfView.tsx` locks a single `resizeAnchor` across multi-step resize bursts (`resizing` guard), blocks `steady` and position-save updates until the resize settles (250 ms or user input), tracks both width and height changes, restores the page unconditionally (`restoreSpot`), and guards `flow` changes with a post-frame page check.
- **Visible change:** yes — rotating between landscape and portrait or switching Page view keeps the active page.
- **Confirm on:** Vite dev server in headless Chromium and Android phone (rotate landscape <-> portrait with bars and insets at page 5+, and toggle horizontal/vertical/one-page views).

### Large image PDF downscaling and faster mobile streaming (`#104`)

- **Before:** mobile viewer options set `maxImageSize: 4096 * 4096` (16 MP), causing pdf.js to silently discard larger images (leaving blank pages with only annotations/signatures visible); `FillSign` had no mobile canvas pixel cap; and mobile `RANGE_CHUNK` was 64 KiB.
- **Now:** `documentOptions` sets `maxImageSize: -1` and `canvasMaxAreaInBytes: 64 * 1024 * 1024` on phones so pdf.js's worker downscales oversized images via `ImageResizer` instead of deleting them; `FillPage` caps backing canvases to 4 MP / 4096 px on mobile; and `RANGE_CHUNK` is 256 KiB.
- **Visible change:** yes — large camera-photo or JPG-to-PDF documents render their image layer in both viewer and Fill & sign on phones.
- **Confirm on:** Vite dev server in headless Chromium and Android 14 phone (open 1–25 MB JPG-to-PDF files in viewer and Fill & sign).

---

## Comprehensive audit remediation (`audit/full-remediation`, 2026-12-02)

### Rust backend security, capabilities, and range I/O (`WS1`)

- **Before:** `save::write_copy` could fall back to truncating `std::fs::write` over an existing file when atomic staging failed; `rename` did not block Unicode Bidi controls, trailing-space/dot reserved names, or swaps into web/macro extensions; `open::checked` checked `on_this_computer` only before `canonicalize()`; `save_as` did not check `not_private` or offload writes to `blocking(...)`; `read_file_range` re-opened and seeked the file on every chunk; `folder::list` did not skip private subdirs or bound wide directory queues; `imports::remove` did not verify intermediate symlinks; Windows `store::set` did not retry transient antivirus/indexer locks; `desktop.json` lacked explicit `fs:scope` denies for `$APPDATA/store/**`; no native WebView `on_navigation` allowlist existed.
- **Now:** `write_copy` never truncates an existing destination on staging failure; `rename` blocks Bidi controls, trimmed reserved names, and active/web/macro extension swaps and uses atomic `hard_link` + `remove_file` on Unix; `open::checked` and `list_folder` re-check `on_this_computer` post-canonicalize and pass canonicalized shell paths; `navigation-guard` enforces an origin allowlist; `save_as` validates `not_private` and runs off the main thread; `read_file_range` uses an 8-entry LRU `RangeCache` with positional reads (`seek_read`/`read_at`) and metadata/mutation invalidation; `folder::list` skips private subdirs and bounds queues; `imports::remove` checks every path component via `symlink_metadata`; `store::set` retries transient Windows locks; `desktop.json` denies `$APPDATA/store` and `$APPDATA/store/**`.
- **Visible change:** no for normal flows; unsafe renames and writes into private app storage are refused, and streamed PDF range reads avoid per-chunk open/close overhead.
- **Confirm on:** Windows release (CI build), Linux/macOS CI Rust unit tests and clippy.

### Android shell security, ANR fixes, lifecycle, and bridge parity (`WS2`)

- **Before:** `incomingAllowed` could be bypassed via `@` authority prefixing, and bridge `content://` sinks did not all re-check it; `renameDocument` lacked full desktop rename hardening; `filePrintAdapter.onWrite` and `folderPicker` ran blocking I/O on the main thread; `fromApp()` used a 500 ms `CountDownLatch` per bridge call; `scanExecutor` was single-threaded; `saveChunk` failures could leak temp files; pending picker/save tokens were lost on Activity recreation or hung when displaced; `savePicker` did not guard open URIs or report real `keepAccess` persistence; 8 MIME types were missing from `withExtension`; unknown provider sizes reported `0L` instead of `-1L`; whole-file reads had no byte cap for unknown-size providers.
- **Now:** `incomingAllowed` rejects `@` authorities and is enforced on every `content://` sink; `renameDocument` mirrors `save.rs` rules; `onWrite` and `folderPicker` run on a bounded `ioExecutor` with cancellation and `try/finally` cleanup; `fromApp()` caches verified app URL with coalesced async refresh; `abortSave`/`saveAbort` cleans partial temp files; picker/save state persists across `onSaveInstanceState`; displaced tokens settle cleanly; `saveFinish` refuses open URIs and returns truthful `persisted`; `withExtension` covers all `MIME_TYPES` (verified by `install-android.mjs check`); unknown size returns `-1L` and whole-file reads cap at 250 MiB; `pdfRange.ts` uses typed bridge declarations and releases descriptors via `closeRange`.
- **Visible change:** smoother Android printing/saves/scans, truthful persistence for saved copies, and no lost picker state on Activity recreation.
- **Confirm on:** Android CI APK on a real phone (print cancel, save copy, rename, open-with, large unknown-size provider, folder scan).

### Untrusted document parsers, DOCX sanitization, and worker hardening (`WS3`)

- **Before:** `docx-preview` left `renderAltChunks` enabled and CSS sanitization did not strip CSS comments first or block CSS Nesting escapes, `@font-face`/`@property`/`@layer`/`@scope`/`@import`, or `position: fixed/sticky`; `sniff.ts`, `vcard.ts`, `sheetStyles.ts`, and `markdownMath.ts` had quadratic or ReDoS scanning paths; `safeZip` lacked compression-ratio and post-inflate checks; TIFF/legacy Office/ODF/PPTX/EPUB/GLB/XML/EXIF lacked strict structural caps or off-thread worker decoding; `TextView` parsed >1M Markdown before slicing and parsed JSON twice; `LinkGuard` missed namespaced `xlink:href`.
- **Now:** `DocxView`/`docxRender` disable `renderAltChunks`, strip dangerous DOM/attributes and unsafe CSS constructs, and isolate `.docx-wrapper` layout; linear scanners replace regex/quadratic loops in `sniff`, `vcard`, `sheetStyles`, and `markdownMath`; `safeZip` enforces byte/ratio/entry limits; TIFF decoding moves to `tiffWorker.ts`; XML/EPUB/GLB/EXIF/Office parsers enforce depth and count limits; `TextView` slices before Markdown parse and parses JSON once; `LinkGuard` handles XLink namespaces.
- **Visible change:** no for valid files; malformed or hostile files fail cleanly instead of hanging or escaping layout.
- **Confirm on:** CI unit tests (`vitest`), Windows release (open DOCX, EPUB, TIFF, Markdown, JSON, SVG, Office files).

### State safety, ErrorBoundaries, leave guards, recents, and overlays (`WS4`)

- **Before:** no React `ErrorBoundary` wrapped the app or screens/tabs; `askLeave` lacked re-entrancy protection and several desktop navigation/drop/shortcut paths could bypass leave guards; `F11` ran before `ownsKeys()`; `storedValue.ts` and `recents.tsx` could treat read failures as empty stores and overwrite saved data or prune managed copies; desktop still ran obsolete multi-window `SHARED` store polling; undo-held paths were not protected during `housekeep` and `forgetThumb` ran prematurely; `ocrStore`/`docMarks`/`notes`/`fileStore` could race or swallow write/quota failures; `ToastHost` could re-queue an acted toast; `Settings` Undo did not restore OCR reads; `ShortcutList`/`WhatsNew` loaded eagerly inside `Settings`.
- **Now:** scoped keyed `ErrorBoundary` components wrap `main.tsx` and each screen/tab; `askLeave` guards re-entrancy and covers desktop screen/tab switches, `Ctrl+O`, drops, and reloads; `F11` respects `ownsKeys()`; `storedValue` and `recents` distinguish read failures from missing keys and keep failed loads retryable without pruning; obsolete desktop `SHARED` mode is disabled; `housekeep` protects undo-held paths and defers thumb release to toast expiry; `ocrStore` supports `restoreReads` on Undo; `notes`/`ocrStore`/`docMarks`/`fileStore` serialize writes and handle IndexedDB quota eviction; `ToastHost` clears the current toast before invoking `action.run()`; `useModalFocus` filters hidden elements and falls back cleanly; `ShortcutList` and `WhatsNew` load lazily; `Home`/`FolderList`/`NotesScreen`/`RenameDialog`/`TabStrip` fix ARIA structure, in-flight guards, and memoized row dates.
- **Visible change:** yes — unexpected screen/chunk crashes show a recovery screen instead of a blank window; unsaved work prompts across all desktop close/replace/drop paths; Settings Undo restores OCR reads too.
- **Confirm on:** CI unit tests and Playwright E2E, Windows release (open multiple tabs, leave guard on Fill & Sign / Mark Up, Settings clear & Undo, Home search/sort, Rename busy state).

### Viewers & tools performance, reliability, and accessibility (`WS5`)

- **Before:** `PdfView` and `SheetView` had avoidable scroll/observer allocations and missed `onBroken` wiring on several viewers; `ToolsScreen` eagerly imported `pdfTools`/`pdfCompress`/`pdfLossless`/`fflate`; `FillSign` and `MarkUp` duplicated `FillPage`, lacked first-page priority loading and saving-time close locks, and had keyboard-placement gaps; `scanic` ML/edge detection ran on the main thread; `Shell` hardcoded `"Ctrl+D"` in empty bookmarks copy and lacked a keyboard restore button when bars are hidden; `FileChanged` registered one `onFocusChanged` listener per mounted tab.
- **Now:** `PdfPageCanvas` shares `FillPage` across `FillSign` and `MarkUp` with first-page priority loading, saving-time close locks, keyboard placement, and settled `ResizeObserver`; `ToolsScreen` dynamically imports heavy PDF tool libraries; `detectWorker.ts` moves `scanic` detection off the main thread and releases the detector on unmount; `Shell` uses `hintFor("bookmark")`, `data-roving-tabs` + tabpanel semantics, rAF progress throttling, and an Escape/button restore path for hidden bars; `FileChanged` shares one module-level `onFocusChanged` listener and stops polling once `changed === true`; `ViewerScreen` wires `onBroken` and keyboard split-pane focus sync.
- **Visible change:** smoother Tools opening and Scan edge detection; keyboard-accessible hidden-bar restore and Mark Up / Fill & Sign placement.
- **Confirm on:** CI unit tests and Playwright E2E, Windows release (PDF viewer, Tools hub, Fill & Sign, Mark Up, Scan, XLSX, Slides, side-by-side split view).

### CSS tokens, contrast, forced-colors, motion, RTL, CI, and website (`WS6`)

- **Before:** `index.html` blocked zoom (`maximum-scale=1, user-scalable=no`); `KeyboardGroups` did not observe dynamically mounted groups; `errors.ts` hardcoded English curly quotes and capitalized `"This file"` mid-sentence; several controls used `--line` instead of 3:1 `--line-control`, dimmed disabled buttons with `opacity`, missed `forced-colors` rules or `--safe-right`, or used physical left/right layout in RTL; `.pdfViewer.removePageBorders .page` broke spread centering (#20); workflows used older GitHub Actions majors and skipped `cargo clippy` and Windows/macOS Rust unit tests.
- **Now:** viewport allows magnification; `KeyboardGroups` observes `childList`/`subtree`; `errors.ts` uses separate localized named and unnamed templates across all 8 locales; CSS enforces `--line-control`, non-opacity disabled states, complete `forced-colors` rules, token colors, transform-only SVG animations, `--safe-right`, logical RTL properties, and centered PDF spreads; workflows upgrade to Node 24-safe Action majors (`checkout@v7`, `setup-node@v7`, `setup-java@v6`, `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`, `upload-pages-artifact@v5`, `deploy-pages@v5`), run `cargo clippy --all-targets -- -D warnings`, run Windows/macOS Rust lib tests, reuse `frontend-dist` in Playwright, and gate `release.yml` behind a `verify` job; website FAQ and platform listings reflect zero-copy Android and macOS/Linux support.
- **Visible change:** yes — zoomable UI, cleaner disabled states and forced-colors contrast, properly centered PDF two-page spreads, proper RTL alignment, and localized error quotes.
- **Confirm on:** CI (`ci.yml`, `validate.yml`), Windows release (all 5 themes, RTL Arabic/Urdu, Windows High Contrast, PDF two-page spread).

---

## Android viewer reliability and layout (`#106`)

### Heavy scanned PDF memory bounds and worker hygiene (`#106`)

- **Before:** on phones, `documentOptions` allowed up to 64 MiB RGBA (16 MP) per decoded image, `PdfView` allowed 4 MP (16 MiB) per canvas and relied on pdf.js's 10-page cache (`DEFAULT_CACHE_SIZE`), `pdfEngine` could keep an idle spare PDF worker, and the scan-offer check could inspect a page while it was still rendering. Scrolling multi-page camera-scanned PDFs (such as 30+ page CamScanner scans) could stall on spinners and exceed Android WebView's renderer memory limit, triggering `onRenderProcessGone` restarts.
- **Now:** mobile `canvasMaxAreaInBytes` is 16 MiB (4 MP RGBA), mobile `MAX_CANVAS` is 2 MP (8 MiB), `startSpare()` is desktop-only, `PdfView` trims distant cached page views beyond visible ±1 (or ±2 in spread mode) on phones and cleans up `pdfPage` decoded bitmaps right after `pagerendered`, and the scan-offer inspection waits for `pagerendered`. Desktop and PDF rewrite tools stay unchanged.
- **Visible change:** yes — multi-page scanned PDFs stay responsive while scrolling and avoid WebView renderer restarts on phones.
- **Confirm on:** Android phone (scroll rapidly through a 30+ page CamScanner scan; confirm pages render cleanly without stuck spinners or restarts) and CI (`pdfEngine.test.ts`, Playwright `#104` >16 MP photo test).

### Duplicate scrollbars on Android (`#106`)

- **Before:** `MainActivity.kt` left Android WebView's native scrollbars enabled and `global.css` hid scrollbars on `html.touch *` without `html.touch`, allowing a native scrollbar to appear beside `<Scrubber>`.
- **Now:** `MainActivity.kt` disables `isVerticalScrollBarEnabled` and `isHorizontalScrollBarEnabled` in `onWebViewCreate`, and `global.css` hides scrollbars on `html.touch` as well as `html.touch *`.
- **Visible change:** yes — only Paperwren's scrubber appears while scrolling documents on Android.
- **Confirm on:** Android phone (scroll PDF, DOCX, and PPTX documents; confirm no second scrollbar appears along the edge).

### Landscape floating rail and display cutout (`#106`)

- **Before:** in landscape phone mode (`max-height: 500px`), `.shell[data-floating] > .bottom` stayed `position: relative` in the second CSS Grid column and hid with `transform: translateX(100%)`, leaving a permanent empty dark column (`~44px` + `--safe-right`) clipping the right edge of the document even when zoomed. `MainActivity.kt` also left `layoutInDisplayCutoutMode` at the system default.
- **Now:** `.shell[data-floating] > .body` spans the full width (`grid-column: 1 / -1`) and `.bottom` overlays at `inset-inline-end: 0` with `--rail-width` clearing only the scrubber while the rail is shown. `MainActivity.kt` sets `LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS` on Android 11+ (and `SHORT_EDGES` on Android 9–10).
- **Visible change:** yes — landscape documents use the full screen width with no dark strip on the right, in both LTR and RTL.
- **Confirm on:** Vite dev server (checked at 844 × 390 LTR/RTL and 201% zoom with simulated cutout) and Android phone with punch-hole camera cutout in landscape.

### Full-screen status bar persistence (`#106`)

- **Before:** `MainActivity.kt` only re-hid system bars in `onWindowFocusChanged`, and `Shell.tsx` only called `immersive(true, false)` once when entering full screen. Rotating the phone, tapping to hide bars again, or transient system-bar reveals could leave Android's status bar stuck over the page.
- **Now:** `MainActivity.kt` reapplies `applySystemBars()` on restored `onCreate`, `onResume`, `onConfigurationChanged`, and `onWindowFocusChanged`, exposes `refreshImmersive()` on `__paperwrenAndroidExtras` (called by `Shell.tsx` when `fullHere && barsHidden` or on resize/orientation change), and runs a 4 s recovery check in `watchInsets` if transient bars stick. Normal scroll-driven bar auto-hide remains app-chrome-only to avoid inset jumps during scrolling.
- **Visible change:** yes — full-screen reading keeps Android's status and navigation bars hidden across rotation and taps.
- **Confirm on:** Android phone (Samsung One UI / Android 15: enter Full screen, rotate portrait <-> landscape, pinch-zoom, and tap to show/hide bars).

### Page retention across orientation changes in PDF, PPTX, and DOCX (`#106`)

- **Before:** `SlidesView.tsx` and `DocxView.tsx` did not save or restore the active slide, page, or scroll ratio across `ResizeObserver` scale changes. In `PdfView.tsx`, incidental `pointerdown`/`touchstart` events while turning a phone cancelled resize-settle and overwrote `steady` with a clamped page-1 position, and multi-step Android resizes after pinch-zoom could lose the page.
- **Now:** `PdfView.tsx` locks `resizeAnchor` early on window/orientation change, extends settle to 350 ms, accumulates width changes, uses non-negative resize offsets with a `currentPageNumber` fallback, syncs post-pinch settle, and cancels only on deliberate scroll/navigation (wheel, nav keys, >24 px drag, jumps). `SlidesView.tsx` and `DocxView.tsx` capture the steady slide/page + within-element fraction (or scroll ratio in DOCX reading view) immediately on resize, ignore clamped mid-rotation scroll events, and restore synchronously on scale commit plus a 350 ms settle check.
- **Visible change:** yes — rotating between portrait and landscape (including after zooming) keeps the current page/slide across PDF, PPTX, and DOCX.
- **Confirm on:** Vite dev server (checked in headless browser) and Android phone (PDF, PPTX, and DOCX at page 4+: portrait -> landscape -> zoom -> portrait).

---

## Documents in dot folders on Linux and macOS (`#107`)

### Desktop reads go through the app's own commands (`fix/linux-dot-folder-open`)

- **Before:** on a computer the page read a document with the fs plugin (`readFile`), took its size and date with `stat`, and listed the pictures beside it with `readDir`. On Linux and macOS, tauri-plugin-fs 2.7.1 matches its `**` scope with `require_literal_leading_dot` on, so it refused every path through a folder whose name starts with a dot. A document from ZapFast (`~/.cache/zapfast/media/...`), or from any `~/.cache`, `~/.var` or `~/.config` folder, opened from a file manager, "Open with" or Recent files, failed with "Couldn't read the file" and a **Locate file** button. PDFs over 8 MiB opened, because they stream through the Rust `read_file_range`. The changed-file notice and stepping to the next picture failed quietly for such files. Windows was not affected: the plugin turns the rule off there.
- **Now:** on a computer the page reads a path, or a managed copy, through three app commands in `src-tauri/src/lib.rs`: `read_document` (the whole file as raw bytes, at most 250 MiB, refused before reading when larger), `document_info` (size and modified date, for the large-file warning and the changed-file notice) and `files_beside` (the pictures in the document's own folder, no deeper, hidden files skipped). Each checks the path with `readable()`, as `read_file_range` does: an absolute path to an existing file of a document type the app opens, on this computer, not one of the app's own files once links are resolved. The names of the folders on the way do not matter. `~/.ssh` and `~/.gnupg` stay closed: their files are not document types, and `requireLiteralLeadingDot` is left on. Where a command refuses a path by its own rules (a type the app does not open, or on Windows a network share), the page asks the fs plugin as before (`src/lib/shellFiles.ts`), so nothing that opened before stops opening. Android is unchanged: `content://` documents and managed copies are still read through the fs plugin.
- **Visible change:** yes, on Linux and macOS: documents in dot folders open, reopen from Recent files after a restart, show the changed-file notice, and pictures there step to their neighbours. None on Windows or Android.
- **Confirm on:**
  - Linux (CI AppImage): `cp a.pdf ~/.cache/x.pdf && ./Paperwren.AppImage ~/.cache/x.pdf` opens a PDF under 8 MiB (it failed before), and one over 8 MiB still opens. A DOCX, an XLSX and a picture in `~/.cache/x/` open; the arrow keys step between two pictures there. Close the app and reopen each from Recent files. Change the PDF on disk and focus the window: the changed-file notice shows. A ZapFast attachment opens from ZapFast.
  - macOS: a document in `~/.cache` or `~/.config` opens from Finder (Cmd+Shift+. shows hidden folders) and from Recent files after a restart.
  - Windows release: documents open from a local folder, a mapped network drive and a `\\server\share` path. Open a large DOCX and XLSX and compare the open time with 1.11.0. Recent files, the changed-file notice and picture stepping still work.
  - Android phone: no change expected. Open from another app and from the picker, and reopen from Recent files.
- **Checked:** Vite dev server only, as a regression check (the browser backend does not use these commands): a PDF, a DOCX and a PNG still open.

---

## Desktop native fixes (December native audit)

Found in the December native audit. Branch `fix/desktop-native-batch`, on top of the #107 fix. Checked in the Vite dev server only, where none of the native paths run; everything below needs a CI build.

### Documents on a mapped network drive open again (Windows)

- **Before:** since `c0f469a`, every document check in `src-tauri/src/open.rs` resolved the path (`canonicalize`) and refused the result unless it was on a drive letter. Windows resolves a file on a mapped drive (`Z:\report.pdf`) to `\\?\UNC\server\share\report.pdf`, so it was refused: a double-click or "Open with" opened nothing and said nothing, PDFs over 8 MiB failed to stream, and Open in default app, Show in folder, Rename and Browse this folder failed. After #107 the whole read fell back to the fs plugin, so small files opened, but the size, the changed-file notice and the pictures beside one went through the same check.
- **Now:** the path as given must still be on a drive letter: a `\\server\share` path is refused before anything is reached, as before. Once resolved, a `\\?\UNC\` path is taken when the given path was on a drive letter (`resolved_on_this_computer`), since the reader connected that drive. The same holds for `list_folder` and `files_beside`. For Explorer, `shell_path` turns `\\?\UNC\server\share\x` into `\\server\share\x`.
- **Visible change:** yes, on Windows with a mapped drive.
- **Confirm on:** Windows release, with a share mapped as `Z:`: double-click a PDF and a DOCX there with the app closed and while it runs; open a PDF over 8 MiB; Open in default app, Show in folder (the file is selected), Rename; Browse this folder on `Z:\`; step between two pictures; change a file on disk and see the changed-file notice. A `\\server\share\x.pdf` path typed in "Open with" is still refused, now with a message (next entry).

### A file a start cannot open is said (desktop)

- **Before:** a file named on the command line (a double-click, "Open with", a second start) that the app would not open (gone, a type it does not open, a `\\server\share` path) was dropped without a word.
- **Now:** `launch_files` answers `{ files, refused }`. The page opens the files and shows "“name” could not be read." for the refused ones (one message; up to three names in it). The string already existed; no new translation.
- **Visible change:** yes, a message where there was nothing.
- **Confirm on:** Windows release: "Open with" Paperwren on a file in `\\server\share\` (message), on a deleted file from a shortcut (message), and on a normal PDF (opens, no message). Linux: `Paperwren.AppImage missing.pdf`. Both with the app closed and while it runs.

### Install and restart asks first and writes what waits (desktop)

- **Before:** "Install and restart" called the updater at once. On Windows the installer ends the app with `exit(0)`, so no leave guard asked about a form being filled or pages in a new order, and no `pagehide` ran: a reading position not yet in Recent files, a setting changed within its write delay, or a mark made in the last 250 ms was lost.
- **Now:** the button goes through `askLeave(null, …)` like closing the window, and brings the document a question is about into view. Before the download starts, `installUpdate` waits for `flushAllStores()` (`src/lib/storedValue.ts`): every stored value writes what waits, Recent files puts in the reading positions held apart and waits for its write, and each open document's marks are written and waited for. A failed write stops the update. Retry checks again. If the installer already finished, retry only restarts the app.
- **Visible change:** yes, with unsaved work: the "Leave without saving?" question shows first.
- **Confirm on:** Windows release with a newer test release on the feed: scroll a PDF to page 30, press Install and restart within 5 s, and after the restart the PDF opens at page 30. With a half-filled form in Fill & sign, Install and restart asks first; Keep editing stays. macOS and Linux: the same, with the restart through `relaunch`.

### A closed PDF lets go of its file (desktop and phone)

- **Before:** `read_file_range` keeps up to 8 files open for the next piece of a large PDF, and closed them only when another PDF was read. Nothing told Rust a document had closed, and a PDF that turned out too small to stream (or not a PDF) left its file open after its size was asked. On Windows the folder of a closed PDF could not be renamed and a USB drive was "in use". On a phone, asking a `content://` document's size opened a descriptor that stayed open for a small PDF.
- **Now:** a new app command, `close_file_range`, closes the file of one path; `file_size` and `close_file_range` also close files idle for 30 s. `pdfRange.ts` calls it when the last reader of a path closes. The viewer closes its stream when the document closes, is read again, or was closed while it opened; `largePdfSource` closes a source it does not hand on. On a phone the same close reaches the existing `closeRange` of the bridge; no Kotlin change.
- **Visible change:** yes, on Windows: the folder and the drive are free once the PDF is closed.
- **Confirm on:** Windows release: open a PDF over 8 MiB, close its tab, rename its folder in Explorer at once; open one from a USB drive, close it, eject. Reopen the same PDF in two tabs, close one: the other still turns pages. Phone: open a small and a large PDF from Files, close them; nothing else changes.

### The save dialog belongs to the window (desktop)

- **Before:** `save_as` opened the system save dialog with no parent window: on Windows it was not modal (the app could be used under it, and a second Save copy opened a second dialog), and on Linux it could open behind the window.
- **Now:** the dialog is given the calling window as its parent (`set_parent`).
- **Visible change:** yes: the save dialog stays over the app and the app waits for it.
- **Confirm on:** Windows release and Linux (GNOME and KDE): Save a copy from Fill & sign and from Organize pages; the dialog is in front and the window does not take clicks under it on Windows.

### A second start no longer waits on the disk on the main thread (desktop)

- **Before:** a second start (a double-click while the app runs) and a macOS open event checked each file (`canonicalize`, `is_file`) on the main thread. On a sleeping network drive that froze the window for seconds, and on Windows the second start gave up after 10 s.
- **Now:** the window is brought forward at once, while the second start's right to focus it holds; the files are checked with `spawn_blocking` and then handed over as before. macOS checks its open events the same way.
- **Visible change:** only on a slow drive: the window comes forward at once and the tab follows.
- **Confirm on:** Windows release: double-click several documents in Explorer while the app runs; they open as tabs and the window comes forward. With a mapped drive that has gone to sleep. macOS: open a document from Finder while the app runs. Linux: the same from the file manager.

### Sizes come from the app's command, off the main thread (desktop)

- **Before:** after #107 the size of a document being opened came from `document_info`, but where it refused a path (a type the app does not open, a `\\server\share` path), the page asked the fs plugin's `stat`, a command that runs on the main thread, once per file of a drop.
- **Now:** `document_info` answers for a file of any type on this computer (not the app's own files, not a `\\server\share` path; a size and a date tell nothing the fs plugin's `stat` did not). Opening a file asks only `document_info`. The changed-file notice still falls back to `stat` for a `\\server\share` path, as before.
- **Visible change:** no; a dropped file of an unknown type still gets the large-file warning.
- **Confirm on:** Windows release: drop 20 files at once, among them a large `.iso`: the warning shows for it and the window does not stall.

### Open and Show in folder leave no zombies (macOS and Linux)

- **Before:** `open` and `xdg-open` were started and never waited for, so each Open in default app or Show in folder left a zombie process until the app ended.
- **Now:** a thread waits for each one.
- **Visible change:** no.
- **Confirm on:** Linux: use Open in default app ten times, then `ps -o stat,cmd --ppid $(pgrep -f Paperwren)` shows no `Z` lines. macOS: the same with `ps`.

## More than one window (`#109`)

Desktop only. Android and iOS are unchanged. Checked only in the Vite dev server in headless Chrome, where a browser tab stands in for a window and a test hook stands in for the shell. Nothing below has been run in a packaged app.

### Opening a second window (`#109`)

- **Before:** one window, `main`. There was no way to open another.
- **Now:** "New window" opens another window with Home in it: a button in Home's bar (Home has no More menu, so it is an icon button beside Settings), Ctrl+Shift+N (Cmd+Shift+N on a Mac; it checks `ownsKeys` and steps aside when the reader has given those keys to another action), and File > New window on a Mac. A tab's menu has "Open in new window" for a document opened from a path. It asks to leave first if the document has unsaved work, writes the reading position, opens the new window with that path, then closes the tab. A copy the app holds (opened from another app or a browser) cannot move and has no such item. Rust (`src-tauri/src/windows.rs`) builds the window from the config's window entry with label `doc-<n>`, hidden, cascaded 32 px from the window that asked (centred when that one is maximised, minimised or full screen), painted in the saved theme colour as `placement.rs` does for `main`, then shown and focused. Only `main` restores the stored place. The `window` place key is shared, so the last window moved or resized is what `main` opens at next time.
- **Visible change:** yes.
- **Confirm on:** Windows release, macOS, Linux (X11 and Wayland). Each way of opening a window. In the second window: title bar drag, double-click to maximise, minimise, maximise, restore, close (frameless on Windows), full screen, print, pickers, file drop. On Windows, minimising one window hides only its own WebView2 and the other keeps drawing. On a Mac, the traffic lights work and the menu acts in the focused window (the menu is put up again when a window gains focus).

### Documents from the file manager (`#109`)

- **Before:** a file double-clicked while the app ran was added to one waiting list and the event went to every listener. With one window that was fine.
- **Now:** the shell keeps a waiting list per window and tracks the window focused last. A second launch (Explorer, Finder, a desktop launcher) adds its files to that window's list, sends the open event to that window only, and brings it forward. Each page listens on its own window only. If the window focused last has closed, `main` takes the files, or else the oldest window. A closed window's list is dropped.
- **Visible change:** yes, with two or more windows.
- **Confirm on:** Windows release (Explorer double-click with two windows open, after focusing each in turn), macOS (Finder open and drag to the Dock icon), Linux X11 and Wayland (second launch hands over).

### Stored values shared between windows (`#109`)

- **Before:** each value lived in one page's memory and was written from there. A second window would have written over the first one's changes.
- **Now:** after a successful `store_set`, Rust tells the other windows which key changed (`paperwren-store`), only when more than one window is open. Each page listens once (`src/lib/storeSync.ts`) and refreshes what it holds: settings, bookmarks, signatures and picked-file grants re-read through `createStoredValue`'s `refresh()` and read fresh before writing (`shared`); folders the same on a computer; recents re-read in their write queue, and a change made in this window is applied onto a fresh read of the stored list rather than over it; the Notes list reloads; marks on an open document follow. In the dev server, tabs of the app hear each other through the `storage` event.
- **Visible change:** yes: a setting changed in one window shows in the other.
- **Confirm on:** every desktop release. Change the theme and a shortcut in one window and see it in the other; restart and see it kept. Open documents in both windows and check that recents from both survive a restart. Add a note in one window with Notes open in the other. Add a bookmark in one and see it in the other.

### Managed copies and the updater with more than one window (`#109`)

- **Before:** the sweep of imported copies and "Remove" deleted any copy no longer in recents. "Install and restart" restarted the app.
- **Now:** while more than one window is open, `imports_remove` and `imports_prune` do nothing (the other window may have the copy open); the sweep runs again in a later session. The update check at start and the reminder run only in `main`. "Install and restart" with more than one window open shows "Close the other Paperwren windows to install the update" instead of restarting.
- **Visible change:** only with more than one window.
- **Confirm on:** Windows release (open a document from another app in window A, close its tab in window B's recents view: the copy stays), every desktop with an update available.

### Closing windows (`#109`)

- **Before:** closing the window ended the app; unsaved work asked first.
- **Now:** each window has its own unsaved-work guard and asks on close. Closing a window that is not the last ends only that window. Closing the last one ends the app, as before.
- **Visible change:** no for one window.
- **Confirm on:** every desktop release: close a second window with an unsaved tool; close the last window.

## Android starts after the process was stopped (`fix/android-lifecycle-batch`, 2026-12-05)

Found in the December native audit. Checked in the Vite dev server only where an entry says so; the Kotlin side compiles only in CI and nothing here has run on a phone. To stop the process the way Android does under memory pressure: put Paperwren in the background with Home, then `adb shell am kill app.paperwren.docs`, then return to it from recent apps. (`am kill` only stops a process in the background; `am force-stop` also clears the task and is not the same test.)

### Full screen and volume keys after a re-created activity

- **Before:** `onSaveInstanceState` saved `barsHidden` and `volumeKeysTurn`, and a re-created `onCreate` restored them and hid the bars again. The page itself starts afresh at Home after the process was stopped, and only a viewer (`Shell.tsx`) or a slide show (`Present.tsx`) ever turns them off. So Home could come back with no status or navigation bar, and the volume keys turned no page and changed no volume. A slide show's sideways lock (`SCREEN_ORIENTATION_SENSOR_LANDSCAPE`) could also stay on Home. This also replaces the "restored `onCreate`" part of the #106 full-screen entry above.
- **Now:** only the picker and save tokens are saved and restored. A re-created activity sets `requestedOrientation` to `SCREEN_ORIENTATION_UNSPECIFIED`. A viewer that opens asks for the volume keys itself, as on any start; full screen starts off.
- **Visible change:** yes, after the process was stopped: bars, volume keys and rotation work normally on Home.
- **Confirm on:** phone. Turn on Settings > volume keys turn pages, open a PDF, press Full screen; start a slide show of a landscape PPTX. Each time: Home key, `adb shell am kill app.paperwren.docs`, return from recent apps. The status and navigation bars show, the volume keys change the volume on Home, and the screen turns freely.

### The file another app opened is not opened again

- **Before:** `onCreate` always called `handleIntent(intent, "started")`. After the process was stopped, Android re-creates the activity with the intent that first started it, so the file from WhatsApp or a file manager opened again over whatever the reader was doing, as a "started" document whose Back ends the app.
- **Now:** `onCreate` handles the intent only when `savedInstanceState == null` and the start is not `FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`; otherwise it clears the action. Recent-apps visibility follows the same rule: a new start that brings a document hides the task, a start from recent apps shows it, a re-creation keeps what it was.
- **Visible change:** yes, after the process was stopped.
- **Confirm on:** phone. Open a PDF from a file manager with Paperwren, Back to Home inside Paperwren (or open another file), Home key, `adb shell am kill app.paperwren.docs`, return from recent apps: the first file must not open again. Also check that "Open with" still opens a file on a cold start and while Paperwren runs.

### Text shared without a file

- **Before:** the Share filter takes `text/plain`, but `handleIntent` read only `EXTRA_STREAM`. Sharing a link or selected words to Paperwren opened Home, hidden from recent apps, with no message.
- **Now:** an `ACTION_SEND` with no stream but with `EXTRA_TEXT` writes the text as UTF-8 to `filesDir/imports/<hash>/<name>.txt` and delivers that path, the way "Open with" copies arrived before #103. The page opens it as a managed copy (in Recent files, pruned like the rest). The name comes from `EXTRA_SUBJECT` with unsafe characters removed, or "Shared text". Back on it goes back to the sharing app, as for a shared file. A share with no text, or a failed write, says "Couldn't open the shared text" (native code `text`) and does not hide the task. `install-android.mjs check` now fails if `MainActivity.kt` stops reading `Intent.EXTRA_TEXT`.
- **Visible change:** yes.
- **Confirm on:** phone. Share a link from Chrome and selected text from a notes app to Paperwren: a .txt document opens named after the page or "Shared text", Back returns to the sender, and it is in Recent files. Dev server: a managed path delivered through `__paperwrenOpenFile` opens as text, and the `text` message shows (checked).

### No reopen loop after the page died

- **Before:** with "Reopen last document" on, a PDF that crashed the WebView renderer was opened again 400 ms after the restart. `onRendererGone` restarts once and closes the app on a second crash within a minute, but the next start reopened the same document again.
- **Now:** every dead renderer also sets `rendererReopenSkip` in the shell's preferences. The next `onCreate` reads and clears it, and `extras.restartedAfterCrash()` answers true once. `App.tsx` (through `chooseReopen` in `src/lib/reopenLast.ts`) then leaves the last document closed and says "Paperwren had to restart, so it did not reopen the last document"; the shell's shorter "Paperwren had to restart" is not said on top of it. The shell is asked only when there is a document to reopen.
- **Visible change:** yes, only after a renderer crash.
- **Confirm on:** phone. Turn on "Reopen last document", open a PDF, then end the WebView's renderer: on a rooted phone or emulator, `adb shell ps -A | grep sandboxed_process` and `adb shell su 0 kill <pid>`; otherwise a PDF known to crash it. The app restarts at Home with the message and the PDF closed; the next start reopens it. A second crash within a minute closes the app; the next start must also leave the PDF closed. Dev server: checked with a fake bridge (reopen, skip with the message, reopen again).

## Locked notes (`#108`, `feat/note-lock`)

### Lock a note with one Notes password (`#108`)

- **Before:** every note was plain JSON. The list `notes_v1` held each note's title and up to 4,000 characters of its words, and each note sat in `note_<id>`. Search ran over the list. Backups (version 2) were plain JSON. Android had no `FLAG_SECURE`, so the recent-apps picture showed an open note.
- **Now:** a note's menu has **Lock note**. The first time, it asks for a Notes password (at least 6 characters, entered twice) and says plainly that a forgotten password means locked notes cannot be read again, that a short password only stops someone holding the unlocked device, and that backups made before a note was locked keep it as plain text. **Set password** stays off until the reader ticks "I understand". There is no recovery code.
  - Crypto (`src/lib/noteCrypto.ts`): WebCrypto PBKDF2-SHA-256, a random 16-byte salt, 310,000 rounds, to a non-extractable AES-GCM-256 key held only in memory (`src/lib/noteLock.ts`). Each write has a fresh 12-byte IV, and the note id is the AES-GCM additional data. A sealed known word (the verifier) checks a password. Salt, rounds and verifier are a stored value, `notes_lock_v1` (`createStoredValue`, shared), which holds no secret.
  - A locked note's `note_<id>` is `{id, locked: true, iv, data, updatedAt}`. Its list row keeps no title and no words (`title: "", text: ""`). The list shows "Locked note" with a lock icon, and search does not reach it.
  - Order of writes: the note is marked as changing in `notes_lock_v1`, the sealed body is written, then the list row, then the mark is cleared. If the app stops in between, the next visit to Notes (`recoverLocks`) gives the row what its body calls for, so the list never keeps the words of a locked note. **Remove the lock** makes a note plain again the same way.
  - "Note locked" and "Lock removed" are said only after both writes succeeded. A failure says "Couldn't lock this note" (or "Couldn't remove the lock") with Try again.
- **Visible change:** yes.
- **Confirm on:** Windows release, macOS, Linux and phone: set a password, lock a note, restart the app, unlock. Measure how long **Set password** and **Unlock** take on a low-end Android phone (310,000 rounds); in headless Chrome on the dev PC they took 0.36 s and 0.45 to 1.1 s.

### Locked notes open together and lock again (`#108`)

- **Before:** no session.
- One password opens the locked rows and makes their words searchable in memory. Notes locks again when the reader leaves, another screen covers it, the app is hidden, the reader locks it or five minutes pass without input. The fields disappear and Notes tries to save the last edit. See PW-05 below for recovery if that write fails.
- **Visible change:** yes.
- **Confirm on:** phone: open a locked note, press Home, come back: Notes must be locked and the note closed. Desktop: minimise the window and restore it; leave Notes idle for 5 minutes.

### Android keeps locked notes out of screenshots (`#108`)

- **Before:** nothing.
- **Now:** while locked notes are open (Notes unlocked with a locked note in the list, or a locked note open), the web layer calls `secureScreen(true)` on `__paperwrenAndroidExtras`; `MainActivity.kt` sets `FLAG_SECURE`, and clears it on `secureScreen(false)`. The bridge method checks the app origin like the others. An older shell has no such method, and nothing happens. Desktop has no equivalent here.
- **Visible change:** yes, on Android: screenshots are refused and the recent-apps picture is blank while locked notes are open.
- **Confirm on:** Android phone (the Kotlin compiles only in CI): open a locked note, take a screenshot, open recent apps; lock Notes and check screenshots work again.

### Backup version 3 (`#108`)

- **Before:** backups were version 2: every note plain, plus document marks.
- **Now:** backups are version 3. Plain notes are as before. Locked notes stay sealed, and the file carries the lock they open with (salt, rounds, verifier; no secret). Making a backup needs no password. Restoring: a device with no Notes password takes the backup's lock and asks nothing (the backup's password then unlocks Notes); a device with the same lock takes the sealed notes as they are; a device with another password asks for the backup's password (and for its own if Notes is locked) and seals the notes again with its own key. Cancel leaves the backup's locked notes out and says how many. Version 2 backups restore as before. "Save as PDF" of a locked note is allowed; its menu says the PDF is not locked.
- **Older apps:** a version 1.11 or older app reads a version 3 backup's plain notes and skips the locked ones (they have no `blocks`). On the same device, an older app (after a downgrade) shows a locked note's row as "Drawing" and cannot open it; the data stays sealed and opens again after updating.
- **Visible change:** yes.
- **Confirm on:** Windows release and phone: back up with a locked note, restore on a second device with no password, then with a different password, then cancel the password.

## F-Droid readiness (`#25`, `chore/fdroid-readiness`)

### Licence list credits OCR and the signature fonts (`#25`)

- **Before:** Settings, About, Open-source licenses did not list Tesseract, its language files, or the handwriting fonts used for typed signatures, though all of them ship in the app.
- **Now:** the list adds Tesseract (tesseract.js-core) and its tessdata_fast language data, both Apache-2.0, and Caveat, Dancing Script, Great Vibes and Patrick Hand, all SIL OFL 1.1. Patrick Hand arrives with another branch; until that merges the list credits one font more than ships.
- **Visible change:** yes, six more rows in the licence list. The names are not translated, like the rest of the list.
- **Confirm on:** Vite dev server (checked). Nothing platform-specific.

### A second, arm64-only APK in each release (`#25`)

- **Before:** the release job published one APK with arm64, armv7 and x86_64 code (78 MB for 1.11.0).
- **Now:** after collecting that APK, the job builds again with `--target aarch64` only and publishes `Paperwren-v<version>-android-arm64.apk` beside it, with the same `versionCode`. `verify-android-release.mjs` checks it holds only arm64-v8a code, 16 KB aligned, and runs the manifest checks on both APKs. The Test builds workflow already builds its APK this way (26.3 MiB on 2026-12-02).
- **Visible change:** one more file on the release page; the app is the same.
- **Confirm on:** the next Release run (both APKs uploaded, verify step passes) and a phone (the arm64 APK installs and updates over the universal APK from the same release key).

### Rust pinned to 1.100.1 (`#25`)

- **Before:** every workflow installed the newest stable Rust on each run.
- **Now:** `rust-toolchain.toml` names 1.100.1, the version CI used on 2026-12-02, and every workflow installs that version with `dtolnay/rust-toolchain@master` and `toolchain: 1.100.1`. A newer Rust is now a deliberate change to both.
- **Visible change:** no.
- **Confirm on:** CI (Test builds on every platform, and the next Release run). Local `cargo` with rustup will fetch 1.100.1 on first use.
---

## Undo scope (`fix/undo-scope`, 2026-12-05)

Found in the December state review. Both fixes were checked in the Vite dev server in headless Chrome only.

### Drawing Undo in a note takes back only the drawing

- **Before:** each pen stroke or eraser touch kept a copy of every block of the note, and **Undo** put all of them back. Words typed after the last stroke were wiped: new note, type a line, add a drawing, draw a stroke, **Done**, type in the text block below, **Write by hand**, **Undo**: the block below was empty, and the autosave then kept it that way.
- **Now:** a step keeps only the sketch that changed (its id, strokes and height), and **Undo** puts back only that sketch (`src/screens/notes/sketchUndo.ts`). Text blocks and other sketches are left as they are. A step whose sketch is gone is passed over. The steps still live in the open editor only, at most 50, and go when it closes, so a locked note's steps still go when Notes locks again.
- **Visible change:** yes: text typed since is kept.
- **Confirm on:** phone and Windows release: draw two strokes, type below the drawing, Undo twice: both strokes go and the text stays, also after leaving and opening the note again. Repeat on a locked note.

### "Mark removed" Undo brings back that mark

- **Before:** the message's **Undo** ran the reader's general undo, which takes back the newest change. Highlight A and B, remove B, highlight C, then press the message's Undo: C went and B did not come back.
- **Now:** removing a mark from its menu or from the marks list (`takeOut` in `useDocMarks.ts`) gives the message an Undo that puts that same mark back, at the place it had in the list, as a new undo step. If the mark is there already (Ctrl+Z brought it back first), it does nothing. If another document is open in the same place by then (Mark up in Tools), it does nothing. Ctrl+Z and Ctrl+Y work as before. No stored copy is held for a mark, so nothing is released when the message goes.
- **Visible change:** yes.
- **Confirm on:** phone and Windows release, in the reader and in Tools > Mark up: remove a mark, make another, then Undo on the message.

## Find and the page field (`fix/find-and-page-input`, 2026-12-05)

### Find stays case-insensitive next to "İ"

- **Before:** `folded()` in `src/lib/find.ts` lower-cased a block of text only when that kept its length, so offsets stayed right. "İ" (U+0130) lower-cases to "i" plus a combining dot, so any block holding one was searched as it was, case and all. In a text file or Word paragraph with "İzmir", "hello" missed "Hello" and "izmir" missed "İzmir". This hit the Word, text, slides, EPUB and sheet viewers.
- **Now:** such a block has each "İ" folded to a plain "i" first and is then lower-cased, so its length and offsets stay the same. A scan of every code point found U+0130 to be the only character whose lower case is longer, and a unit test checks that.
- **Visible change:** yes. Find counts and highlights every match in Turkish text.
- **Confirm on:** Windows release and phone: Find in a .txt and a .docx with "İstanbul" or "İzmir"; Match case still tells "izmir" from "İzmir".

### The PDF page field says when a page is not there; Eastern digits work

- **Before:** in the desktop bar, the PDF page field passed whatever was typed to pdf.js as a page label. "99", "abc" or "0" went nowhere and the field quietly went back to the current page, while the Word, slides and picture fields marked the same input as wrong. In every viewer, digits typed on an Urdu, Persian or Arabic keyboard ("۳", "٣") were not read as a number: the PDF field stayed on page 1 with no message, and the other fields called them wrong. The phone dialog used a number field, which drops those digits.
- **Now:** the field works out the page itself: the PDF's own label first ("iv"), then a whole number from 1 to the page count, with U+0660-0669 and U+06F0-06F9 read as 0-9 (`src/lib/digits.ts`). Anything else keeps what was typed, sets `aria-invalid` and shows the existing "Use a whole number, 1 or more." message, as the other viewers do. The phone dialog is a text field with a numeric keyboard and uses the same rule.
- **Visible change:** yes.
- **Confirm on:** Windows release (type 99, abc, 0, ۳ in the PDF page field; a PDF with roman page labels) and phone (the page dialog with an Urdu keyboard).

### A damaged Office or EPUB file says it is damaged

- **Before:** a .pptx, .docx, .epub or other zip-based file whose archive could not be read (most often a download cut short) was sniffed as "unknown" and shown as "Unsupported file", which sent people looking for another app.
- **Now:** when the bytes are not recognised but the name is one of the zip-based formats Paperwren opens (docx, xlsx, pptx, odt, ods, odp, epub, cbz and their variants), the viewer shows the existing "File is damaged" message. A real .zip still says "Unsupported file".
- **Visible change:** yes, the message.
- **Confirm on:** Windows release and phone: open a .pptx and an .epub cut to half their size.

## Keyboard, viewer and toast fixes from the December UI review (`ui/keyboard-viewer`)

### Settings section chips on a phone

- **Before:** on a phone the row of section chips is wider than the screen. Tapping a chip marked it current and started a smooth scroll to the section, then centred the chip with `chip.scrollIntoView()`. That call scrolls every scroller around the chip, the page included, and it stopped the section scroll at once: the chip lit up and the content stayed where it was (measured at 390 px: content `scrollTop` 0 after tapping About). With reduced motion it worked, because the jump finished first.
- **Now:** the chip is centred by scrolling the row alone (`row.scrollTo`, with `scrollBehavior()`). The distance is taken from the boxes on screen, so it is right in a right-to-left language, where `scrollLeft` counts down from 0.
- **Visible change:** yes. A chip takes you to its section on a phone, in English and Arabic.
- **Confirm on:** phone (tap each chip, with and without system animations; Arabic or Urdu). Checked in the dev server at 390 by 844, English and Arabic, motion and reduced motion.

### Focus after closing Find

- **Before:** Esc or the bar's Close button removed the field that had the focus, so the focus fell to the page body; the next Tab started from the top of the window. Same in every viewer, from the Find button or Ctrl+F.
- **Now:** the find bar remembers what had the focus when it opened and gives it back when it closes, if that is still on screen and not under a dialog; otherwise the viewer's Find button gets it. If the focus had already moved out of the bar (to a zoom button, say), it is left there.
- **Visible change:** yes, for keyboard and screen reader users.
- **Confirm on:** Windows release (PDF, Word, text; Find button and Ctrl+F; side by side) and phone with a hardware keyboard. Checked in the dev server for PDF, DOCX and TXT, desktop and phone layouts.

### PDF search colours

- **Before:** PDF search results used pdf.js's own colours (magenta, and green for the current one), unlike every other viewer. In a Windows contrast theme pdf.js makes them transparent and relies on a filter set by its own viewer app, which Paperwren does not use, so the results could not be seen at all.
- **Now:** PDF results use `--highlight` and `--highlight-active`, as the other viewers do, in all five themes. In forced colours they are tinted with the system `Highlight` colour, and the current one has a `Highlight` outline.
- **Visible change:** yes.
- **Confirm on:** Windows release in a contrast theme. Checked in the dev server in all five themes and with forced colours emulated.

### Messages over an open sheet on a phone

- **Before:** a message (toast) sits 88 px above the foot of a phone screen, above the open sheet's layer. With a sheet open (the viewer's More sheet fills the screen) the message covered the sheet's items. The Undo button was 33 px tall.
- **Now:** while a sheet or dialog is open, the message moves to the top of a phone screen, in the 48 px a full-height sheet leaves above its title, and is slimmer there. Undo is at least 44 px tall on a phone without making the message taller. Desktop is unchanged: its menus hang from the top bar, and its message stays at the foot.
- **Visible change:** yes, on phones.
- **Confirm on:** phone (remove a recent with Undo, then open a sheet while the message shows; notch and status bar insets). Checked in the dev server at 390 by 844.

### Shortcut keys in a right-to-left menu

- **Before:** in Arabic, Persian, Urdu or Hebrew the desktop More menu showed "Ctrl+]" as "[+Ctrl", because the keys took the menu's direction.
- **Now:** the keys are always laid out left to right (`dir="ltr"`), with the gap kept on the side of the item's name.
- **Visible change:** yes, in right-to-left languages on a desktop.
- **Confirm on:** Windows release in Arabic. Checked in the dev server.

## Tools polish from the December UI review (`ui/tools-polish`, 2026-12-05)

### Organize pages: page actions only with pages selected

- **Before:** the toolbar always showed Select all, Turn left, Turn right, Earlier, Later and Take out. With nothing selected, the turned-off Turn buttons kept their grey fill and looked more ready to press than Select all, and the turned-off Earlier and Later were close to the colour of a working button. Taking out pages or Reset pages from the keyboard left focus on nothing (the page body), because the focused button turned off or went away.
- **Now:** with nothing selected the toolbar holds only Select all, with "Tap pages to select them" under it. Turn left, Turn right, Earlier, Later and Take out appear once a page is selected. Earlier and Later still turn off at the first and last place. Focus stays in the toolbar: after Take out or Reset pages it moves to Select all; when Earlier (or Later) reaches the end and turns off, it moves to Later (or Earlier). Arrow keys, Home and End move along the toolbar as before. On a phone the actions add two rows above the pages, so the view scrolls by the same amount when the first page is tapped in or the last tapped out, and the tapped page stays under the finger (dev server, 390 px wide: the page moved 0 px; without this it moved 100 px). Where nothing can scroll (a short page in a narrow desktop window) the pages still move down one row, 38 px.
- **Visible change:** yes.
- **Confirm on:** phone (tap a page near the top and one further down: the tapped page must not jump; then deselect it). Windows release with a keyboard (Tab to the toolbar, Select all, arrows, Take out, Reset pages: focus never lands on the page body). A screen reader: the new buttons are announced when reached.

### Read text: page chips keep their numbers

- **Before:** a page that had been read showed a tick in place of its number, so the reader could no longer tell which page was which. Its name stayed "Page 2".
- **Now:** the chip keeps its number and the green fill of a read page, and gets a small tick badge at its lower corner (the strip clips its top edge). Its name is "Page 2, read" (a new string, in every language). On a phone (520 px wide or less, or a coarse pointer) the chips are 44 by 44 px instead of 30 by 30.
- **Visible change:** yes.
- **Confirm on:** phone (chips easy to tap, strip still fits above the words). TalkBack and NVDA read "Page 2, read". Windows high-contrast theme (the tick badge has an outline).

### Tool text fields and choices

- **Before:** a tool's text field (page numbers, watermark word, password and others using `.field`) showed focus only as a 1 px border colour change. The segmented choices (Compress "How small", Pictures "Page size") were 38 px tall on a phone.
- **Now:** text fields show the app's 2 px accent focus ring (`:focus-visible`, offset 2 px) as well as the border colour. Segmented choices are 44 px tall at 520 px wide or less, or with a coarse pointer; desktop keeps 38 px. In the phone signature sheet, where the Draw, Type and Photo tabs are drawn 34 px tall to leave the pad room, an invisible area gives each a 44 px tall target without changing the look.
- **Visible change:** yes.
- **Confirm on:** phone (Compress choices, signature sheet tabs). Windows release (Tab into the Extract pages field and the Protect password field).

## Fill & sign kept signatures (`#102`, `#105`)

### The chooser shows what is kept (`fix/signature-list-truth`)

- **Before:** a new signature was added to the chooser's list in memory without the limit of 6, so after 8 new ones the chooser showed 8 while 6 were stored; after a reload it showed 6. One Forget on that list could take away two rows. `keep()` in `signatures.ts` ignored the result of its write, so a signature that could not be stored was still listed and nothing was said until a later write. Every picture in the chooser was called "Your signature". On a phone the two ink swatches in More were about 340 px wide (an `svg` with only a `viewBox`).
- **Now:** the pads hand back the signature and whether to keep it; Fill & sign keeps it and shows the list the store returns. Keeping and forgetting use `commit`, so a write that fails is taken back and rejects. A failed keep says "Couldn't keep it on this device" with Try again; the signature is still used on this page. Chooser pictures are named "Signature 1", "Initials 2", "Stamp 3" and so on. The swatch is 20 px, the size of the icons beside it.
- **Visible change:** yes. The chooser never lists more than is stored, and a failed keep is said at once.
- **Confirm on:** checked in the Vite dev server in headless Chrome (desktop and phone layouts; a failing store made with a `localStorage.setItem` that throws). Windows release and phone: make 8 signatures, reload, the chooser shows the same list; More on a phone shows small swatches. Screen reader: each chooser picture is read with its own number.

### A message no longer covers the hint's Cancel on a phone

- **Before:** on a phone, Fill & sign's floating hint ("Tap where to sign", Cancel) sits just above the tools, where every message is shown. A message such as "Couldn't keep it on this device" covered Cancel for its 6 seconds, so a tap on Cancel did nothing until it went. The browser test for a failed keep (412 px wide) waited behind it and failed.
- **Now:** while that hint is shown, messages sit above it (`--toast-bottom`, set with `body:has(...)` from `Tools.module.css`). Without `:has` (old WebViews) they sit where they always did.
- **Visible change:** yes, on a phone only: a message shown with the hint is about 64 px higher.
- **Confirm on:** checked in the Vite dev server in headless Chrome at 412 x 915 (the message's foot at 763 px, the hint's top at 792 px). Phone: with the hint up, any message shows above it and Cancel can still be tapped.

### Up to 50 signatures, 50 initials and 50 stamps (`feat/more-signatures`)

- **Before:** signatures and initials shared a limit of 6, and stamps had their own 6. At the limit the oldest was dropped without a word. All pictures of a kind were one value (`signatures_v1`, `stamps_v1`), up to 400 KB each. The chooser was a list of rows (a menu on a desktop), each with a Forget button that forgot at once.
- **Now:** signatures, initials and stamps each keep up to 50. A small index (`signatures_v2`, `stamps_v2`: id, size, initials, name, when kept) is a `createStoredValue`; each picture has its own key (`sig_<id>`, `stamp_<id>`), as thumbnails do. A new picture is written before the index. The v1 value is moved over once, on the first read: every picture first, then the index, then the old value is removed, so a move cut short loses nothing and is made again next time. When a kind is full, the pad says "50 signatures are kept, the most there can be. Forget one in the list to keep another.", its Keep box is off and disabled, and the signature is used on this page only; `keep()` refuses with the same words if the list filled meanwhile. The chooser is a grid in the sheet (2 columns on a phone, 3 on a desktop, a sheet rather than a menu on a desktop too). A tile's picture is read from the store only when the tile comes near the view (one shared `IntersectionObserver`). Arrows, Home and End move between tiles (`KeyboardGroups`, toolbar); Delete forgets the tile in focus; the bin does the same for a pointer or a screen reader and is skipped by the arrows (`data-roving-skip`). Forget shows "Signature forgotten" with Undo, which puts it back where it was; the picture key is removed only when the toast expires (`onExpire`), in the chooser and in Settings. With more than 8 kept, a search field (spellcheck off) filters by label. The signature pad has an optional Name, used as the tile's label and alt text.
- **Visible change:** yes. More can be kept, a full list says so, and the chooser is a grid.
- **Confirm on:** checked in the Vite dev server in headless Chrome, desktop and phone layouts: 10 v1 signatures moved to 10 picture keys and the v1 value removed; 50 tiles with 15 (desktop) or 10 (phone) pictures read; arrows, Home, End, Delete and Undo; search; a named signature; the full pad. Windows release (per-key files in the store folder; an update from 1.11 with 6 kept signatures and stamps moves them), phone (the grid, the keyboard not opening with the chooser), and a screen reader (tile names, the bin by touch).

### The name field on a phone on its side

- **Before:** in the signature pad on a phone on its side (height up to 500 px), the optional name field took a row of its own under the keep choice. The pad was pushed down to its 96 px floor and covered the keep checkbox.
- **Now:** in that layout the name field sits in the keep row, 112 px wide, and its label is read out but shown as the field's placeholder. Upright and on desktop the label shows above the field as before, and the placeholder is not shown.
- **Visible change:** yes, on a phone on its side only.
- **Confirm on:** checked in the Vite dev server in headless Chrome: at 568 x 320 the pad is 101.5 px tall and the checkbox shows; at 740 x 360 it is 141.5 px. Phone on its side: draw, tick keep, type a name, Use it.

### Typed text in a handwriting face (`feat/handwriting-text`)

- **Before:** text and dates typed in Fill & sign were always Helvetica on screen and in the saved PDF. A line in a script Helvetica lacks (Urdu, Arabic, Hindi, Chinese) was saved as a picture of it. The ink lists were written out in five files (Fill & sign, the signature and stamp pads, Mark up's pens, Notes). On a desktop the ink pair handled its own arrow keys.
- **Now:** a face for the whole document, beside the ink: Plain (Helvetica, as before), Neat print (Patrick Hand), Cursive (Dancing Script) and Quick note (Caveat). On a desktop it is a radio group in the hint row (one Tab stop; arrows, Home and End choose, through `KeyboardGroups`, as the ink pair now does); on a phone it is in More, after the inks. A line is shown and saved in the face only when the face's Latin file has every letter of it; any other line stays in Plain on screen and is saved as before (Helvetica, or a picture for other scripts, which keeps right-to-left order). A face is saved as real text: selectable and searchable, with only the letters used embedded (`@cantoo/fontkit`, loaded only when such a copy is saved). Choosing another face measures the placed lines again. The inks live in `src/lib/inks.ts`; blue stays `#1a3c8c` and black `#111111`.
- **Visible change:** yes. A new choice beside the ink; typed text can be set in a handwriting style. It is still typed text, not a signature or a digital certificate.
- **Confirm on:** checked in the Vite dev server in headless Chrome, desktop and phone layouts: each face picked and placed, the saved PDF read with pdf.js (`PatrickHand-Regular-…`, `DancingScript-Regular-…`, `Caveat-Regular-…` as the line's font; the Urdu line not in the text and drawn as an image); the saved copy opened in the viewer, where the line sits where it was placed. Keyboard: Tab from the ink reaches the face, End picks Quick note, Tab goes on to the form. Windows release and phone: save in each face and open the copy in another reader (Acrobat, a browser) to check the face and that the text can be selected; Android WebView: the face shows on screen once chosen; a screen reader reads the group as "Handwriting".

## Sign with a digital ID (#28, `digital-id`)

### Signing a copy with a .pfx or .p12 file

- **Before:** Fill & sign put a picture of a signature on the page. Nothing in the app could add a digital signature, and nothing read a digital ID.
- **Now:** Fill & sign has a Digital ID tool (in More on a phone). It checks the PDF first and refuses a locked, damaged, ambiguous ("shadow") or no-changes-certified one with a plain message. Then it opens the system picker for a `.pfx` or `.p12` file, asks for its password (an empty one is allowed), and shows whose ID it is, who issued it, its dates and any warning (expired, not yet valid, no integrity check, not meant for signing; a self-signed ID gets a note). The reader chooses a mark on the page (their signature picture with "Digitally signed by" and the time under it, or the form's own signature field) or no mark. Saving makes a new copy signed as PAdES B-B (`ETSI.CAdES.detached`, SHA-256, SHA-384 or SHA-512 to match the key). There is no timestamp and no revocation data; the dialogs say the time comes from the device's clock. An already signed PDF keeps its original bytes. Only the new signature is appended. Check earlier signatures separately. Appending does not establish their validity or trust. The ID file and its password live only in memory while the ID is read; the key is forgotten when the copy is saved, the ID is dropped, or Fill & sign closes. It is never in Recent files or the file store.
- **Close paths:** a held ID now counts as unsaved work. Closing Fill & sign, Back, or closing the document asks "Leave without saving?" first. Before the merge with `work-1.12`, a held ID with no mark placed yet was dropped without asking.
- **Double actions:** the picker, each password try and Save each run once; a second click or Enter while one runs does nothing. The password dialog's Continue and the Save button are disabled and `aria-busy` while they run.
- **Password dialog:** it is the viewer's password dialog with another title and button word. It now stays open between tries (it clears the password it hands on); a new dialog for each try played its exit and entrance and briefly showed two copies of the "didn't work" message.
- **Visible change:** yes, a new tool.
- **Checked in the dev server** (headless Chrome, desktop layout): wrong then right password with `fixtures/digital-id/rsa-aes256.p12`; a visible mark placed on `fixtures/features/form.pdf`; an invisible signature; a second signature on `fixtures/digital-id/signed-once.pdf`; leaving with an ID held asks first. OpenSSL (`cms -verify -noverify` over the byte range) and pyHanko 0.38.2 (no trust roots) report every signature intact and valid; the twice-signed file keeps the first signature over its revision with only form-filling changes after it.
- **Confirm on:** Adobe Acrobat Reader with a real ID from a certificate authority (signature panel: "Signed and all signatures are valid" once the CA is trusted; the time is shown as the signer's clock). Windows, macOS and Linux CI builds: the native picker, a `.pfx` exported from the Windows certificate store, and an ID on a USB drive (`fs:allow-read-file` scope). Android: the system picker with an ID in Downloads and in a cloud provider (no extension filter there; logcat for a denied scope), the Sheet layout of the summary, and the phone's More menu. RTL (Arabic, Urdu): caption order on the page and in the saved copy.

---

## Check a PDF's signatures (#91, `signature-check`)

### Signatures, from More, checked only when asked

- **Before:** a digitally signed PDF opened like any other. Nothing read its signatures or said whether the file changed after signing. Copy tools could warn that a copy loses the signature, and that was all.
- **Now:** when pdf.js says the form has signatures (`IsSignaturesPresent`), a small notice says "This PDF is digitally signed" once per file, with Check. More has a Signatures tile for such a file. Nothing is checked on open. Asking opens a sheet; the checker and its worker load only then. The worker reads the file's bytes (a streamed file is read whole, up to 512 MiB on a computer and 128 MiB on a phone; a larger one says it is too large), hashes with `crypto.subtle`, and gives each signature one of four states in words: "Not changed since it was signed", "Changed after signing", "Signed, then more was added" (with the kinds: another signature, form fields, comments, the file's details, other changes, or "can't tell") and "Can't check this signature" (with why). A card shows who signed (name, organisation, email), who issued the certificate or that it is self-signed, the certificate's dates and whether the signing time is inside them, the signing time labelled as claimed by the signer's software, a timestamp and its authority (labelled as not confirmed), reason, place, contact details, method and field. A certifying signature says what it allows and whether later changes kept to it. A document timestamp is shown as one. A footer says the check can't confirm who the signer is: no list of trusted authorities and no revocation check, as it doesn't go online. There is no green tick on its own; the colour only repeats the words.
- **What makes "Can't check":** empty or all-zero `/Contents`, a byte range that does not start at 0, does not end at a revision end, or whose gap is not exactly the `/Contents` string of the signature dictionary of that field, an unknown filter or algorithm, or a certificate that is missing or not the one the signature names. A file whose later revisions can't be read (for example a "shadow" object outside the cross-reference table) gets "Signed, then more was added" with "Paperwren can't tell what was changed."
- **Encrypted files:** the bytes are checked as they are; the password the reader typed is passed to the worker only to read the reason and place. A wrong or missing password still gives the state, without those two.
- **Visible change:** yes, a new sheet, notice and More tile.
- **Checked in the dev server** (headless Chrome): every `fixtures/signed/` file and the signed files in `fixtures/digital-id/`. pyHanko 0.38.2 (no trust roots) agrees on each verdict: intact and valid where the app says not changed, not intact or not valid where it says changed, coverage unclear where it says can't check, and a later revision where it says more was added.
- **Confirm on:** Adobe Acrobat Reader, the same fixtures (its Signature panel should agree: changed, unchanged, "modified after signing" for added). An e-Aadhaar PDF on an Android phone, opened with its password: expect "Not changed since it was signed", UIDAI's signer and issuer names, and the claimed time. A streamed file over 100 MB on Windows. A Windows, macOS and Linux release build: the worker chunk loads from the packaged app, and the More tile and Sheet open on a phone.

## Large CSV opens sooner (`perf/csv-early-cut`)

- **Before:** a CSV with more than 400,000 cells showed only the rows up to the budget, but SheetJS parsed the whole file first. A 100,000-row CSV took about 10 s to open in Node, most of it on cells that were thrown away.
- **Now:** `parseWorkbook` scans the text first and tells SheetJS how many rows to read (`sheetRows`). The scan follows SheetJS's rules for separators, quotes, line ends and empty fields, and it is checked against the real parser on the first rows. If the two disagree, or the file starts with a `sep=` line, the whole file is parsed as before. Excel files and small CSVs are not affected.
- **Visible change:** a big CSV opens about twice as fast. The grid shows the same rows and the same note about the rows left out as before.
- **Confirm on:** desktop and Android with a CSV of 100,000 rows: it opens, shows the same cut note, and Find works in the rows shown. CI runs `csvCut.test.ts`.

## Slides placed as PowerPoint places them (#137, `fix/slides-and-scanned-pdfs`)

### Text and shapes of a .pptx or .ppt

- **Before:** checked against PowerPoint's own pictures of the same slides, both formats were off. A second column took the place, size and colour of the master's footer, because the two shared a number. Gaps given as a percentage of a line were dropped. Loose text ignored the deck's default size. Shapes in a resized group were stretched with their text. About thirty named shapes (arrows, stars, callouts, bent connectors) were plain boxes. Level and upright lines were not drawn at all. Tables had no style. In a .ppt, lower list levels lost their bullets and margins, and turned or grouped shapes stood in the wrong place.
- **Now:** a placeholder finds its master by kind, never by number. Percentage gaps, line tightening of shrunk text, the deck's default text style, table styles, named shapes, arrowheads, hanging bullets, and turns and flips inside groups are read as PowerPoint reads them. A .ppt goes through the same rules, and its hand-drawn shapes are drawn as drawn, not as boxes.
- **Text size of the phone:** Android enlarges all text by the system's Font size setting. A slide's boxes do not grow with it, so its text ran out of them. `src/lib/textZoom.ts` measures that factor and slide text is divided by it. Menus still follow the setting.
- **Visible change:** yes, most decks look closer to PowerPoint.
- **Not covered:** numbered lists in a .ppt show bullets, and gradients and shadows in a .ppt are flat. Less common shapes (cloud, action buttons, outlines with arcs in a .ppt) are still boxes or ovals.
- **Confirm on:** phone, with the system Font size at its largest: open a .pptx and a .ppt with columns, a table and a group. Checked on Android emulators (API 31 and 34) with the text size at 1.3: a slide's words keep their size.

### Bold in Office files

- **Before:** where Calibri, Cambria or their relatives are installed, every weight of the substitute pointed at the regular face, so bold and italic text was plain.
- **Now:** each weight and style names its own face.
- **Visible change:** yes, on PCs with Microsoft's fonts, in slides and Word files.
- **Confirm on:** Windows release: bold Calibri text in a .docx.

## The tick on the chosen theme (#137)

- **Before:** scrolling Settings on a phone, the tick on the chosen theme was drawn over the bar of sections at the top.
- **Now:** the tick stays inside its picture and goes under the bar.
- **Visible change:** yes.
- **Confirm on:** phone, any theme. Checked in Chrome at 320, 360 and 412 px, six themes, four languages.

## Scanned PDFs on a phone (#130, #131)

### Large pictures are read by the browser

- **Before:** pdf.js read every JPEG itself, in JavaScript, at full size. A page photographed at 12 MP kept its worker busy for seconds, and pages the reader had scrolled past waited in line before the one on show. The browser's decoder had been turned off because it obeyed a photo's EXIF turn (#80).
- **Now:** in the viewer on a phone, the browser's decoder is used through `src/lib/scanDecoder.ts`. It leaves the EXIF part out, asks for the picture at a smaller size, and reads one at a time. What it cannot read goes to pdf.js's decoder as before. Two lines of pdf.js's worker are changed while it is built (`vite.config.ts`); the build stops if a new pdf.js no longer has them. Desktop and the PDF tools are not affected.
- **Visible change:** yes. Scans open and scroll much faster. Numbers are in PERFORMANCE.md section 6.
- **Confirm on:** phone: a CamScanner file of 100 MB, a grey scan, and a page that is a phone photo taken sideways (it must stand as in other readers; checked on emulators, API 31 and 34). A WebView older than version 94 has no such decoder and is as slow as before.

### A small copy shows until the page is sharp

- **Before:** a phone keeps only the pages around the one being read. Any other page came back white, with a spinner, until it was drawn again.
- **Now:** each drawn page leaves a small picture behind (at most 60, about 6 MB). It shows, without a spinner, until the page is drawn. In a file whose pages are slow, the next few pages get theirs when nothing else is going on. Turning the pages, cropping, layers and paper colour throw the copies away.
- **Visible change:** yes: a slightly soft page for a moment, in place of a white one.
- **Confirm on:** phone: scroll far and back in a long scan, on white and dark paper. Memory after ten minutes of it.

## Where the reader stopped (#139, `fix/reading-position-and-print`)

### A saved page is no longer lost as the file opens

- **Before:** the bars that come in as a PDF opens change the height of the page area. If that happened before pdf.js had the first page, the resize guard held "page 1" as the reader's place and went back to it about 50 ms after the saved page was restored. Page 1 was then saved over the real place. The slower the file, the likelier: seen in the dev server in 1 of 6 openings of a 200-page file on a busy PC. It could happen on every platform.
- **Now:** the guard holds no place until the pages are in. A place not yet handed on when the document closes (a scroll in the last 400 ms) is saved, not dropped. In a file whose pages differ in size, the saved place is gone back to once every page's size is known, unless the reader has touched anything; before, it ended half a page away in Chromium and up to 34 pages away where the engine does not hold the scroll. The viewer waits for the recent files list (one second at most) before it reads the place, so an app started by opening a file does not depend on which comes first.
- **Visible change:** yes. A document opens where it was left.
- **Confirm on:** Android CI APK and Windows release with a PDF of 50 MB or more (scroll, close, open again, several times; also start the app by opening the file), macOS and Linux with a PDF of mixed page sizes.

### A file lent by another app for one visit keeps its place

- **Before:** since 1.10.0 a file opened from another Android app is read where it is. Most apps lend it for that visit only, so it is not put in Recent files, and its place was not kept: it opened on page 1 every time.
- **Now:** its place is kept in `places_v1` (`src/lib/places.ts`) under a code worked out from the file's size and its first and last 64 KiB (SHA-256, cut to 128 bits). No name, address or date of the file is stored. The 50 read last are kept. It is known again under any address. "Clear recent files" and turning Recent files off delete these too (with Undo), and none is kept while Recent files is off. The place is written before Back returns to the app the file came from.
- **Visible change:** yes. The file is still not listed in Recent files. "Clear recent files" can be pressed when only such places are kept.
- **Confirm on:** Android CI APK (open a large PDF from a file manager and from a chat, scroll, press Back, open it again; then again after a restart).

## Printing one sheet a page (#136, `fix/reading-position-and-print`)

- **Before:** a PDF or comic page was printed as wide as the sheet, whatever its height came to. An A4 page came out a hair taller than A4 paper and a good deal taller than Letter, so its last strip, with the footer, took a sheet of its own: a 4-page PDF printed on 8 sheets, half of them all but blank. Word pages did the same on Letter, and every kind did on paper turned on its side.
- **Now:** a page is never taller than the sheet, whichever paper is chosen in the print dialog and whichever way round. A PDF or comic page is held by `max-height: 100%` of the print container. A Word page goes in a box of its own (`fitPages` in `src/lib/print.ts`), scaled by the stylesheet from the sheet's own size. A Word page up to 15% over-full goes on one sheet; one much longer (a document with no page breaks in it) runs over several as before.
- **Slides:** a deck taller than it is wide prints one slide a sheet on every paper (a 3-slide A4 deck took 7 sheets of Letter). Wide decks print as before, two to a sheet where there is room.
- **Not Chromium (macOS, Linux):** viewport units are not the sheet there, so a Word page is scaled to fit A4 and Letter upright. On paper turned on its side it can still run over.
- **Checked in the dev server** (headless Chrome, `page.pdf()`): PDF, comic, Word, slides, sheet, text and picture fixtures on A4 and Letter, both ways round.
- **Visible change:** yes, in every print of a PDF, comic or Word file.
- **Confirm on:** Windows release (print dialog, A4 and Letter, portrait and landscape), macOS and Linux (that a PDF page fills the sheet and takes only one).

## Side lock in the PDF view (`feat/side-lock`)

- **Before:** on a zoomed page down a scroll, nothing held the sideways place. A swipe that was not quite straight, a trackpad, Shift and the wheel, or the arrow keys moved the pages sideways, so a reader of a two-column paper on a phone kept drifting off the column. In the dev server at 375 px, at 4 steps of zoom on the right column (`scrollLeft` 204), a short sideways wheel scroll moved it to 4.
- **Now:** the PDF menu has Side lock ("Keeps the column you zoomed to") when the pages are down a scroll; it is not offered for pages in a row or one at a time, which turn sideways. On, the scroll container gets `data-side-lock`: `overflow-x: hidden` and `touch-action: pan-y`. The reader can no longer move the pages sideways by finger, wheel or keys. Zoom still moves them, because pinch, double tap, the zoom buttons and Ctrl and the wheel set `scrollLeft` from code, which `hidden` allows; the new side then stays until the next zoom or until Side lock is turned off. Links, Find and bookmarks also set the place from code and may move it. There is no scroll listener. The choice is kept with the reading position (`sideLock` in the PDF `Position`, through `setPosition`, only when "Remember position" is on) and written as soon as it is toggled. The on state of every menu toggle now uses `Highlight` in a contrast theme (`Overlay.module.css`).
- **Visible change:** yes, a new menu toggle.
- **Checked in the dev server** (Chromium, 375 by 812, a made-up two-column PDF): with it on, wheel left and right and the Left key left `scrollLeft` at 204 while a scroll down moved 500 px; Zoom in moved it to 303 and Ctrl and the wheel to 406; the position was stored with `sideLock: true`; after a reload, opening the file from Recent files restored the lock and the right column; off was stored without it, and the side stayed where it was.
- **Confirm on:** an Android phone with a two-column paper: pinch onto a column, turn Side lock on, swipe down at a slant (it must scroll straight down), fling, pinch to the other column, then reopen the file. Check that a diagonal fling in Android WebView still scrolls down at full speed. Desktop: a trackpad's sideways swipe. A Windows contrast theme: the toggle's on state is visible.

## Reading pen in the PDF viewer (`feat/reading-pen`)

- **Before:** the only way to draw on a PDF was Mark up, which keeps every stroke. There was nothing for following a line or pointing at a word while reading.
- **Now:** Reading pen (a squiggle) is in the PDF menu. It is not in the bar: one more button there pushed More off the edge of a narrow window and took room from the file name. It is on or off. While it is on, a small bar at the top offers Pen (a thin `--danger` line) or Marker (a wide `--highlight` band), says the ink fades and is never saved, and has Close. The mouse, a stylus or one finger draws. The ink stays whole for 1.5 s after the stroke ends and fades over 1 s; with reduced motion it goes at once after the 1.5 s. Nothing is written to the file or to the marks store. Two fingers still pinch and move the pages (`useZoom`) and end the stroke. A zoom, a turn, a change of flow or spread, or a new page in a flow that turns pages wipes the ink. Escape puts the pen away when no dialog has the keys (`ownsKeys`), and Back (`useBackClose`) puts it away before it leaves the document. Mark up, Fill & sign, Read text and Crop put it away too. While it is on, a click does not follow a link or open a mark, and text is not selected; Enter on a focused link still works.
- **How it draws:** one canvas over the visible part of the pages, never bigger than 4,096,000 pixels (the DPR is lowered to fit), so a high zoom does not make it bigger. Points go into typed arrays taken once when the pen comes out; nothing is allocated per frame. The page box is read once a stroke. The frame loop runs only while there is ink and stops when the last stroke has faded. Putting the pen away, closing the document or hiding its tab sets the canvas to 0 × 0.
- **Visible change:** yes, a new menu item and bar. Mark up is unchanged.
- **Checked in the dev server** (headless Chrome, desktop at 1200 × 800 and a 375 × 812 touch phone at DPR 3): strokes draw and fade on the times above; no animation frame is asked for in the second after the ink is gone; with the DPR forced to 4 the canvas was 2,408 × 1,700; the ink moves with a scroll and goes on a zoom; one finger draws without scrolling; two fingers move the pages by the drag; Escape, Back (`history.back()`) and Mark up put the pen away and leave the document open; forced colours show the on state. The idea came from a reader's patch, rebuilt small.
- **Confirm on:** an Android phone (one-finger drawing, two-finger pinch while the pen is on, a stylus, Back while the pen is on, an old WebView). A stylus with pressure (the line has one width; pressure is not used). Windows and macOS release builds (the mouse, a pen tablet). A dark theme with the page colour set to Original: the dark theme's lighter `--danger` is weaker on a white page.

## App closes by itself on an Android panel (`fix/android-panel-close`)

Reported 2026-12-08 on an interactive classroom panel (Android 14, 3840 x 2160, 8 GB, Play Store and Chrome present). Home drew fully, stayed about four seconds with no touch, then the screen went black and the launcher came back. No restart and no message. No log could be read from the panel, so the exact failing line is not known yet. Two things in the shell fit what was seen, and both are changed here.

### A dead page is built again in the same process

- **Before:** when the WebView's renderer died, `onRendererGone` started a new MainActivity and then killed its own process straight away. The system can give a new activity of the same app to the process that is already running, and then the new start is lost with that process: the app vanishes to the home screen and the "had to restart" message never shows. That matches the video; it is not yet confirmed from a log.
- **Now:** the activity is re-created in the same process (`recreate()`), as for a configuration change. tao and wry keep the Rust window and the Tauri state when `isChangingConfigurations()` is true, and wry gives the new activity a new WebView with the page. The page starts at Home, says "Paperwren had to restart", and does not reopen the last document (unchanged). A second death within a minute still closes the app with "Paperwren stopped. Please open it again.", and now also writes a note (below).
- **Visible change:** a renderer crash now shows Home again with a message, not the home screen.
- **One death, several reports:** every WebView of the app reports a dead renderer, also one left from a screen Android has already made anew (a new system text size does that). Only the screen on show counts it, so one death no longer looks like a second one and closes the app. The emulator walk checks this.
- **Confirm on:** an Android emulator with a CI build: after `adb root`, find the WebView's renderer (`adb shell ps -A | grep sandboxed_process`) and kill it while Home is open. Expect Home again with the restart message, with no trip to the launcher. Kill it again within a minute: expect the "stopped" toast, the app closing, and the dialog below at the next start. Then the panel itself.

### What ended the last run is written down and offered at the next start

- **Before:** a crash left nothing behind on the device. Release builds use `panic = "abort"`, so a Rust panic ended the app at once with no dialog. Without adb there was no way to learn why a device closed the app.
- **Now:** three writers add to `last-crash.txt` in `Context.filesDir`: an uncaught Java exception (stack trace, then Android's own handler runs as before), a Rust panic (`note_panics` in `lib.rs`: message and source line, then the default hook), and a renderer that died twice in a minute. At each start `showLastCrash` reads and deletes that note, and on Android 11 and later adds the system's record of how the app's main process ended (`ApplicationExitInfo`): crashes, native crashes (the readable strings of the tombstone), ANRs (the start of the thread dump), and ends for memory, by a signal, for resource use or for a dependency while the app was on screen. Only records newer than the last one looked at, and from the last two days. If anything is found, a dialog says "Paperwren closed unexpectedly" and offers Send details (the share sheet, plain text), Copy, or Not now. The report starts with the app version, device, Android version, ABIs, screen size and density, WebView package and version, and heap size. The dialog and report are in English only, like the shell's other native messages.
- **Visible change:** only after a crash. Installing this build over the version that closed on the panel should bring up the dialog at the first start, with the old crash in it (exit records survive an update, not an uninstall).
- **Confirm on:** the panel first: install over the current version (do not uninstall), open, and send the details. A phone: force a Java crash and a Rust panic in a debug build and check each shows once and only once; press Back on Home, swipe the app from recent apps, and let the system end it in the background, and check no dialog appears after any of those. A WebView update while the app is on screen ends it, and that one is reported.

## Home, Tools, Mark up and Notes on small screens (`ui/home-and-tools`)

Every item was measured before and after with the same script in headless Chrome against the dev server, at 320 x 640, 375 x 812, 812 x 375, 768 x 1024 and 1280 x 800, and as the desktop build at 320, 412 and 800 wide, in English, Russian and Arabic. Nothing here was seen on a phone or in a release build.

### Home shows recent files at once

- **Before:** a phone on its side showed only tools; at 320 x 640 one recent file was in view. Open file floated over the list, over "Nothing matches" and, on its side, over the search field's clear button.
- **Now:** search is at the top, then six tools, then the files. A phone on its side has tools and files side by side. A short phone drops the greeting and the Pinned and Recent headings (a pinned file keeps its pin). On a narrow, tall phone Open file has its own bar under the list; on a tablet, on its side and on a computer it is in the top bar. It covers nothing. Add folder and Sort are beside the file types.
- The file types are shown only when there are files of more than one type, and not while a search has found nothing.
- **Confirm on:** a phone with a gesture bar (the bar at the foot clears it), a phone with a cutout on its side, the keyboard open while searching.

### Six tools on Home, and tools found by ordinary words

- **Before:** Fill & sign, Mark up, Scan, Merge, Organize, Notes. Compress was only in the full list. Search on Home looked at files only; Tools had no search.
- **Now:** Compress has Organize's place. Organize is in All tools and in search. The field on Home and the new one on Tools find a tool by its name, by what it does and by the words people use ("shrink", "smaller", "join", "combine", "sign", "scan", "print"), in the app's language and in English. The words are in `src/screens/tools/toolList.tsx`. Home loads the list at the first letter. Print has no screen of its own: it asks for the file, and Print is in that file's menu.
- What a tool does is shown whole in the list; it was cut with an ellipsis on phones.
- **Confirm on:** a phone keyboard in Arabic, Hindi and Chinese (words are matched while composing).

### A tool's button stays in view

- **Before:** the introduction and the file card filled the first screen, and the button was below it.
- **Now:** the introduction goes when a file is in. The button sticks to the foot of the screen as soon as it can be pressed, or while it runs; until then it is in its usual place after the choices. Choices whose words do not fit side by side are one under another. In Organize the actions stay at the top while the pages scroll, and are pictures only on a phone.
- Organize draws only the page that was tapped again; before, every page was drawn on every tap.
- A watermark starts as "DRAFT" where the translated word has letters the PDF's standard fonts lack; it used to start with an error.
- **Confirm on:** a phone with the keyboard open in Compress and Protect; a long PDF in Organize.

### Mark up on a phone

- **Before:** Undo, Redo, zoom, Save a copy and Done shared a bar at the foot; in Russian at 320 px Done was cut off. The ten tools were 31 px wide.
- **Now:** on a phone the top bar holds Back, Undo, Redo and Save a copy. There is no Done: Back keeps the marks, as Done did. Two fingers zoom with a drawing tool, and Move has the zoom buttons beside its hint. The tools are 44 px or more, in two rows of five, or in one row on its side. A tablet or a middling window shows the tools with their names in two rows of five; the last ones were past the edge. The desktop build keeps the bar at the foot, and its words wrap when the window is narrow.
- **Confirm on:** a phone: pinch while a tool is on, leave with the system's Back, open the file again and see the marks.

### Drawing in a note

- **Before:** Add a drawing on a long note put the sheet below the screen, and nothing seemed to happen. Undo was past the right edge behind Done at 320 and 375 px.
- **Now:** the note scrolls to the new sheet (a jump with reduced motion). Write by hand goes to the nearest sheet when none is in view. On a phone, pen, eraser, Undo and Done are on one line and the inks and widths on the next, each 44 px.
- **Confirm on:** a phone with the keyboard open when Add a drawing is pressed.

## More room and nothing covered in the viewer (`ui/viewer-room`)

Measured with one script in the dev server (headless Chrome) before and after, at 320 × 640, 375 × 812, 812 × 375, 768 × 1024 and 1280 × 800, and as a desktop window 320, 412, 600 and 800 px wide, in English, Russian and Arabic. `tests/e2e/room.spec.ts` keeps the main results.

### The bars in a narrow window

- **Before:** the desktop layout kept the page counter and the zoom in the top bar at every width. In a 320 px window Find and More were pushed off the edge and the file's name had no width. With the window's own buttons in the row (Windows) it also happened at 412 px.
- **Now:** in a window (or half of one) of 720 px or less, the page counter and the zoom are in a bar at the foot, as on a phone, with the side panel's button at its start. The rule is the one that already moved Full screen to the menu. Messages come up above that bar. A window of 480 px or less has slightly narrower window buttons. On the narrowest phones the zoom's label takes the room it needs and no more, so "+" stays on the screen, and the file's extension is left out so the name can be read.
- **Visible change:** yes, in a narrow desktop window. The document gives up one row there and gets every button back.
- **Confirm on:** Windows release at the smallest window, with one and several tabs, and side by side. macOS and Linux at the smallest window.

### The file menu's order

- **Before:** a viewer's own items came first. In a PDF, Print, Share, Rename and Details were about two screens down.
- **Now:** Print, Share (or Save a copy), Open with, Rename and Details are first, as tiles; a PDF has Fill & sign and Mark up in front of them. Then come groups with a heading: "In this document", "More" and "View". Side by side is last. Inside a PDF's Page view are now also Fit width and Whole page (phone), Two pages, Cover, Crop margins and Side lock, because they all set how the pages lie. The Page view row says which of them are on. Tiles take fewer columns when a word would break in two.
- **Visible change:** yes. No item is gone; two pages, cover, crop and side lock are one tap deeper.
- **Confirm on:** a phone: Fill & sign, Print and Share show without a scroll. TalkBack reads the headings.

### Find

- **Before:** on a phone Find was a second row, and at 320 px the field was about 30 px wide. On a desktop it floated over the first line, over Word's note about page breaks, and a sheet's column headers were painted over it.
- **Now:** on a phone Find takes the place of the row with the name, and has two rows of its own at 480 px or less. Back closes it before it leaves the document. On a desktop it is a strip under the bar, and the document starts below it.
- **Visible change:** yes. The document moves down by the strip's height when Find opens on a desktop. Back with Find open no longer closes the document.
- **Confirm on:** a phone: the keyboard opens, Back hides the keyboard and then Find.

### The reading pen, the bar over a selection, and small targets

- **Before:** the pen's bar lay over the first lines, and with one finger drawing they could not be scrolled out from under it. The selection's bar was cut off at 320 px with nothing to say so. Several controls were under 44 px, and a book's note marks were 9 × 22 px.
- **Now:** the pen's two inks and Close are in the viewer's own bar, in place of the zoom where there is no room for both (pinch still zooms). The bars stay while the pen is out. The hint that the ink fades is in the menu row only. The selection's bar has two rows at 480 px or less, and goes to the top when the selection is at the foot. Phone targets are 44 px. `markNotes` in `epub.ts` marks links of four letters or less, and the style sheet gives them a 44 px area; two marks side by side each keep to their own width.
- **Visible change:** yes.
- **Confirm on:** a phone: draw on the first line with a finger; tap a note's mark in a book, and a line of text near one (it must not follow the note by mistake).

### The page counter in Arabic and Urdu

- **Before:** "1 / 3" was laid out right to left and read "3 / 1".
- **Now:** the counter keeps left-to-right order.
- **Visible change:** yes, in Arabic and Urdu.
- **Confirm on:** nothing more.

## The welcome is three slides (`ui/welcome-and-signing`)

- **Before:** four slides (Meet Paperwren, Opens everything, Private by design, Pick a look). The step dots sat in the bottom corner; the current one was a circle stretched with `scaleX`, so its ends were distorted and the gaps uneven. The picture and the words entered with an opacity keyframe. On a phone on its side the picture lay over the title. Skip was in the top corner. The last button was "Start reading".
- **Now:** three slides: what it opens, what it does (sign, scan, mark up), and the look. The pictures are drawn in the theme's colours. "No internet, no accounts, no ads. Your files never leave your device." is under the buttons on every slide. Upright, the picture is above the words; wider than tall, it is beside them. On a short screen the type is smaller, the buttons share a row and the six looks stand in one line, so the words and the buttons are in view without scrolling, down to 320 px of height. The step marker is three equal bars in the middle of the foot, and one accent bar slides between them by `transform`. The last slide offers **Open file**, which ends the welcome and opens the picker, and **Get started**, which just ends it. Skip and Get started are the same button, under or beside the main one, so nothing moves from slide to slide. Swipe, Back, the arrow keys (turned round in Arabic and Urdu), Esc and focus work as before. The test ids `onboarding`, `onboarding-next` and `onboarding-skip` are kept: on the last slide `onboarding-next` is Get started, and `onboarding-open` is new.
- **Entrance:** only `transform` is animated, so words cannot stay unseen if Android WebView holds an animation at its first frame.
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome): 320x480, 320x568, 360x640, 375x812, 568x320, 740x360, 812x375, 890x410 (with a phone's status and navigation bars), 1024x320, 800x1200, 900x560, 1280x800 and 1920x1080; light, dark, Sand; Arabic, Russian, French, Turkish and Hindi; a script that compares the boxes of the picture, the words and the buttons found none lying over another and nothing to scroll; forced colours; swipe with touch events; Back; arrows both ways; Open file asks for a file.
- **Confirm on:** a phone (safe areas, the swipe, the system picker from Open file, coming back from it with nothing chosen lands on Home) and the Windows release (the bar drags the window; the window buttons are clear of the name).

## Cyrillic names in the handwriting faces (`ui/welcome-and-signing`)

- **Before:** Caveat and Great Vibes were declared with their Latin files only. A Russian or Ukrainian name typed as a signature was drawn in the system's own face, so the three choices looked alike. Typed text in Quick note with a Cyrillic letter was shown and saved in Plain, as a picture.
- **Now:** both faces have their Cyrillic files (about 170 KB more in the app, each read only when such a letter is shown). Dancing Script and Patrick Hand have no Cyrillic, so the first choice still falls back to the system's face. Typed text in Quick note is written in Caveat and saved as real text; a line with letters from both files is cut where they change, each piece in its own file.
- **Visible change:** yes, for Cyrillic only.
- **Checked:** in the dev server, "Іван Щербаков" was 268, 264 and 267 px wide in the three choices before and 268, 200 and 191 px after. A unit test saves "Іван Kovalenko" and reads it back from the PDF.
- **Confirm on:** a phone and the Windows release: a Russian name in each choice, and a saved copy with typed Russian text opened in another reader.

## Signing takes fewer taps and leaves the page in view (`ui/welcome-and-signing`)

- **Before:** Fill & sign was in a PDF's menu; the bar's pen icon was Mark up, with the same picture. On a page with a place to sign, a bar over the page offered it. In the editor a signature was chosen or drawn, then the page was tapped, then "Place another" offered the same one again. Save a copy always opened a dialog with nothing to choose. From Tools, "Open editor" had to be pressed after choosing the file. A signature moved by drawing every page again. On a phone on its side the page had a third of the screen.
- **Now, finding it:** the PDF bar has a Fill & sign button. On a page with a place to sign it is a filled button that says **Sign** and goes straight to signing; the bar over the page is gone. Mark up has the highlighter icon it has on Home. In a window narrower than 900 px the button is an icon only. Below 480 px on a computer Mark up is only in the menu, and below 360 px Fill & sign too. The page number and the zoom move to the foot of a narrow computer window (see "The bars in a narrow window"). From Tools, Fill & sign and Mark up open by themselves once the PDF is chosen; "Open editor" is there for coming back.
- **Now, placing:** a signature, initials or a stamp goes onto the page as soon as it is made or chosen: into the form's empty signature field if one is in view, else the middle of what is seen. It can be dragged, or a tap on the page puts it there (once). The tool puts the one used last, or the only one kept, on the page without asking; **Change** on a picked mark shows the others and swaps the picture in its place. "Place another" is gone: tap the tool again. The digital signature is still placed by a tap.
- **Now, saving:** Save a copy saves at once. It asks first only for a form with changes, a digital ID, a PDF already signed, or one with a password or limits.
- **Now, the phone layout:** also used in a computer window narrower than 700 px. What a picked mark or a tool needs (Remove, the hint, Change, Done or Cancel) takes the tools' row, so nothing lies over the page. Done, or a tap on the paper, brings the tools back. On its side, everything is in one row at the top. A message shows above the tools, not over Save.
- **Now, drawing:** the line is drawn from every sample the screen sends, once a frame, with a little of the way ahead. A finger's line is thinner when it is fast, a pen's follows its pressure, a mouse's has one width. The empty pad says "Sign here".
- **Visible change:** yes.
- **Measured** (dev server, page's share of the screen while a mark is picked): 375x812 from 85% (with a hint lying on the page) to 87%; 812x375 from 33% to 87%. Taps from an open PDF to a saved copy, drawing not counted: 7 to 3 on a page that asks for a signature, and 2 with one kept. On other pages 4, or 3 with one kept; one more to put it elsewhere than the middle.
- **Checked in the dev server** (headless Chrome): the whole way in English, Russian, French, Hindi and Arabic at 320x568, 375x812, 568x320, 812x375, 800x1200, 720x700 and 1280x800, light and dark, with a script that compares the boxes of the controls; drag, resize, arrow keys, +, Delete, initials, text, date, tick, the stamp maker, the digital ID's file picker, saving.
- **Confirm on:** a phone (the feel of the line and of a drag, scrolling with a finger past a mark, the keyboard over the Type tab), a stylus with pressure, and the Windows release (the narrow window's bar, the save picker with no dialog before it).

## Reduced motion and zoom (`fix/review-round-1`)

- **Before:** with "reduce motion" on, each zoom step with the buttons, a key or a double tap moved the reader towards the first page (page 7 became page 4 after four steps). The rule for reduced motion gave every element a 1 ms transition of every property, so sizes read right after a change were the old ones.
- **Now:** no transition at all with reduced motion. The point in the middle of the screen stays put while zooming, as with motion on.
- **A page turned right after a zoom** (within a fifth of a second, one page at a time) opened part way down, as the zoom ended after the turn. The zoom now ends first.
- **Quick taps:** each tap on + or - counts, also while the last step is still moving (four quick taps gave two steps).
- **Confirm on:** a phone with animations off, and Windows with "Show animations" off: go to a page in the middle, zoom in four times, and the page number stays.

## The viewer after two readers used it (`fix/review-round-1`)

- **Find.** Before: on a page zoomed in on a phone, "1 of 1" could name a word off the side of the screen (pdf.js puts it 400 px in). Now the page also moves sideways, as far as the word needs and no further. A word found right after the find bar or the keyboard came up also stays in view; the page used to jump back to where it was.
- **Print.** Before: the "Loading" card lay over the question which pages to print, and "Pages 1 to 12" broke over two lines on a phone. Now there is no card while the app waits for an answer (also while the system's print screen is up). "All 12 pages" is first, then "This page", then a range on one line, which starts as the whole document instead of the page on screen. On a phone the keyboard does not come up by itself.
- **Words selected after a tool closed.** Before: after Mark up, Fill & sign, Print or "Highlights and notes", selecting words brought no bar until a zoom. Now it does.
- **Forms.** Before: a tap on a field hid the bars, and the button said "Sign" and opened the signature pad. Now a tap or click on a field opens Fill & sign at that field (a signature field: the pad). On a page with fields to fill in the button says "Fill in" and opens the form. "Sign" stays for a page that only asks for a signature. A form that is already signed, or may not be filled in, is left as it was.
- **Word.** Before: a page fitted to a phone had letters about 7 px high, and the Reading view was only in the menu. Now it has a button beside Find on phones, and the line about page breaks asks "Too small to read?" with a Reading view button when the page is shown under three quarters of its size.
- **The bar.** A file's name takes two lines on a phone held upright. Under 360 px Mark up is in the menu only. "Sign" and "Fill in" are 44 px to the finger. From 900 px the bar shows the words "Fill & sign" and "Mark up"; on a computer, languages with long names show them from 1,120 px.
- **Highlights and notes.** Rows are 44 px on touch. The buttons say what they save: "Save a PDF with the highlights" and "Save as a text file (.md)".
- **A damaged PDF** says to download it again or ask for a new copy, and the bar has no tools that could not work.
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome): 320x640, 375x812, 812x375, 1280x800 and the computer layout at 412, 900, 1000 and 1280, in English and Russian.
- **Confirm on:** a phone (a tap on a field brings up the keyboard and the field stays in view; the system's print screen with no card under it) and the Windows release (print, and the words in the bar).

## Office documents look right (`improve/speed-and-documents`)

### Bold and italic with the real fonts installed

- **Before:** every face of Calibri, Cambria, Arial, Times New Roman and Courier New asked for the installed regular face, `local("Arial")`. On a computer that has these fonts (Windows, Mac) bold and italic text in Office documents was drawn plain. A phone uses the bundled fonts and was right.
- **Now:** each face asks for its own installed face, by its full name and its PostScript name.
- **Visible change:** yes, on computers: bold and italic show, and lines with them break where Word breaks them.
- **Confirm on:** the Windows and Mac releases: a Word file with bold and italic in Calibri and Arial.

### Word files keep what was dropped

- **Before:** these were missing with nothing said: text boxes and shapes, equations, charts, SmartArt, a DRAFT mark, older pictures (VML), a caption's number and other simple fields, moved text, rows and cells inside content controls, the hyphen that does not break, the answers of older form fields. Each page's number was the one the file was saved with. Footnotes counted from 1 again on each page, and a note from Google Docs was listed twice. A list label such as "1.a)" was written "a.a)".
- **Now:** the file's XML is put into words docx-preview reads before it is read (`src/lib/office/docxRepair.ts`), and drawings are boxes of their own (`src/lib/office/docxShapes.ts`). A box beside the text floats to the side it is nearer; one fixed to the page is placed there. In Reading view a box stands on its own line before its paragraph. A chart is drawn as in a deck. One that can't be drawn says "Chart preview unavailable", and any other drawing "A drawing here can't be shown." A shape with no words that is not a plain box or line (an arrow, a callout) is still left out.
- **If a repair fails**, the part is shown as the library first read it.
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome): two made files with all of these, on paper and in Reading view at 390 px.
- **Confirm on:** a phone (an engine before Android WebView 109 has no equations layout: the letters show in a row), and printing a file with a text box and a DRAFT mark.

### Sheets with hidden rows, dates and money

- **Before:** in a sheet with a hidden row or column above or before a merged cell, the merged cell's value and some of its neighbours were blank. A merge that began in a hidden row was not shown at all. A cell's side went by how its value read: dates, "12.50 €", "(1,234.50)" and phone numbers were on the left, and the text "00123" on the right. `[Red]` in a number format was ignored.
- **Now:** what a merge covers is worked out by where the cells show, and a merge that begins in a hidden row shows in what is left of it. Numbers and dates are on the right, text on the left, TRUE and errors in the middle, unless the file says otherwise. The eight named colours of number formats are shown. A CSV has no types and goes by how it reads, as before.
- **Visible change:** yes.
- **Checked in the dev server** with a made file, and by unit tests.
- **Confirm on:** nothing more.

### Text files in older encodings

- **Before:** a text file or CSV that was not UTF-8 was always read as Windows-1252, so Russian, Greek, Arabic, Hebrew, Turkish, Japanese, Chinese and Korean files showed as nonsense until an encoding was picked by hand. UTF-16 without its mark was refused as a kind that is not supported. One broken character in a UTF-8 file made all of it nonsense.
- **Now:** `src/lib/textEncoding.ts` follows the traces each of these leaves in the first 64 KB beyond ASCII. Without a clear one the file is read as Windows-1252, as before. The choice by hand still wins. Central European files (Windows-1250) are not told apart.
- **Visible change:** yes, for such files.
- **Checked in the dev server** with five made files, and by unit tests in eleven encodings.
- **Confirm on:** nothing more.

### Footnotes in OpenDocument text; lists and formulas in books

- **Before:** an `.odt` file's footnotes and endnotes were dropped, both the mark and the note. In a book, the numbers and bullets of a list fell outside the chapter's box and were cut off, and a formula (MathML) was removed.
- **Now:** a note's mark is raised in the text and the notes follow the text, each beside its mark. Lists in a book are set in, so their numbers show. A formula is written anew from a fixed list of MathML parts, with no attributes, and drawn.
- **Visible change:** yes.
- **Checked in the dev server** with made files, and by unit tests.
- **Confirm on:** a phone with an Android WebView before 109: a book's formula shows as letters in a row.

## A copy without its hidden details (`improve/everyone-and-small-features`)

- **Before:** the names, places, dates and software names that a PDF, a picture or an Office file carries were shown in Details, and went along whenever the file was shared.
- **Now:** **Remove hidden details** is the last item in a file's menu, in a recent's menu on Home, and a button in Details. It lists what the file holds, with the values. **Save a copy** writes "name (no details)" and then says what is not in the copy, and offers Share where the device can share. The file itself is never changed.
- **What is taken out:** PDF: the information list, XMP records, private data of the app that made it, the file's ID, and the details inside its JPEG photos. JPEG, PNG, WebP, GIF, HEIC and AVIF: EXIF, XMP, IPTC and comments. Word, Excel, PowerPoint and OpenDocument: the author, company, dates, app, custom properties, thumbnail, and the details inside pictures.
- **What stays, and is said to stay:** comments and marked changes with their names, attached files, and a picture that could not be read. A photo keeps its orientation and its colour profile, so it looks the same.
- **Refused, with the reason:** a digitally signed file (any change breaks the signature), a file locked with a password, and a damaged PDF whose copy could show something else than the page did. A PDF with limits is saved without them, and the dialog says so first.
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome): the bytes of the results were searched for the names, places and dates that had been put in; cleaned pictures (six) and PDFs (twelve) were drawn and compared with the originals, pixel for pixel, and matched.
- **Confirm on:** a phone and the Windows release: save, then Share from the dialog. A HEIC photo straight from an iPhone (the test HEIC has no details in it).

## Easier with large text, a screen reader or a long language (`improve/everyone-and-small-features`)

- **Pictures inside documents** (Word, OpenDocument, Excel, PowerPoint, EPUB) had no words for a screen reader. They now have the ones the file gives. A picture without any is passed over.
- **Tabs:** a document on show is a `tabpanel` named by its tab, and the tab points at it. A document open alone, with no row of tabs, is not.
- **Settings:** a choice that would be cut at large text takes the next row; the moving highlight is gone, since it can't follow a second row. The eleven languages are behind one row that shows the current one.
- **Home on a phone:** the tool tiles go to two in a row when their words need it. Their words are 12.5px, from 11.5px.
- **Fill & sign on a computer:** in a window from 1100 px wide the last tools were cut off, on Windows up to 1300 px in English and 1500 px in Russian. Until all of them fit beside the title they now have a row of their own (41 px of height).
- **Details of a PDF:** its dates are in the reader's own time. The time zone in the file was ignored before.
- **Visible change:** yes.
- **Checked in the dev server:** text at 130% and 200% made larger by the test, not by Android; 320 and 375 px; Arabic, Urdu, Russian; a forced-colours theme; Tab through Home, the viewer, its menu, Fill & sign and Settings. The sign tools were measured in all ten languages from 700 to 1600 px, with and without the window buttons Windows has.
- **Confirm on:** a phone with the largest system text, TalkBack, and Narrator or NVDA on the Windows release.

## Messages say what to do next (`improve/everyone-and-small-features`)

- **Before:** many messages only said that something failed, or used words such as "outline", "lossless", "locate", "rights management" and "forget".
- **Now:** each says the next step ("Try another folder, or free some space."), in plain words. "Forget" is "Delete" for saved signatures and stamps, "Locate file" is "Choose the file again", "outline" is "contents list". What each button does has not changed.
- **Visible change:** words only, in all ten languages.
- **Confirm on:** someone who reads each language, for the new sentences.


## Mark up and Fill & sign, after two people tried them (`fix/review-round-1-tools`)

- **Mark up's tools, before:** ten pictures with no words on a phone, the drawing marker under a highlighter's icon, the pen in hand. **Now:** Highlight text, Pen, Note, Text and Eraser, each with its word; Move, Marker, Underline, Strike out and Measure are in **More**. A computer window from 1200 px shows all ten. Tapping the tool in hand puts it down. From Tools and Home it opens with Highlight text in hand.
- **Mark up's bars, before:** 37% of a 320 x 640 screen, and up to five lines of hint. **Now:** the way out, Undo, Redo and Save on top, the tools at the foot, what the tool needs in a row over them. The hint is short, and goes once the tool has been used.
- **Two fingers** zoom and move the page in both tools, with the reader's own gesture code. What the first finger had begun is taken back. A note, a text or a corner is put down when the finger lifts, not when it lands.
- **Highlighting on a touch screen:** a finger along the line marks, a finger up or down scrolls.
- **Typing in a small form field** zooms in until the words are 16 px, and brings the field to the upper part of the screen, over the keyboard. A small field answers a tap up to 22 px from its middle, and never past half way to its neighbour.
- **A placed item:** its round handle is outside the corner, and Remove is in the bar on a tablet and a computer too, so neither covers words.
- **Save a copy** in Mark up saves at once, as in Fill & sign. It asks first only when there is something to say (a signed or protected file). Both say "The original is unchanged."
- **Tools:** what a tool saved is said once, in the row over its button, not in a passing message as well. Compress shows the file's size now. Organize says "11 of 12 pages". The number of a scanned page is under its picture.
- **Home in a narrow computer window:** "Open file" keeps its words. The app's name gives way.
- **Words:** the signature's tab "Type" is a verb in every language; the file's details say "File type".
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome with touch): 320 x 640, 375 x 812, 812 x 375, 768 x 1024, 1280 x 800 and a 412 px computer window, in English, Russian and Arabic; two fingers sent as touch events; frame times while drawing with the processor slowed four times.
- **Confirm on:** a phone: two fingers in both tools, a stylus, the keyboard over a form's last field (no real keyboard was tried), the list of a small choice field opening on the first tap. The Windows release: Ctrl and the wheel in both tools.

## After the second round of two readers (`fix/review-round-2`)

- **A press beside a box, before:** it closed the box and threw away what had been typed or drawn. **Now:** a box with words or a drawing in it stays, and only the keyboard goes. Escape and Back keep a note, as Done does. Only Cancel throws it away. An empty box closes as before.
- **Typing in a form on a phone:** the page comes closer only as far as leaves the field's label in sight, and goes back to the reader's own zoom when typing ends, unless they zoomed meanwhile.
- **A new note** has the cursor in it. A tap on the blank of the page writes on from the end.
- **Highlight, Underline, Strike out:** a tap marks nothing (it marked one letter before). A tap on a mark offers its colours and Remove.
- **Fill & sign and Mark up from Tools:** after a save, the page says under what name, with its steps ticked. The button says "Fill & sign" or "Mark up", not "Open editor".
- **Any tool:** changing a choice takes the last "Saved as" away.
- **Remove hidden details** is found from the search on Home and in Tools, and asks for the file.
- **Highlights and notes** also lists what is saved in the file itself.
- **Compress** offers only sizes below the file's own.
- **Read text:** a message comes up over the buttons, not over Back.
- **Scan** on a phone on its side shows its buttons without scrolling.
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome with touch, 320 and 375 px; the notes and the signature box also as a computer window).
- **Confirm on:** a phone: the Back button with a note half written, and moving between form fields with the keyboard's Next.

## After the third round of two readers (`fix/review-round-3`)

- **The place in a long book, before:** a share of the whole height. Chapters not yet drawn were guessed at 800 px, so the same share was another chapter each time: left in chapter 25, opened in chapter 9. **Now:** the chapter and the share of it, for the remembered place and for bookmarks, in a book and in a Word file. A place kept by an older version is read as before. Turning on sideways pages and back keeps the same words.
- **A chapter not yet drawn** is guessed from how much it says, so the progress line is right from the start.
- **Zoom's + and - buttons, before:** about the middle of the screen, so two presses on a phone took the words off it. **Now:** from the top corner the reading starts at. A picture still grows from its middle, and two fingers from between them.
- **Sign:** the signature is put on the line drawn for it, where the page's words say "Signature", and the page scrolls to it. Without such a line, in the middle as before.
- **A scan, before:** a notice lay over the page. **Now:** a "Read text" button in the bar, where "Sign" is on a page to sign. On a phone it takes Find's place, as a scan has no words to find.
- **A phone on its side:** the scan editor and Read text have the page on one side and the choices on the other.
- **A computer used by touch:** 44 px targets, and Remove 24 px or more from Change.
- **Find in a sheet** puts the row well above the strip with its value.
- **Slides:** notes under a slide are 14 px or more at any size. In Presenter view on an upright phone they scroll in their own box.
- **A note:** Enter in the title goes to the text. Locking says when the note closes.
- **Mark up on a wide screen:** no "Done" beside "Save a copy". Back does what it did.
- **Split:** the box says "Each of these pages" once pages are typed. A page the file does not have is named.
- **Unlocking "x (locked).pdf"** saves "x (unlocked).pdf".
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome with touch at 320, 375, 640x320 and 812x375, and as a computer window), with a book of 40 chapters.
- **Confirm on:** a phone: a long book left and opened again, and the keyboard's Next key in a note's title.

## After the fourth round of two readers (`fix/review-round-4`)

- **Text typed in Fill & sign, before:** one line as long as what was typed. Past the page's edge it was cut off on the screen, and in the saved copy it lay outside the page. **Now:** it breaks at the page's edge, moves in when begun close to it, and is saved line by line as it is seen. While it is typed on a phone, all of it is on the screen.
- **After Save a copy in Fill & sign, before:** the unsigned file again, and a message. **Now:** the signed copy opens over it, with the signature in sight. Back goes to the original. In a browser, where a saved file cannot be opened again, it is as before.
- **Copies made by the tools** (signed, scanned, merged and so on) are in Recent files, unless those are turned off or the copy could not be opened again. The card that says where a copy went has Share beside Open.
- **Where a signature lands:** on a line drawn on the page too, over its label or after it. Before, only a line made of characters counted. The edge of a table's box does not count.
- **A file whose first page asks for no signature:** Sign on that page looks at the last 30 pages, from the end, for one that does. It goes there and says so. From any other page it signs the page in view.
- **Home on a phone:** a name takes up to three lines, so "(signed)" can be read. Add folder and Sort are beside "Recent", and the kinds of file have the whole width.
- **Highlighting** takes whole words, except in scripts written without spaces.
- **Where a highlight ends, before:** every letter was taken to be as wide as the next, so it ended up to a letter off, or took a neighbour word. **Now:** letters have the widths of a common face, and one counts when more than half of it is in the drag.
- **An Arabic, Urdu or Hebrew form on a phone, before:** tapping a box showed its left end, with the label off the right of the screen. **Now:** the side the label is on is read from the page's words.
- **Right-to-left text of several lines** is saved with its lines meeting at the right, as shown.
- **A heading "Signatures"** is not taken for the place to sign where the page has lines to sign on.
- **A form's answers in Arabic, Urdu, Russian, Chinese, Hindi and other scripts, before:** the PDF's own font lacks their letters. Kept as fields, each reader's app drew them its own way, or not at all. Made part of the page, they were saved as question marks. **Now:** such an answer is drawn as a picture in its box, on the right for a right-to-left one, and the field keeps its text. If it cannot be drawn, no copy is saved and it says so.
- **Change, on a placed signature, before:** each new picture was fitted inside the last, so after a tall one a wide one was a speck, and was saved so. **Now:** all are fitted into the place the first one had, until the reader moves or sizes it.
- **Arabic letters on Windows** use Segoe UI and its bold by name. At the heaviest weight an Urdu page fell to a calligraphic face too small to read.
- **Typed text opened again** has the cursor after its last letter. In a right-to-left language the box being typed in stays on the screen.
- **Tapping where a signature should go** keeps its size, and puts it on the line there if there is one.
- **A contents page** ("4. Signatures ..... 5") is not taken for a place to sign.
- **Mark up's text** begun close to the right edge moves in, rather than running down in single words.
- **Mark up** opens at the reader's zoom and place.
- **A form:** Enter goes to the next box. Ticking a box after typing keeps the page as close as it was.
- **A kept signature in the list, before:** one taller than about a third of its width ran over its own name and bin. **Now:** it is made to fit over them. Initials and stamps use the same list.
- **Typing in a field wider than the screen:** the field ends at the screen's edge while it is typed in. Before, the browser moved the page to show the cursor, and the field's label went off the screen.
- **Comments** in a file with none, when the reader has marks of their own, shows the way to them.
- **Visible change:** yes.
- **Checked in the dev server** (headless Chrome with touch at 320, 375 and 812x375, and as a computer window). The saved copies were read back. Opening a saved copy was checked with a stand-in for the system's save window.
- **Confirm on:** Windows and a phone: save a signed copy, see it open, go Back, and find it on Home.

## A scan with pages of many sizes opens again fitted (#130)

- **Before:** the page came back, but "Fit width" had been worked out for the first page. A wider page ran off the right side of the screen.
- **Now:** once the sizes of the pages are known, the kept fit is worked out again for the page the reader is on. A zoom set by hand is left as it was.
- **Visible change:** yes, for PDFs whose pages differ in width, as phone scans do.
- **Checked by** a browser test, and on an Android 14 emulator in CI with a made-up scan of 30 pages.
- **Confirm on:** a phone, with a scan made by a scanner app.

## Pictures on slides and in Word (#157)

- **A picture's kind, before:** read from the end of its file name. One named `.jfif`, `.jpe` or `.dat` was left out, and a shape filled with it showed its flat style colour. **Now:** the bytes decide, and the name only where they do not tell. A bitmap wrapped in an EMF or a WMF is shown.
- **A TIFF on a slide or in a Word file, before:** a broken picture. **Now:** its first page is drawn.
- **A picture put into a placeholder, before:** left out, because its place is in the layout and not on the slide. **Now:** it is where the layout puts it, in the frame the layout gives it.
- **A picture that fills a table's cell, before:** left out. **Now:** it is there.
- **A background picture that comes from the theme, before:** white. **Now:** the picture.
- **LibreOffice files (.odt, .odp), before:** a drawing saved as SVG, EMF or WMF was left out, though LibreOffice saves a PNG of it beside it. **Now:** the SVG is shown, or that PNG.
- An EMF or WMF that is a real drawing still shows a box that says "Image". A shape filled with one now shows that box too, not its flat style colour.
- **Visible change:** yes.
- **Checked by** unit tests, and by browser tests in CI (headless Chromium). It is not confirmed that these are the pictures the report lost: its file was not attached.
- **Confirm on:** a phone and Windows: a deck made from a template with picture placeholders.

## Word files lined up as Word has them (#157)

- **Tabs, before:** measured on the page as the screen shows it, and written as if it were at full size. On a phone, where a page is drawn at about half, a header's right end, a "Name / Date" line, a contents list or a signature line stopped well short of its place. A hanging indent sent a tab the wrong way at any size. **Now:** each paragraph says how large it is drawn (`src/screens/viewer/docxTabs.ts`). Decimal tabs and leaders work. In Reading view and on narrower paper a right tab ends at the edge of the text.
- **Right-to-left paragraphs, before:** "left" was the left side. **Now:** it is the side the line starts on, as Word draws it. Arabic, Urdu and Hebrew files change sides.
- **Sections, before:** one that starts on a new page carried on down the same one, and a page turned on its side was drawn on the page before. One that names no header or footer had none. **Now:** each starts its own page, on its own paper, under the header and footer it carries on (`src/screens/viewer/docxLayout.ts`). A file with sections can have more pages than before, so a place kept in one can open a page or so away from it once.
- **Floating tables and pictures, before:** every floating table went to the left, and a picture started beside the line it was anchored in. **Now:** a table keeps its side, and a picture starts beside its paragraph's first line.
- **Bullets, before:** Word's usual ones are given in fonts only Windows has (Symbol, Wingdings), so a phone, a Mac or Linux showed nothing, or an empty box. The same went for ticks, boxes and signs put in from those fonts. **Now:** they are the characters they stand for, where they are known.
- **Lists, before:** items had the space of full paragraphs between them, though Word's list style asks for none, and the words after a number started short of the lines under them. **Now:** as Word has them.
- **A paragraph with no style of its own, before:** the font and size of the document's usual style were lost to the file's defaults, so body text and lists could differ. **Now:** both have it.
- **Reading view, before:** a header was cut off at the top, a footer could be missing, and a wide table lost its last columns. **Now:** both are there, and such a table moves sideways by itself.
- **Reading view, tabs, before:** a header or a line to sign, set for paper, broke across lines on a phone. **Now:** it is drawn closer together, on one line where its words fit.
- **Reading view on a computer, before:** the text sat at the window's left edge. **Now:** it is in the middle.
- **Hyphens, before:** words were broken in two, which Word does only when asked. **Now:** only in Reading view.
- **A page on its side, on a phone:** it is drawn as wide as the others, not the others smaller.
- Not done: text frames, and Word's own line and page breaking, which depends on its fonts.
- **Visible change:** yes.
- **Checked by** unit tests, and by browser tests in CI (headless Chromium) on files made for it. The report's own file was not attached.
- **Confirm on:** a phone and Windows: a letter with a header, a form with a signature line, a report with a page on its side, a file in Arabic or Urdu, and the same files printed.

## Fill & sign · Duplicate, Undo and Redo (#166)

- **Before:** a mark could not be copied, so a form with the same date in six places took six dates. Fill & sign had no Undo: a mark deleted by mistake was gone.
- **Now:** a picked text, date, tick, stamp or drawn signature has **Duplicate** beside Delete (Ctrl+D). The copy has the same look and size, lies a little beside the first one, inside the page, and is picked. It goes where the page is tapped next, on any page. A text with no words yet cannot be copied. Undo and Redo (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z) step through marks put on, changed, moved and deleted, up to 100 steps. A text and what is typed in it are one step.
- A digital signature has no Duplicate and is no step of Undo: it goes with the ID that signs. Answers in a form's own fields are not steps either; a field has the system's own Undo while it is typed in.
- A PDF whose author does not allow marks shows none of the three.
- **Visible change:** yes.
- **Checked by** unit tests (`src/screens/tools/itemSteps.test.ts`) and browser tests in CI (`tests/e2e/duplicate.spec.ts`, headless Chromium), which read the saved copy back.
- **Confirm on:** a phone and Windows: the row of buttons with large text, a copy dragged by touch, and a saved copy opened in another reader.

## Batch 1 · Notes, backups and PDF marks (PW-01 through PW-06)

The [implementation checklist](docs/audit-follow-up.md) maps each finding through PW-87 to its remaining checks.

### PW-01 · Editing one note in two windows

- Each editor remembers the version it opened. If another window saves, deletes or locks that note, an older edit cannot replace it or remove its lock. This also applies when erasing the last word.
- The editor offers Keep editing, Discard and Save a copy. A protected draft needs a locked copy. A failed save can be retried. Pressing Back again no longer discards the draft.
- **Confirm on Windows** with two windows open on one note. Save, lock or delete in one. Edit and try Delete in the other. Keep a copy, reopen both notes and check which require a password. Repeat with a failed write and a second Back on Android.

### PW-02 · Making and restoring a backup

- A failed read of a listed note, its required lock or saved marks stops the backup. A failed repair hides the Notes list and offers Try again so old words cannot appear beside a locked note.
- Restore accepts versions 1 through 3. It checks the affected notes and marks before writing, keeps newer local work and skips a plain copy of a locked note. An interrupted restore can leave some records saved. Notes remembers the affected IDs so it can rebuild the list. Retry the same file to finish.
- **Confirm on Windows and Android** with old and current backups. Interrupt a restore between a note and its list, reopen Notes, then retry. Check for duplicate rows, exposed titles and missing marks. A failed read must never produce a success message.

### PW-03 · Editing PDF marks while the store is unavailable

- A missing record means a new document. A failed read blocks saving until a retry succeeds. The editor keeps pending ink, notes and scales and merges them with the marks it reads. When both copies of a note have changed, both texts are kept. When both windows change the same page scale, the local edit wins.
- **Confirm on Windows and Android** by delaying or refusing a read. Draw, type in a highlight and in the document note, then retry. Undo the new stroke and reopen the PDF. The earlier marks and both notes should remain. Also try editing the PDF in a second window before the first has refreshed.

### PW-04 · Checking a backup before saving it

- **Back up notes and PDF marks** works even with no notes. Review the number of notes and PDFs with marks before choosing Save. The backup contains the marks, including document notes and scales. The PDF files stay where they are. Locked notes stay sealed.
- Backup waits for pending PDF edits in this window. It checks the lists, each record and the lock information. Empty backups and failed or inconsistent reads stop before the file picker. Try again reads the records afresh. A first save records its ID so an interruption cannot silently hide the new file.
- Desktop backups need a new filename. Selecting an existing file leaves it intact and offers another attempt. Android uses the system's create-document picker. A browser reports that the download started.
- **Confirm on Windows and Android** by restoring marks alone and then a mix of plain notes, locked notes and marks on a fresh profile. Compare the counts and open the restored files. Refuse one read at a time, cancel the picker and retry. On desktop also choose a previous backup and check its bytes.

### PW-05 · Recovering a note when saving fails

- Keep editing cancels the pending exit. Try again saves the latest changes. Discard is explicit. Save a copy makes a one-note backup with a new ID so it can be restored beside the original. A locked copy needs the Notes password to open. The draft stays available after the file picker closes.
- If Notes locks during a failed save, it hides the editor and seals the draft in memory. If sealing itself fails, the editor stays hidden in memory. Both paths require the password to resume. This temporary copy cannot survive an app restart. Save a recovery file before closing the app.
- **Confirm on Windows** with a full disk. Try Back, Escape, Ctrl+W and closing the window twice. Edit between attempts, then retry or discard. **Confirm on Android** by opening and cancelling the picker, pressing Home and waiting for automatic locking. Check that the password is needed again and that the recovery file contains no readable locked text.

### PW-06 · Clearing the last word or stroke

- Only a never-saved blank draft is skipped. Clearing a saved note keeps its row, drawings and lock. An untitled blank row says Note. Delete still asks for confirmation.
- **Confirm on Windows and Android** by clearing text, entering only spaces and erasing the last stroke. Wait for autosave, leave and reopen the app. Repeat with a locked note, then cancel and confirm Delete.

These are checks for CI and devices. No builds or tests ran locally for this batch.

## Audit follow-up · Restart, privacy and navigation

### PW-07 to PW-11 · What stays on the device

- A desktop update reserves one window. It waits for pending saves before downloading, installing and restarting. An unknown window count or failed write stops it. **Check on Windows, macOS and Linux** with two windows, a late New window request and a failed save during download. Retry after the data is safe.
- Settings counts and clears PDF marks and recognized text separately. Undo affects only the chosen group. An interrupted clear leaves a list of IDs. A later read finishes the deletion if the original state could not be restored. A delayed save from before Clear cannot put the old content back. Backup and recovery can now find records left off an index.
- Removing a saved signature or stamp deletes its stored picture. Undo holds it in memory. **Check on desktop and Android** by stopping the app during each deletion, then reopening the same file and its tools. Also clear from a second window while drawing or reading a scan.
- The first Notes password must win a conditional write. If its saved identity changes, the old session closes. **Check in two desktop windows** by setting different passwords at once. Reopen each protected note with the winning password after a restart.
- Save a copy protects source files even after their tab closes and while another window has them open. **Check on desktop and Android** with the original, a different name for the same file, a second window and a genuinely new destination.

### PW-12 to PW-18 · Export contents

- Page selection accepts spaces around a dash and localized digits. A dash alone is invalid. Check the count, endpoints and repeated pages in both PDF and ZIP exports. Page-only exports leave out whole-file attachments unless requested.
- Flattening must finish before the app can offer a flattened file. Incomplete field discovery is visible. Clearing an optional choice is distinct from selecting an empty export value. Changes made while exporting stay in the editor.
- Photo PDFs remove camera details while keeping orientation and color information. Office cleaning handles alternate XML encodings.
- **Check on desktop and Android** with filled forms, attachments, reflected photos and Office files in different encodings. Open the output in another reader. Inspect its editable fields, attachments, metadata and page order. Delay an export and edit again before it finishes.

### PW-19 to PW-26 · Work across windows and apps

- Leaving or hiding Notes invalidates a password check in progress. **Check on Android and desktop** by opening a protected note, covering it during unlock and returning. No preview should appear without another unlock.
- File identity includes how the file was opened and its full address. Unambiguous bookmarks migrate from older IDs. Undo can restore a displaced bookmark. At the limit, manage existing entries before adding more.
- Recent-file removal waits for the stored list. When removal fails in the missing-file dialog, the dialog stays open. Try again repeats just the history change. Undo holds copies and access. Cleanup can wait until only one desktop window remains or the next start. It rechecks the current list and open documents.
- Reopening the last document requires history and an idle first window. Choosing a different task cancels it.
- A busy dialog keeps Back and Escape until it closes. Two Escape events before unmount cannot pop the underlying screen. A fresh press after dismissal can leave it. A covered editor does not handle the new document's Back. Incoming Android files wait for modal dialogs. The viewer arrow and system Back wait for saves before returning to the caller.
- **Check on desktop** with the formerly colliding paths, 500 bookmarks, a full disk, a fresh second window and a failed permission release. **Check on Android** with cold and warm Open with, multiple shares, delayed writes, repeated Back, and a note or tool underneath. Verify the previous screen and the final reading position.

## Audit follow-up · Documents and reading

### PW-27 to PW-35 · Forms, photos, scans and signatures

- Signing describes the appended signature without promising that prior signatures are valid. Check all signatures independently. Keeping a signature or stamp for later is opt-in.
- A failed item in a multi-file operation requires retry or an explicit skip. Mark labels wrap and oversized text requires correction. Auto crop supersedes the applicable manual crop. Undo restores it. The selected OCR scope limits displayed, copied and exported text.
- A second pointer cannot finish the first pen stroke. Transparent scans use white paper.
- **Check on Android and desktop** with a delayed middle input, rotated forms, older signatures, a long multilingual label, mixed manual crops, alternating scan languages and a transparent PNG. Inspect the exported files and test touch with two fingers.

### PW-36 to PW-46 · Sheets, slides, books and print

- Sheets calculate from numeric values, limit large clipboard expansions and move past merged cells. Hidden slide content stays out of public output. Present starts on a visible slide. Legacy image references have separate regression cases. Word retains cached section page counts. Charts with more than one doughnut ring show a limitation until all rings can be drawn.
- EPUB navigation stays in its own pane. Find excludes hidden style text and reports limited results. PDF printing distinguishes the original from marked or rotated output. Text and Word print paths account for long content and charts.
- **Check in desktop split view and on Android** with formatted percentages, a sparse far corner, merged cells, hidden first slides and repeated images. Open two books with the same anchors. Compare exported and printed pages with a trusted reader. Include hidden marks and a failed page render.

### PW-47 to PW-58 · Interrupted work and resources

- A failed thumbnail stops retrying until re-entry. Stopped speech cannot start from a late callback. Provider reads are bounded. Interrupted pickers, saves and camera work have recovery or interruption states.
- Removing the only unsaved camera page asks for confirmation. An interrupted camera capture can be recovered for up to one hour. Process recovery does not restore the entire unsaved scan session. Inaccessible folders, crash-detail sharing, volume controls and delayed crop previews have distinct handling.
- Note PDF export encodes and releases pages in sequence. Cancel stops at a processing boundary. Reader warmup and alias comparisons stop scheduling when hidden. Leaving captures the latest position before storage flushes.
- **Check on a low-memory Android device** with a slow provider, rotation, activity recreation, a revoked folder, stopped speech, an interrupted scan and a long handwritten note. Verify both volume buttons. Inspect the clipboard after cancelling crash sharing. **On desktop** check rapid tab changes, hidden windows and page positions after reopening.

### PW-59 to PW-69 · Accessible controls and language

- Keyboard focus reveals fullscreen controls. Reading controls show the selected state. Code colors and print colors have separate contrast checks. Photo trim and tab movement have button alternatives. A cancelled sheet drag returns to rest.
- Shortcut resets avoid duplicate assignments. Search filters clear with their controls. Localized examples, plural forms, units and Yesterday follow the active language and calendar. Picture navigation keeps nested folder context.
- **Check on desktop and Android** with keyboard only, touch, large text, forced colors, a dark theme and right-to-left text. Test a sheet drag interrupted by the system, then Close and Back. Verify folder navigation after picking the same picture by a different route.

## Audit follow-up · Release and public information

### PW-70 to PW-78 · Release and verification

- Publishing uses staged artifacts, signature checks and a resumable draft. Public Android builds require a matching `ANDROID_SIGNER_SHA256` certificate fingerprint in the `release` environment. Google Play promotion is a separate operation. See [development](docs/development.md#builds-and-releases) for prerequisites.
- **Check in an authorized CI run** by interrupting one platform job, retrying the same release and withholding the expected signer fingerprint. Confirm the public listing stays unchanged until complete. Inspect emulator Back evidence, screenshot inputs, fixture regeneration and browser timing reports. Do not publish a test build.
- **Check desktop tabs** by dragging a middle tab to either end. Repeat with the tab menu and Ctrl+Shift+Page Up or Page Down. The selected file stays selected. Drop several files at once and check every result. Compare the picture areas in signed copies with an independent renderer.

### PW-79 to PW-87 · Site, maintenance and sharing

- Public guidance explains what uninstall can leave behind. Check platform and download information against the actual release assets. The skip link moves focus. The mobile navigation, small labels and compact pull interactions have updated behavior.
- Page selectors share a parser. Android requests and caller exits have explicit completion paths. Export summaries show the relevant choices before a file is shared.
- **Check the website** at 320, 375, 599 and 600 CSS pixels with keyboard and touch. **Check the app** with the same range in each tool, cancelled Android requests and a file containing attachments. Compare what the summary promises with the actual export.
- For PW-85 compare [route, signing and print captures](docs/development.md#before-removing-styles-components-or-fonts) before keeping the source cleanup. For PW-87 use the [export worksheet](docs/export-review.md) to evaluate the prototype.

These are expected behaviors and verification steps. Builds, tests, device checks, release rehearsals and performance measurements remain outstanding.

## Second review of PW-01 through PW-87

The [checklist](docs/audit-follow-up.md) covers all 87 findings. These checks target failures found when following one action across screens and windows.

### Keeping work after an interruption

- **Windows, two windows** — Edit a note just before the other window locks it. The first window hides its text. Unlock to recover the draft or save a protected copy. A second password cannot take over a sealed collection. Interrupt an edit and a deletion separately. Reopen Notes and check the body and the list. Edit and removal records contain note IDs.
- **Windows and Android** — Fail Clear, then immediately save a different setting. Restart and check that the failed change stayed out of storage. Clear marks or recognized text in one window. Make new marks or run OCR in the other before Undo. The later work must survive, even with a clock change.
- **Desktop** — Start an update with another window opening. A failed reservation stops installation. Fail the restart after installation. Try again should restart without downloading or installing twice. Hide the window before the startup check and open a dialog on return. The check waits for both to clear.
- **Desktop** — Move a tab during another window launch, a failed position write and a file rename. A failed move keeps the tab. During a successful move, try saving over the original and a hard link from another window. Neither file should change.
- **Android** — Remove a recent file, interrupt deletion, then reopen. Check access after Undo, a failed list write and a retry. Reduce the history limit while a large copy is open. Cleanup waits for the copy and pending Undo. When an older copy loses its grant, the copy and its thumbnail stay available.
- **Browser preview** — Pick two different files with the same name, size and modification time. Both should remain readable. A fresh picker selection can create another entry because the browser hides the path. Opening the same folder item or Recent again reuses the entry.

### Navigation, saving and reading

- **Android** — Send two files while a sheet is open. Close it and press Back through both documents. Repeat with a pending Discard question. For a warm handoff, delay the last save and press the viewer arrow twice. One successful save returns to the caller. A failed save leaves the document available to retry.
- **Desktop and Android** — Let the lower of two dialogs close first. Tab and Escape should stay with the remaining dialog. Cover a note or a tool with a file and return. Only the visible control should take Back. Cancel a pen, trim or tab drag with a second pointer present. No other pointer can finish it.
- **PDF tools** — Switch inputs while the signature check is pending. Wait for the warning before saving. Reopen cleared choices and duplicate radio labels. Inspect rotated text, file pins on excluded pages and attachments in every ZIP member. Cancel flattening or change the OCR range before retrying. Check the file against the export summary.
- **Desktop readers** — Cancel PDF printing during page loading. Close a deck just after advancing a slide. Check sparse charts and renamed Office metadata parts in a second reader. Inspect cleaned photos for repeated metadata and check mirrored orientation. Try fullscreen with touch, then keyboard.
- **Android** — Interrupt a provider read, a camera capture and a save in separate runs. Recovery should leave the next picker usable. A partial folder listing must say so. Stop speech during startup and while losing focus. Confirm that a volume key released after a screen change does not advance another page. Check the crash preview for private paths and personal text.

### Language, site and releases

- **Desktop and Android** — Search Home, open a saved folder and return. Each view has its own query. Try an unsupported language with a similar prefix to a supported one. Compare the Spanish and French watermark examples with the displayed stamp. **On macOS**, record a shortcut and check Find Next, fullscreen and menu commands again after closing the editor.
- **Website** — Try reduced motion, forced colors, large text and slow images. Change themes and cancel the compact preview gesture. Compare the release tag, version and filenames. A missing or mismatched download must stay unavailable.
- **Authorized release runners** — Resume a complete private draft with its original artifacts. The desktop retention window is 30 days. If an artifact is missing or changed, publication must stop. Check the signing certificate, architectures, version and emulator foreground app. Review first-attempt timing and retry counts separately.

## Follow-up for PW-78, PW-85 and PW-87

- **PW-78, Chromium CI** — Check the saved reading position after close, zoom and spread changes, a saved highlight, presenter idle controls and file changes. Compare four complete shards on the same runner settings. Separate cold and warm Chromium downloads. A failed first attempt that passes on retry still counts as a retry. Partial reruns and mixed cache states must stay out of the history. Compare case lists and skips as well as the slowest shard.
- **PW-85, website** — Inspect `website-browser-report` on a site pull request. Check generated pages, the 404 page and the separate verification file. Compare font loading, icons, focus, scrolling and print. The Windows preview should scale up on desktop and stay full size with reduced motion.
- **PW-85, desktop and phone** — Review `signing-coverage` from a manual Test builds run. Check all three pen widths, their accessible group name, placement and the save review in each language. Compare both printed pages of the saved form, including the rotated page. Confirm native print preview and Android inset handling separately.
- **PW-85, CI** — Check that each signing report records the pen toolbar before the browser reloads. Desktop reports should also show the print styles used by the reopened copy. Neither phase should contain the retired pen label.
- **PW-87, desktop and Android** — In Extract, repeat a page and toggle attachments. Check the page order, ZIP members and attachments in each copy. In Merge, keep a password warning visible with Details closed. In Fill & sign, compare a flattened form with an editable copy. Check local notes and highlights are identified as excluded. Check Mark up distinguishes editable marks. Check Crop and searchable PDF warnings show the correct output page count. Ordinary saves still take one action. Try keyboard and screen reader navigation, including cancel and retry.
- **CI and packaging** — Open the generated spreadsheet fixture. Confirm the release job refuses an incomplete or changed upload on retry. Check Android folder reads when a provider supplies no cursor, bridge annotations, SDK declarations and page alignment of packaged native libraries.
- **Viewer and navigation** — Open a multi-page document on desktop and Android. With volume keys enabled on Android, confirm they turn pages only while the viewer owns input. Open search and a drawing tool separately to check both release the keys. On startup, open Settings and return Home immediately. A pending reopen should stay cancelled.
- **Desktop slides** — Open a three-slide deck. Right should move from slide 1 to 2. Page Down should reach 3 and Left should go back to 2. Bookmark this slide. With reading positions enabled, close immediately after a turn and confirm the same slide opens again.
- **Desktop page numbers** — Press G and immediately type a page number. The first digit should replace the current number. Try a two-digit page and press Enter. The whole number should apply and focus should leave the field. Check that a first click also selects the current number.
- **EPUB on Android** — In continuous mode the volume buttons should adjust sound while side taps scroll. Switch to sideways pages. Each volume press should turn one page. Back should return the buttons to sound control.
- **EPUB on desktop** — Open the same book in two panes and follow a distant footnote in the right pane. Its text should be visible after the chapter loads. The left pane should stay in place.
- **Android emulator CI** — API 30 should explain the unsupported WebView and collect only the app's logs even when the image lacks a user ID filter. API 31 and 34 must leave onboarding, show the exact text sent on each launch and return to the caller on Back. Start the warm case in a fresh process and check that it survives Back. On timeout, capture the app's screen only when the focused window and activity agree. A missing log or app crash still fails the job.
- **Android 12 emulator** — Keep one UI Automator session across app launches. Check that a missing screen or an unacknowledged request cannot reuse the previous screen. On Android 14, confirm the emulator uses ANGLE and cold Back leaves no crash report.

## Italian interface

- **Desktop and Android** — Start with Italian as the device language. Choose Italiano in Settings and reopen the app. Confirm that a new scan defaults to English and offers only the ten bundled OCR languages.
- **Desktop and Android** — In Organizza le pagine, move a page with Sposta prima and Sposta dopo. Rimuovi should leave that page out of the copy. Check that Digita opens the signature name field and that clearing recent history leaves the files in place.
- **Screen readers** — Check that PDF page names follow the interface language and keep custom page numbers. On a phone, the Word zoom button should announce Adatta alla larghezza once at the default scale.

## Review checks for #157 and #166

- On desktop, duplicate text and press Escape. Click elsewhere on the page. The copy should stay where it is. On a phone, select another mark and tap the page. Check that the copy stays put.
- On desktop and Android, open a slide deck with a truncated WMF. The other slides should still open. Close a deck while its TIFFs load and check that the viewer releases its image URLs.

## Tools and reading controls

- On a phone and desktop, scroll down the tools list. Open Add a password and check the file picker is visible. Back should restore the list position.
- On a phone, resize a PDF or Word view and drag the page handle immediately. The new page should stay in view. Check the gap above the Word notice and that long names keep their extension together.
- In Arabic and Urdu, check that contact numbers align with their labels, Find is in the top bar, and the copy button is centered. Check that image dimensions show width first and long Latin file names keep their beginning in menus.

## Settings tabs

- On desktop and Android, open Settings. Only Appearance should load. Choose Reading, scroll down, then switch to Files. The new panel should start at the top. Confirm that file counts are read only when Files opens.
- Change the theme and language. Switch tabs and reopen Settings. Both choices should persist. Check that the selected tab stays visible in Arabic, on narrow screens and after rotation.
- On desktop, use the arrow keys, Home and End on the tabs. Open Keyboard shortcuts. Escape should close the sheet first, then Settings. On Android, Back should return to the previous screen in one step.
- In Files, turn off recent files, switch tabs and use Undo. Return to Files and check that the switch and the list have been restored.

## PDFs with large pictures on a computer

- Before: each picture pdf.js decoded was kept on the graphics card, and thumbnails were drawn there too. A seven-page PDF printed from a web page, with shadows stored as 13 MP masks, ended WebView2's graphics process twice while it was scrolled. The window flashed and the pages already drawn stayed blank.
- Now pages, thumbnails, prints and decoded pictures stay in ordinary memory. JPEG pictures are read by the browser's decoder on a computer too, four at a time. A mask that holds only blur is read at 2 MP.
- A thumbnail waits up to 3 seconds for the page being read, then copies it. Pages not drawn yet are drawn as before.
- On Windows, open a PDF with large pictures and the Pages panel open. Scroll to the end and back. No page or thumbnail should turn blank. Zoom to 400% and check that pictures are sharp.
- On macOS and Linux, check that JPEG pictures show in PDFs. Linux has no built-in decoder, so pdf.js reads them as before.
- On a phone, check that the pages panel still fills in.

## Office files and comics with photos

- Before: the check for archives that unpack to too much unpacked every part in 2 KB steps and copied about 200 KB for each. A Word file with 24 photos (78 MB) held the page for 26 seconds. docx-preview then unpacked the photos again and wrote them into the page as text.
- Now the browser's own inflater does it, in pieces, with the same limits, and the page gets a turn every 12 ms. Where the browser has none (Chromium before 103), or it will not read a part, the older code decides as before.
- Word pictures over 256 KB are shown by address. They are released when the view is drawn again or the document closes. Printing still writes them into the page.
- On each platform, open a Word, PowerPoint and LibreOffice file with photos. Switch a Word file to Reading view and back, turn comments on, and print it. Every picture should show.

## Product audit, January 2027

Checked in the Vite dev server in headless Edge, and in the files the app saved. Nothing below was run on a phone, a Mac, Linux, a printer or an installed Windows app, unless CI says so. Each line gives what it did before, what it does now, and where to confirm it.

### Saving and leaving

- **Leaving with work open.** Mark up, the PDF reader, Scan, Organize pages and Pictures to PDF now offer Save a copy when the work is ready. Before, the reader had to go back and find Save. On Windows and Android, cancel the picker, simulate a failed write, then retry. Check that the original stays unchanged and only a successful save finishes the exit.
- **Notes on a protected PDF.** A note about the whole document belongs in a text file. Saving the marked PDF still asks about that note. On Windows, close the tab with both kinds of work, save the PDF and cancel the text save. Confirm the note is still there and closing again asks only about the note. Repeat by closing the window with Mark up open after a first pen stroke. Saving that stroke should satisfy both Mark up and the reader.
- **Wording.** The French exit buttons now name the action. Clearing recent files in French and Spanish names the list. In Arabic, Urdu and Hindi, Maximise names the window. Check the exit question on a narrow phone and the window controls with a screen reader on Windows.

### Wide touch screens

- A tablet used to show the phone controls at every width. At 960 by 501 CSS pixels or more it offers a side panel, a page field and menus beside their buttons. On Android, open a PDF, enter a page number, type in Highlights, rotate the tablet and return. Check the page, note and active list. Repeat in Arabic and with the keyboard open. A short landscape phone should still use sheets. On a tablet, open the file menu while a bookmark message is showing. Check that its Undo button stays clear of the menu, including in Arabic.
- On a tablet, open a Word file and a slide deck. Use the panel to move around. Check that a finger resting on the panel does not zoom the document. Check a narrow desktop window still has its panel.

### Forms and signing

- **Yes/No boxes.** Before: two boxes with one name were both ticked, and the copy always said the first. Now the box that is tapped is the one shown and saved. Confirm in Acrobat with a real form.
- **A form that would not save.** Before: one empty rich-text box stopped the whole copy and the message blamed the folder. Now it is left as it is. The folder advice comes only when writing the file failed (`src/lib/copyFailure.ts`).
- **Places already signed.** Before: "Sign here" lay over the first person's digital signature. Now such a place is left alone. Confirm with a contract signed in Acrobat.
- **Restricted PDFs.** Before: an empty editor from the viewer, every tool from Tools. Now filling in and signing are allowed from both, and the save box says the copy has no limits. Highlights while reading keep the older rule.
- **Totals and required boxes.** The save box warns when a form adds up boxes by itself, and says how many required boxes are empty. Neither stops a save.
- **Drafts.** Before: an app ended by the phone lost the form. Now it comes back with Start over, for 30 days at most, never for a file with a password, never with a digital ID. Confirm on Android: sign from a photo, end the app behind the picker, open the file again from the chat.
- **Ticks, every page, leaving.** Ticks are 12 points, keep their last size and stay in hand until Done. On a small phone in landscape, select a signature in Russian. All five actions should fit beside Save. Initials, a signature or a stamp can go on every page, with the picture once in the file. "Leave without saving?" has Save a copy first, and then goes on leaving.

### Mark up

- **Black out.** New. In the copy, a page with a box becomes a picture at 250 dpi. Its text, form answers, comments, tags and scripts are dropped, and the file's attachments and details. Every copy goes through `markedCopy.ts`. Sharing or printing the original says that it still shows what is under the boxes. Confirm in any PDF reader: select all on that page finds nothing.
- **Move** moves notes, text boxes and black boxes. Before it only scrolled.
- **Measurements** have their number in the copy and on paper.
- Leaving says once that the marks are kept on the device.
- Organize pages no longer leaves the text of a removed page inside a tagged file.

### Reading a PDF

- On a phone or a narrow desktop window, open a scan. When Read text replaces Find, check that More still offers Find.
- **Share and Save a copy** of a marked PDF ask: with the marks, or the original. Confirm on Android and Windows.
- **Select all, then Copy** takes the whole document, with progress and Cancel. Before: only the pages drawn. Confirm on a Mac through the Edit menu.
- **Scans.** Find, Read aloud and Copy say that it is a scan and offer Read text. Find also looks in what has been read.
- **A password PDF** asks on leaving only for marks made since the last copy.
- **A drive that drops** says the file couldn't be read, with Try again at the same page. Before: "damaged", and it left Recent files. Confirm with a USB stick.
- **A page that can't be drawn** says so. A form made only for Adobe Reader says so in both the viewer and Tools. Confirm with a real visa or tax form. A form with ordinary fields as well should still open, even when the instructions on page one mention Adobe and the fields are on page two.
- **The menu** has names instead of bare icons, and Reading aids in one place. On a computer, Bookmarks and Highlights open the side panel.
- **Dark pages** are offered once in a dark theme.
- **Read aloud** marks the sentence on the page and keeps the screen on. Its controls, and those of Scroll by itself, are in the bar and cover no words. Confirm on Android with a real voice.
- **A changed PDF**: after Reload, the marks of the earlier version can be brought over where their words are found.

### Printing

- PDFs print at 300 dpi up to 40 pages on a computer and 20 on a phone, and never below 150. Jobs of 20 to 60 pages take about twice as long to prepare (`BEST_PAGES` in `pdfPrint.ts`). A wide page is turned. Notes are numbered and listed on a last sheet.
- A PDF opened with a password is never handed to Android as the locked file. Confirm on a phone.
- Slides keep gradients, picture fills and arrowheads. Wide sheets run over several pages with their headings.

### Sheets, documents and new kinds of file

- Large Excel files now reach the grid through row arrays. Compare a wide export with Excel on Windows and Android. Check hidden rows, merged cells, formatting, notes, links, formulas and the last row. Check the cut-off notice on an oversized export.

- **CSV sums** follow the decimal comma or point of the file. An unclear column gives "Total unavailable". Confirm with a real German bank export.
- **Dates** in Excel's own short format follow the region, with four digits for the year. Formats the author chose stay. A Windows set to English (United States) with another region still shows the American order: the page cannot see the region.
- Text boxes, charts placed by their corners and table colours are drawn. Numbers wider than their column widen it instead of losing their first digits. A formula with no saved result shows "?".
- **Tracked changes** in Word are said, with Show changes. RTF, `.doc` and `.odt` say so and show the final text. Before, RTF ran old and new words together.
- Emails, web pages, ZIPs, calendar files and Apple documents have a view of their own. Nothing in them runs and nothing is fetched. Confirm with a real Outlook `.msg` and a real `.pages` file. On desktop and Android, a one-day calendar event should show its date once. A longer one should end on the last day it covers.
- A locked `.xls` or `.ods`, a large scan and a file that is something else now say what is true instead of "damaged".

### Home, files, notes and settings

- Clear recent files keeps pinned files. Deleting marks, bookmarks, signatures and stamps asks first. Ctrl+Z takes the Undo that is on show, when nothing else owns the key.
- A moved file found again keeps its pin, bookmarks and place. Search takes words in any order, without accents.
- A file opened once by another app says so, and can be kept with its page and bookmarks. Confirm with WhatsApp and Gmail.
- A folder past the limits lists the newest 2,000 documents and says so. Before: a false "could not be read".
- On a phone with recent files, Home shows three tools, so the files start higher.
- Locked notes can be deleted, and the Notes password changed or given up. Backup is in Settings too, with bookmarks, and signatures if ticked (version 4, which older versions refuse).
- The number beside the tabs lists and searches them. Ctrl+Shift+T reopens the one closed last. On desktop, open the tab list while several files load and confirm you can still type in Search.
- **Text size** on a computer uses the webview's own zoom, so a document at a set zoom grows too. Confirm on a Mac and Linux.

### Windows and Android

- **Network shares.** Before: with a file open from `\\server\share`, no copy could be saved anywhere. Now it can, and such a file opens once the person chose it. The page has no fs or dialog permission any more on a computer: every read and every picker goes through the app's own commands (`chosen.rs`, `pick_files`). Something missed there fails only in a packaged build: click through the list in `docs/unused-commands.md`.
- **File types.** Before: setup made Paperwren the default for about two dozen types, and uninstalling gave nothing back. Now it is offered under Open with and in Default apps only, and an update gives back what earlier versions took. `scripts/check-windows-installer.ps1` checks it in CI.
- **Android** keeps the app open when the text size, display size or language changes. Before, it started again and lost unsaved work. A tool or unsaved work shows the app in the switcher. On a phone, open a PDF from another app. Confirm it stays hidden until you open Fill & sign, even before you add a mark. Increase Display size and check the page controls still fit on screen.
- An empty file left by a failed save is taken away again. After a crash the app says one sentence in the reader's language, with the details behind a button.

## Adjusting the edges of a scan

- On Android and desktop, move a corner or a whole edge past the opposite side. It should stop before the page folds over. Try the arrow keys too. Check that the saved text still reads the right way round.
- On a blank photo, move the edges and try Find edges. If no page is found, the outline stays where you put it. Whole photo still resets it. Older drafts with an unusable crop show the full photo for review.

## Finding and straightening a page

- On Android and desktop, try white paper on a pale blue desk, a coloured letterhead, a page with a photo surrounded by text and a receipt with a finger over one corner. Check the margins and inspect the full photo when detection is uncertain.
- Photograph a rectangular sheet at an angle. Turn the preview and save As scanned. Check that circles stay round and the PDF has the same shape as the preview. The estimate assumes a centred main camera. Cropped photos and wide lenses can give different results.
- Compare Clean with Original under uneven light. Check that stamps, signatures, shaded boxes and photos are still legible.

## Books, cards and bilingual pages

- On Android and desktop, photograph a spread and choose Split into two pages in the preview. Move the divider by touch or with the arrow keys. Rotate the spread and check both halves in the saved PDF. In Arabic and Urdu the right page comes first. Each half can be edited again.
- With exactly two scans, choose ID card under Page size. Check that the front is above the back on a single A4 sheet. Adding another page returns to As scanned. Print at actual size to check the fit.
- Interrupt the scanner after rearranging pages and turning one. Check that Continue brings back the order, edges, look and paper. Open another window while Continue is offered. On systems with Web Locks only one window should offer the scan. After an hour without changes, reopen and check that the offer has expired.
- In Read text, try a page containing two languages. Choose both, read it offline, close it and open it again. Turn the second language off and check that results for a different choice do not leak into the text or searchable PDF.

## Camera and editable text

- On Android, install fresh and open Scan. Choosing photos should work without camera access. Tap Take a photo and decline. Check that photo import still works and that the app waits for Try again before asking again. Android decides whether to show another prompt. Grant camera access while using the app and check that the next session opens without a prompt.
- On Android and in a touch browser, frame a light page with space on every side. Check the outline in portrait and landscape. The shutter starts in manual mode. Turn on Auto capture and hold steady for a second. Keeping the page still should give a single photo. Lift it away before placing the next page. Cover the app and check the camera indicator goes away. Return, finish and check the saved pages.
- On desktop and Android, use Save as Word after reading two pages. Check paragraphs, page breaks and right-to-left text in the editable document. The file contains the words only. Try a page selection, cancel a save and save again.
- Tap Done immediately after the shutter on Android or in a touch browser. The camera should stop and the last page should still appear after encoding finishes.
