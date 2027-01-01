import { formatBytes, requestForBytes } from "@/lib/backend";
import { failureCopy } from "@/lib/errors";
import { formatFromName } from "@/lib/formats";
import { compareNames, t, uiDir } from "@/lib/i18n";
import { type ZipItem, listZip, readZipItem } from "@/lib/zipList";
import { Button, FileBadge, toast } from "@/ui";
import { Folder, Lock } from "lucide-react";
import { useContext, useMemo, useRef, useState } from "react";
import { SearchField } from "../home/ListTools";
import { ViewerFileContext } from "./FileMenu";
import { Shell } from "./Shell";
import s from "./Zip.module.css";
import { useScrollMemory } from "./hooks";
import type { ViewerProps } from "./types";

/** A list longer than a few screens is worth searching. */
const MANY = 20;
/** Rows drawn at a time. */
const PAGE = 300;

/** The papers in a ZIP: a list by folder, and a tap opens one over it. Only
 * that one is unpacked, in memory, and it is gone when it closes. */
export default function ZipView({
	data,
	name,
	format,
	position,
	onPosition,
	onClose,
	active,
}: ViewerProps) {
	const bytes = useMemo(() => new Uint8Array(data), [data]);
	const items = useMemo(
		() =>
			// (One that cannot be read never comes here: sniff.ts.)
			(listZip(bytes) ?? []).sort(
				(a, b) =>
					compareNames(a.folder, b.folder) || compareNames(a.name, b.name),
			),
		[bytes],
	);
	const viewing = useContext(ViewerFileContext);
	const scroller = useRef<HTMLDivElement>(null);
	const search = useRef<HTMLDivElement>(null);
	const [query, setQuery] = useState("");
	const [rows, setRows] = useState(PAGE);
	const opening = useRef(false);
	const [busy, setBusy] = useState<ZipItem | null>(null);
	useScrollMemory(scroller, true, position, onPosition, 1);

	const many = items.length > MANY;
	const q = query.trim().toLowerCase();
	const found = useMemo(
		() =>
			items.filter((item) => !q || item.entry.name.toLowerCase().includes(q)),
		[items, q],
	);
	const shown = found.slice(0, rows);
	const locked = items.some((item) => item.locked);

	const open = (item: ZipItem) => {
		if (opening.current) return;
		opening.current = true;
		setBusy(item);
		readZipItem(bytes, item)
			.then((file) => viewing?.openOver?.(requestForBytes(item.name, file)))
			.catch(() => toast(failureCopy("corrupt", item.name).message))
			.finally(() => {
				opening.current = false;
				setBusy(null);
			});
	};

	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			progressOf={scroller}
			onFind={
				many
					? () => search.current?.querySelector<HTMLElement>("input")?.focus()
					: undefined
			}
		>
			<div
				ref={scroller}
				className={s.scroll}
				dir={uiDir()}
				data-testid="zip-scroll"
			>
				<div className={s.list}>
					{locked && (
						<p className={s.note} data-testid="zip-locked">
							<Lock size={16} aria-hidden="true" />
							<span>
								{t(
									"This ZIP has a password, so Paperwren can't open the files in it. Unpack it with another app first.",
								)}
							</span>
						</p>
					)}
					{many && (
						<div ref={search} className={s.search}>
							<SearchField
								value={query}
								onChange={(value) => {
									setQuery(value);
									setRows(PAGE);
								}}
								placeholder={t("Search {name}", { name })}
								label={t("Search {name}", { name })}
								testId="zip-search"
							/>
						</div>
					)}
					{shown.map((item, i) => (
						<div key={item.entry.dataStart} className={s.part}>
							{item.folder && item.folder !== shown[i - 1]?.folder && (
								<h2 className={s.folder} data-testid="zip-folder">
									<Folder size={16} aria-hidden="true" />
									<bdi>{item.folder.split("/").join(" / ")}</bdi>
								</h2>
							)}
							<button
								type="button"
								className={s.row}
								disabled={item.locked}
								aria-busy={busy === item}
								onClick={() => open(item)}
								data-testid="zip-file"
							>
								<FileBadge format={formatFromName(item.name)} size={36} />
								<span className={s.text}>
									<span className={s.name} dir="auto">
										{item.name}
									</span>
									<span className={s.size}>{formatBytes(item.size)}</span>
								</span>
							</button>
						</div>
					))}
					{found.length > rows && (
						<div className={s.more}>
							<Button
								variant="secondary"
								onClick={() => setRows((n) => n + PAGE)}
							>
								{t("Show {n} more", { n: Math.min(PAGE, found.length - rows) })}
							</Button>
						</div>
					)}
					{!found.length && (
						<p className={s.none}>
							{items.length ? t("No results") : t("This ZIP is empty.")}
						</p>
					)}
				</div>
			</div>
		</Shell>
	);
}
