# Unreleased changes

## Since 1.15.0: the January 2027 product audit

What changed, and where to confirm it, is in [BEHAVIOR_NOTES.md](../../BEHAVIOR_NOTES.md#product-audit-january-2027).

Before a release:

- [ ] Read the CI results, above all the new Windows installer check, the Android emulator checks and the browser tests.
- [ ] In the packaged Windows app, click through every picker, drop, double-click, rename, next picture and folder on Home. The page lost its fs and dialog permissions.
- [ ] On an ordinary Android phone: open from WhatsApp, sign, change the text size halfway, share, print a PDF with a password, scan five pages, read aloud with the screen timing out.
- [ ] Update from an installed 1.15.0 on Windows and check what opens a Word file by double-click. Then uninstall and check again.
- [ ] Ask a native speaker to read the new Arabic, Urdu and Hindi words.
- [ ] Give the new version's heading in `CHANGELOG.md` its `<!-- released: YYYY-MM-DD -->` line. About shows that date.

## Since 1.14.0

The [1.15.0 release notes](v1.15.0.md) describe the candidate. Keep this
checklist open until the remaining checks and publication are complete.

## What readers will notice

### Italian and reading controls

- **Italian.** Choose Italiano in Settings or let Paperwren follow your device language. Thanks to Orlando Giammarino ([@Furasco](https://github.com/Furasco)) for the translation. Read text still offers the ten bundled OCR languages and defaults to English when the interface is Italian.
- **Settings** opens on Appearance. Use the tabs at the top to load one section at a time. Select Language to see every option in one place.
- **Screen readers.** PDF page names follow the interface language and keep the document's own page labels. The Word zoom button announces Fit width only once.
- **Tools and navigation.** A tool opens at the top. Back returns to where you left the list. Dragging the page handle just after a resize keeps the new page in PDF and Word files.
- **Names and contacts.** Narrow screens keep file extensions together. Find is now in the top bar for contacts. In Arabic and Urdu, contact details line up under their labels, image dimensions show width first and long file names keep their beginning.

### PDFs and forms

- **Duplicate a mark** ([#166](https://github.com/Razee4315/Paperwren/issues/166)). In Fill & sign, select text, a date, a tick, a cross, a stamp, initials or a handwritten signature. Choose Duplicate or press Ctrl+D. The copy keeps its size and appearance. Edit it independently, tap any page to place it or press Escape to leave it beside the original.
- **Undo and Redo.** Undo up to 100 changes to marks with Ctrl+Z. Redo with Ctrl+Y or Ctrl+Shift+Z. While typing in a form field, use the field's own Undo. Digital signatures cannot be duplicated and stay outside the mark history. Paperwren respects the PDF's editing restrictions and saves a separate copy.
- **Scans with different page sizes** ([#130](https://github.com/Razee4315/Paperwren/issues/130)). When you reopen a scan, Fit width uses the page you were reading. A zoom level you chose by hand stays the same.
- **PDF copies.** Extract leaves attachments out unless you choose to include them. If a form cannot be flattened, the export stops so you can retry. Fill & sign remembers a signature or stamp only when you ask.

### Word, slides and spreadsheets

- **Pictures** ([#157](https://github.com/Razee4315/Paperwren/issues/157)). PowerPoint shows more pictures in placeholders, shapes, table cells and theme backgrounds, even when the file extension is unusual. Word and slides show the first page of a TIFF and can recover bitmaps inside EMF and WMF files. LibreOffice documents can show SVG drawings or their saved PNG previews.
- **Word layout.** Tabs, lists, bullets, right-to-left paragraphs and floating pictures and tables line up more closely on screen and in print. Sections keep their page orientation, headers and footers. A landscape page no longer shrinks the rest of the document on a phone.
- **Reading view.** Headers and footers stay visible. Wide tables scroll sideways so you can reach the last column. The text column sits in the middle of the desktop window.
- **Navigation.** Arrow keys move past merged spreadsheet cells. Presentations skip hidden slides. Word previews use the saved page counts for each section.

### Saving, reading and privacy

- **Notes and marks.** If a note fails to save, you can retry or save a recovery copy. Paperwren checks for newer edits from other windows before saving. Clearing the last word or stroke keeps the note.
- **Backups and Undo.** Restore checks the records it will replace before it writes. You can clear PDF marks and recognized text separately. Undo preserves newer work.
- **Reading.** EPUB links stay in the pane where you opened them. Slide keys move one slide at a time. Press G and type immediately on desktop to replace the old page number.
- **Android.** Back and the viewer arrow wait for pending saves before returning to the app that opened a file. Newly shared files wait while a dialog is open. Removing unsaved camera pages asks for confirmation.
- **Access and privacy.** Keyboard focus reveals hidden reading controls. Buttons let you trim a picture or reorder tabs without dragging. On Android, you can preview crash details before sharing them.

## Known limits

- The original files from #157 were unavailable. The checks used sample documents. Some vector drawings still show an Image placeholder.
- Word line and page breaks can vary with the available fonts. Corrected section breaks can shift a saved reading position the first time you reopen a document.

## Engineering and verification

[PR #164](https://github.com/Razee4315/Paperwren/pull/164) covers the
[87 findings](../audit-follow-up.md). It also tightened release file
and signing checks. The website now explains local storage and deletion
limits. Menus scroll on short screens so every link stays within reach.

- The slide reader skips truncated WMF records and releases image URLs if you close a presentation while TIFFs load. A pending signature placement also checks for edits or Undo before it moves a mark.
- [PR #165](https://github.com/Razee4315/Paperwren/pull/165) updated the Python setup action to 7.1.0 for validation and releases. The [independent security review](../16-security-review.md) is now stored alongside the audit.
- The [startup measurements](../../PERFORMANCE.md#6-optimisation-log) show 125 additional bytes of JavaScript and 104 additional bytes of CSS. Startup JavaScript remains above the 300 KB budget. The Italian translation loads separately.

### CI results

- [Android emulator checks](https://github.com/Razee4315/Paperwren/actions/runs/52654718177) passed on the PR. API 30 showed the unsupported WebView message. API 31 and 34 exercised document handoff, Back, rotation and renderer recovery.
- [Website checks and deployment](https://github.com/Razee4315/Paperwren/actions/runs/52656933468) passed after the merge. The site still linked to the 1.14.0 downloads.
- [Main CI](https://github.com/Razee4315/Paperwren/actions/runs/52657920573) and [Test builds](https://github.com/Razee4315/Paperwren/actions/runs/52657955277) passed on `8110c2b`. The follow-up separated signing and print style checks across a reload. All 438 browser cases and 20 signing cases passed. The frontend suite had 1,751 passes and two skips.
- [Combined test builds](https://github.com/Razee4315/Paperwren/actions/runs/52839907569) passed all 17 jobs on `20901cd`, including signing, print layout and packages for Windows, macOS, Linux and Android. All 522 browser cases passed. The frontend suite had 1,801 passes and two skips. [Main CI](https://github.com/Razee4315/Paperwren/actions/runs/52840945081) passed on `08e13f1` after the performance log was added.

## Before the next release

- [ ] On Windows and Android, reopen the app in Italian. Check page labels with a screen reader and confirm the OCR language choices. Try the tools list and long file names in Arabic or Urdu.
- [ ] Duplicate and move a mark across pages, undo and redo the move, then open the saved copy in another reader. Reopen a mixed-size scan from a phone scanner app and check Fit width.
- [ ] Compare a template-based slide deck and a Word document with tabs, right-to-left text and landscape sections on a phone and Windows. Check the printed pages too.
- [ ] Try interrupted saves, multi-window edits and backup restore using the [platform checks](../../BEHAVIOR_NOTES.md#second-review-of-pw-01-through-pw-87).
- [ ] On a physical Android device, check camera recovery, file access, Back, stylus input, TalkBack and large text. Check native print previews and both pages of a signed form, including the rotated page.
- [ ] **PW-78 and PW-85.** Compare [browser timings](../development.md#comparing-browser-test-times) before changing the test split. Review the [website and signing screenshots](../development.md#before-removing-styles-components-or-fonts) for clipping, focus and right-to-left layouts.
- [ ] **PW-87.** The export summary is a prototype. Use the [three export tasks](../export-review.md) to see whether readers can predict which pages, attachments, passwords and editable fields will remain. Check that ordinary saves stay quick.
- [ ] Recheck the final candidate in CI. Verify signing, upgrade and interrupted publication recovery. Move the confirmed reader changes into the [changelog](../../CHANGELOG.md) and record any remaining limits in the versioned release notes.
