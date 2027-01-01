import type { FileFormat } from "@/lib/formats";
import { formatLabel, kindOf } from "@/lib/formats";

/**
 * Paperwren's file icons: a flat folded page in the format's colour, a
 * white glyph that says what is inside, and the extension. One
 * definition drives the app (theme-aware CSS variables) and the
 * exported asset files (scripts/export-assets.tsx passes fixed colours).
 */

type Glyph =
	| "pdf"
	| "doc"
	| "sheet"
	| "slides"
	| "text"
	| "markdown"
	| "book"
	| "image"
	| "mail"
	| "web"
	| "calendar"
	| "archive"
	| "other";

const KIND_VAR: Record<ReturnType<typeof kindOf>, string> = {
	pdf: "var(--fmt-pdf)",
	doc: "var(--fmt-doc)",
	sheet: "var(--fmt-sheet)",
	slides: "var(--fmt-slides)",
	text: "var(--fmt-text)",
	image: "var(--fmt-image)",
	other: "var(--fmt-text)",
};

function glyphFor(format: FileFormat): Glyph {
	if (format === "md") return "markdown";
	if (format === "epub") return "book";
	if (format === "eml" || format === "msg") return "mail";
	if (format === "html") return "web";
	if (format === "ics") return "calendar";
	if (format === "zip") return "archive";
	const kind = kindOf(format);
	return kind === "pdf"
		? "pdf"
		: kind === "doc"
			? "doc"
			: kind === "sheet"
				? "sheet"
				: kind === "slides"
					? "slides"
					: kind === "text"
						? "text"
						: kind === "image"
							? "image"
							: "other";
}

function GlyphShape({ glyph }: { glyph: Glyph }) {
	const w = "var(--on-format, #fff)";
	switch (glyph) {
		case "pdf":
			// A bookmarked page: reading-first.
			return (
				<g>
					<rect x="14" y="15" width="20" height="3" rx="1.5" fill={w} />
					<rect
						x="14"
						y="21"
						width="14"
						height="3"
						rx="1.5"
						fill={w}
						opacity="0.8"
					/>
					<path d="M29 20 h6 v10 l-3 -2.2 l-3 2.2 Z" fill={w} />
				</g>
			);
		case "doc":
			return (
				<g fill={w}>
					<rect x="13" y="14" width="22" height="3" rx="1.5" />
					<rect x="13" y="20" width="22" height="3" rx="1.5" opacity="0.85" />
					<rect x="13" y="26" width="14" height="3" rx="1.5" opacity="0.7" />
				</g>
			);
		case "sheet":
			return (
				<g fill="none" stroke={w} strokeWidth="2.2" strokeLinejoin="round">
					<rect x="13" y="13" width="22" height="17" rx="2.5" />
					<path d="M13 19 H35 M13 24.5 H35 M20.5 13 V30" />
				</g>
			);
		case "slides":
			return (
				<g>
					<rect
						x="12.5"
						y="13"
						width="23"
						height="15"
						rx="2.5"
						fill="none"
						stroke={w}
						strokeWidth="2.2"
					/>
					<rect x="16.5" y="21" width="3" height="4" rx="1" fill={w} />
					<rect x="22.5" y="18" width="3" height="7" rx="1" fill={w} />
					<rect x="28.5" y="16" width="3" height="9" rx="1" fill={w} />
					<path
						d="M24 28 v3"
						stroke={w}
						strokeWidth="2.2"
						strokeLinecap="round"
					/>
				</g>
			);
		case "markdown":
			return (
				<g
					fill="none"
					stroke={w}
					strokeWidth="2.4"
					strokeLinecap="round"
					strokeLinejoin="round"
				>
					<path d="M12 29 V16 L17 22 L22 16 V29" />
					<path d="M30 16 V28 M26 24 L30 28.5 L34 24" />
				</g>
			);
		case "book":
			// An open book.
			return (
				<g
					fill="none"
					stroke={w}
					strokeWidth="2.2"
					strokeLinejoin="round"
					strokeLinecap="round"
				>
					<path d="M24 17 C21 14.5 16.5 14 12.5 14.5 V28.5 C16.5 28 21 28.5 24 31 Z" />
					<path d="M24 17 C27 14.5 31.5 14 35.5 14.5 V28.5 C31.5 28 27 28.5 24 31 Z" />
				</g>
			);
		case "image":
			// A sun over two hills.
			return (
				<g>
					<circle cx="18" cy="17.5" r="3" fill={w} />
					<path
						d="M12 30 L20.5 21 L25 26 L29 22.5 L36 30 Z"
						fill={w}
						opacity="0.9"
					/>
				</g>
			);
		case "mail":
			// An envelope.
			return (
				<g
					fill="none"
					stroke={w}
					strokeWidth="2.2"
					strokeLinejoin="round"
					strokeLinecap="round"
				>
					<rect x="12.5" y="14" width="23" height="16" rx="2.5" />
					<path d="M13.5 16 L24 24 L34.5 16" />
				</g>
			);
		case "web":
			// A page in a window.
			return (
				<g>
					<rect
						x="12.5"
						y="13"
						width="23"
						height="17"
						rx="2.5"
						fill="none"
						stroke={w}
						strokeWidth="2.2"
					/>
					<path d="M12.5 18.5 H35.5" stroke={w} strokeWidth="2.2" />
					<rect x="16.5" y="22.5" width="11" height="3" rx="1.5" fill={w} />
				</g>
			);
		case "calendar":
			// A day on a calendar's leaf.
			return (
				<g>
					<path
						d="M18.5 11.5 v4 M29.5 11.5 v4"
						stroke={w}
						strokeWidth="2.2"
						strokeLinecap="round"
					/>
					<rect
						x="13"
						y="14"
						width="22"
						height="16"
						rx="2.5"
						fill="none"
						stroke={w}
						strokeWidth="2.2"
					/>
					<rect x="26" y="22" width="5" height="4.5" rx="1" fill={w} />
				</g>
			);
		case "archive":
			// The teeth of a zip, and its pull.
			return (
				<g fill={w}>
					<rect x="20" y="8" width="4" height="3" rx="1" />
					<rect x="24" y="12" width="4" height="3" rx="1" />
					<rect x="20" y="16" width="4" height="3" rx="1" />
					<rect
						x="20.6"
						y="21.1"
						width="6.8"
						height="8.8"
						rx="2"
						fill="none"
						stroke={w}
						strokeWidth="2.2"
					/>
				</g>
			);
		case "text":
			return (
				<g fill={w}>
					<rect x="13" y="14" width="16" height="3" rx="1.5" />
					<rect x="13" y="20" width="22" height="3" rx="1.5" opacity="0.85" />
					<rect x="13" y="26" width="19" height="3" rx="1.5" opacity="0.7" />
				</g>
			);
		default:
			return (
				<path
					d="M20 18 a4 4 0 1 1 5.5 3.7 c-1.2 .5 -1.5 1.2 -1.5 2.3 M24 28.5 v.5"
					fill="none"
					stroke={w}
					strokeWidth="2.6"
					strokeLinecap="round"
				/>
			);
	}
}

export function FileIcon({
	format,
	size = 44,
	color,
	title,
}: {
	format: FileFormat;
	size?: number;
	/** Fixed colour for exports; defaults to the theme's format colour. */
	color?: string;
	title?: string;
}) {
	const base = color ?? KIND_VAR[kindOf(format)];
	// (Five letters still fit: PAGES. Seven do not.)
	const label = format === "numbers" ? "NUM" : formatLabel(format).slice(0, 5);
	return (
		<svg
			width={size}
			height={(size * 50) / 48}
			viewBox="0 0 48 50"
			role={title ? "img" : undefined}
			aria-hidden={title ? undefined : true}
			aria-label={title}
			style={{ flexShrink: 0, display: "block" }}
		>
			{/* flat page with the top-right corner folded */}
			<path
				d="M11 1 H31 L42 12 V44 A5 5 0 0 1 37 49 H11 A5 5 0 0 1 6 44 V6 A5 5 0 0 1 11 1 Z"
				fill={base}
			/>
			<path d="M31 1 V12 H42 Z" fill="#fff" opacity="0.4" />
			<GlyphShape glyph={glyphFor(format)} />
			<text
				x="24"
				y="42"
				textAnchor="middle"
				fontFamily="Manrope Variable, Manrope, Arial, sans-serif"
				fontWeight="800"
				fontSize={label.length > 4 ? 7 : label.length > 3 ? 8 : 9}
				letterSpacing="0.4"
				fill="var(--on-format, #fff)"
			>
				{label}
			</text>
		</svg>
	);
}
