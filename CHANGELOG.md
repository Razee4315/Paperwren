# What's new

## 1.15.0
<!-- released: 2026-12-31 -->

- PDFs with large pictures or soft shadows no longer flash and lose their pages on a computer, and they open faster.
- Word, PowerPoint and LibreOffice files with many photos open much faster, and the app stays usable while they do. Pages of a comic book turn without a pause.
- Paperwren now speaks Italian. Thanks to Orlando Giammarino (@Furasco) for the translation.
- Settings has tabs at the top. Only the section you choose loads. Select Language to see all the choices at once.
- In Fill & sign, choose Duplicate to reuse a mark on any page. Edit the copy separately, or use Undo and Redo to step through changes. Digital signatures cannot be copied (#166).
- Scans with different page sizes reopen with Fit width set for the page you were reading (#130).
- Word keeps tabs, lists, headers and landscape sections closer to their original layout. More pictures appear in Word, PowerPoint and LibreOffice files (#157).
- Notes check for newer edits in other windows. If a save fails, you can retry or keep a recovery copy.
- Backup restore checks what it will replace. You can clear PDF marks and recognized text separately.
- Extract pages leaves out attachments unless you choose to keep them. Fill & sign remembers a signature or stamp only when you ask.
- Tools open at the top. Back returns to your place in the list. Screen readers announce PDF page labels in your language.
- EPUB links stay in the pane where you opened them. Slide keys move one slide at a time, and spreadsheet navigation skips over merged cells.
- On Android, Back waits for pending saves. The scanner asks before discarding unsaved pages. You can review crash details before sharing them.

## 1.14.0

- The scanner keeps taking photos until you tap Done, then shows all the pages. Cancelling a shot keeps the pages you have.
- The scanner fits its corners to the edges of the page. When it is not sure, it keeps the whole photo and says Check the edges.
- Read text reads sideways and tilted pictures, and small ones better. When it finds no words, Try again is there, and you can change the language without choosing the picture again.
- Home is more compact. Saved folders are easier to reach, and Remove folder forgets one without touching its files.
- Pictures to PDF asks before it throws away pages you have not saved.
- Android: a document opened from two places shows once in Recent files, with its pin and the place you were reading.
- In a browser, looking through a folder no longer stores copies of its files. Only files you open are kept for Recent files.

## 1.13.0

- Signing takes 3 taps from an open PDF to a saved copy, down from 7. The PDF bar has a button for it, and the signature goes onto the page at once.
- The signature goes to the line drawn for it, on the page that asks for one, and the signed copy opens when it is saved. Text typed on a page breaks at its edge; the end of a long line used to be missing from the saved copy.
- Forms on a phone: a field you tap comes close enough to read, with its label in sight. Two fingers zoom and move the page in Fill & sign and Mark up.
- Nothing covers the document or another button: Find, the reading pen, messages and handles all have their own place, and the page gets more room, most of all on a phone held sideways.
- The file menu starts with Fill & sign, Mark up, Print, Share, Rename and Details. Home's search finds tools by everyday words. Mark up has a word on every tool.
- New: Remove hidden details saves a copy without the names, places and dates a file carries. A reading pen whose ink fades. A side lock that keeps the column you zoomed to.
- PDFs open where you left them, also those another app hands over on Android (#139). A long book and its bookmarks come back to the same words; they could land many chapters away.
- Printing fits each page to one sheet; a 4-page file could take 8 (#136).
- Slides place text, shapes and tables much closer to PowerPoint (#137). Scanned PDFs draw sooner and use less memory (#130, #131).
- Word: bold and italic show again on computers with the document's fonts, and text boxes, shapes, charts, equations and form answers are no longer left out. Merged cells, book lists and formulas, and text files in older encodings are fixed too.
- Arabic, Urdu and Hebrew forms: the label stays in sight while its box is filled in on a phone, and text of several lines is saved as it is shown.
- A highlight made in Mark up ends where the drag did, on whole words.
- A form filled in in Arabic, Urdu, Russian, Chinese, Hindi or another script is saved so that every PDF reader shows the answers. Made part of the page, they used to turn into question marks.
- Changing a placed signature for another no longer makes it smaller each time.
- Urdu headings and buttons are readable on Windows.
- A tall saved signature, set of initials or stamp no longer lies over its name in the list.
- A tap beside a note or signature box no longer throws away what was typed or drawn in it.
- A shorter welcome, and about 50 messages that now say what to do next, in all ten languages.
- Android: when the page behind the app stops, it is built again instead of the app closing, and the reason for a close can be shared from the next start.
- Large system text and screen readers are better served on Home, in Settings, in the tools and in documents.

## 1.12.0

- Sign a PDF with a digital ID (.pfx or .p12) in Fill & sign, and check a signed PDF's signatures on the device: whether it changed after signing, who signed and when. Nothing goes online (#28, #91).
- A PDF tool's copy now says when it will lose a digital signature, before you save.
- Fill & sign keeps up to 50 signatures, 50 initials and 50 stamps, each with an optional name, and says when one could not be kept (#102).
- Typed text in Fill & sign can be set in a handwriting face (Neat print, Cursive or Quick note) and saved as real, selectable text, in blue or black ink (#105).
- Lock Notes behind a password. Locked notes are encrypted on the device and lock again when you leave Notes or after a while (#108).
- Desktop: more than one window. New window, and Open in new window from a tab; files you open go to the window you used last (#109).
- Linux and macOS: documents in folders whose names start with a dot (such as `~/.cache`) open again (#107).
- Organize, Merge, Extract and Split keep a PDF's form fields, bookmarks, attached files and page labels, and Organize makes smaller copies. Images to PDF reads HEIC, TIFF and SVG.
- Large CSV files open about twice as fast.
- Desktop: documents on mapped network drives open, a file the app cannot open from Explorer or a file manager is named instead of ignored, and a closed PDF lets go of its file, so its folder can be renamed or its drive ejected.
- Android: a clean start after the system ends the app in the background, text shared from other apps opens, and no reopen loop after a crash.
- Undo, Find, page numbers in Arabic-Indic digits, Windows contrast themes, focus rings and phone layouts all got fixes.
- An arm64-only Android APK is published with each release, and more licence credits are listed in Settings (#25).

## 1.11.0

- Android: heavy scanned PDFs (such as CamScanner files) stay responsive instead of stalling on spinners or restarting the app, with tighter mobile image, canvas, and active page-cache limits and immediate bitmap cleanup.
- Android: fixed duplicate scrollbars on PDFs, removed the right-side dark bar in landscape across camera cutouts, and kept the system status bar hidden across rotation and taps in full screen.
- Rotating between portrait and landscape (including after zooming) now holds your page or slide in PDF, PPTX, and DOCX.
- Tools and scanning run smoother: PDF tool libraries load on demand, Scan edge detection and TIFF decoding run off the main thread, and Fill & sign and Mark up load the first page first and guard close while saving.
- Stronger error recovery and unsaved-work protection: unexpected viewer crashes show a recovery screen instead of a blank window, every desktop close/switch/drop path prompts before losing unsaved work, and Settings Undo restores OCR reads too.
- Harder security and file-parser checks across desktop and Android: stricter ZIP/Office/EPUB/XML/DOCX/SVG sanitization, non-blocking Android print and folder scans, atomic saves that never truncate open files, and tighter path and navigation guards.
- Better accessibility and layout: pinch-zoomable interface, centered two-page PDF spreads, keyboard-accessible hidden-bar restore and tab strips, cleaner contrast and forced-colors states, and RTL polish.

## 1.10.0

- PDFs open faster, with document fingerprints computed off the main thread, signature scans deferred until a form field is present or a tool opens, and larger desktop range reads on streamed files.
- Menus, dialogs, theme switches, tab switching, the side panel, and Settings respond with less stutter by skipping hidden tabs and covered screens from style and layout work and removing forced layout reads on open.
- Scrolling the Home recents list and large spreadsheets runs smoother with GPU-composited Home scrolling, shared thumbnail observers, and stricter cell containment.
- Desktop: minimizing the window on Windows now pauses background file checks and webview compositing, cutting minimized idle wakeups and CPU use, and window resize checks run once a drag settles.
- Lower memory use when several documents are open together, with closed overlays and metadata computed only on demand.
- Updated Tauri, runtime libraries, and frontend build tooling (TypeScript 7, Vite 8, Vitest 5) with zero known npm vulnerabilities.
- Android: files opened from other apps or the file picker now open in place without copying into app storage, temporary opens skip Recents and thumbnails, and rotating from landscape to portrait or switching page layout keeps your PDF page.
- Android: large image-based PDFs downscale oversized pictures in the worker instead of rendering blank white pages in Viewer and Fill & sign, and mobile streamed reads use larger 256 KiB chunks.

## 1.9.0

- Large PDFs stream a piece at a time instead of loading whole into memory, fixing crashes on very large files and scanned picture PDFs and showing the first page sooner.
- Hide or show highlights on the page from the Highlights panel while keeping your notes open beside the document.
- Android: files chosen with Open file open directly without copying into app storage, managed copies are pruned during long sessions, and files opened from other apps stay out of Recents and return cleanly on Back.
- Android: rotating from landscape to portrait keeps your page, duplicate scrollbars are hidden, and the edge scrubber ignores accidental touches while scrolling.
- Desktop: the window opens already placed and coloured in your saved theme with no light flash, `Ctrl+,` (`Cmd+,` on macOS) opens Settings, and many open tabs scroll cleanly instead of clipping.
- Every close path (tab X, `Ctrl+W`, Back, window close) asks before dropping unsaved edits, and failed saves or deletes keep your data and offer Try again.
- Clicking a section in Settings highlights it straight away and keeps Updates and Privacy selected until you scroll by hand.
- Memory and speed: closing a PDF releases all its pages, hidden tabs let go of drawn canvases while keeping your place, tools release offscreen pages and pictures as you go, and search and menus respond faster.
- Accessibility: full Windows high-contrast (`forced-colors`) support, stronger borders and text contrast across all five themes, and arrow-key navigation across toolbars and tabs.
- Security and privacy: stricter archive, link and file-path checks across desktop and Android, cleared password fields on close, and no saved bookmarks for password-protected files.

## 1.8.0

- Bars while reading, in Settings: Always, Auto-hide or Tap only. On a phone the bars slide over the page without a stutter.
- Full screen on a phone, from the ⋮ menu. Held sideways, the controls move to a rail at the side and leave more room for the page.
- One window on Windows and Linux: a file opened while Paperwren runs becomes a tab. Tabs can be dragged into another order, moved with Ctrl+Shift+Page Up and Page Down, and have a right-click menu. Switching tabs is instant.
- Full screen on Windows goes in and out in one step, and Linux shows the document's name once, in the window's title.
- Merge PDFs and Pictures to PDF take many files in one pick, and Sort by name puts them in order.
- Compress PDF can aim for a size: 200 KB, 500 KB, 1 MB, 2 MB or one you type. When the text alone is too big, it can turn the pages into pictures. Keep quality (lossless) makes a file smaller without changing its pictures.
- Photos of a signature or stamp come out clean, in the ink's own colour, with Lighter and Darker, and Keep colours or One ink.
- Crop pages can save a cropped copy, which opens cropped in other apps too.
- Contact cards (.vcf) open as a list of contacts, and 3D models (.glb) open to be turned and zoomed.
- Android: Back on a file another app opened goes back to that app, and PDFs made from phone photos no longer show turned pages.
- Rename on a phone renames the file itself where Android allows it, and says so when only the name in Paperwren changes. A rename that fails says why.
- A copy of a password-protected PDF says it will open without the password, and PDFs that only limit copying or changes now work in the tools.
- On a computer, a saved copy can no longer go over a file you have open.
- Two quick presses of Esc or Back are no longer lost.

## 1.7.0

- Two documents side by side on a computer: ⋮ → Side by side. Click a half to work in it, drag the line between them, or swap sides.
- Crop by hand: drag the box on a page and apply it to all pages, odd or even pages, or just that page. Remembered for each file.
- Crop margins works on scanned pages, can leave out headers and page numbers, gives every page the same size, and says when there is nothing to crop.
- Fill & sign is simpler on a phone: Save at the top, Signature, Text, Date and Tick at the bottom, and the rest under More. One ink for everything, the signature too.
- Scrolling a form with a finger no longer drops extra signatures, and the signature pad fills a phone's screen.
- Typed signatures look the same on every device, in three handwriting styles, and the whole name always shows.
- Text you type on a phone is large enough to read while you type it.
- A full screen button in every viewer on a computer; full screen on Windows covers the whole screen, and Esc closes a dialog first.
- Auto, the theme the app starts with, is now plain Light or Dark, following your device.
- Word files with no page settings show on a normal page.
- Two recent files with the same name show their folder.
- A moved or deleted file on Windows says so; a file another app is using says "File in use".
- Markdown tables break between words, not in the middle of one.
- Small fixes: the Open file button no longer covers text on an empty Home, long menus show they scroll, and form fields no longer show twice in Fill & sign.
- Files open faster: PDFs show their first page sooner, and big spreadsheets, text files and Markdown no longer freeze the screen.
- A loading screen while Tools and Notes open, and a word of reassurance when a big file takes a while.
- Big folders open without freezing.
- Linux: an .rpm for Fedora.

## 1.6.2

- Read a PDF one page at a time: Page view, in the file's menu or in Settings.
- Change any keyboard shortcut in Settings.
- Smoother zoom, crisper text, and the first file opens twice as fast.
- A shorter menu, and Settings in sections.
- Fixed: the Close button of What's new and of menus on a phone, and the arrow keys after a click on a PDF.

## 1.6.1

- Two plain themes, Light and Dark: neutral white and near black, with no paper texture. Paper, Sand and Ink stay.
- On Windows and macOS everything is sized for a mouse: smaller buttons, fields, rows and tool cards, and tighter corners.
- Home and Settings line up with the window's own buttons.
- A long dialog in a short window keeps its buttons in view; only its middle scrolls.
- Notes have a proper place to write: a roomy box with a hint, the highlighted words above it in their colour, and Ctrl+Enter to keep the note.
- The bar on a highlight sits above it instead of over its words.
- Screens change with a short fade on a desktop instead of sliding.
- File details no longer say "PDF · PDF".
- Linux (beta): an AppImage and a .deb with every release.

## 1.6

- PDFs open on phones with an older web engine, such as Huawei phones without Google Play. Menus, search highlights, Read text and Scan work there too.
- When a file can't be shown because the phone's web engine is out of date, Paperwren says so, instead of calling the file damaged.
- Watermark: one mark or repeated across the page, in three sizes, three strengths and three colours, slanted or straight, on all pages or the ones you pick.
- Page numbers: start at any number, leave the first page without one, and choose the size and any corner or middle.
- PDF to pictures: JPEG or PNG, at screen, standard or print quality.
- Add a password: choose whether the copy can be printed, copied from or changed.
- Pictures to PDF: portrait or landscape, a choice of margin, and Legal paper.
- Fill & sign: black or blue ink for text, dates and ticks.
- Save a copy of the open file from its menu.
- iPhone photos (HEIC) open on Windows too, and on Android a photo no longer shows a broken picture before it appears.
- Word: tables that reach into the margin now fit the page, and pictures stored as EMF show.
- The highlighted choice in the tools now follows what you pick.

## 1.5

- Highlight while you read. Select words, tap a colour, and it's done. Your highlights, notes and drawings stay with the document on this device, and the PDF itself is never changed.
- Tap a highlight to change its colour, add a note or remove it.
- Every mark is listed under Highlights. Tap one to go there, or copy them all, save them as a file, or add them to Notes.
- Add a note about a whole document.
- Text boxes in Mark up, in any language.
- Read text replaces PDF to text and Make a scan searchable. Watch the pages being read, and get their words on the screen to copy. Saving is up to you.
- A scan now offers to be read, and a form offers to be signed.
- Measure lengths and areas on a plan, at the scale you set.
- See every search result at once, with the words around it.
- Tap a picture in a PDF to see it large.
- A warning before a copy would break a PDF's digital signature.
- A signature from a photo can be trimmed, and its ink made lighter or darker.
- Recent PDFs show their first page and how far you've read.
- Marks and printing now work with Crop margins on.

## 1.4

- Mark up: write on a PDF, highlight, underline and strike out words, and add notes.
- Notes: keep typed and handwritten notes on this device.
- Compress PDF, and text recognition for scans.
- Rename a file from its menu.
