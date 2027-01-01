import { isDesktop } from "@/lib/env";
import { formatDate, t } from "@/lib/i18n";
import { releaseDate } from "@/lib/releaseDate";
import { ChevronDown, ChevronUp, Copy } from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";
import s from "./Settings.module.css";
import { copy } from "./copy";

const WhatsNew = lazy(() =>
	import("./WhatsNew").then((m) => ({ default: m.WhatsNew })),
);

const VERSION = import.meta.env.VITE_APP_VERSION ?? "dev";
const CONTACT = "saqlainrazee@gmail.com";
/** Every download, a store's page among them once there is one. */
const DOWNLOADS = "razee4315.github.io/Paperwren/";

/** The day this version came out, as the reader writes a day, or "" for
 * one that has not yet. The list of changes ships with the app anyway. */
async function released() {
	const { default: changelog } = await import("../../../CHANGELOG.md?raw");
	const date = releaseDate(changelog, VERSION);
	if (!date) return "";
	const [year, month, day] = date.split("-").map(Number);
	return formatDate(new Date(year, month - 1, day), {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

const LICENSES: Array<[string, string]> = [
	["pdf.js", "Apache-2.0"],
	["docx-preview", "Apache-2.0"],
	["SheetJS Community Edition", "Apache-2.0"],
	["fflate", "MIT"],
	["marked", "MIT"],
	["DOMPurify", "Apache-2.0 / MPL-2.0"],
	["highlight.js", "BSD-3-Clause"],
	["UTIF.js", "MIT"],
	["KaTeX", "MIT"],
	// 3D models (.glb).
	["three.js", "MIT"],
	["pdf-lib (Cantoo fork)", "MIT"],
	// Typed text saved in a handwriting face (handwriting.ts).
	["fontkit (Cantoo fork)", "MIT"],
	// The scanner's page finders and the runtime its network runs on.
	["scanic", "MIT"],
	["DocCornerNet (scanic-ml)", "MIT"],
	["ONNX Runtime", "MIT"],
	// Make text searchable (OCR): the engine and the language files in
	// public/ocr, from tesseract-ocr/tessdata_fast.
	["Tesseract (tesseract.js-core)", "Apache-2.0"],
	["Tesseract language data (tessdata_fast)", "Apache-2.0"],
	// HEIC photos where the system has no decoder (Windows).
	["libheif, libde265 (libheif-js)", "LGPL-3.0"],
	["pako", "MIT / Zlib"],
	["React", "MIT"],
	["Lucide icons", "ISC"],
	["Manrope", "SIL OFL 1.1"],
	// The stand-ins for the fonts Office documents name (office-fonts.css).
	["Carlito", "SIL OFL 1.1"],
	["Caladea", "SIL OFL 1.1"],
	["Arimo", "SIL OFL 1.1"],
	["Tinos", "SIL OFL 1.1"],
	["Cousine", "SIL OFL 1.1"],
	// What pdf.js draws with when a PDF names a font it does not carry.
	["Liberation Sans", "SIL OFL 1.1"],
	// Handwriting faces for typed signatures (signature-fonts.css).
	["Caveat", "SIL OFL 1.1"],
	["Dancing Script", "SIL OFL 1.1"],
	["Great Vibes", "SIL OFL 1.1"],
	["Patrick Hand", "SIL OFL 1.1"],
	["PDFium base-14 fonts (Foxit)", "BSD-3-Clause"],
	["Adobe CMap resources", "BSD-3-Clause"],
	["Tauri", "MIT / Apache-2.0"],
];

export default function About() {
	const [newsOpen, setNewsOpen] = useState(false);
	const [showLicenses, setShowLicenses] = useState(false);
	const [date, setDate] = useState("");
	useEffect(() => {
		let live = true;
		released().then(
			(day) => live && setDate(day),
			() => {},
		);
		return () => {
			live = false;
		};
	}, []);
	return (
		<>
			<div className={s.card}>
				<div className={s.identity}>
					<span className={s.actionText}>
						Paperwren
						{date && (
							<span className={s.hint} data-testid="release-date">
								{t("This version is from {date}", { date })}
							</span>
						)}
					</span>
					<span className={s.version}>v{VERSION}</span>
				</div>
				{/* A phone has no check for updates of its own: the app has no
				    internet access there. A store says when there is one. */}
				{!isDesktop && (
					<button
						type="button"
						className={s.action}
						onClick={() => copy(`https://${DOWNLOADS}`, t("Link copied"))}
						data-testid="new-versions"
					>
						<span className={s.actionText}>
							{t("New versions")}
							<span className={s.hint}>
								{t(
									"Paperwren does not go online, so it can't tell you about new versions. If it did not come from an app store, look here now and then:",
								)}
							</span>
							<span className={s.hint} dir="ltr">
								{DOWNLOADS}
							</span>
						</span>
						<Copy size={18} role="img" aria-label={t("Copy link")} />
					</button>
				)}
				<button
					type="button"
					className={s.action}
					onClick={() => setNewsOpen(true)}
					data-testid="whats-new-open"
				>
					<span className={s.actionText}>{t("What's new")}</span>
				</button>
				<button
					type="button"
					className={s.action}
					onClick={() => copy(CONTACT, t("Email address copied"))}
				>
					<span className={s.actionText}>
						{t("Contact")}
						<span className={s.hint} dir="ltr">
							{CONTACT}
						</span>
					</span>
					<Copy size={18} role="img" aria-label={t("Copy email address")} />
				</button>
				<button
					type="button"
					className={s.action}
					onClick={() => setShowLicenses((v) => !v)}
					aria-expanded={showLicenses}
				>
					<span className={s.actionText}>{t("Open-source licenses")}</span>
					{showLicenses ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
				</button>
				{showLicenses && (
					<ul className={s.licenses}>
						{LICENSES.map(([name, license]) => (
							<li key={name}>
								<span>{name}</span>
								<span>{license}</span>
							</li>
						))}
					</ul>
				)}
			</div>
			{newsOpen && (
				<Suspense fallback={null}>
					<WhatsNew open onClose={() => setNewsOpen(false)} />
				</Suspense>
			)}
		</>
	);
}
