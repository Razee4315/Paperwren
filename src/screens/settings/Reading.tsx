import { isDesktop, isTouch } from "@/lib/env";
import { msg, t } from "@/lib/i18n";
import { PAGE_VIEWS } from "@/lib/pageViews";
import type {
	PageColor,
	PdfFlow,
	PdfZoom,
	ReadingBars,
	ReadingFont,
} from "@/lib/types";
import { useSettingsOf, useUpdateSetting } from "@/state/settings";
import { Switch } from "@/ui";
import { Glasses } from "lucide-react";
import { Group, Segmented } from "./Controls";
import s from "./Settings.module.css";

/** What each choice of "Bars while reading" does, said under it. */
const READING_BARS_HINTS: Record<ReadingBars, string> = {
	always: msg("They stay, unless you tap the page"),
	scroll: msg(
		"They go as you read on, and come back when you scroll back or tap",
	),
	tap: msg("They go as you read on, and only a tap brings them back"),
};

export default function Reading() {
	const settings = useSettingsOf(
		"pdfZoom",
		"pdfFlow",
		"rememberPosition",
		"pageColor",
		"readingFont",
		"volumeKeys",
		"tapToTurn",
		"readingBars",
		"keepRecents",
		"reopenLast",
		"keepAwake",
	);
	const update = useUpdateSetting();
	return (
		<>
			<div className={s.card}>
				<Segmented<PdfZoom>
					label={t("PDF opens at")}
					value={settings.pdfZoom}
					onChange={(v) => update("pdfZoom", v)}
					options={[
						["page-width", t("Fit width")],
						["page-fit", t("Whole page")],
						["auto", t("Automatic")],
					]}
					testId="pdf-zoom"
				/>
				<Segmented<PdfFlow>
					label={t("Page view")}
					hint={t(
						PAGE_VIEWS.find((view) => view.value === settings.pdfFlow)?.hint ??
							PAGE_VIEWS[0].hint,
					)}
					value={settings.pdfFlow}
					onChange={(v) => update("pdfFlow", v)}
					options={PAGE_VIEWS.map(({ value, name }) => [value, t(name)])}
					testId="pdf-flow"
				/>
				<Switch
					label={t("Remember where I stopped")}
					hint={t("Reopen files at the same page and zoom")}
					checked={settings.rememberPosition}
					onChange={(v) => update("rememberPosition", v)}
				/>
				<Segmented<PageColor>
					label={t("Page colour")}
					value={settings.pageColor}
					onChange={(v) => update("pageColor", v)}
					options={[
						["original", t("Original")],
						["sepia", t("Sepia")],
						["dark", t("Dark")],
						// Paper's white, Sand's warm page, Ink's dark one.
						["theme", t("Theme")],
					]}
					testId="page-color"
				/>
				<Segmented<ReadingFont>
					label={t("Reading font")}
					hint={t("For books, text and Reading view. PDFs keep their own.")}
					value={settings.readingFont}
					onChange={(v) => update("readingFont", v)}
					options={[
						["original", t("As written")],
						["serif", t("Serif")],
						["sans", t("Sans serif")],
					]}
					testId="reading-font"
				/>
			</div>

			<Group icon={<Glasses size={15} />}>{t("While reading")}</Group>
			<div className={s.card}>
				{!!window.__paperwrenAndroidExtras?.volumeKeys && (
					<Switch
						label={t("Turn pages with the volume keys")}
						hint={t("Down for the next page, up for the one before")}
						checked={settings.volumeKeys}
						onChange={(v) => update("volumeKeys", v)}
						testId="volume-keys"
					/>
				)}
				{isTouch && (
					<Switch
						label={t("Tap the sides to turn pages")}
						hint={t("The left edge goes back, the right edge on")}
						checked={settings.tapToTurn}
						onChange={(v) => update("tapToTurn", v)}
						testId="tap-to-turn"
					/>
				)}
				{!isDesktop && (
					<Segmented<ReadingBars>
						label={t("Bars while reading")}
						hint={t(READING_BARS_HINTS[settings.readingBars])}
						value={settings.readingBars}
						onChange={(v) => update("readingBars", v)}
						options={[
							["always", t("Always")],
							["scroll", t("Auto-hide")],
							["tap", t("Tap only")],
						]}
						testId="reading-bars"
					/>
				)}
				<Switch
					label={t("Open the last document at start")}
					hint={
						settings.keepRecents
							? t("Go back to what you were reading when the app opens")
							: t("Turn on recent files to reopen the last document.")
					}
					checked={settings.keepRecents && settings.reopenLast}
					disabled={!settings.keepRecents}
					onChange={(v) => update("reopenLast", v)}
					testId="reopen-last"
				/>
				<Switch
					label={t("Keep the screen on")}
					hint={t("While a document is open, the screen won't dim or lock")}
					checked={settings.keepAwake}
					onChange={(v) => update("keepAwake", v)}
					testId="keep-awake"
				/>
			</div>
		</>
	);
}
