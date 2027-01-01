import { isDesktop } from "@/lib/env";
import { msg, t } from "@/lib/i18n";
import { scrollBehavior } from "@/lib/motion";
import type { TextSize } from "@/lib/types";
import { canUpdate } from "@/lib/updates";
import { useNavActions, useNavScreens } from "@/state/navigation";
import { useSetting, useUpdateSetting } from "@/state/settings";
import { IconButton, ThemePicker, ownsKeys } from "@/ui";
import {
	ArrowLeft,
	BookOpen,
	FolderOpen,
	Info,
	Keyboard,
	Languages,
	Palette,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";
import { Segmented } from "./Controls";
import s from "./Settings.module.css";

// Appearance opens first. Every other panel loads on its first selection.
function Appearance() {
	const theme = useSetting("theme");
	const textSize = useSetting("textSize");
	const update = useUpdateSetting();
	return (
		<div className={s.card}>
			<div className={s.field}>
				<span className={s.label}>{t("Theme")}</span>
				<span className={s.fieldHint}>
					{t(
						"Each theme has its own calm colour. Auto follows your device: Light by day, Dark at night.",
					)}
				</span>
				<ThemePicker value={theme} onChange={(v) => update("theme", v)} />
			</div>
			{/* A phone's own text size reaches the app by itself. */}
			{isDesktop && (
				<Segmented<TextSize>
					label={t("Text size")}
					hint={t(
						"Makes words and buttons larger, and a document too where it does not fill the width.",
					)}
					value={textSize}
					onChange={(v) => update("textSize", v)}
					options={[
						["normal", t("Normal")],
						["large", t("Large")],
						["larger", t("Larger")],
					]}
					testId="text-size"
				/>
			)}
		</div>
	);
}

const sections = [
	{
		id: "appearance",
		label: msg("Appearance"),
		icon: Palette,
		Panel: Appearance,
	},
	{
		id: "language",
		label: msg("Language"),
		icon: Languages,
		Panel: lazy(() => import("./Language")),
	},
	{
		id: "reading",
		label: msg("Reading"),
		icon: BookOpen,
		Panel: lazy(() => import("./Reading")),
	},
	{
		id: "files",
		label: msg("Files"),
		icon: FolderOpen,
		Panel: lazy(() => import("./Files")),
	},
	{
		id: "keyboard",
		label: msg("Keyboard"),
		icon: Keyboard,
		Panel: lazy(() => import("./Keyboard")),
		hidden: !isDesktop,
	},
	{
		id: "updates",
		label: msg("Updates"),
		icon: RefreshCw,
		Panel: lazy(() => import("./Updates")),
		hidden: !canUpdate,
	},
	{
		id: "privacy",
		label: msg("Privacy"),
		icon: ShieldCheck,
		Panel: lazy(() => import("./Privacy")),
	},
	{
		id: "about",
		label: msg("About"),
		icon: Info,
		Panel: lazy(() => import("./About")),
	},
].filter((section) => !section.hidden);

export function SettingsScreen() {
	const { back } = useNavActions();
	const screens = useNavScreens();
	const onTop = screens[screens.length - 1]?.kind === "settings";
	const [selected, select] = useState(sections[0]);
	const { Panel } = selected;
	// Rotation can collapse two rows into a single scrolling strip.
	// Observe the label too, since changing language can resize it.
	useEffect(() => {
		if (!onTop) return;
		const tab = document.getElementById(`settings-tab-${selected.id}`);
		const row = tab?.parentElement;
		if (!tab || !row) return;
		const resize = new ResizeObserver(() => {
			if (row.scrollWidth <= row.clientWidth) return;
			tab.scrollIntoView({
				inline: "center",
				block: "nearest",
				behavior: scrollBehavior(),
			});
		});
		resize.observe(row);
		resize.observe(tab);
		return () => resize.disconnect();
	}, [onTop, selected.id]);

	// Esc leaves Settings on a computer, as it closes any page laid over
	// another. Nothing is lost: every choice is kept as it is made.
	useEffect(() => {
		if (!isDesktop || !onTop) return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys() || e.defaultPrevented || e.key !== "Escape") return;
			e.preventDefault();
			back();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [back, onTop]);

	return (
		<div className={s.page} data-testid="settings">
			<header className={s.bar} data-tauri-drag-region="deep">
				<IconButton
					label={t("Back")}
					onClick={back}
					data-testid="settings-back"
				>
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				<h1 className={s.title}>{t("Settings")}</h1>
			</header>
			<nav className={s.navigation} aria-label={t("Settings")}>
				<div
					className={s.sections}
					role="tablist"
					data-roving-tabs
					aria-label={t("Settings")}
				>
					{sections.map((section) => {
						const { id, icon: Icon } = section;
						const current = section === selected;
						return (
							<button
								type="button"
								key={id}
								id={`settings-tab-${id}`}
								className={s.sectionLink}
								role="tab"
								aria-controls="settings-panel"
								aria-selected={current}
								onClick={() => select(section)}
								data-testid={`section-${id}`}
							>
								<Icon size={16} aria-hidden="true" />
								{t(section.label)}
							</button>
						);
					})}
				</div>
			</nav>
			<main className={s.scroll} key={selected.id}>
				<div
					className={s.column}
					id="settings-panel"
					role="tabpanel"
					aria-labelledby={`settings-tab-${selected.id}`}
					data-section={selected.id}
				>
					<Suspense fallback={null}>
						<Panel />
					</Suspense>
				</div>
			</main>
		</div>
	);
}
