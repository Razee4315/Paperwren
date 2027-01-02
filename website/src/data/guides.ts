/**
 * How to do one job with Paperwren: the pages people find when they
 * search for the job. Every step is the app's own wording, done in
 * version 1.13 and photographed (src/assets/shots). Change them together.
 */
export interface Guide {
	slug: string;
	/** Short name, for menus and links. */
	name: string;
	/** The page's title in a search result: under 60 characters. */
	title: string;
	/** Under 160 characters. */
	description: string;
	heading: string;
	/** The answer itself, for someone who reads nothing else. */
	answer: string;
	shot: string;
	alt: string;
	steps: Array<{ do: string; note?: string }>;
	good: string[];
	faq: Array<{ q: string; a: string }>;
	related: string[];
}

export const guides: Guide[] = [
	{
		slug: "sign-a-pdf",
		name: "Sign a PDF",
		title: "How to sign a PDF for free, without uploading it",
		description:
			"Sign a PDF on your phone or computer without printing or uploading it. Draw, type or photograph your signature. Free, offline, no account.",
		heading: "Sign a PDF <em>without uploading it.</em>",
		answer:
			"Open the PDF in Paperwren, press Sign, draw your signature and save a copy. You can do it all offline.",
		shot: "sign",
		alt: "A signature placed on the tenant's line of a rental agreement in Paperwren on a phone",
		steps: [
			{ do: "Open the PDF.", note: "On a phone, use Open with or Share from your mail or files app, or Open file in Paperwren." },
			{ do: "Press Sign, or the pen at the top.", note: "Where a page asks for a signature the button says Sign. It is also in the menu as Fill & sign." },
			{ do: "Draw your signature and press Use it.", note: "Or type your name in a handwriting style, or take a photo of a signature on paper: its background is removed." },
			{ do: "Check where it landed.", note: "Paperwren puts it on the line drawn for it, on the page that asks for one. Drag it, or tap where it should go." },
			{ do: "Save a copy.", note: "Choose where to save the signed PDF. Open it to check the signature before sharing." },
		],
		good: [
			"Tick Keep it on this device for next time, and the next signature is one tap.",
			"You can add initials, the date, a tick, or a stamp such as PAID or APPROVED in the same place.",
			"For a certificate-based signature, choose Digital ID and use a .pfx or .p12 file. Paperwren can also check whether a signed PDF was changed after signing.",
		],
		faq: [
			{ q: "Is a drawn signature legally valid?", a: "In many places a drawn or typed signature is accepted for everyday agreements, but the rules depend on the country and the kind of document. If the other side needs a certificate-based digital signature, Paperwren can sign with a digital ID file. When a lot depends on it, ask the person who sent you the document." },
			{ q: "Is my signature uploaded anywhere?", a: "Signing happens on your device. You can keep a signature in the app for next time. Each signed PDF also contains the signature, so check where you save or share it." },
			{ q: "Can I sign a PDF on Android without Adobe or an account?", a: "Yes. Paperwren needs no account, no subscription and no other app." },
		],
		related: ["fill-in-a-pdf-form", "scan-to-pdf", "remove-hidden-details"],
	},
	{
		slug: "fill-in-a-pdf-form",
		name: "Fill in a PDF form",
		title: "How to fill in a PDF form on your phone, offline",
		description:
			"Type into a PDF form, tick its boxes, sign it and save a copy, on Android or a computer. Works offline, in any language, with no account.",
		heading: "Fill in a PDF form <em>on your phone.</em>",
		answer:
			"Open the form in Paperwren, press Fill in, and type. Each box comes close enough to read as you reach it, and Enter goes to the next one. Then sign it and save a copy.",
		shot: "form",
		alt: "A membership form being filled in with Paperwren, with name, address and ticked boxes",
		steps: [
			{ do: "Open the form.", note: "If the file has fields, the button at the top says Fill in." },
			{ do: "Tap a box and type.", note: "The page moves closer so the box and its label can be read. Enter or Next goes to the next box." },
			{ do: "Tick, choose and sign.", note: "Tick boxes, lists and signature fields work as they should." },
			{ do: "No fields in the file? Use Text.", note: "Press Text and tap where the words go. They can be moved and resized, and break at the edge of the page." },
			{ do: "Press Save a copy.", note: "If offered, choose Flatten the form to draw answers on the page and remove interactive fields." },
		],
		good: [
			"Answers in Arabic, Urdu, Russian, Chinese, Hindi and other scripts are saved so every PDF reader shows them.",
			"On an Arabic, Urdu or Hebrew form the label stays in sight on the right.",
			"The form you started with stays empty, ready for the next time.",
		],
		faq: [
			{ q: "Why can't I type in some PDF forms?", a: "Many forms are only a picture of a form, with no fields inside. In Paperwren, use Text to write anywhere on the page instead." },
			{ q: "Can the person I send it to change my answers?", a: "A recipient can type in any fields you leave interactive. Flattening removes those fields. Someone with a PDF editor can still change the page itself." },
			{ q: "Does it work without internet?", a: "Yes. Filling in, signing and saving all happen on the device." },
		],
		related: ["sign-a-pdf", "scan-to-pdf", "merge-pdf"],
	},
	{
		slug: "open-word-excel-powerpoint",
		name: "Open Word, Excel and PowerPoint",
		title: "Open Word, Excel and PowerPoint files without Office",
		description:
			"Read .docx, .xlsx and .pptx files on Android, Windows, Mac or Linux without Microsoft Office. Free, offline, no sign-in, no ads.",
		heading: "Open Office files <em>without Office.</em>",
		answer:
			"Install Paperwren and tap the file. Word documents, Excel sheets and PowerPoint slides open in their own layout, offline, without Microsoft Office, an account or a subscription.",
		shot: "light-view-xlsx",
		alt: "An Excel stock list open in Paperwren on a phone, with coloured cells and sheet tabs",
		steps: [
			{ do: "Tap the file where you found it.", note: "In your mail, chat or files app, choose Open with, then Paperwren." },
			{ do: "Read it.", note: "Word keeps its pages, sheets keep frozen rows and colours, and slides are drawn with their charts and notes." },
			{ do: "Too small on a phone? Use Reading view.", note: "The words of a Word file then flow to the width of your screen." },
			{ do: "Find a word, or go to a page.", note: "The search at the top looks through the whole file, every sheet included." },
			{ do: "Print it, share it, or keep it for later.", note: "Paperwren opens it where you stopped next time." },
		],
		good: [
			"The older .doc, .xls and .ppt open too, and so do OpenDocument files (.odt, .ods, .odp), RTF and CSV.",
			"Files locked with a password open once you type it. The password is never stored.",
			"A slide deck can be shown full screen, with presenter view and a laser pointer on a computer.",
		],
		faq: [
			{ q: "Can I edit the file?", a: "No. Paperwren shows Word, Excel and PowerPoint files and never changes them. To write in them, use an office suite." },
			{ q: "Will it look exactly like it does in Word?", a: "Very close for most files. Page breaks can fall in slightly different places, and a few things, such as icon sets in a sheet, are not drawn." },
			{ q: "What if the file has the wrong name or no extension?", a: "Paperwren looks inside the file, so it still opens in the right viewer." },
		],
		related: ["read-text-from-a-scan", "remove-hidden-details", "sign-a-pdf"],
	},
	{
		slug: "merge-pdf",
		name: "Merge PDFs",
		title: "How to merge PDF files offline, free and private",
		description:
			"Combine several PDFs into one on your phone or computer, in the order you want. Nothing is uploaded and no watermark is added.",
		heading: "Merge PDFs <em>on your own device.</em>",
		answer:
			"In Paperwren, open Tools, choose Merge PDFs, pick the files and press Merge. They become one PDF on your device. Nothing is uploaded and no watermark is added.",
		shot: "merge",
		alt: "Three PDFs listed in Paperwren's Merge PDFs tool, ready to be put together",
		steps: [
			{ do: "Open Merge PDFs.", note: "It is on Home, and under Tools." },
			{ do: "Pick the files.", note: "You can choose several at once." },
			{ do: "Put them in order.", note: "Move them with the arrows, or use Sort by name." },
			{ do: "Press Merge and choose where to save.", note: "The files you started with stay as they were." },
		],
		good: [
			"Form fields, bookmarks and attached files are kept.",
			"To take a PDF apart, use Split or extract pages. To turn, move or remove pages, use Organize pages.",
			"Photos can become pages too: use Pictures to PDF first.",
		],
		faq: [
			{ q: "What if the files are too large?", a: "Try fewer files at a time or use a computer with more available memory." },
			{ q: "Is it safe to merge private documents?", a: "The work is done on your device. The Android app has no internet permission, so it could not send them anywhere." },
		],
		related: ["compress-pdf", "scan-to-pdf", "sign-a-pdf"],
	},
	{
		slug: "compress-pdf",
		name: "Compress a PDF",
		title: "Compress a PDF to 500 KB or 1 MB, offline and free",
		description:
			"Make a PDF small enough to email or upload. Aim for 200 KB, 500 KB, 1 MB or any size, on your own device, without sending the file anywhere.",
		heading: "Make a PDF <em>small enough to send.</em>",
		answer:
			"In Paperwren, open Compress PDF, pick the file, type the size you need, such as 500 KB, and press Compress. It is done on your device, and your original stays as it was.",
		shot: "compress",
		alt: "Paperwren's Compress PDF tool with quality choices and a box for the size you need",
		steps: [
			{ do: "Open Compress PDF and pick the file." },
			{ do: "Choose how small.", note: "Best quality, Balanced or Smallest file, or type a size to aim for in KB or MB." },
			{ do: "Press Compress.", note: "You see how much smaller it became before you save." },
			{ do: "Save the copy.", note: "If the file cannot get smaller, Paperwren says so and makes no copy." },
		],
		good: [
			"Keep pictures as they are preserves image quality. Smaller files may be possible if you allow the tool to reduce picture quality.",
			"When even that is too big, Paperwren offers to turn the pages into pictures.",
			"A scan shrinks the most. A PDF that is only text is usually small already.",
		],
		faq: [
			{ q: "Why does a form ask for a PDF under 500 KB?", a: "Many offices limit the size of uploads. Type 500 KB as the size to aim for, and Paperwren picks the best quality that fits." },
			{ q: "Will it look worse?", a: "Choose Keep pictures as they are to preserve picture quality. Other settings can lose detail. Check the result before sharing it." },
		],
		related: ["merge-pdf", "scan-to-pdf", "fill-in-a-pdf-form"],
	},
	{
		slug: "scan-to-pdf",
		name: "Scan paper to PDF",
		title: "Scan documents to PDF on Android, free and offline",
		description:
			"Turn paper into a clean, straight PDF with your phone's camera. Edges are found for you. No account, no subscription, nothing uploaded.",
		heading: "Turn paper into <em>a clean PDF.</em>",
		answer:
			"Open Scan a document in Paperwren. Photograph each page, tap Done, check the corners and save. The phone straightens the pages and removes shadows.",
		shot: "scan",
		alt: "Paperwren finding the edges of a receipt photographed on a wooden table",
		steps: [
			{ do: "Open Scan a document.", note: "Choose existing pictures or take a photo of each page. Tap Done when you have the last one." },
			{ do: "Check the corners.", note: "Paperwren finds the page by itself. Drag a corner if one is off." },
			{ do: "Choose a look.", note: "Clean, Original, Grey, or Black & white. Clean makes the paper evenly white." },
			{ do: "Add more pages.", note: "They can be put in another order, changed or removed." },
			{ do: "Save the PDF.", note: "As scanned, or on A4 or Letter pages." },
		],
		good: [
			"Tap Take a photo to allow camera access. The live outline stays on your phone. Turn on automatic capture if you want a photo taken when the page is steady. You can decline camera access and choose existing pictures.",
			"For an open book, choose Split into two pages and drag the divider to the fold. For a card, scan the front and back and choose ID card under Page size.",
			"To search or copy the words of a scan, use Read text afterwards.",
			"Dark table, light paper, and no flash gives the cleanest edges.",
		],
		faq: [
			{ q: "Is there a watermark?", a: "A small line, Scanned with Paperwren, can appear at the foot of the pages. One switch turns it off for good, for free." },
			{ q: "Does it work without internet?", a: "Yes. Finding the edges and cleaning the page are done on the phone." },
		],
		related: ["read-text-from-a-scan", "compress-pdf", "sign-a-pdf"],
	},
	{
		slug: "read-text-from-a-scan",
		name: "Copy text from a scan",
		title: "Copy text from a scanned PDF or photo, offline OCR",
		description:
			"Pull the words out of a scanned PDF or a photo in ten languages, on your own device. Copy them, or save a PDF you can search. Free, no upload.",
		heading: "Copy the words <em>out of a scan.</em>",
		answer:
			"Open the scan in Paperwren and press Read text. The words are read on your device, in ten languages. Copy them, save them as text, or save a PDF that can be searched.",
		shot: "scan-page",
		alt: "A receipt cleaned up in Paperwren, ready to have its words read",
		steps: [
			{ do: "Open the scan or the photo.", note: "On a scanned page the button at the top says Read text." },
			{ do: "Choose one or two languages.", note: "English, Spanish, French, Portuguese, Russian, Turkish, Arabic, Urdu, Hindi or Chinese." },
			{ do: "Watch it read.", note: "Each line lights up where it was found. Words it was not sure of are underlined." },
			{ do: "Copy it, or save it.", note: "Save plain text or send it to Notes. Save as Word gives you editable text without the pictures or layout. A searchable PDF keeps the scan's appearance." },
		],
		good: [
			"Clear print reads best. Handwriting and Nastaliq Urdu come out with mistakes.",
			"Paperwren can reuse recognized text from a PDF. It forgets text from password-protected PDFs when you close them.",
			"Everything it needs is in the app: nothing is downloaded first.",
		],
		faq: [
			{ q: "Is the scan sent to a server?", a: "No. The reading engine runs on your phone or computer." },
			{ q: "Can I search the PDF afterwards?", a: "Yes. Save it as a searchable PDF: the words are laid invisibly over each page." },
		],
		related: ["scan-to-pdf", "open-word-excel-powerpoint", "compress-pdf"],
	},
	{
		slug: "remove-hidden-details",
		name: "Remove hidden details",
		title: "Remove author and metadata from PDF, Word and photos",
		description:
			"See the names, dates and places hidden in a PDF, Word file or photo, and save a clean copy without them. On your device, free, no upload.",
		heading: "See what a file <em>says about you.</em>",
		answer:
			"Open the file in Paperwren, choose Details, then Remove hidden details. It shows the names, dates and places the file carries, and saves a copy without them.",
		shot: "hidden",
		alt: "Paperwren listing the author, dates and program hidden in a PDF before removing them",
		steps: [
			{ do: "Open the file.", note: "A PDF, a picture, or an Office or OpenDocument file." },
			{ do: "Open the menu and choose Details." },
			{ do: "Press Remove hidden details.", note: "You see what whoever gets the file can read: the author, dates, the program used, or where a photo was taken." },
			{ do: "Review what stays, then press Save a copy.", note: "Check the saved copy before sending it. Information written on a page or inside an attachment can still identify you." },
		],
		good: [
			"Before you send a photo of something you are selling, check it for your home's location.",
			"What has to stay, such as comments or attached files, is named, so you are not surprised.",
			"A digitally signed or locked file is left alone, because changing it would break the signature.",
		],
		faq: [
			{ q: "What is hidden in a Word or PDF file?", a: "Often the author's name, the company, when it was made and changed, and which program made it. Word files can also hold the name of the last person who edited them." },
			{ q: "Do photos really contain my location?", a: "Many phones save it when location is on for the camera. Paperwren shows it if it is there, and leaves it out of the copy." },
		],
		related: ["sign-a-pdf", "open-word-excel-powerpoint", "scan-to-pdf"],
	},
];
export const guideBySlug = (slug: string) => guides.find((g) => g.slug === slug);
