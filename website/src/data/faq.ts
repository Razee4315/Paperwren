export const FAQ = [
	{
		q: "Is Paperwren really free?",
		a: "Yes. There is no paid tier, no subscription and no in-app purchase. The app is open source under the MIT licence.",
	},
	{
		q: "Does it need an internet connection?",
		a: "No. Everything works offline. The Android app does not even request the internet permission, so it works the same on a plane as it does at home. On Windows and macOS, Paperwren can check GitHub for a new version when it starts, but only if you allow it.",
	},
	{
		q: "Is Paperwren a free alternative to Adobe Acrobat Reader?",
		a: "For reading, marking up, filling in, signing, scanning, merging and compressing PDFs, yes, with no account and no subscription. It does not change the text already in a PDF. It also opens Word, Excel and PowerPoint files.",
	},
	{
		q: "Which files can it open?",
		a: "PDF (including password-protected files), Word .docx, Excel .xlsx, .xlsm, .xlsb and .xls, PowerPoint .pptx, OpenDocument .odt, .ods and .odp, legacy .doc and .ppt, RTF, EPUB books, CBZ comics, CSV, TSV, Markdown, plain text, logs, JSON, XML and source code, contact cards (.vcf), 3D models (.glb), and pictures (JPEG, PNG, GIF, WebP, SVG, AVIF, HEIC and TIFF).",
	},
	{
		q: "Can I edit documents with it?",
		a: "It does not edit Word, Excel or PowerPoint files: for that, a full office suite is the right tool. With PDFs it can fill in and sign forms, highlight, draw and write on pages, put files together, split them, compress them, and add or remove a password. Each tool saves a new copy; the file you opened stays as it was.",
	},
	{
		q: "Is my signature stored anywhere?",
		a: "Only on your device, and only if you ask Paperwren to keep it for next time. It is never uploaded: Paperwren sends nothing about you or your files anywhere. You can delete a kept signature whenever you sign.",
	},
	{
		q: "Where are my files stored?",
		a: "Files you open stay where they are. On desktop and when you pick files on Android, Paperwren reads them directly in place without duplicating them. Only when another Android app shares a temporary file that cannot be reopened later does Paperwren keep a private copy (capped at 250 MB in total), and you can clear those copies in Settings at any time.",
	},
	{
		q: "Why is the Android app an APK instead of a Play Store listing?",
		a: "Paperwren is currently published on GitHub Releases, built automatically from the public source code. Your phone will ask once whether your browser may install apps. Paperwren itself still asks for nothing.",
	},
	{
		q: "Does it work on Huawei phones?",
		a: "Yes. Phones without Google Play, Huawei's among them, often have an older web engine, and from version 1.6 Paperwren works with it. If a file still won't show, update Huawei WebView in AppGallery, or Android System WebView on other phones.",
	},
	{
		q: "Is there an iPhone version?",
		a: "Not yet. Paperwren is available for Android, Windows, macOS and Linux.",
	},
];
