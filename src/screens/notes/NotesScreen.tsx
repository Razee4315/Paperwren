import { backend } from "@/lib/backend";
import { isTauri } from "@/lib/env";
import { t } from "@/lib/i18n";
import { PEN_INKS } from "@/lib/inks";
import { scrollBehavior } from "@/lib/motion";
import {
	IDLE_LOCK,
	holdSecureScreen,
	lockNotes,
	notesLock,
	sessionKey,
	unlockNotes,
	useNotesUnlocked,
} from "@/lib/noteLock";
import {
	LOCKED,
	type LongNote,
	NOTES_KEY,
	type Note,
	type NoteBlock,
	NoteConflict,
	type NoteStroke,
	type NoteSummary,
	type NoteVersion,
	type PausedDraft,
	SKETCH_HEIGHT,
	backupDraft,
	blockId,
	changeNoteLock,
	checkPlainExport,
	deleteLockedNote,
	deleteNote,
	isEmptyNote,
	loadNote,
	loadNotes,
	matchesNote,
	newNote,
	noteVersion,
	openSummaries,
	pauseDraft,
	readLongNotes,
	recoverLocks,
	resumeDraft,
	saveConflictCopy,
	saveNote,
	unreadLongNotes,
} from "@/lib/notes";
import { onStoreChanged } from "@/lib/storeSync";
import { withFeedback } from "@/lib/taskFeedback";
import { relativeTime } from "@/lib/time";
import { announceSaved } from "@/screens/tools/saved";
import { useLeaveGuard } from "@/state/leave";
import { useBackClose, useNavActions, useNavScreens } from "@/state/navigation";
import {
	Button,
	Dialog,
	IconButton,
	Sheet,
	SheetItem,
	Wren,
	ownsKeys,
	toast,
} from "@/ui";
import {
	ArrowLeft,
	Check,
	Eraser,
	FileDown,
	Lock,
	LockOpen,
	MoreVertical,
	NotebookPen,
	PenLine,
	Plus,
	Search,
	Trash2,
	Undo2,
	Upload,
} from "lucide-react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { backupName, copyError, inBackup, useBackup } from "./Backup";
import {
	ForgotPasswordDialog,
	PasswordDialog,
	SetPasswordDialog,
} from "./LockDialogs";
import s from "./Notes.module.css";
import { type Pen, Sketch } from "./Sketch";
import { type SketchStep, sketchStep, undoSketch } from "./sketchUndo";

/** The password that opens Notes, while it is being asked for. */
interface Asking {
	/** The password given (true when it was taken), or null on Cancel. */
	answer: (password: string | null) => Promise<boolean>;
}

const COLORS = PEN_INKS;
const WIDTHS = [3, 6, 12];
/** How long after the last change a note is written down. */
const SAVE_AFTER = 500;

const safeName = (title: string) =>
	(title.trim() || t("Note")).replace(/[\\/:*?"<>|]/g, " ").slice(0, 80);

/** Written notes on this device: typed text and handwriting, side by
 * side, found by search, kept without being asked. */
export function NotesScreen() {
	const { back } = useNavActions();
	const [notes, setNotes] = useState<NoteSummary[] | null>(null);
	// A retry from a toast should use the last successful list read.
	const listed = useRef<NoteSummary[]>([]);
	const [loadFailed, setLoadFailed] = useState(false);
	const reading = useRef(0);
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState<Note | null>(null);
	const [paused, setPaused] = useState<PausedDraft | null>(null);
	const [recovered, setRecovered] = useState<"save" | "conflict" | null>(null);
	useLeaveGuard(!!paused);
	const [menu, setMenu] = useState(false);
	/** A Notes password is set, whether or not a note is locked now. */
	const [hasPassword, setHasPassword] = useState(false);
	const [passwords, setPasswords] = useState<"change" | "forgot" | null>(null);
	const [deleting, setDeleting] = useState<NoteSummary | null>(null);
	const [asking, setAsking] = useState<Asking | null>(null);
	const askingRef = useRef(asking);
	askingRef.current = asking;
	/** Locked notes as search sees them: in memory, while unlocked. */
	const [opened, setOpened] = useState<Map<string, NoteSummary> | null>(null);
	const unlocked = useNotesUnlocked();
	const screens = useNavScreens();
	const onTop = screens[screens.length - 1]?.kind === "notes";
	const alive = useRef(true);

	const reload = useCallback(async () => {
		const request = ++reading.current;
		try {
			// An interrupted lock or restore can leave plain words beside a
			// locked body. No route to the list skips this repair, even Retry.
			await recoverLocks();
			const list = await loadNotes();
			const lock = await notesLock();
			if (alive.current && reading.current === request) {
				listed.current = list;
				setNotes(list);
				setHasPassword(!!lock);
				setLoadFailed(false);
			}
			return true;
		} catch {
			if (alive.current && reading.current === request) {
				setNotes(null);
				setOpened(null);
				setLoadFailed(true);
			}
			return false;
		}
	}, []);

	useEffect(() => {
		alive.current = true;
		void reload();
		return () => {
			alive.current = false;
			reading.current++;
			// A question left open is answered Cancel, so what waits on it ends.
			void askingRef.current?.answer(null);
			// Leaving Notes locks it again.
			lockNotes();
		};
	}, [reload]);

	// Locked notes lock again when another screen covers Notes, when the
	// app is put away, and after IDLE_LOCK without a touch or a key.
	const opening = useRef(0);
	useLayoutEffect(() => {
		const invalidate = () => {
			opening.current++;
			lockNotes();
			void askingRef.current?.answer(null);
		};
		if (!onTop) invalidate();
		const hidden = () => {
			if (document.hidden) invalidate();
		};
		document.addEventListener("visibilitychange", hidden);
		return () => {
			opening.current++;
			lockNotes();
			document.removeEventListener("visibilitychange", hidden);
		};
	}, [onTop]);
	useEffect(() => {
		if (!unlocked || !onTop) return;
		let last = Date.now();
		const touched = () => {
			last = Date.now();
		};
		const events = ["pointerdown", "keydown", "input", "wheel"] as const;
		const options = { capture: true, passive: true };
		for (const name of events)
			document.addEventListener(name, touched, options);
		let timer = 0;
		const check = () => {
			const left = IDLE_LOCK - (Date.now() - last);
			if (left <= 0) lockNotes();
			else timer = window.setTimeout(check, left);
		};
		timer = window.setTimeout(check, IDLE_LOCK);
		return () => {
			window.clearTimeout(timer);
			for (const name of events)
				document.removeEventListener(name, touched, options);
		};
	}, [unlocked, onTop]);
	// The editor checks the current lock, which can change after opening.
	useEffect(() => {
		if (!unlocked) setOpened(null);
	}, [unlocked]);
	const hasLocked = !!notes?.some((n) => n.locked);
	useEffect(() => {
		const key = sessionKey();
		if (!onTop || !unlocked || !key || !notes || !hasLocked) return;
		let live = true;
		const active = () => live && !document.hidden && sessionKey() === key;
		openSummaries(notes, key, active)
			.then((map) => {
				if (active()) setOpened(map);
			})
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [unlocked, notes, hasLocked, onTop]);
	// While locked notes are open, the screen stays out of screenshots
	// and the recent-apps picture (Android).
	useLayoutEffect(() => {
		if (unlocked && hasLocked) return holdSecureScreen();
	}, [unlocked, hasLocked]);

	/** Ask for the Notes password; true once Notes is unlocked. */
	const askUnlock = () =>
		new Promise<boolean>((resolve) => {
			setAsking({
				answer: async (password) => {
					if (password === null) {
						setAsking(null);
						resolve(false);
						return true;
					}
					const right = await unlockNotes(password);
					if (right && alive.current) {
						setAsking(null);
						resolve(true);
					}
					return right;
				},
			});
		});

	useEffect(
		() =>
			onStoreChanged(NOTES_KEY, () => {
				opening.current++;
				if (askingRef.current) {
					lockNotes();
					void askingRef.current.answer(null);
				}
				void reload();
			}),
		[reload],
	);

	const openingRow = useRef<{ id: string; request: number } | null>(null);
	const openNote = async (row: NoteSummary) => {
		if (restoringFile.current || !onTop || document.hidden) return;
		if (
			openingRow.current?.id === row.id &&
			openingRow.current.request === opening.current
		)
			return;
		const request = ++opening.current;
		openingRow.current = { id: row.id, request };
		try {
			if (row.locked && !sessionKey()) {
				if (!(await askUnlock())) return;
				if (request !== opening.current) return;
			}
			const key = sessionKey();
			const note = await withFeedback(`note-open-${row.id}-${request}`, () =>
				loadNote(row.id, key),
			);
			if (request !== opening.current || document.hidden) return;
			if (note?.locked && (!key || key !== sessionKey())) return;
			if (note) setOpen(note);
			else toast(t("Couldn't open this note. Tap it again to try once more."));
		} catch (err) {
			if (request !== opening.current) return;
			// Locked again while it was being read.
			if ((err as Error)?.message === LOCKED) void reload();
			else toast(t("Couldn't open this note. Tap it again to try once more."));
		} finally {
			if (openingRow.current?.request === request) openingRow.current = null;
		}
	};

	const canBackUp = useRef(false);
	canBackUp.current = onTop && !open && !paused && !asking;
	const backup = useBackup({
		begin: () => {
			if (!canBackUp.current) return false;
			const request = ++opening.current;
			setMenu(false);
			return () => canBackUp.current && request === opening.current;
		},
		listed: () => listed.current,
		onRestoring: () => {
			setNotes(null);
			setOpened(null);
		},
		reload,
	});
	const restoringFile = backup.restoring;

	// A long note's words stop in the list. The first search reads the
	// rest of each, once; they are forgotten as Notes is left.
	const long = useRef(new Map<string, LongNote>());
	const [readingLong, setReadingLong] = useState(false);
	const [, setLongRead] = useState(0);
	const searching = !!query.trim();
	useEffect(() => {
		if (!searching || !notes) return;
		const rows = unreadLongNotes(notes, long.current);
		if (!rows.length) return;
		let live = true;
		setReadingLong(true);
		void readLongNotes(
			rows,
			(id, note) => {
				long.current.set(id, note);
				setLongRead((n) => n + 1);
			},
			() => live,
		).finally(() => {
			if (live) setReadingLong(false);
		});
		return () => {
			live = false;
			setReadingLong(false);
		};
	}, [searching, notes]);
	/** Every word of a long note, once it has been read as it is now. */
	const allWords = (row: NoteSummary) => {
		const note = row.locked ? undefined : long.current.get(row.id);
		return note?.updatedAt === row.updatedAt ? note.words : undefined;
	};

	const removing = useRef(false);
	const [removeBusy, setRemoveBusy] = useState(false);
	const removeLocked = async (row: NoteSummary) => {
		if (removing.current) return;
		removing.current = true;
		opening.current++;
		setRemoveBusy(true);
		try {
			await deleteLockedNote(row);
			if (alive.current) setDeleting(null);
		} catch (error) {
			if (!alive.current) return;
			if (error instanceof NoteConflict) {
				setDeleting(null);
				toast(t("This note changed elsewhere"));
			} else toast(t("Couldn't delete this note"));
		} finally {
			removing.current = false;
			if (alive.current) {
				setRemoveBusy(false);
				void reload();
			}
		}
	};

	const closeEditor = () => {
		setPaused(null);
		setRecovered(null);
		setOpen(null);
		setNotes(null);
		setOpened(null);
		void reload();
	};
	if (paused)
		return onTop ? (
			<LockedDraft
				read={(key) => resumeDraft(paused, key)}
				onResume={(draft) => {
					setRecovered(paused.conflict ? "conflict" : "save");
					setOpen(draft);
					setPaused(null);
				}}
				onDiscard={closeEditor}
			/>
		) : null;
	if (open)
		return (
			<NoteEditor
				key={open.id}
				note={open}
				lockedElsewhere={
					!open.locked &&
					!!notes?.some((row) => row.id === open.id && row.locked)
				}
				active={onTop}
				recovered={recovered}
				onPause={(draft) => {
					setOpen(null);
					setPaused(draft);
					setOpened(null);
				}}
				onClose={closeEditor}
			/>
		);
	/** A locked note's line as shown: its words while Notes is unlocked. */
	const view = (row: NoteSummary) =>
		(unlocked && row.locked && opened?.get(row.id)) || row;
	const shown =
		notes?.filter((n) => matchesNote(view(n), query, allWords(n))) ?? [];
	return (
		<div className={s.screen} data-testid="notes">
			<header className={s.bar} data-tauri-drag-region="deep">
				<IconButton label={t("Back")} onClick={back} data-testid="notes-back">
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				<h1 className={s.title}>{t("Notes")}</h1>
				{unlocked && hasLocked && (
					<IconButton
						label={t("Lock notes")}
						onClick={lockNotes}
						data-testid="notes-lock"
					>
						<Lock size={20} />
					</IconButton>
				)}
				<IconButton
					label={t("More")}
					onClick={() => {
						if (restoringFile.current) return;
						opening.current++;
						setMenu(true);
					}}
					data-testid="notes-more"
				>
					<MoreVertical size={20} />
				</IconButton>
			</header>
			<main className={s.scroll}>
				<div className={s.column}>
					{loadFailed && (
						<div className={s.empty} role="alert">
							<p>{t("Couldn't load your notes")}</p>
							<Button
								onClick={() => withFeedback("notes-reload", reload)}
								data-testid="notes-retry"
							>
								{t("Try again")}
							</Button>
						</div>
					)}
					{!!notes?.length && (
						<label className={s.search}>
							<Search size={18} aria-hidden="true" />
							<input
								type="search"
								spellCheck={false}
								autoComplete="off"
								placeholder={t("Search your notes")}
								aria-label={t("Search your notes")}
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								data-testid="notes-search"
							/>
						</label>
					)}
					{notes?.length === 0 && (
						<div className={s.empty} data-testid="notes-empty">
							<Wren size={72} />
							<h2>{t("Nothing here yet")}</h2>
							<p>
								{t(
									"Type or write by hand. Notes stay on this device and save themselves.",
								)}
							</p>
						</div>
					)}
					{!!notes?.length && !shown.length && (
						<p className={s.none}>
							{readingLong ? t("Searching…") : t("No notes match your search")}
						</p>
					)}
					{shown.map((row) => {
						const note = view(row);
						const sealed = note.locked && (!unlocked || !opened?.has(note.id));
						const line = (
							<button
								key={note.id}
								type="button"
								className={`${s.row} ${sealed ? s.rowLocked : ""}`}
								onClick={() => openNote(row)}
								data-testid="note-row"
								data-locked={note.locked || undefined}
							>
								<strong dir="auto">
									{sealed
										? t("Locked note")
										: note.title ||
											note.text.split("\n")[0] ||
											(note.drawn ? t("Drawing") : t("Note"))}
								</strong>
								{note.title && note.text && (
									<span dir="auto" className={s.snippet}>
										{note.text.split("\n")[0]}
									</span>
								)}
								<span className={s.when}>
									{note.locked &&
										(sealed ? (
											<Lock
												size={13}
												className={s.lockMark}
												aria-hidden="true"
											/>
										) : (
											<LockOpen
												size={13}
												className={s.lockMark}
												role="img"
												aria-label={t("Locked note")}
											/>
										))}
									{note.drawn && (
										<PenLine size={13} role="img" aria-label={t("Drawing")} />
									)}
									{relativeTime(note.updatedAt)}
								</span>
							</button>
						);
						if (!sealed) return line;
						return (
							<div key={note.id} className={s.lockedRow}>
								{line}
								<IconButton
									label={t("Delete")}
									onClick={() => setDeleting(row)}
									data-testid="note-locked-delete"
								>
									<Trash2 size={18} />
								</IconButton>
							</div>
						);
					})}
				</div>
			</main>
			<button
				type="button"
				className={s.add}
				onClick={() => {
					if (restoringFile.current) return;
					opening.current++;
					setOpen(newNote());
				}}
				data-testid="note-new"
			>
				<Plus size={20} strokeWidth={2.5} />
				{t("New note")}
			</button>
			<Sheet
				open={menu}
				title={t("Notes")}
				onClose={() => setMenu(false)}
				testId="notes-menu"
			>
				{menu && (
					<>
						<SheetItem
							icon={<FileDown size={20} />}
							hint={inBackup()}
							onClick={() => withFeedback("notes-backup", backup.backUp)}
							testId="notes-backup"
						>
							{t("Back up")}
						</SheetItem>
						<SheetItem
							icon={<Upload size={20} />}
							onClick={() => {
								setMenu(false);
								backup.askToBringBack();
							}}
							testId="notes-restore"
						>
							{t("Bring back from a backup")}
						</SheetItem>
						{hasPassword && (
							<SheetItem
								icon={<Lock size={20} />}
								onClick={() => {
									setMenu(false);
									setPasswords("change");
								}}
								testId="notes-change-password"
							>
								{t("Change Notes password")}
							</SheetItem>
						)}
					</>
				)}
			</Sheet>
			{backup.dialogs}
			{deleting && (
				<Dialog
					open
					alert
					title={t("Delete this locked note?")}
					onClose={() => !removeBusy && setDeleting(null)}
					testId="note-locked-ask"
					actions={
						<>
							<Button
								variant="ghost"
								disabled={removeBusy}
								onClick={() => setDeleting(null)}
							>
								{t("Cancel")}
							</Button>
							<Button
								variant="danger"
								disabled={removeBusy}
								aria-busy={removeBusy || undefined}
								onClick={() => void removeLocked(deleting)}
								data-testid="note-locked-delete-go"
							>
								{t("Delete")}
							</Button>
						</>
					}
				>
					{t(
						"It was last changed {when}. What it says can't be shown without your Notes password. A deleted note can't be brought back.",
						{ when: relativeTime(deleting.updatedAt) },
					)}
				</Dialog>
			)}
			{passwords === "change" && (
				<SetPasswordDialog
					change
					onClose={() => setPasswords(null)}
					onDone={() => {
						setPasswords(null);
						toast(t("Notes password changed"));
						void reload();
					}}
				/>
			)}
			{passwords === "forgot" && notes && (
				<ForgotPasswordDialog
					locked={notes.filter((note) => note.locked)}
					onClose={() => setPasswords(null)}
					onDone={() => {
						setPasswords(null);
						void reload();
					}}
					onFailed={() => void reload()}
				/>
			)}
			{asking && (
				<PasswordDialog
					title={t("Unlock notes")}
					go={t("Unlock")}
					onSubmit={(password) => asking.answer(password)}
					onClose={() => void asking.answer(null)}
					onForgot={() => {
						void asking.answer(null);
						setPasswords("forgot");
					}}
				>
					{t(
						"Locked notes open together, and lock again when you leave Notes, put the app away or leave it for 5 minutes.",
					)}
				</PasswordDialog>
			)}
		</div>
	);
}

/** Keep the editor out of the page until the password opens this draft.
 * Navigating away during the password check cancels the resume. */
function LockedDraft({
	read,
	onResume,
	onDiscard,
}: {
	read: (key: CryptoKey) => Promise<Note>;
	onResume: (note: Note, key: CryptoKey) => void;
	onDiscard: () => void;
}) {
	const [asking, setAsking] = useState(false);
	const active = useRef(true);
	useLayoutEffect(() => {
		active.current = true;
		return () => {
			active.current = false;
		};
	}, []);
	const resume = async (password: string) => {
		if (!(await unlockNotes(password))) return false;
		const key = sessionKey();
		if (!key) return false;
		try {
			const draft = await read(key);
			if (active.current && !document.hidden && sessionKey() === key)
				onResume(draft, key);
			else if (sessionKey() === key) lockNotes();
			return true;
		} catch (error) {
			if (sessionKey() === key) lockNotes();
			throw error;
		}
	};
	return (
		<div className={s.screen} data-testid="note-paused">
			<main className={s.scroll}>
				<div className={s.recovery}>
					<Lock size={24} aria-hidden="true" />
					<h2>{t("Couldn't save this note")}</h2>
					<Button onClick={() => setAsking(true)}>{t("Unlock notes")}</Button>
					<Button variant="danger" onClick={onDiscard}>
						{t("Discard")}
					</Button>
				</div>
			</main>
			{asking && (
				<PasswordDialog
					title={t("Unlock notes")}
					go={t("Unlock")}
					onClose={() => setAsking(false)}
					onSubmit={resume}
				/>
			)}
		</div>
	);
}

function NoteEditor({
	note: first,
	lockedElsewhere,
	active,
	recovered,
	onPause,
	onClose,
}: {
	note: Note;
	lockedElsewhere: boolean;
	active: boolean;
	recovered: "save" | "conflict" | null;
	onPause: (draft: PausedDraft) => void;
	onClose: () => void;
}) {
	const [note, setNote] = useState(first);
	const [drawing, setDrawing] = useState(false);
	const [pen, setPen] = useState<Pen>({
		color: COLORS[0],
		width: WIDTHS[0],
		erase: false,
	});
	const [undoable, setUndoable] = useState<SketchStep[]>([]);
	const [menu, setMenu] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const latest = useRef(note);
	/** What was last written down. */
	const stored = useRef<Note | null>(recovered ? null : first);
	// Only a successful write by this editor advances its expected version.
	// A refresh of the list from another window must never advance it.
	const version = useRef<NoteVersion | null>(noteVersion(first));
	const conflict = useRef<{ locked: boolean } | null>(
		recovered === "conflict" ? { locked: true } : null,
	);
	const locking = useRef(false);
	const [issue, setIssue] = useState(recovered);
	const issueRef = useRef(issue);
	issueRef.current = issue;
	const [copyFailed, setCopyFailed] = useState(false);
	const [fileError, setFileError] = useState("");
	const [fileStatus, setFileStatus] = useState("");
	const exporting = useRef(false);
	const pausing = useRef(false);
	const pendingExit = useRef<{
		go: () => void;
		cancel: () => void;
	} | null>(null);
	const timer = useRef(0);
	/** The write under way, so leaving can wait for it. */
	const writing = useRef<Promise<boolean>>(Promise.resolve(true));
	const mutation = useRef(false);
	const removed = useRef(false);
	const deletingNow = useRef(false);
	const alive = useRef(true);
	const [busy, setBusy] = useState(false);
	const [dirty, setDirty] = useState(!!recovered);
	/** The key a locked note is written with. Kept here, not read from the
	 * session at each write: when Notes locks again this editor closes,
	 * and its last write still has the key it needs. */
	const keyRef = useRef(first.locked ? sessionKey() : null);
	const [asking, setAsking] = useState<"set" | "unlock" | "copy" | null>(null);
	/** The notes that go with a forgotten password, once asked for. */
	const [forgotten, setForgotten] = useState<NoteSummary[] | null>(null);
	const askForgot = () => {
		setAsking(null);
		void loadNotes().then(
			(list) => {
				if (alive.current) setForgotten(list.filter((row) => row.locked));
			},
			() => toast(t("Couldn't load your notes")),
		);
	};

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	// A locked note stays out of screenshots, including a draft whose
	// original has just been locked in another window.
	const protectedNote =
		note.locked || lockedElsewhere || conflict.current?.locked;
	useLayoutEffect(() => {
		if (protectedNote) return holdSecureScreen();
	}, [protectedNote]);
	const unlocked = useNotesUnlocked();

	// A conflict stops the entire queue, including saves already waiting
	// behind this one. Keep the draft until the reader resolves it.
	const holdDraft = useCallback((error: NoteConflict) => {
		conflict.current = {
			locked: locking.current || !!latest.current.locked || error.locked,
		};
		window.clearTimeout(timer.current);
		if (!latest.current.locked)
			keyRef.current = conflict.current.locked ? sessionKey() : null;
		if (!alive.current) {
			toast(t("This note changed elsewhere"));
			return;
		}
		setDirty(true);
		setMenu(false);
		setDeleting(false);
		setAsking(null);
		setForgotten(null);
		setIssue("conflict");
	}, []);

	// A remote lock also protects an idle editor. Do not wait for
	// another keystroke to discover it, or leave a plain draft visible.
	useLayoutEffect(() => {
		if (
			!lockedElsewhere ||
			latest.current.locked ||
			conflict.current?.locked ||
			removed.current
		)
			return;
		if (!mutation.current && stored.current === latest.current) {
			removed.current = true;
			onClose();
		} else holdDraft(new NoteConflict(true));
	}, [lockedElsewhere, holdDraft, onClose]);

	const store = useCallback(
		function storeNote(): Promise<boolean> {
			window.clearTimeout(timer.current);
			if (removed.current) return Promise.resolve(true);
			if (exporting.current) return Promise.resolve(false);
			if (deletingNow.current) return writing.current;
			writing.current = writing.current.then(async () => {
				if (conflict.current) return false;
				const now = latest.current;
				if (now === stored.current || removed.current) {
					if (alive.current && latest.current === stored.current)
						setDirty(false);
					return true;
				}
				try {
					// Only a new blank draft can be skipped. Clearing the last
					// word or stroke edits a saved note. Only Delete removes it.
					if (version.current || !isEmptyNote(now)) {
						const next = { ...now, updatedAt: Date.now() };
						await saveNote(
							next,
							keyRef.current ?? sessionKey(),
							version.current,
						);
						version.current = noteVersion(next);
					}
					stored.current = now;
					if (alive.current) setDirty(latest.current !== now);
					return true;
				} catch (error) {
					if (error instanceof NoteConflict) holdDraft(error);
					else if (!alive.current) toast(t("Couldn't save this note"));
					else if (!mutation.current && !pausing.current && !issueRef.current)
						toast(t("Couldn't save this note"), {
							label: t("Try again"),
							run: () => {
								if (
									alive.current &&
									!mutation.current &&
									!pausing.current &&
									!issueRef.current
								)
									void storeNote();
							},
						});
					return false;
				}
			});
			return writing.current;
		},
		[holdDraft],
	);

	const update = (change: Partial<Note>) => {
		if (pausing.current || removed.current) return;
		pendingExit.current?.cancel();
		pendingExit.current = null;
		latest.current = { ...latest.current, ...change };
		setNote(latest.current);
		setDirty(true);
		window.clearTimeout(timer.current);
		if (!conflict.current) timer.current = window.setTimeout(store, SAVE_AFTER);
	};

	// A picker on Android also hides the app. A recovery export cannot
	// implicitly retry a failed write or consent to leaving the editor.
	const storeRef = useRef(store);
	storeRef.current = store;
	useEffect(() => {
		const leave = () => {
			if (
				document.hidden &&
				!latest.current.locked &&
				!mutation.current &&
				!issueRef.current
			)
				void storeRef.current();
		};
		document.addEventListener("visibilitychange", leave);
		return () => {
			document.removeEventListener("visibilitychange", leave);
			if (!pausing.current && !removed.current && !issueRef.current)
				void storeRef.current();
		};
	}, []);

	// On relock the fields disappear immediately. If the final save
	// fails, keep a sealed draft in this Notes screen until the reader
	// unlocks it again or explicitly discards it.
	const [pauseFailed, setPauseFailed] = useState(false);
	const masked = !!protectedNote && (!unlocked || pauseFailed);
	useEffect(() => {
		if (!masked || pausing.current || removed.current) return;
		pausing.current = true;
		window.clearTimeout(timer.current);
		pendingExit.current?.cancel();
		pendingExit.current = null;
		const pause = async () => {
			await writing.current;
			if (!alive.current || removed.current) return;
			if (
				!issue &&
				!conflict.current &&
				!exporting.current &&
				(await store())
			) {
				if (alive.current) onClose();
				return;
			}
			const key = keyRef.current;
			if (!key) throw new Error(LOCKED);
			const draft = await pauseDraft(
				latest.current,
				version.current,
				!!conflict.current,
				key,
			);
			if (alive.current && !removed.current) onPause(draft);
		};
		void pause()
			.catch(() => {
				if (alive.current) setPauseFailed(true);
			})
			.finally(() => {
				keyRef.current = null;
			});
	}, [masked, issue, onClose, onPause, store]);

	/** Write the note down, then `leave` (by default this editor's own
	 * close; Ctrl+W or the window closing hand theirs). */
	const closeThen = useCallback(
		async (leave: () => void, cancel?: () => void) => {
			if (
				mutation.current ||
				pausing.current ||
				removed.current ||
				!alive.current
			) {
				cancel?.();
				return;
			}
			mutation.current = true;
			setBusy(true);
			try {
				while ((await store()) && alive.current) {
					if (stored.current === latest.current) {
						leave();
						return;
					}
				}
				if (!alive.current || pausing.current) {
					cancel?.();
					return;
				}
				// Back can ask again, but only Discard may lose the draft.
				if (cancel) pendingExit.current = { go: leave, cancel };
				setIssue(conflict.current ? "conflict" : "save");
			} finally {
				mutation.current = false;
				if (alive.current) setBusy(false);
			}
		},
		[store],
	);
	const close = useCallback(() => closeThen(onClose), [closeThen, onClose]);
	useBackClose("note", active && !masked, close);
	useEffect(() => {
		if (!active || masked) return;
		const handleEscape = (event: KeyboardEvent) => {
			if (!ownsKeys()) return;
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
				return;
			event.preventDefault();
			void close();
		};
		window.addEventListener("keydown", handleEscape);
		return () => window.removeEventListener("keydown", handleEscape);
	}, [active, masked, close]);
	// Any other way out (Ctrl+W, the window) writes it down first too,
	// and is held the same way when that fails.
	useLeaveGuard(
		dirty || busy,
		masked ? undefined : (go, cancel) => void closeThen(go, cancel),
	);

	const setBlock = (id: string, change: Partial<NoteBlock>) =>
		update({
			blocks: latest.current.blocks.map((block) =>
				block.id === id ? ({ ...block, ...change } as NoteBlock) : block,
			),
		});

	/** A sheet to bring on screen once it is drawn: one just added at the
	 * foot of a long note, or the one "Write by hand" is for. */
	const toShow = useRef<"new" | "nearest" | null>(null);
	const page = useRef<HTMLElement>(null);
	const sheet = useRef<HTMLDivElement>(null);
	// A new note is there to be written in: the cursor is waiting.
	const blank = useRef(
		!first.title && first.blocks.every((b) => b.kind === "text" && !b.text),
	);
	useEffect(() => {
		if (blank.current)
			page.current
				?.querySelector<HTMLElement>('[data-testid="note-text"]')
				?.focus();
	}, []);
	useLayoutEffect(() => {
		const which = toShow.current;
		if (!which) return;
		toShow.current = null;
		const main = page.current;
		const sheets = [
			...(main?.querySelectorAll('[data-testid="note-sketch"]') ?? []),
		];
		if (!main || !sheets.length) return;
		const view = main.getBoundingClientRect();
		const seen = (el: Element) => {
			const box = el.getBoundingClientRect();
			return (
				Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top) >
				Math.min(box.height, view.height) / 2
			);
		};
		if (which === "nearest" && sheets.some(seen)) return;
		const middle = (el: Element) =>
			Math.abs(el.getBoundingClientRect().top - view.top);
		const sheet =
			which === "new"
				? sheets[sheets.length - 1]
				: sheets.reduce((a, b) => (middle(b) < middle(a) ? b : a));
		if (!seen(sheet))
			main.scrollBy({
				top: sheet.getBoundingClientRect().top - view.top - 12,
				behavior: scrollBehavior(),
			});
	});

	const addDrawing = () => {
		const blocks = latest.current.blocks;
		const sketch: NoteBlock = {
			kind: "sketch",
			id: blockId(),
			height: SKETCH_HEIGHT,
			strokes: [],
		};
		update({
			blocks: [...blocks, sketch, { kind: "text", id: blockId(), text: "" }],
		});
		toShow.current = "new";
		setDrawing(true);
		setPen((was) => ({ ...was, erase: false }));
	};

	// Undo keeps only the sketch that changed, and puts back only that
	// sketch: words typed since stay as they are.
	const changeInk = (id: string, strokes: NoteStroke[], height: number) => {
		const step = sketchStep(latest.current.blocks, id);
		if (step) setUndoable((list) => [...list.slice(-49), step]);
		setBlock(id, { strokes, height });
	};

	const undo = () => {
		const back = undoSketch(latest.current.blocks, undoable);
		setUndoable(back.steps);
		if (back.blocks) update({ blocks: back.blocks });
	};

	const pdfJob = useRef<AbortController | null>(null);
	const [renderedPages, setRenderedPages] = useState<number | null>(null);
	useEffect(() => {
		const cancel = () => pdfJob.current?.abort();
		const hidden = () => {
			if (document.hidden) cancel();
		};
		if (!active || masked) cancel();
		document.addEventListener("visibilitychange", hidden);
		return () => {
			cancel();
			document.removeEventListener("visibilitychange", hidden);
		};
	}, [active, masked]);

	const exportPdf = async () => {
		if (pdfJob.current || masked || !active) return;
		const job = new AbortController();
		pdfJob.current = job;
		setRenderedPages(0);
		setMenu(false);
		try {
			// A newly discovered lock needs its warning in the menu first.
			if (!conflict.current) {
				await store();
				if (conflict.current) return;
			}
			if (!alive.current || job.signal.aborted) return;
			const { noteToPdf } = await import("./notePdf");
			if (!alive.current || job.signal.aborted) return;
			const draft = latest.current;
			const bytes = await noteToPdf(draft, {
				signal: job.signal,
				progress: (pages) => {
					if (!job.signal.aborted) setRenderedPages(pages);
				},
			});
			if (!alive.current || job.signal.aborted) return;
			if (!protectedNote) await checkPlainExport(draft.id);
			if (!alive.current || job.signal.aborted || document.hidden) return;
			setRenderedPages(null);
			const saved = await backend.saveFile(
				`${safeName(draft.title)}.pdf`,
				bytes,
				"application/pdf",
			);
			if (saved && alive.current) announceSaved(saved);
		} catch (error) {
			if (error instanceof NoteConflict) holdDraft(error);
			else if (alive.current && !job.signal.aborted)
				toast(
					t("Couldn't save a copy. Try another folder, or free some space."),
				);
		} finally {
			pdfJob.current = null;
			if (alive.current) setRenderedPages(null);
		}
	};

	const remove = async () => {
		if (mutation.current || removed.current || conflict.current) return;
		mutation.current = true;
		deletingNow.current = true;
		setBusy(true);
		window.clearTimeout(timer.current);
		try {
			await writing.current;
			if (conflict.current) return;
			if (version.current) await deleteNote(note.id, version.current);
			version.current = null;
			removed.current = true;
			if (alive.current) onClose();
		} catch (error) {
			if (error instanceof NoteConflict) holdDraft(error);
			else if (alive.current) toast(t("Couldn't delete this note"));
		} finally {
			deletingNow.current = false;
			mutation.current = false;
			if (alive.current) setBusy(false);
		}
	};

	/** Lock this note, or take its lock off. The change waits for any
	 * write under way, and later writes wait for it; "Locked" is said only
	 * once the sealed note and its list line are both kept. */
	const changeLock = async (locked: boolean) => {
		const key = locked ? sessionKey() : null;
		if (
			!alive.current ||
			mutation.current ||
			removed.current ||
			conflict.current
		)
			return;
		if (locked && !key) return;
		mutation.current = true;
		locking.current = locked;
		setBusy(true);
		window.clearTimeout(timer.current);
		const change = writing.current.then(async () => {
			if (conflict.current) return false;
			const now = latest.current;
			const next: Note = { ...now, locked, updatedAt: Date.now() };
			try {
				await changeNoteLock(next, locked, key, version.current);
			} catch (error) {
				if (error instanceof NoteConflict) holdDraft(error);
				return false;
			}
			keyRef.current = key;
			version.current = noteVersion(next);
			stored.current = next;
			if (latest.current === now) {
				latest.current = next;
				if (alive.current) {
					setNote(next);
					setDirty(false);
				}
			} else {
				// Typed while the change was written: kept next, the same way.
				latest.current = { ...latest.current, locked };
				if (alive.current) {
					setNote(latest.current);
					timer.current = window.setTimeout(store, SAVE_AFTER);
				}
			}
			return true;
		});
		writing.current = change;
		try {
			const done = await change;
			if (!alive.current || conflict.current) return;
			if (done)
				toast(
					locked
						? t("Locked. It closes when you leave Notes.")
						: t("Lock removed"),
				);
			else
				toast(
					locked ? t("Couldn't lock this note") : t("Couldn't remove the lock"),
					{ label: t("Try again"), run: () => void changeLock(locked) },
				);
		} finally {
			locking.current = false;
			mutation.current = false;
			if (alive.current) setBusy(false);
		}
	};

	/** Lock: with Notes open already, at once; else after its password,
	 * or a new one when none is set yet. */
	const askLock = async () => {
		setMenu(false);
		if (mutation.current || conflict.current) return;
		if (sessionKey()) return changeLock(true);
		mutation.current = true;
		try {
			const lock = await notesLock();
			if (alive.current && !conflict.current)
				setAsking(lock ? "unlock" : "set");
		} catch {
			if (alive.current) toast(t("Couldn't lock this note"));
		} finally {
			mutation.current = false;
		}
	};

	const keepEditing = () => {
		if (mutation.current) return;
		pendingExit.current?.cancel();
		pendingExit.current = null;
		setIssue(null);
		setCopyFailed(false);
		setFileStatus("");
		setFileError("");
	};

	// Both Discard and a saved copy retire the stale editor. In particular
	// its unmount cleanup must never write the old id.
	const finishDraft = () => {
		removed.current = true;
		window.clearTimeout(timer.current);
		pendingExit.current?.go();
		pendingExit.current = null;
		onClose();
	};

	// A separate, restorable file gives the reader a way out even if
	// the app store stays full. Keep the draft open after the handoff.
	const exportDraft = async () => {
		if (
			!alive.current ||
			mutation.current ||
			removed.current ||
			pausing.current ||
			conflict.current
		)
			return;
		mutation.current = true;
		exporting.current = true;
		setBusy(true);
		setFileError("");
		setFileStatus("");
		try {
			await writing.current;
			if (!alive.current || pausing.current || conflict.current) return;
			const bytes = await backupDraft(
				latest.current,
				version.current,
				sessionKey(),
			);
			if (!alive.current || pausing.current) return;
			const saved = await backend.saveBackup(backupName(true), bytes);
			if (!saved || !alive.current || pausing.current) return;
			setFileStatus(
				isTauri
					? t("Saved as {name}", { name: saved.name })
					: t("Download started. Check the file before discarding your edits."),
			);
		} catch (error) {
			if (!alive.current || pausing.current) return;
			if (error instanceof NoteConflict) holdDraft(error);
			else setFileError(copyError(error));
		} finally {
			exporting.current = false;
			mutation.current = false;
			if (alive.current) setBusy(false);
		}
	};

	const saveCopy = async () => {
		if (!alive.current || mutation.current || removed.current) return;
		const draft = latest.current;
		if (!conflict.current || (!version.current && isEmptyNote(draft))) return;
		const locked = conflict.current.locked;
		const key = sessionKey();
		if (locked && !key) {
			setAsking("copy");
			return;
		}
		mutation.current = true;
		setBusy(true);
		try {
			await saveConflictCopy(draft, locked, key);
			if (alive.current) finishDraft();
		} catch (error) {
			if (error instanceof NoteConflict && error.locked) {
				holdDraft(error);
				if (alive.current) setCopyFailed(false);
			} else if (alive.current) setCopyFailed(true);
		} finally {
			mutation.current = false;
			if (alive.current) setBusy(false);
		}
	};

	const canCopyDraft =
		issue === "conflict" && (!!version.current || !isEmptyNote(note));

	if (masked) {
		// If even sealing failed, require the password before revealing the
		// in-memory edit. The reader can still discard it and leave.
		if (!pauseFailed || !active) return null;
		return (
			<LockedDraft
				read={async () => latest.current}
				onResume={(_, key) => {
					keyRef.current = key;
					pausing.current = false;
					setPauseFailed(false);
					setIssue(conflict.current ? "conflict" : "save");
				}}
				onDiscard={finishDraft}
			/>
		);
	}

	const draftDescription = () => {
		if (issue === "save")
			return protectedNote
				? t(
						"Keep editing or save a locked copy as a backup file. You can restore it with your Notes password.",
					)
				: t(
						"Keep editing or save a copy as a backup file. You can restore it from Notes.",
					);
		if (!canCopyDraft) return undefined;
		return protectedNote
			? t(
					"Your edits are still here. Save a locked copy to keep them, or discard them to return to Notes.",
				)
			: t(
					"Your edits are still here. Save a copy to keep them, or discard them to return to Notes.",
				);
	};

	return (
		<div className={s.screen} data-testid="note-editor">
			<header className={s.bar} data-tauri-drag-region="deep">
				<IconButton
					label={t("Back")}
					onClick={close}
					disabled={busy}
					aria-busy={busy || undefined}
					data-testid="note-back"
				>
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				<input
					className={s.noteTitle}
					dir="auto"
					placeholder={t("Title")}
					aria-label={t("Title")}
					value={note.title}
					onChange={(e) => update({ title: e.target.value })}
					enterKeyHint="next"
					onKeyDown={(e) => {
						if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
						const text = sheet.current?.querySelector("textarea");
						if (!text) return;
						e.preventDefault();
						text.focus();
						text.setSelectionRange(0, 0);
					}}
					data-testid="note-title"
				/>
				{note.locked && (
					<Lock
						size={18}
						className={s.lockMark}
						role="img"
						aria-label={t("Locked note")}
						data-testid="note-locked"
					/>
				)}
				<IconButton
					label={t("More")}
					onClick={() => setMenu(true)}
					data-testid="note-more"
				>
					<MoreVertical size={20} />
				</IconButton>
			</header>
			{conflict.current && !issue && (
				<Button
					variant="secondary"
					onClick={() => setIssue("conflict")}
					data-testid="note-conflict"
				>
					{t("This note changed elsewhere")}
				</Button>
			)}
			<div
				className={s.tools}
				role="toolbar"
				aria-label={t("Note")}
				data-drawing={drawing || undefined}
			>
				{drawing ? (
					<>
						<button
							type="button"
							className={s.tool}
							aria-pressed={!pen.erase}
							aria-label={t("Pen")}
							title={t("Pen")}
							onClick={() => setPen({ ...pen, erase: false })}
							data-testid="note-pen"
						>
							<PenLine size={18} />
						</button>
						<button
							type="button"
							className={s.tool}
							aria-pressed={pen.erase}
							aria-label={t("Eraser")}
							title={t("Eraser")}
							onClick={() => setPen({ ...pen, erase: true })}
							data-testid="note-eraser"
						>
							<Eraser size={18} />
						</button>
						<IconButton
							label={t("Undo")}
							disabled={!undoable.length}
							onClick={undo}
							data-testid="note-undo"
						>
							<Undo2 size={18} className="pw-flip" />
						</IconButton>
						<div className={s.inks}>
							{COLORS.map((color, i) => (
								<button
									key={color}
									type="button"
									className={s.swatch}
									style={{ background: color }}
									aria-pressed={!pen.erase && pen.color === color}
									aria-label={t("Colour {n}", { n: i + 1 })}
									onClick={() => setPen({ ...pen, color, erase: false })}
								/>
							))}
							{WIDTHS.map((width, i) => (
								<button
									key={width}
									type="button"
									className={s.tool}
									aria-pressed={!pen.erase && pen.width === width}
									aria-label={`${t("Thickness")} ${i + 1}`}
									onClick={() => setPen({ ...pen, width, erase: false })}
								>
									<i
										className={s.dot}
										style={{ width: width + 3, height: width + 3 }}
									/>
								</button>
							))}
						</div>
						<Button
							variant="secondary"
							className={s.done}
							onClick={() => setDrawing(false)}
							data-testid="note-draw-done"
						>
							<Check size={16} /> <span>{t("Done")}</span>
						</Button>
					</>
				) : (
					<>
						<Button
							variant="secondary"
							onClick={addDrawing}
							data-testid="note-add-drawing"
						>
							<Plus size={16} /> {t("Add a drawing")}
						</Button>
						{note.blocks.some((b) => b.kind === "sketch") && (
							<Button
								variant="secondary"
								onClick={() => {
									toShow.current = "nearest";
									setDrawing(true);
								}}
								data-testid="note-draw"
							>
								<NotebookPen size={16} /> {t("Write by hand")}
							</Button>
						)}
					</>
				)}
			</div>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: the text itself takes the keyboard */}
			<main
				ref={page}
				className={s.scroll}
				data-drawing={drawing || undefined}
				onClick={(e) => {
					// The blank of the page is the page: write on from the end.
					const at = e.target as HTMLElement;
					if (drawing || (at !== page.current && at !== sheet.current)) return;
					const last = [
						...(page.current?.querySelectorAll<HTMLTextAreaElement>(
							'[data-testid="note-text"]',
						) ?? []),
					].at(-1);
					last?.focus();
					last?.setSelectionRange(last.value.length, last.value.length);
				}}
			>
				<div ref={sheet} className={s.page}>
					{note.blocks.map((block, i) =>
						block.kind === "text" ? (
							<textarea
								key={block.id}
								className={s.text}
								dir="auto"
								placeholder={i === 0 ? t("Start writing") : undefined}
								aria-label={t("Note")}
								value={block.text}
								ref={grow}
								onChange={(e) => {
									grow(e.target);
									setBlock(block.id, { text: e.target.value });
								}}
								data-testid="note-text"
							/>
						) : (
							<Sketch
								key={block.id}
								strokes={block.strokes}
								height={block.height}
								drawing={drawing}
								pen={pen}
								onChange={(strokes, height) =>
									changeInk(block.id, strokes, height)
								}
							/>
						),
					)}
				</div>
			</main>
			<Sheet
				open={menu}
				title={note.title || t("Note")}
				onClose={() => setMenu(false)}
				testId="note-menu"
			>
				{menu && (
					<>
						{note.locked ? (
							<SheetItem
								icon={<LockOpen size={20} />}
								hint={t("Its words show in the list and in search again.")}
								disabled={busy || !!conflict.current}
								onClick={() => {
									setMenu(false);
									void changeLock(false);
								}}
								testId="note-unlock"
							>
								{t("Remove the lock")}
							</SheetItem>
						) : (
							<SheetItem
								icon={<Lock size={20} />}
								hint={t(
									"Only your Notes password opens it, and the list shows no words of it.",
								)}
								disabled={
									busy ||
									!!conflict.current ||
									(!version.current && isEmptyNote(note))
								}
								onClick={() => void askLock()}
								testId="note-lock"
							>
								{t("Lock note")}
							</SheetItem>
						)}
						<SheetItem
							icon={<FileDown size={20} />}
							hint={
								protectedNote
									? t(
											"The PDF is not locked: anyone with the file can read it.",
										)
									: undefined
							}
							onClick={() => withFeedback("notes-export", exportPdf)}
							testId="note-pdf"
						>
							{t("Save as PDF")}
						</SheetItem>
						<SheetItem
							icon={<Trash2 size={20} />}
							disabled={busy || !!conflict.current}
							onClick={() => {
								setMenu(false);
								setDeleting(true);
							}}
							testId="note-delete"
						>
							{t("Delete")}
						</SheetItem>
					</>
				)}
			</Sheet>
			{renderedPages !== null && (
				<Dialog
					open
					title={t("Save as PDF")}
					onClose={() => pdfJob.current?.abort()}
					actions={
						<Button onClick={() => pdfJob.current?.abort()}>
							{t("Cancel")}
						</Button>
					}
				>
					<p>
						<output>
							{renderedPages
								? t("Page {n}", { n: renderedPages })
								: t("Saving…")}
						</output>
					</p>
				</Dialog>
			)}
			{deleting && (
				<Dialog
					open
					alert
					title={t("Delete this note?")}
					onClose={() => !busy && setDeleting(false)}
					testId="note-delete-ask"
					actions={
						<>
							<Button
								variant="ghost"
								disabled={busy}
								onClick={() => setDeleting(false)}
							>
								{t("Cancel")}
							</Button>
							<Button
								variant="danger"
								onClick={remove}
								disabled={busy}
								aria-busy={busy || undefined}
								data-testid="note-delete-go"
							>
								{t("Delete")}
							</Button>
						</>
					}
				>
					{t("A deleted note can't be brought back.")}
				</Dialog>
			)}
			{issue && (active || pendingExit.current) && (
				<Dialog
					open
					alert
					title={
						issue === "conflict"
							? t("This note changed elsewhere")
							: t("Couldn't save this note")
					}
					onClose={keepEditing}
					testId="note-draft"
					description={draftDescription()}
					actions={
						<>
							<Button
								variant="ghost"
								disabled={busy}
								onClick={keepEditing}
								data-testid="note-draft-keep"
							>
								{t("Keep editing")}
							</Button>
							<Button
								variant="danger"
								disabled={busy}
								onClick={() => {
									if (!mutation.current && !removed.current) finishDraft();
								}}
								data-testid="note-draft-discard"
							>
								{t("Discard")}
							</Button>
							{issue === "save" ? (
								<Button
									disabled={busy}
									onClick={() => void closeThen(finishDraft)}
									data-testid="note-draft-retry"
								>
									{t("Try again")}
								</Button>
							) : (
								canCopyDraft && (
									<Button
										disabled={busy}
										aria-busy={busy || undefined}
										onClick={saveCopy}
										data-testid="note-draft-copy"
									>
										{copyFailed
											? t("Try again")
											: protectedNote
												? t("Save a locked copy")
												: t("Save a copy")}
									</Button>
								)
							)}
						</>
					}
				>
					{issue === "save" && (
						<Button
							variant="ghost"
							disabled={busy}
							aria-busy={busy && exporting.current}
							onClick={exportDraft}
							data-testid="note-draft-export"
						>
							{protectedNote ? t("Save a locked copy") : t("Save a copy")}
						</Button>
					)}
					{fileError && <p role="alert">{fileError}</p>}
					{fileStatus && (
						<p>
							<output>{fileStatus}</output>
						</p>
					)}
					{copyFailed && <p role="alert">{t("Couldn't save this note")}</p>}
				</Dialog>
			)}
			{active && asking === "set" && (
				<SetPasswordDialog
					onClose={() => setAsking(null)}
					onDone={() => {
						setAsking(null);
						void changeLock(true);
					}}
				/>
			)}
			{active && (asking === "unlock" || asking === "copy") && (
				<PasswordDialog
					title={t("Unlock notes")}
					go={t("Unlock")}
					onClose={() => setAsking(null)}
					onForgot={asking === "unlock" ? askForgot : undefined}
					onSubmit={async (password) => {
						const right = await unlockNotes(password);
						if (right && alive.current) {
							setAsking(null);
							if (asking === "copy") void saveCopy();
							else void changeLock(true);
						}
						return right;
					}}
				>
					{asking === "unlock" &&
						t("Enter your Notes password to lock this note.")}
				</PasswordDialog>
			)}
			{active && forgotten && (
				<ForgotPasswordDialog
					locked={forgotten}
					onClose={() => setForgotten(null)}
					onDone={() => {
						setForgotten(null);
						setAsking("set");
					}}
					onFailed={askForgot}
				/>
			)}
		</div>
	);
}

/** A text box as tall as what is in it, so the note scrolls as a whole. */
function grow(el: HTMLTextAreaElement | null) {
	if (!el) return;
	el.style.height = "auto";
	el.style.height = `${el.scrollHeight}px`;
}
