# Implementation and verification by finding

The [unreleased notes](releases/unreleased.md) summarize the changes, CI results and remaining checks. The numbers below match the review. See [behavior notes](../BEHAVIOR_NOTES.md#batch-1--notes-backups-and-pdf-marks-pw-01-through-pw-06) for platform checks and [development](development.md) for the release setup.

The second source review covered PW-01 through PW-87. See the [additional platform checks](../BEHAVIOR_NOTES.md#second-review-of-pw-01-through-pw-87) for cases that cross feature boundaries. The rows describe intended behavior. Device checks, release checks and reader feedback are still pending.

## Notes, storage and file safety

| Finding | Change | Check before release |
| --- | --- | --- |
| PW-01 | A note write compares the stored revision and lock. Pending IDs help repair interrupted edits and deletions. | Save a stale editor after locking elsewhere. Interrupt a delete and reopen. |
| PW-02 | Restore reads and checks the records it will change first. | Fail a read and change a second record during restore. |
| PW-03 | Failed mark reads keep writes blocked and preserve edits. | Draw before a delayed read and retry after failure. |
| PW-04 | Backup checks bodies, lists, pending work and unlisted files. | Remove an index and interrupt a first save. Reopen the backup. |
| PW-05 | Failed saves keep drafts and offer retry, discard or a recovery copy. | Press Back twice, hide Notes, then unlock. Recovery in memory ends with the process. |
| PW-06 | Clearing a saved note keeps the row. | Erase the last word or stroke and reopen. |
| PW-07 | An update reserves one window and checks writes before download, installation and restart. Restart failure has a separate retry. | Race a window launch with a failed update. Retrying a restart must not reinstall. |
| PW-08 | Marks and recognized text have separate counts, deletion records and Undo. | Interrupt each write. Clear during another window's pending edit. |
| PW-09 | Removing a saved picture deletes its bytes. Recovery also finds older unlisted pictures. | Stop during removal and test Undo before expiry. |
| PW-10 | The first password needs a conditional write. Sessions track the saved lock. | Race two passwords and reopen after restart. |
| PW-11 | Native saves protect transient sources, aliases and files moving between windows. | Choose a hard link. Delay a window launch and save from a third window. |

## Export and navigation

| Finding | Change | Check before release |
| --- | --- | --- |
| PW-12 | PDF and ZIP selection share a page grammar. | Check spaced ranges, lone dashes, localized digits and repeats. |
| PW-13 | A failed flatten stops export. | Inspect field objects in another reader. |
| PW-14 | Export checks for later edits and unfinished shapes before leaving. | Edit during a delayed save and reopen the result. |
| PW-15 | A cleared choice differs from an empty export value. | Save and reopen optional dropdown and radio choices. |
| PW-16 | Page extraction omits whole-file attachments by default. | Compare both options, ZIP members and whole-file copies. |
| PW-17 | Photo export removes camera metadata while retaining orientation and color. | Inspect reflected images and embedded photo data. |
| PW-18 | Office cleaning handles XML namespaces, encodings and changed nested packages. | Inspect metadata, relationships and unsupported-part warnings. |
| PW-19 | Hiding or covering Notes invalidates pending unlocks. | Resolve a delayed unlock and body read after leaving. |
| PW-20 | File identity uses the source type and address. Browser selections get independent keys. Old bookmark collisions need a choice. | Open colliding paths and two files with identical browser metadata. Check migration after restart. |
| PW-21 | Bookmark Undo restores displaced entries. The limit has a management path. | Replace a bookmark and try adding a 501st one. |
| PW-22 | Manual removal and automatic eviction stage cleanup before saving the list. Open files and Undo delay deletion. | Interrupt list writes, copy deletion and permission release. Check retained copies on restart. |
| PW-23 | Only an idle first window with history can reopen the last file. | Launch with a file, navigate immediately or start another window. |
| PW-24 | Android Back and the viewer arrow await the same save and return operation. | Delay and fail writes on cold and warm handoffs. |
| PW-25 | A dialog retains Back and Escape until it closes. | Repeat Escape while a busy dialog refuses dismissal. |
| PW-26 | Only visible screens own Back. Incoming files wait for modals. | Cover a tool or note with two incoming documents. |

## Forms, images and readers

| Finding | Change | Check before release |
| --- | --- | --- |
| PW-27 | Signing explains that adding a signature does not verify previous signatures. | Check changed, unsupported and certified inputs in another reader. |
| PW-28 | Multi-file operations require retry or explicit skip for failed inputs. | Delay the middle file. |
| PW-29 | Long labels wrap and overflow blocks saving. | Compare rotated labels with combining marks in two readers. |
| PW-30 | An explicit automatic crop overrides manual defaults. | Mix page sizes and use Undo. |
| PW-31 | OCR copy and export use the selected pages and language. | Cancel and retry with different scopes. |
| PW-32 | Incomplete form discovery displays a warning. | Compare a failed page with a document containing no fields. |
| PW-33 | Keeping signatures and stamps is opt-in. | Cancel before export and inspect saved pictures. |
| PW-34 | Only the active pointer can finish ink. | Add a second touch during a pen stroke. |
| PW-35 | Transparent input is composited onto white. | Compare transparent and white-backed scans. |
| PW-36 | Spreadsheet calculations use typed values and cached numbers. | Check rounded values, dates, IDs and uncached formulas. |
| PW-37 | Clipboard expansion stops above 100,000 coordinates or 4 MiB. | Select a sparse far corner and a dense block. |
| PW-38 | Keyboard movement exits merged ranges. | Cross every edge using arrows and Enter. |
| PW-39 | Hidden OOXML slide objects are excluded before rendering. | Inspect groups, media and text. Check legacy binary slides separately. |
| PW-40 | Present starts on a visible slide or asks about an all-hidden deck. | Start on the first and last hidden slide. |
| PW-41 | Repeated legacy slide images share a stable reference. | Reuse one picture and close the deck. |
| PW-42 | Word retains cached section counts. Unsupported multi-ring previews say so. | Compare restarted sections and charts in each host. |
| PW-43 | EPUB anchors resolve within the current pane. | Follow identical fragments in two books. |
| PW-44 | Find omits hidden style text and indicates capped results. | Replace the content and compare 2,000 with 2,001 matches. |
| PW-45 | PDF printing distinguishes original and marked output. | Compare visible ink, hidden marks and rotation. |
| PW-46 | Text, JSON and Word printing account for omitted content and charts. | Inspect long tails, collapsed JSON and chart pagination. |
| PW-47 | A failed thumbnail stops retrying until re-entry. | Refuse a canvas and inspect repeated scrolls. |
| PW-48 | Speech cancels queued requests and requires a usable local voice. | Delay engine initialization, stop and reject a voice. |

## Android, resource use and controls

| Finding | Change | Check before release |
| --- | --- | --- |
| PW-49 | Whole-file provider reads enforce the size limit during transfer. | Use misleading sizes, a slow provider and a range-readable PDF. |
| PW-50 | Picker recovery records interrupted work. Camera originals and the unsaved pages of a scan can survive for one hour. | Kill the process during each operation. The scan is offered back, and goes on save, on discard and after an hour. |
| PW-51 | Removing unsaved camera pages asks for confirmation. | Cancel removal of the only page. |
| PW-52 | Inaccessible folders retain a recovery path. Permission release can retry. | Revoke access, refresh and remove the folder. |
| PW-53 | Sharing crash details shows a preview and has a separate Copy action. | Cancel sharing and check the clipboard. |
| PW-54 | Only a focused paged reader can take the volume buttons. | Test speech, dialogs, TalkBack and nonpaged content. |
| PW-55 | Returning to crop edges invalidates pending previews. | Press Back during a delayed preview. |
| PW-56 | Note PDF pages encode sequentially and release canvases. | Measure a long drawing export. Cancellation occurs between stages and final PDF bytes still accumulate. |
| PW-57 | Warmup and provider comparisons check visibility. Candidates are grouped by name and size. | Trace 500 entries, hidden launches and repeated position changes. |
| PW-58 | Leaving captures pending reading positions. | Close immediately after scrolling and reopen. |
| PW-59 | Keyboard focus reveals fullscreen controls. | Tab through both directions in fullscreen. |
| PW-60 | Reading controls show selection and avoid competing bars. | Reach both Stop actions at 200% text size. |
| PW-61 | Syntax tokens and print colors have separate contrast rules. | Inspect every palette and dark-theme print previews. |
| PW-62 | Photo trim and tab ordering have button controls. | Adjust every edge and reorder by touch and keyboard. |
| PW-63 | Sheet drag belongs to the grip. Cancellation resets it. | Interrupt capture and scroll the body. |
| PW-64 | Reset resolves shortcut conflicts. | Reassign the default key before resetting. |
| PW-65 | Hidden search controls no longer leave active filters. | Switch search modes and reopen. |
| PW-66 | Localized examples, tool search and deferral wording follow their actions. | Check search terms and every displayed watermark example. |
| PW-67 | Onboarding, history, compression and counts reflect the current mode. | Compare device types and plural forms with native speakers. |
| PW-68 | Units use regional formatting. Yesterday uses local dates. | Test US and UK regions and both clock changes. |
| PW-69 | Picture stepping follows the visible ordered list. | Search nested folders and revoke access while open. |

## Delivery, site and remaining evidence

| Finding | Change | Check before release |
| --- | --- | --- |
| PW-70 | Publication verifies all platforms together. Resuming a complete draft requires the original staging artifacts. | Interrupt a private draft and resume the same versioned commit. Repeat with an expired artifact. |
| PW-71 | Public Android packages require the configured release signer and validation tools. | Reject a wrong signer. Test an upgrade on a disposable device. |
| PW-72 | Workflows default to read access and pin actions. Play promotion is separate. | Review permissions and protected environments. |
| PW-73 | Emulator checks inspect foreground state before and after Back. | Exercise cold and warm handoffs. |
| PW-74 | Privacy and theme checks establish their inputs and inspect nested storage. | Confirm a no-op cleaner and retained image would fail. |
| PW-75 | Export rendering, multiple drops and production tab movement have direct checks. | Drag to both ends and compare picture regions with Poppler. |
| PW-76 | Node and Playwright versions are pinned. Browser startup waits for readiness. | Install from the lockfiles on clean CI runners. |
| PW-77 | Fixture updates retain unrelated entries. Screenshots require the intended state. | Regenerate twice in a disposable checkout. |
| PW-78 | More cases wait for a visible or saved result. CI records per-case p50, p95, retries and the slowest shard. | [Compare matched cold and warm runs](development.md#comparing-browser-test-times). Keep the current split until a measured change wins with the same cases and no more retries. |
| PW-79 | Privacy guidance describes storage, backups and deletion limits. | Compare each platform with installed behavior. |
| PW-80 | Release guidance and website data check the published version and downloads. | Verify all seven links and offline fallback. |
| PW-81 | Site skip navigation moves focus. Short menus scroll. | Use a keyboard at mobile landscape height. |
| PW-82 | Small site labels use darker colors. | Measure rendered contrast over actual backgrounds. |
| PW-83 | Compact drag thresholds account for available travel. | Test taps, pulls and cancellation at 320 through 600 CSS pixels. |
| PW-84 | Removed the obsolete debug helper and unreachable parser bookkeeping. | Compare existing presentation fixtures. |
| PW-85 | Removed unused site components, motion hooks, a font dependency, duplicate icons and unused styles. Retained the live Windows preview animation. | [Compare rendered routes and signing](development.md#before-removing-styles-components-or-fonts), including fonts, reduced motion, both directions and print. Restore any live consumer. |
| PW-86 | Page ranges, Android request lifetime and caller return have shared helpers. | Compare callers and ensure exactly one completion. |
| PW-87 | **Prototype.** A contextual summary shows output contents and keeps warnings visible. Browser checks compare predictions with real files. | Use the [three export tasks](export-review.md) to check prediction accuracy and ordinary save steps before keeping it. |
