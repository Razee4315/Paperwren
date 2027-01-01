import { LANGUAGES, type LanguageSetting } from "./i18n";
import { normalizeShortcuts } from "./shortcuts";
import {
	DEFAULT_SETTINGS,
	type PageColor,
	type PdfFlow,
	type PdfZoom,
	type ReadingBars,
	type ReadingFont,
	type ResolvedTheme,
	SPEECH_RATES,
	type Settings,
	type TextSize,
	type ThemeSetting,
	type UpdateChecks,
} from "./types";

export const THEMES: ThemeSetting[] = [
	"system",
	"light",
	"sepia",
	"dark",
	"plain-light",
	"plain-dark",
];

/** Where the theme setting is also kept for index.html, which applies
 * it before the first paint (the settings are read a moment later). */
const THEME_HINT_KEY = "paperwren.theme-hint";

export function hintedTheme(): ThemeSetting | null {
	try {
		const value = localStorage.getItem(THEME_HINT_KEY) as ThemeSetting;
		return THEMES.includes(value) ? value : null;
	} catch {
		return null;
	}
}

export function hintTheme(theme: ThemeSetting) {
	try {
		localStorage.setItem(THEME_HINT_KEY, theme);
	} catch {
		// No storage: the next start opens in the default theme, then
		// changes.
	}
}

/** Themes from v0.10 folded into the three that remain. */
const RETIRED_THEMES: Record<string, ResolvedTheme> = {
	black: "dark",
	aurora: "dark",
	paper: "light",
	glass: "light",
};

export function isDarkTheme(theme: ResolvedTheme): boolean {
	return theme === "dark" || theme === "plain-dark";
}
const SIZES: TextSize[] = ["normal", "large", "larger"];
const ZOOMS: PdfZoom[] = ["page-width", "page-fit", "auto"];
/** The darkest the screen is made over a document. */
export const MAX_DIM = 0.7;
/** The slowest and the fastest a document scrolls by itself. */
export const SCROLL_SPEEDS = [10, 400] as const;
const range = (v: unknown, min: number, max: number, fallback: number) =>
	typeof v === "number" && Number.isFinite(v)
		? Math.min(max, Math.max(min, v))
		: fallback;
const FLOWS: PdfFlow[] = ["down", "across", "one"];
const FONTS: ReadingFont[] = ["original", "serif", "sans"];
export const PAGE_COLORS: PageColor[] = ["original", "sepia", "dark", "theme"];

/** The paper actually drawn: "theme" is Paper's white, Sand's warm
 * page or Ink's dark one. */
export function resolvePageColor(
	setting: PageColor,
	theme: ResolvedTheme,
): Exclude<PageColor, "theme"> {
	if (setting !== "theme") return setting;
	if (isDarkTheme(theme)) return "dark";
	return theme === "sepia" ? "sepia" : "original";
}
export const READING_BARS: ReadingBars[] = ["always", "scroll", "tap"];

/** What the bars do while reading, from stored settings. Before 1.8 it
 * was a switch, "Hide the bars while reading": on is hiding them as the
 * reader scrolls, off is keeping them. A choice made since wins. */
export function readingBarsOf(raw: Record<string, unknown>): ReadingBars {
	if (READING_BARS.includes(raw.readingBars as ReadingBars))
		return raw.readingBars as ReadingBars;
	if (raw.autoHideBars === true) return "scroll";
	if (raw.autoHideBars === false) return "always";
	return DEFAULT_SETTINGS.readingBars;
}
const LIMITS = [20, 50, 100, 500];
const UPDATE_CHECKS: UpdateChecks[] = ["ask", "auto", "off"];

/** Validate stored settings field by field; unknown values fall back
 * to defaults instead of reaching the UI. */
export function normalizeSettings(value: unknown): Settings {
	if (!value || typeof value !== "object") return { ...DEFAULT_SETTINGS };
	const raw = value as Record<string, unknown>;
	const pick = <T>(v: unknown, allowed: T[], fallback: T): T =>
		allowed.includes(v as T) ? (v as T) : fallback;
	const bool = (v: unknown, fallback: boolean) =>
		typeof v === "boolean" ? v : fallback;
	return {
		theme: pick(
			RETIRED_THEMES[raw.theme as string] ?? raw.theme,
			THEMES,
			DEFAULT_SETTINGS.theme,
		),
		textSize: pick(raw.textSize, SIZES, DEFAULT_SETTINGS.textSize),
		language: pick(
			raw.language,
			["system", ...LANGUAGES.map(([lang]) => lang)] as LanguageSetting[],
			DEFAULT_SETTINGS.language,
		),
		pdfZoom: pick(raw.pdfZoom, ZOOMS, DEFAULT_SETTINGS.pdfZoom),
		pdfFlow: pick(raw.pdfFlow, FLOWS, DEFAULT_SETTINGS.pdfFlow),
		rememberPosition: bool(
			raw.rememberPosition,
			DEFAULT_SETTINGS.rememberPosition,
		),
		// "Dark pages" (before 1.2) darkened PDFs in the Ink theme only:
		// the paper that follows the theme does that and more.
		pageColor: pick(
			raw.pageColor ?? (raw.darkPages === true ? "theme" : undefined),
			PAGE_COLORS,
			DEFAULT_SETTINGS.pageColor,
		),
		darkPagesAsked: bool(raw.darkPagesAsked, DEFAULT_SETTINGS.darkPagesAsked),
		readingFont: pick(raw.readingFont, FONTS, DEFAULT_SETTINGS.readingFont),
		keepAwake: bool(raw.keepAwake, DEFAULT_SETTINGS.keepAwake),
		keepRecents: bool(raw.keepRecents, DEFAULT_SETTINGS.keepRecents),
		recentsLimit: pick(raw.recentsLimit, LIMITS, DEFAULT_SETTINGS.recentsLimit),
		sidePanel: bool(raw.sidePanel, DEFAULT_SETTINGS.sidePanel),
		readingView: bool(raw.readingView, DEFAULT_SETTINGS.readingView),
		wrapText: bool(raw.wrapText, DEFAULT_SETTINGS.wrapText),
		speechRate: pick(raw.speechRate, SPEECH_RATES, DEFAULT_SETTINGS.speechRate),
		volumeKeys: bool(raw.volumeKeys, DEFAULT_SETTINGS.volumeKeys),
		tapToTurn: bool(raw.tapToTurn, DEFAULT_SETTINGS.tapToTurn),
		reopenLast: bool(raw.reopenLast, DEFAULT_SETTINGS.reopenLast),
		readingBars: readingBarsOf(raw),
		dim: range(raw.dim, 0, MAX_DIM, DEFAULT_SETTINGS.dim),
		scrollSpeed: range(
			raw.scrollSpeed,
			SCROLL_SPEEDS[0],
			SCROLL_SPEEDS[1],
			DEFAULT_SETTINGS.scrollSpeed,
		),
		updates: pick(raw.updates, UPDATE_CHECKS, DEFAULT_SETTINGS.updates),
		shortcuts: normalizeShortcuts(raw.shortcuts),
	};
}

/** Map the pre-redesign key/value shape ("appearance.theme", five
 * named palettes, ...) onto the new settings. */
export function migrateLegacySettings(value: unknown): Settings {
	if (!value || typeof value !== "object") return { ...DEFAULT_SETTINGS };
	const raw = value as Record<string, unknown>;
	const legacyTheme = raw["appearance.theme"];
	let theme: ThemeSetting = "system";
	if (legacyTheme === "light") theme = "light";
	else if (legacyTheme === "sepia") theme = "sepia";
	else if (
		legacyTheme === "dark" ||
		legacyTheme === "moss" ||
		legacyTheme === "slate"
	)
		theme = "dark";
	const zoom = raw["viewer.zoom_mode_pdf"];
	const limit = raw["files.recents_limit"];
	return normalizeSettings({
		theme,
		pdfZoom:
			zoom === "fit_page" ? "page-fit" : zoom === "100" ? "auto" : "page-width",
		rememberPosition: raw["viewer.remember_position"],
		darkPages: raw["viewer.darken_pages"],
		keepRecents: raw["files.save_recents"],
		recentsLimit: limit === -1 ? 500 : limit,
	});
}

/** The theme drawn. Auto, the default, follows the device's light or
 * dark with the plain white and dark themes; Paper, Sand and Ink are
 * there to pick. */
export function resolveTheme(
	theme: ThemeSetting,
	systemDark: boolean,
): ResolvedTheme {
	if (theme !== "system") return theme;
	return systemDark ? "plain-dark" : "plain-light";
}
