import { backend } from "@/lib/backend";
import { isTauri } from "@/lib/env";
import { t, tn } from "@/lib/i18n";
import {
	type AskPassword,
	type BackupExtras,
	NOTES_KEY,
	type NoteSummary,
	isNewerBackup,
	prepareNotesBackup,
	recoverLocks,
	restoreNotes,
} from "@/lib/notes";
import { normalizeRecents } from "@/lib/recents";
import {
	MAX_KEPT,
	bringKept,
	carryKept,
	loadSignatures,
	loadStamps,
} from "@/lib/signatures";
import { onStoreChanged, storeChanged } from "@/lib/storeSync";
import { askingReader, withFeedback } from "@/lib/taskFeedback";
import { type Reopen, STORAGE_KEYS } from "@/lib/types";
import { announceSaved } from "@/screens/tools/saved";
import { bookmarksForBackup, bringBack } from "@/state/bookmarkBackup";
import { Button, Dialog, toast } from "@/ui";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { PasswordDialog } from "./LockDialogs";
import s from "./Notes.module.css";

// A fresh suggested name keeps each backup distinct, including retries.
// Never put a note's title or any of its words into the filename.
export const backupName = (draft = false) => {
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	return `Paperwren ${draft ? "draft" : "backup"} ${stamp}.json`;
};
export const copyError = (error: unknown) =>
	(error as { kind?: string } | null)?.kind === "exists"
		? t("Another file in that folder already has this name")
		: t("Couldn't save a copy. Try another folder, or free some space.");

const recentFiles = async () =>
	normalizeRecents(await backend.storeGet(STORAGE_KEYS.recents));

/** What the reader is shown before the file is made, and can still add
 * their signatures to. */
interface Prepared {
	notes: number;
	documents: number;
	bookmarks: number;
	/** Signatures, initials and stamps kept here: in only when asked. */
	kept: number;
	file(withKept: boolean): Promise<Uint8Array>;
}

async function prepare(listed: readonly NoteSummary[]): Promise<Prepared> {
	const notes = await prepareNotesBackup(listed);
	const bookmarks = await bookmarksForBackup(await recentFiles());
	const kept = (await loadSignatures()).length + (await loadStamps()).length;
	const extras: BackupExtras = bookmarks.length ? { bookmarks } : {};
	const made = new Map<boolean, Uint8Array>();
	return {
		notes: notes.notes,
		documents: notes.documents,
		bookmarks: bookmarks.reduce((sum, file) => sum + file.list.length, 0),
		kept,
		async file(withKept) {
			// A second try saves the very file that was looked over.
			const bytes =
				made.get(withKept) ??
				notes.encode(withKept ? { ...extras, ...(await carryKept()) } : extras);
			made.set(withKept, bytes);
			return bytes;
		},
	};
}

/** What came back, one thing after another. Null when nothing else was
 * in the file. */
async function bringExtras(extras: BackupExtras | undefined) {
	const said: string[] = [];
	if (!extras) return said;
	const bookmarks = await bringBack(extras.bookmarks, await recentFiles());
	if (bookmarks)
		said.push(
			tn(
				bookmarks,
				"{n} bookmark brought back, for when you open its file",
				"{n} bookmarks brought back, for when you open their files",
			),
		);
	const kept = await bringKept(extras);
	if (kept.added)
		said.push(
			tn(
				kept.added,
				"{n} signature or stamp brought back",
				"{n} signatures and stamps brought back",
			),
		);
	if (kept.full)
		said.push(
			tn(
				kept.full,
				"{n} signature or stamp was left out: {max} of each is the most.",
				"{n} signatures or stamps were left out: {max} of each is the most.",
				{ max: MAX_KEPT },
			),
		);
	return said;
}

/** A password a restore is waiting for. */
interface Asking {
	which: "backup" | "here";
	wrong: boolean;
	answer: (password: string | null) => void;
}

interface Options {
	/** Something begins: false when the screen is busy with something
	 * else, else a way to ask whether it still is the thing going on. */
	begin: () => false | (() => boolean);
	/** The notes the reader sees: none of them may be missing. */
	listed?: () => readonly NoteSummary[];
	/** The notes are about to change under the screen. */
	onRestoring?: () => void;
	/** Read the notes again; false when that did not work. */
	reload?: () => Promise<boolean>;
	/** Bring back inside this: a screen with counts to keep right. */
	around?: (work: () => Promise<void>) => Promise<void>;
}

/** Back up and Bring back, as Notes and Settings both offer them: the
 * work, and the dialogs it asks its questions in. */
export function useBackup(options: Options) {
	const latest = useRef(options);
	latest.current = options;
	const busy = useRef(false);
	const restoring = useRef(false);
	const [prepared, setPrepared] = useState<Prepared | null>(null);
	const [withKept, setWithKept] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [offer, setOffer] = useState<"ask" | "read" | "failed" | null>(null);
	/** A backup opened as a document: no need to choose it again. */
	const given = useRef<Reopen | null>(null);
	const [asking, setAsking] = useState<Asking | null>(null);
	const askingRef = useRef(asking);
	askingRef.current = asking;
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			// A question left open is answered Cancel, so what waits on it ends.
			askingRef.current?.answer(null);
		};
	}, []);

	// A note may have been locked in another window after the review
	// appeared. A new review must use a snapshot with that lock.
	useEffect(() => onStoreChanged(NOTES_KEY, () => setPrepared(null)), []);

	/** Without a list to read again, what was cut short is repaired. */
	const reload = () =>
		latest.current.reload
			? latest.current.reload()
			: recoverLocks().then(
					() => true,
					() => false,
				);

	const idle = () =>
		!busy.current && !restoring.current && alive.current && !askingRef.current;
	const backUp = async () => {
		const going = idle() && latest.current.begin();
		if (!going) return;
		busy.current = true;
		setError("");
		setWithKept(false);
		try {
			const snapshot = await prepare(latest.current.listed?.() ?? []);
			if (!alive.current || !going()) return;
			if (
				snapshot.notes ||
				snapshot.documents ||
				snapshot.bookmarks ||
				snapshot.kept
			)
				setPrepared(snapshot);
			else toast(t("There is nothing to back up yet."));
		} catch {
			if (alive.current && going()) {
				void reload();
				toast(
					t(
						"Couldn't prepare the backup. Check that your notes and PDF marks are saved, then try again.",
					),
					{
						label: t("Try again"),
						run: () => void withFeedback("notes-backup", backUp),
					},
				);
			}
		} finally {
			busy.current = false;
		}
	};

	const save = async () => {
		if (!prepared || busy.current || !alive.current) return;
		busy.current = true;
		setSaving(true);
		setError("");
		try {
			const bytes = await prepared.file(withKept).catch(() => null);
			if (!bytes) {
				if (alive.current)
					setError(
						t(
							"Couldn't read your saved signatures. Untick them to back up the rest.",
						),
					);
				return;
			}
			const saved = await backend.saveBackup(backupName(), bytes);
			if (!alive.current || !saved) return;
			setPrepared(null);
			if (isTauri) announceSaved(saved);
			else toast(t("Download started"));
		} catch (failed) {
			if (alive.current) setError(copyError(failed));
		} finally {
			busy.current = false;
			if (alive.current) setSaving(false);
		}
	};

	/** A password a restore needs, asked with the same dialog. */
	const askPassword: AskPassword = (which, wrong) =>
		askingReader(
			() =>
				new Promise<string | null>((resolve) => {
					if (!alive.current) {
						resolve(null);
						return;
					}
					setAsking({
						which,
						wrong,
						answer: (password) => {
							setAsking(null);
							resolve(password);
						},
					});
				}),
		);

	const restore = async () => {
		if (!idle() || !latest.current.begin()) return;
		restoring.current = true;
		setOffer(null);
		let started = false;
		try {
			const from = given.current ?? (await backend.pickFile())?.reopen;
			if (!from || !alive.current) return;
			const bytes = await backend.read(from);
			if (!alive.current) return;
			started = true;
			latest.current.onRestoring?.();
			const result = await restoreNotes(bytes, askPassword);
			if (!alive.current) return;
			if (result === null) {
				void reload();
				toast(
					isNewerBackup(bytes)
						? t(
								"This backup was made by a newer Paperwren. Update this one, then try again.",
							)
						: t("This isn't a Paperwren notes backup"),
				);
				return;
			}
			const report: string[] = [];
			const extras = await bringExtras(result.extras);
			if (result.added)
				report.push(
					tn(result.added, "{n} note brought back", "{n} notes brought back"),
				);
			if (result.documents)
				report.push(
					tn(
						result.documents,
						"Marks restored for {n} PDF",
						"Marks restored for {n} PDFs",
					),
				);
			report.push(...extras);
			if (result.left)
				report.push(
					tn(
						result.left,
						"{n} locked note was left out: its password was not given.",
						"{n} locked notes were left out: their password was not given.",
					),
				);
			// Notes may be open under this screen, showing the list as it was.
			if (!latest.current.reload) storeChanged(NOTES_KEY);
			const loaded = await reload();
			if (!alive.current) return;
			if (!loaded) {
				setOffer("failed");
				return;
			}
			toast(
				report.join(" · ") || t("Everything in this backup is already here."),
			);
		} catch {
			if (!alive.current) return;
			if (started) void reload();
			setOffer(started ? "failed" : "read");
		} finally {
			restoring.current = false;
		}
	};

	const askToBringBack = useCallback((from: Reopen | null = null) => {
		given.current = from;
		setOffer("ask");
	}, []);

	const nothing =
		!!prepared &&
		!prepared.notes &&
		!prepared.documents &&
		!prepared.bookmarks &&
		!withKept;
	const dialogs: ReactNode = (
		<>
			{prepared && (
				<Dialog
					open
					title={t("Back up")}
					testId="notes-backup-review"
					onClose={() => !busy.current && setPrepared(null)}
					actions={
						<>
							<Button
								variant="ghost"
								disabled={saving}
								onClick={() => !busy.current && setPrepared(null)}
							>
								{t("Cancel")}
							</Button>
							<Button
								disabled={saving || nothing}
								aria-busy={saving}
								onClick={save}
								data-testid="notes-backup-save"
							>
								{error ? t("Try again") : t("Save")}
							</Button>
						</>
					}
				>
					<dl className={s.counts}>
						<dt>{t("Notes")}</dt>
						<dd data-testid="backup-notes-count">{prepared.notes}</dd>
						<dt>{t("PDFs with marks")}</dt>
						<dd data-testid="backup-documents-count">{prepared.documents}</dd>
						<dt>{t("Bookmarks")}</dt>
						<dd data-testid="backup-bookmarks-count">{prepared.bookmarks}</dd>
					</dl>
					<p className={s.backupText}>{leftOut()}</p>
					{prepared.kept > 0 && (
						<label className={s.check}>
							<input
								type="checkbox"
								data-no-focus
								checked={withKept}
								disabled={saving}
								onChange={(e) => setWithKept(e.target.checked)}
								data-testid="backup-signatures"
							/>
							<span>
								{tn(
									prepared.kept,
									"Put my {n} saved signature or stamp in it too",
									"Put my {n} saved signatures and stamps in it too",
								)}
								<span className={s.checkHint}>
									{t("Anyone who gets the file can use them.")}
								</span>
							</span>
						</label>
					)}
					{error && <p role="alert">{error}</p>}
				</Dialog>
			)}
			{offer && (
				<Dialog
					open
					alert={offer !== "ask"}
					title={t("Bring back from a backup")}
					onClose={() => setOffer(null)}
					testId="notes-restore-ask"
					actions={
						<>
							<Button variant="ghost" onClick={() => setOffer(null)}>
								{t("Cancel")}
							</Button>
							<Button
								onClick={() =>
									withFeedback("notes-restore", () =>
										(latest.current.around ?? ((work) => work()))(restore),
									)
								}
								data-testid="notes-restore-go"
							>
								{offer !== "ask"
									? t("Try again")
									: given.current
										? t("Bring back")
										: t("Choose a file")}
							</Button>
						</>
					}
				>
					{offer === "failed"
						? t(
								"Couldn't bring everything back. Some of it may already be here. Trying again adds only what is missing.",
							)
						: offer === "read"
							? t("Couldn't open that file. Try choosing it again.")
							: given.current
								? t(
										"This file is a Paperwren backup. Bringing it back adds what is in it. Newer changes on this device are kept.",
									)
								: t(
										"The backup adds what is in it. Newer changes on this device are kept.",
									)}
				</Dialog>
			)}
			{asking && (
				<PasswordDialog
					key={`${asking.which}-${asking.wrong}`}
					title={
						asking.which === "backup"
							? t("Password of this backup")
							: t("Unlock notes")
					}
					go={t("Unlock")}
					wrong={asking.wrong}
					onSubmit={async (password) => {
						asking.answer(password);
						return true;
					}}
					onClose={() => asking.answer(null)}
				>
					{asking.which === "backup"
						? t(
								"The locked notes in this backup were locked with another password.",
							)
						: t(
								"Enter your Notes password, so the backup's locked notes can be locked with it here.",
							)}
				</PasswordDialog>
			)}
		</>
	);
	return { backUp, askToBringBack, restoring, dialogs };
}

/** What a backup holds, and what it does not, said before it is made. */
export const inBackup = () =>
	t("Your notes, PDF marks and bookmarks in one file");
export const leftOut = () =>
	t(
		"Locked notes stay locked. Your files, the recent and pinned lists and your settings are not in it.",
	);

/** A backup opened as a document: its words are for Paperwren to read,
 * not the reader. Asked once; Cancel leaves the words on show. */
export default function OpenedBackup({
	file,
	active,
}: { file: Reopen; active: boolean }) {
	const { askToBringBack, dialogs } = useBackup({ begin: () => () => true });
	const asked = useRef(false);
	useEffect(() => {
		if (!active || asked.current) return;
		asked.current = true;
		askToBringBack(file);
	}, [active, askToBringBack, file]);
	return dialogs;
}
