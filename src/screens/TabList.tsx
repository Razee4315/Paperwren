import { formatFromName } from "@/lib/formats";
import { t } from "@/lib/i18n";
import { REOPEN_TAB_KEYS } from "@/lib/shortcuts";
import { foldersOf, hasWords, tabPath } from "@/lib/tabNames";
import { FileIcon, SheetDivider, SheetItem } from "@/ui";
import { ListRestart, MoreHorizontal, Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { Tab } from "./TabStrip";
import s from "./TabStrip.module.css";

/** With more tabs than this, the list has a search field. */
const MANY = 8;

/**
 * Every open tab, each by its whole name, where the row has no room for
 * all of them. Arrows move, Enter shows, Delete closes, and letters go
 * to the search field. It stays open while tabs are closed from it.
 */
export function TabList({
	tabs,
	current,
	closed,
	onShow,
	onClose,
	onReopen,
	onMenu,
}: {
	tabs: Tab[];
	current: number | null;
	/** The name of the tab Reopen closed tab brings back, if any. */
	closed: string | null;
	onShow: (tab: Tab) => void;
	onClose: (tab: Tab) => void;
	onReopen: () => void;
	/** What a right click on the current tab offers. */
	onMenu?: () => void;
}) {
	const [query, setQuery] = useState("");
	// The field stays once it is there, also as tabs are closed.
	const [search] = useState(tabs.length > MANY);
	const field = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const folders = foldersOf(tabs.map((tab) => tab.request));
	const shown = tabs
		.map((tab, i) => ({ tab, folder: folders[i] }))
		.filter(({ tab, folder }) =>
			hasWords(`${tab.request.name} ${folder ?? ""}`, query),
		);
	const rows = () => [
		...(list.current?.querySelectorAll<HTMLElement>("[data-tab-row]") ?? []),
	];

	// biome-ignore lint/correctness/useExhaustiveDependencies: once, as the list opens
	useEffect(() => {
		const at = rows().find((row) => row.getAttribute("aria-current"));
		at?.scrollIntoView({ block: "nearest" });
		if (!search) (at ?? rows()[0])?.focus();
	}, []);
	/** The row whose tab was closed from the keys: the next one takes the
	 * focus once it has gone. */
	const closing = useRef<number | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: as the tabs change
	useEffect(() => {
		const at = closing.current;
		closing.current = null;
		if (at === null) return;
		const left = rows();
		(left[Math.min(at, left.length - 1)] ?? field.current)?.focus();
	}, [tabs]);

	const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
		if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
		const all = rows();
		const at = all.indexOf(document.activeElement as HTMLElement);
		const typing = document.activeElement === field.current;
		if (!typing && at < 0) return;
		const take = () => {
			e.preventDefault();
			// The menu around it has arrows of its own.
			e.stopPropagation();
		};
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			take();
			const to = at + (e.key === "ArrowDown" ? 1 : -1);
			if (to < 0) (field.current ?? all[all.length - 1])?.focus();
			else (all[to] ?? all[0])?.focus();
		} else if (e.key === "Enter" && typing) {
			take();
			if (shown[0]) onShow(shown[0].tab);
		} else if (typing) {
			return;
		} else if (e.key === "Home" || e.key === "End") {
			take();
			all[e.key === "Home" ? 0 : all.length - 1]?.focus();
		} else if (e.key === "Delete") {
			take();
			closing.current = at;
			onClose(shown[at].tab);
		} else if (e.key.length === 1 && e.key !== " ") {
			// The letter itself lands in the field, which has the focus by then.
			field.current?.focus();
		}
	};

	return (
		<div className={s.list} onKeyDown={onKey}>
			{search && (
				<label className={s.search}>
					<Search size={16} aria-hidden="true" />
					<input
						ref={field}
						type="search"
						spellCheck={false}
						autoComplete="off"
						placeholder={t("Search open tabs")}
						aria-label={t("Search open tabs")}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						data-testid="tab-search"
					/>
				</label>
			)}
			<div ref={list} className={s.rows}>
				{shown.map(({ tab, folder }) => {
					const { name } = tab.request;
					const on = tab.key === current;
					return (
						<div key={tab.key} className={s.listRow} data-on={on || undefined}>
							<button
								type="button"
								className={s.listMain}
								data-tab-row
								aria-current={on || undefined}
								aria-keyshortcuts="Delete"
								title={tabPath(tab.request) ?? name}
								onClick={() => onShow(tab)}
								data-testid="tab-row"
							>
								<FileIcon format={formatFromName(name)} size={22} />
								<span className={s.listText}>
									<span className={s.listName} dir="auto">
										{name}
									</span>
									{folder && (
										<span className={s.folder} dir="auto">
											{folder}
										</span>
									)}
								</span>
							</button>
							<button
								type="button"
								className={s.listClose}
								tabIndex={-1}
								aria-label={t("Close {name}", { name })}
								title={t("Close {name}", { name })}
								onClick={() => onClose(tab)}
								data-testid="tab-row-close"
							>
								<X size={16} />
							</button>
						</div>
					);
				})}
				{!shown.length && <p className={s.nothing}>{t("No results")}</p>}
			</div>
			{(closed || onMenu) && <SheetDivider />}
			{closed && (
				<SheetItem
					icon={<ListRestart size={20} />}
					hint={closed}
					shortcut={REOPEN_TAB_KEYS}
					onClick={onReopen}
					testId="tab-list-reopen"
				>
					{t("Reopen closed tab")}
				</SheetItem>
			)}
			{onMenu && (
				<SheetItem
					icon={<MoreHorizontal size={20} />}
					hint={tabs.find((tab) => tab.key === current)?.request.name}
					onClick={onMenu}
					testId="tab-list-menu"
				>
					{t("Tab menu")}
				</SheetItem>
			)}
		</div>
	);
}
