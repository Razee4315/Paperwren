import { backend, formatBytes } from "@/lib/backend";
import { clearAllMarks, markCount, restoreMarks } from "@/lib/docMarks";
import { t, tn } from "@/lib/i18n";
import { clearReads, readCount, restoreReads } from "@/lib/ocrStore";
import { openBrowserKeys, openManagedPaths } from "@/lib/openFiles";
import {
	forgetAllSignatures,
	forgetAllStamps,
	loadSignatures,
	loadStamps,
	releaseSignatures,
	releaseStamps,
	restoreSignatures,
	restoreStamps,
} from "@/lib/signatures";
import { onStoreChanged } from "@/lib/storeSync";
import { windowCount } from "@/lib/windows";
import {
	clearBookmarks,
	restoreBookmarks,
	useBookmarkCount,
} from "@/state/bookmarks";
import { clearPlaces, restorePlaces, useHasPlaces } from "@/state/places";
import { useRecents } from "@/state/recents";
import { useSettings } from "@/state/settings";
import { createStore } from "@/state/store";
import { Button, Dialog, Switch, toast } from "@/ui";
import { HardDrive } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Group, Segmented } from "./Controls";
import s from "./Settings.module.css";

// Undo and Try again can outlive the Files panel. Guard each action
// synchronously across mounts and refresh the visible counts on completion.
const clearing = createStore(false);

export default function Files() {
	const { settings, update, setHistory } = useSettings();
	const { entries, clear, restore, settle, markUnavailable } = useRecents();
	// Places in files another app opened go with Recent files.
	const hasPlaces = useHasPlaces();
	const [stored, setStored] = useState<{ bytes: number; files: number } | null>(
		null,
	);
	const [confirmCopies, setConfirmCopies] = useState(false);
	const bookmarkCount = useBookmarkCount();
	const [signatureCount, setSignatureCount] = useState(0);
	const [markedCount, setMarkedCount] = useState<number | null>(null);
	const [readsCount, setReadsCount] = useState<number | null>(null);
	const [stampCount, setStampCount] = useState(0);
	const clearBusy = useSyncExternalStore(clearing.subscribe, clearing.get);
	useEffect(() => {
		if (clearBusy) return;
		let active = true;
		const refresh = () => {
			void markCount().then(
				(n) => active && setMarkedCount(n),
				() => active && setMarkedCount(null),
			);
			void readCount().then(
				(n) => active && setReadsCount(n),
				() => active && setReadsCount(null),
			);
		};
		refresh();
		const marks = onStoreChanged("marks_v1", refresh);
		const reads = onStoreChanged("reads_v1", refresh);
		return () => {
			active = false;
			marks();
			reads();
		};
	}, [clearBusy]);
	useEffect(() => {
		if (clearBusy) return;
		let alive = true;
		Promise.all([
			loadSignatures().catch(() => []),
			loadStamps().catch(() => []),
			backend.importsStats().catch(() => null),
		]).then(([sigs, stamps, stats]) => {
			if (!alive) return;
			setSignatureCount(sigs.length);
			setStampCount(stamps.length);
			setStored(stats);
		});
		return () => {
			alive = false;
		};
	}, [clearBusy]);
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	const savedAction = async (action: () => Promise<void>) => {
		if (clearing.get()) return;
		clearing.set(true);

		try {
			await action();
		} catch {
			toast(t("Couldn't save that change on this device"), {
				label: t("Try again"),
				run: () => void savedAction(action),
			});
		} finally {
			clearing.set(false);
		}
	};
	const clearHistory = (disable: boolean) =>
		savedAction(async () => {
			const previous = await clear();
			let places: Awaited<ReturnType<typeof clearPlaces>> | undefined;
			const recover = async () => {
				if (disable) await setHistory(true);
				await restore(previous);
				if (places) await restorePlaces(places);
			};
			try {
				places = await clearPlaces();
				if (disable) await setHistory(false);
			} catch {
				try {
					await recover();
				} catch {
					toast(t("Some recent files may still be missing."), {
						label: t("Try again"),
						run: () => void savedAction(recover),
					});
					return;
				}
				throw new Error("History was not cleared");
			}
			toast(
				disable
					? t("Recent files cleared and turned off")
					: t("Recent files cleared"),
				{
					label: t("Undo"),
					run: () => void savedAction(recover),
					onExpire: () => settle(previous),
				},
			);
		});
	const clearCopies = () =>
		savedAction(async () => {
			const count = await windowCount();
			if (count === 0) throw new Error("Cannot check open windows");
			if (count > 1 || openManagedPaths().length || openBrowserKeys().length) {
				if (alive.current) setConfirmCopies(false);
				toast(
					t("Close stored copies and other windows before deleting copies."),
				);
				return;
			}
			await backend.importsClear();
			if (alive.current) setConfirmCopies(false);
			for (const e of entries)
				if (e.reopen.kind === "managed" || e.reopen.kind === "browser")
					markUnavailable(e.id);
			if (alive.current) setStored({ bytes: 0, files: 0 });
			toast(t("Stored copies deleted"));
		});
	return (
		<>
			<div className={s.card}>
				<Switch
					label={t("Keep a list of recent files")}
					hint={t("Stored only on this device")}
					checked={settings.keepRecents}
					disabled={clearBusy}
					onChange={(v) =>
						v
							? void savedAction(() => setHistory(true))
							: void clearHistory(true)
					}
					testId="keep-recents"
				/>
				{settings.keepRecents && (
					<Segmented<number>
						label={t("Keep up to")}
						value={settings.recentsLimit}
						onChange={(v) => update("recentsLimit", v)}
						options={[
							[20, "20"],
							[50, "50"],
							[100, "100"],
							[500, "500"],
						]}
						testId="limit"
					/>
				)}
				<button
					type="button"
					className={s.action}
					disabled={clearBusy || (entries.length === 0 && !hasPlaces)}
					onClick={() => void clearHistory(false)}
					data-testid="clear-recents"
				>
					<span className={s.actionText}>
						{t("Clear recent files")}
						<span className={s.hint}>
							{entries.length === 0 && hasPlaces
								? t("Stored only on this device")
								: tn(
										entries.length,
										"{n} on this device. Your files are not touched.",
										"{n} on this device. Your files are not touched.",
									)}
						</span>
					</span>
				</button>
			</div>

			<Group icon={<HardDrive size={15} />}>{t("Saved on this device")}</Group>
			<div className={s.card}>
				<button
					type="button"
					className={s.action}
					disabled={clearBusy || bookmarkCount === 0}
					aria-busy={clearBusy || undefined}
					onClick={() =>
						savedAction(async () => {
							const previous = await clearBookmarks();
							toast(t("Bookmarks deleted"), {
								label: t("Undo"),
								run: () =>
									savedAction(async () => {
										await restoreBookmarks(previous);
									}),
							});
						})
					}
					data-testid="clear-bookmarks"
				>
					<span className={s.actionText}>
						{t("Delete bookmarks")}
						<span className={s.hint}>
							{tn(
								bookmarkCount,
								"{n} bookmark, kept only on this device",
								"{n} bookmarks, kept only on this device",
							)}
						</span>
					</span>
				</button>
				<button
					type="button"
					className={s.action}
					disabled={clearBusy || markedCount === 0}
					aria-busy={clearBusy || undefined}
					onClick={() =>
						savedAction(async () => {
							if (markedCount === null) {
								setMarkedCount(await markCount());
								return;
							}
							const previous = await clearAllMarks();
							if (alive.current) setMarkedCount(0);
							toast(t("Highlights deleted"), {
								label: t("Undo"),
								run: () =>
									savedAction(async () => {
										await restoreMarks(previous, "undo");
										const count = await markCount();
										if (alive.current) setMarkedCount(count);
									}),
							});
						})
					}
					data-testid="clear-marks"
				>
					<span className={s.actionText}>
						{t("Delete highlights and notes on documents")}
						<span className={s.hint}>
							{markedCount === null
								? t("Try again")
								: tn(
										markedCount,
										"In {n} document, kept only on this device",
										"In {n} documents, kept only on this device",
									)}
						</span>
					</span>
				</button>
				<button
					type="button"
					className={s.action}
					disabled={clearBusy || readsCount === 0}
					aria-busy={clearBusy || undefined}
					onClick={() =>
						savedAction(async () => {
							if (readsCount === null) {
								setReadsCount(await readCount());
								return;
							}
							const previous = await clearReads();
							if (alive.current) setReadsCount(0);
							toast(t("Recognized text deleted"), {
								label: t("Undo"),
								run: () =>
									savedAction(async () => {
										await restoreReads(previous);
										const count = await readCount();
										if (alive.current) setReadsCount(count);
									}),
							});
						})
					}
					data-testid="clear-reads"
				>
					<span className={s.actionText}>
						{t("Delete recognized text from scans")}
						<span className={s.hint}>
							{readsCount === null
								? t("Try again")
								: tn(
										readsCount,
										"In {n} document, kept only on this device",
										"In {n} documents, kept only on this device",
									)}
						</span>
					</span>
				</button>
				<button
					type="button"
					className={s.action}
					disabled={clearBusy || signatureCount === 0}
					aria-busy={clearBusy || undefined}
					onClick={() =>
						savedAction(async () => {
							const kept = await forgetAllSignatures();
							if (alive.current) setSignatureCount(0);
							toast(t("Signatures deleted"), {
								label: t("Undo"),
								run: () =>
									savedAction(async () => {
										await restoreSignatures(kept);
										if (alive.current) setSignatureCount(kept.length);
									}),
								// Undo holds only an in-memory copy.
								onExpire: () => void releaseSignatures(kept),
							});
						})
					}
					data-testid="clear-signatures"
				>
					<span className={s.actionText}>
						{t("Delete saved signatures")}
						<span className={s.hint}>
							{tn(
								signatureCount,
								"{n} signature or initials, kept only on this device",
								"{n} signatures and initials, kept only on this device",
							)}
						</span>
					</span>
				</button>
				<button
					type="button"
					className={s.action}
					disabled={clearBusy || stampCount === 0}
					aria-busy={clearBusy || undefined}
					onClick={() =>
						savedAction(async () => {
							const kept = await forgetAllStamps();
							if (alive.current) setStampCount(0);
							toast(t("Stamps deleted"), {
								label: t("Undo"),
								run: () =>
									savedAction(async () => {
										await restoreStamps(kept);
										if (alive.current) setStampCount(kept.length);
									}),
								onExpire: () => void releaseStamps(kept),
							});
						})
					}
					data-testid="clear-stamps"
				>
					<span className={s.actionText}>
						{t("Delete saved stamps")}
						<span className={s.hint}>{t("Kept only on this device")}</span>
					</span>
				</button>
				<button
					type="button"
					className={s.action}
					disabled={clearBusy || !stored || stored.files === 0}
					aria-busy={clearBusy || undefined}
					onClick={() => setConfirmCopies(true)}
				>
					<span className={s.actionText}>
						{t("Delete stored copies")}
						<span className={s.hint}>
							{stored
								? tn(
										stored.files,
										"{size} in {n} file you opened",
										"{size} in {n} files you opened",
										{ size: formatBytes(stored.bytes) },
									)
								: t("Copies of files you opened")}
						</span>
					</span>
				</button>
			</div>
			<Dialog
				open={confirmCopies}
				alert
				title={t("Delete stored copies?")}
				onClose={() => !clearing.get() && setConfirmCopies(false)}
				actions={
					confirmCopies ? (
						<>
							<Button
								variant="ghost"
								disabled={clearBusy}
								onClick={() => setConfirmCopies(false)}
							>
								{t("Cancel")}
							</Button>
							<Button
								variant="danger"
								onClick={clearCopies}
								disabled={clearBusy}
								aria-busy={clearBusy || undefined}
							>
								{t("Delete")}
							</Button>
						</>
					) : undefined
				}
			>
				{confirmCopies &&
					t(
						"This deletes text shared with Paperwren and copies kept by earlier versions. Your original files stay where they are.",
					)}
			</Dialog>
		</>
	);
}
