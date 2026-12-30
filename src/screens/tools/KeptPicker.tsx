import { t } from "@/lib/i18n";
import type { KeptEntry, KeptKind } from "@/lib/signatures";
import { IconButton, toast } from "@/ui";
import { Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import s from "./Tools.module.css";
import { keptLabel } from "./keptWords";

/** More than this many kept, and the chooser has a search field. */
export const SEARCH_FROM = 8;

/** One observer for every tile: each picture is read from the store
 * only once its tile comes near the view. */
function useWatcher() {
	const heard = useRef(new Map<Element, () => void>());
	const observer = useMemo(
		() =>
			typeof IntersectionObserver === "undefined"
				? null
				: new IntersectionObserver(
						(entries, self) => {
							for (const entry of entries) {
								if (!entry.isIntersecting) continue;
								const near = heard.current.get(entry.target);
								heard.current.delete(entry.target);
								self.unobserve(entry.target);
								near?.();
							}
						},
						{ rootMargin: "240px 0px" },
					),
		[],
	);
	useEffect(() => () => observer?.disconnect(), [observer]);
	return useMemo(
		() => ({
			/** Hear once when `el` comes near the view. Returns a stop. */
			watch(el: Element, near: () => void): () => void {
				if (!observer) {
					near();
					return () => {};
				}
				heard.current.set(el, near);
				observer.observe(el);
				return () => {
					heard.current.delete(el);
					observer.unobserve(el);
				};
			},
		}),
		[observer],
	);
}

/**
 * The kept signatures, initials or stamps as a grid of tiles (two to a
 * row on a phone, three on a desktop), newest first. A tile's picture is
 * read only when it comes into view. Arrows, Home and End move between
 * tiles; Delete forgets the one in focus, as its bin does.
 */
export function KeptPicker({
	kind,
	list,
	current,
	forgetting,
	load,
	onPick,
	onForget,
}: {
	kind: KeptKind;
	/** The kept ones of this kind, newest first. */
	list: KeptEntry[];
	/** The one picked last, if it is among them. */
	current?: string;
	/** The one being forgotten: every bin waits meanwhile. */
	forgetting: string | null;
	load: (id: string) => Promise<string | null>;
	onPick: (entry: KeptEntry, src: string) => void;
	onForget: (entry: KeptEntry) => void;
}) {
	const watcher = useWatcher();
	const [query, setQuery] = useState("");
	const labelled = list.map((entry, i) => ({
		entry,
		label: keptLabel(kind, entry, i + 1),
	}));
	const canSearch = list.length > SEARCH_FROM;
	useEffect(() => {
		if (!canSearch) setQuery("");
	}, [canSearch]);
	const words = canSearch ? query.trim().toLocaleLowerCase() : "";
	const shown = words
		? labelled.filter(({ label }) => label.toLocaleLowerCase().includes(words))
		: labelled;
	const searchLabel =
		kind === "stamp"
			? t("Search your stamps")
			: kind === "initials"
				? t("Search your initials")
				: t("Search your signatures");
	return (
		<div className={s.keptPicker}>
			{canSearch && (
				<label className={s.keptSearch}>
					<Search size={18} aria-hidden="true" />
					<input
						type="search"
						spellCheck={false}
						autoComplete="off"
						// Not focused on opening: a phone would cover the tiles
						// with its keyboard.
						data-no-focus=""
						placeholder={searchLabel}
						aria-label={searchLabel}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						data-testid="kept-search"
					/>
				</label>
			)}
			{shown.length ? (
				<div
					className={s.keptGrid}
					role="toolbar"
					aria-label={
						kind === "stamp"
							? t("Your stamp")
							: kind === "initials"
								? t("Your initials")
								: t("Your signature")
					}
				>
					{shown.map(({ entry, label }) => (
						<KeptTile
							key={entry.id}
							kind={kind}
							entry={entry}
							label={label}
							current={entry.id === current}
							forgetting={forgetting}
							watch={watcher.watch}
							load={load}
							onPick={onPick}
							onForget={onForget}
						/>
					))}
				</div>
			) : (
				<output className={s.keptNone}>
					{t("Nothing matches “{query}”.", { query: query.trim() })}
				</output>
			)}
		</div>
	);
}

function KeptTile({
	kind,
	entry,
	label,
	current,
	forgetting,
	watch,
	load,
	onPick,
	onForget,
}: {
	kind: KeptKind;
	entry: KeptEntry;
	label: string;
	current: boolean;
	forgetting: string | null;
	watch: (el: Element, near: () => void) => () => void;
	load: (id: string) => Promise<string | null>;
	onPick: (entry: KeptEntry, src: string) => void;
	onForget: (entry: KeptEntry) => void;
}) {
	const ref = useRef<HTMLButtonElement>(null);
	// undefined: not read yet; null: could not be read.
	const [src, setSrc] = useState<string | null | undefined>(undefined);
	const reading = useRef<Promise<string | null> | null>(null);
	const alive = useRef(true);
	const read = () => {
		reading.current ??= load(entry.id).then((got) => {
			if (alive.current) setSrc(got);
			return got;
		});
		return reading.current;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the tile first comes near the view
	useEffect(() => {
		alive.current = true;
		const el = ref.current;
		const stop = el ? watch(el, () => void read()) : () => {};
		return () => {
			alive.current = false;
			stop();
		};
	}, [watch]);
	const pickingRef = useRef(false);
	const pick = async () => {
		if (pickingRef.current) return;
		pickingRef.current = true;
		try {
			const got = src ?? (await read());
			if (got) onPick(entry, got);
			else
				toast(t("That picture couldn't be read. Try a JPEG or PNG picture."));
		} finally {
			pickingRef.current = false;
		}
	};
	const busy = forgetting === entry.id;
	return (
		<div className={s.keptTile}>
			<button
				ref={ref}
				type="button"
				className={s.keptPick}
				aria-current={current || undefined}
				aria-keyshortcuts="Delete"
				onClick={() => void pick()}
				onKeyDown={(e) => {
					if (
						e.key === "Delete" &&
						!e.altKey &&
						!e.ctrlKey &&
						!e.metaKey &&
						forgetting === null
					) {
						e.preventDefault();
						onForget(entry);
					}
				}}
				data-testid={kind === "stamp" ? "stamp-kept" : "signature-kept"}
			>
				<span className={s.keptPicture}>
					{src ? (
						<img src={src} alt={label} decoding="async" />
					) : (
						// Its name is said while the picture is read.
						<span className="visually-hidden">{label}</span>
					)}
				</span>
				<span className={s.keptLabel} aria-hidden="true" dir="auto">
					{label}
				</span>
			</button>
			<IconButton
				label={t("Delete {name}", { name: label })}
				className={s.keptForget}
				// The bin is for a pointer or a screen reader; from the keys,
				// Delete on the tile does the same, so arrows skip it.
				tabIndex={-1}
				data-roving-skip=""
				disabled={forgetting !== null}
				aria-busy={busy || undefined}
				onClick={() => onForget(entry)}
				data-testid="kept-forget"
			>
				<Trash2 size={16} />
			</IconButton>
		</div>
	);
}
