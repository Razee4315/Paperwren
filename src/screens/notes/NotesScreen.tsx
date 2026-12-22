import { backend } from "@/lib/backend";
import { t, tn } from "@/lib/i18n";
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
	type AskPassword,
	LOCKED,
	NOTES_KEY,
	type Note,
	type NoteBlock,
	type NoteStroke,
	type NoteSummary,
	SKETCH_HEIGHT,
	backupNotes,
	blockId,
	changeNoteLock,
	deleteNote,
	isEmptyNote,
	loadNote,
	loadNotes,
	matchesNote,
	newNote,
	openSummaries,
	recoverLocks,
	restoreNotes,
	saveNote,
} from "@/lib/notes";
import { onStoreChanged } from "@/lib/storeSync";
import { askingReader, withFeedback } from "@/lib/taskFeedback";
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
import { PasswordDialog, SetPasswordDialog } from "./LockDialogs";
import s from "./Notes.module.css";
import { type Pen, Sketch } from "./Sketch";
import { type SketchStep, sketchStep, undoSketch } from "./sketchUndo";

/** A password a restore is waiting for, or the one that opens Notes. */
interface Asking {
	which: "unlock" | "backup" | "here";
	wrong: boolean;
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
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState<Note | null>(null);
	const [menu, setMenu] = useState(false);
	const [offerRestore, setOfferRestore] = useState(false);
	const [asking, setAsking] = useState<Asking | null>(null);
	const askingRef = useRef(asking);
	askingRef.current = asking;
	/** Locked notes as search sees them: in memory, while unlocked. */
	const [opened, setOpened] = useState<Map<string, NoteSummary> | null>(null);
	const unlocked = useNotesUnlocked();
	const screens = useNavScreens();
	const onTop = screens[screens.length - 1]?.kind === "notes";
	const alive = useRef(true);

	const reload = useCallback(() => {
		loadNotes()
			.then((list) => {
				if (alive.current) setNotes(list);
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		alive.current = true;
		// A lock put on or taken off when the app stopped is finished first,
		// so the list never shows the words of a locked note.
		recoverLocks()
			.catch(() => {})
			.then(reload);
		return () => {
			alive.current = false;
			// A question left open is answered Cancel, so what waits on it ends.
			void askingRef.current?.answer(null);
			// Leaving Notes locks it again.
			lockNotes();
		};
	}, [reload]);

	// Locked notes lock again when another screen covers Notes, when the
	// app is put away, and after IDLE_LOCK without a touch or a key.
	useEffect(() => {
		if (!onTop) lockNotes();
	}, [onTop]);
	useEffect(() => {
		if (!unlocked) return;
		const hidden = () => {
			if (document.hidden) lockNotes();
		};
		let last = Date.now();
		const touched = () => {
			last = Date.now();
		};
		const events = ["pointerdown", "keydown", "input", "wheel"] as const;
		const options = { capture: true, passive: true };
		for (const name of events)
			document.addEventListener(name, touched, options);
		document.addEventListener("visibilitychange", hidden);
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
			document.removeEventListener("visibilitychange", hidden);
		};
	}, [unlocked]);
	// Locked again: what was opened goes. An open locked note closes; it
	// writes itself down with the key it was opened with, then drops it.
	useEffect(() => {
		if (unlocked) return;
		setOpened(null);
		setOpen((was) => (was?.locked ? null : was));
	}, [unlocked]);
	const hasLocked = !!notes?.some((n) => n.locked);
	useEffect(() => {
		const key = sessionKey();
		if (!unlocked || !key || !notes || !hasLocked) return;
		let live = true;
		openSummaries(notes, key)
			.then((map) => {
				if (live && sessionKey() === key) setOpened(map);
			})
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [unlocked, notes, hasLocked]);
	// While locked notes are open, the screen stays out of screenshots
	// and the recent-apps picture (Android).
	useEffect(() => {
		if (unlocked && hasLocked) return holdSecureScreen();
	}, [unlocked, hasLocked]);

	/** Ask for the Notes password; true once Notes is unlocked. */
	const askUnlock = () =>
		new Promise<boolean>((resolve) => {
			setAsking({
				which: "unlock",
				wrong: false,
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
						answer: async (password) => {
							setAsking(null);
							resolve(password);
							return true;
						},
					});
				}),
		);

	// A note kept or deleted in another window of a computer: the list
	// follows.
	useEffect(() => onStoreChanged(NOTES_KEY, reload), [reload]);

	const opening = useRef(0);
	useEffect(
		() => () => {
			opening.current++;
		},
		[],
	);
	const openNote = async (row: NoteSummary) => {
		const request = ++opening.current;
		if (row.locked && !sessionKey()) {
			if (!(await askUnlock())) return;
			if (request !== opening.current) return;
		}
		try {
			const note = await withFeedback(`note-open-${row.id}`, () =>
				loadNote(row.id),
			);
			if (request !== opening.current) return;
			if (note) setOpen(note);
			else toast(t("Couldn't open this note. Tap it again to try once more."));
		} catch (err) {
			if (request !== opening.current) return;
			// Locked again while it was being read.
			if ((err as Error)?.message !== LOCKED)
				toast(t("Couldn't open this note. Tap it again to try once more."));
		}
	};

	const backup = async () => {
		setMenu(false);
		try {
			const saved = await backend.saveFile(
				"Paperwren notes.json",
				await backupNotes(),
				"application/json",
			);
			if (saved && alive.current) announceSaved(saved);
		} catch {
			if (alive.current)
				toast(
					t("Couldn't save a copy. Try another folder, or free some space."),
				);
		}
	};

	const restore = async () => {
		setMenu(false);
		setOfferRestore(false);
		try {
			const picked = await backend.pickFile();
			if (!picked || !alive.current) return;
			const result = await restoreNotes(
				await backend.read(picked.reopen),
				askPassword,
			);
			if (!alive.current) return;
			if (result === null) {
				toast(t("This isn't a Paperwren notes backup"));
				return;
			}
			const list = await loadNotes().catch(() => null);
			if (!alive.current) return;
			if (list) setNotes(list);
			toast(
				tn(result.added, "{n} note brought back", "{n} notes brought back"),
			);
			if (result.left)
				toast(
					tn(
						result.left,
						"{n} locked note was left out: its password was not given.",
						"{n} locked notes were left out: their password was not given.",
					),
				);
		} catch {
			if (alive.current)
				toast(t("Couldn't open that file. Try choosing it again."));
		}
	};

	if (open)
		return (
			<NoteEditor
				key={open.id}
				note={open}
				onClose={() => {
					setOpen(null);
					reload();
				}}
			/>
		);
	/** A locked note's line as shown: its words while Notes is unlocked. */
	const view = (row: NoteSummary) => (row.locked && opened?.get(row.id)) || row;
	const shown = notes?.filter((n) => matchesNote(view(n), query)) ?? [];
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
					onClick={() => setMenu(true)}
					data-testid="notes-more"
				>
					<MoreVertical size={20} />
				</IconButton>
			</header>
			<main className={s.scroll}>
				<div className={s.column}>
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
						<p className={s.none}>{t("No notes match your search")}</p>
					)}
					{shown.map((row) => {
						const note = view(row);
						const sealed = note.locked && !opened?.has(note.id);
						return (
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
										: note.title || note.text.split("\n")[0] || t("Drawing")}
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
					})}
				</div>
			</main>
			<button
				type="button"
				className={s.add}
				onClick={() => {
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
							hint={t(
								"Notes go with the app if it is removed. Keep this file somewhere safe.",
							)}
							disabled={!notes?.length}
							onClick={() => withFeedback("notes-backup", backup)}
							testId="notes-backup"
						>
							{t("Back up all notes")}
						</SheetItem>
						<SheetItem
							icon={<Upload size={20} />}
							onClick={() => {
								setMenu(false);
								setOfferRestore(true);
							}}
							testId="notes-restore"
						>
							{t("Bring back from a backup")}
						</SheetItem>
					</>
				)}
			</Sheet>
			{offerRestore && (
				<Dialog
					open
					title={t("Bring back from a backup")}
					onClose={() => setOfferRestore(false)}
					testId="notes-restore-ask"
					actions={
						<>
							<Button variant="ghost" onClick={() => setOfferRestore(false)}>
								{t("Cancel")}
							</Button>
							<Button
								onClick={() => withFeedback("notes-restore", restore)}
								data-testid="notes-restore-go"
							>
								{t("Choose a file")}
							</Button>
						</>
					}
				>
					{t(
						"The notes in the file are added to these. Where a note is in both, the one changed last is kept.",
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
					onSubmit={(password) => asking.answer(password)}
					onClose={() => void asking.answer(null)}
				>
					{asking.which === "backup"
						? t(
								"The locked notes in this backup were locked with another password.",
							)
						: asking.which === "here"
							? t(
									"Enter your Notes password, so the backup's locked notes can be locked with it here.",
								)
							: t(
									"Locked notes open together, and lock again when you leave Notes, put the app away or leave it for 5 minutes.",
								)}
				</PasswordDialog>
			)}
		</div>
	);
}

function NoteEditor({
	note: first,
	onClose,
}: {
	note: Note;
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
	latest.current = note;
	/** What was last written down. */
	const stored = useRef(first);
	const timer = useRef(0);
	/** The write under way, so leaving can wait for it. */
	const writing = useRef<Promise<boolean>>(Promise.resolve(true));
	const mutation = useRef(false);
	const removed = useRef(false);
	const deletingNow = useRef(false);
	const leaveAnyway = useRef(false);
	const alive = useRef(true);
	const [busy, setBusy] = useState(false);
	const [dirty, setDirty] = useState(false);
	/** The key a locked note is written with. Kept here, not read from the
	 * session at each write: when Notes locks again this editor closes,
	 * and its last write still has the key it needs. */
	const keyRef = useRef(sessionKey());
	const [asking, setAsking] = useState<"set" | "unlock" | null>(null);

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	// A locked note stays out of screenshots and the recent-apps picture.
	useEffect(() => {
		if (note.locked) return holdSecureScreen();
	}, [note.locked]);
	// Notes locked again (left, put away, idle): a locked note closes,
	// written down with its own key as it goes, and its words and undo
	// steps go with this editor.
	const unlocked = useNotesUnlocked();
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;
	useEffect(() => {
		if (!unlocked && latest.current.locked) onCloseRef.current();
	}, [unlocked]);

	const store = useCallback(function storeNote(): Promise<boolean> {
		window.clearTimeout(timer.current);
		if (removed.current) return Promise.resolve(true);
		if (deletingNow.current) return writing.current;
		writing.current = writing.current.then(async () => {
			const now = latest.current;
			if (now === stored.current || removed.current) {
				if (alive.current && latest.current === stored.current) setDirty(false);
				return true;
			}
			try {
				if (isEmptyNote(now)) await deleteNote(now.id);
				else
					await saveNote(
						{ ...now, updatedAt: Date.now() },
						keyRef.current ?? sessionKey(),
					);
				stored.current = now;
				leaveAnyway.current = false;
				if (alive.current) setDirty(latest.current !== now);
				return true;
			} catch {
				toast(t("Couldn't save this note"), {
					label: t("Try again"),
					run: () => {
						void storeNote();
					},
				});
				return false;
			}
		});
		return writing.current;
	}, []);

	const update = (change: Partial<Note>) => {
		setNote((was) => ({ ...was, ...change }));
		setDirty(true);
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(store, SAVE_AFTER);
	};

	// A note left by the Back button or a closing app is written down.
	const storeRef = useRef(store);
	storeRef.current = store;
	useEffect(() => {
		const leave = () => {
			if (document.hidden) storeRef.current();
		};
		document.addEventListener("visibilitychange", leave);
		return () => {
			document.removeEventListener("visibilitychange", leave);
			storeRef.current();
		};
	}, []);

	/** Write the note down, then `leave` (by default this editor's own
	 * close; Ctrl+W or the window closing hand theirs). */
	const closeThen = useCallback(
		async (leave: () => void, cancel?: () => void) => {
			if (mutation.current) {
				cancel?.();
				return;
			}
			mutation.current = true;
			setBusy(true);
			try {
				while (await store()) {
					if (stored.current === latest.current) {
						leave();
						return;
					}
				}
				// The write failed: the first Back keeps the draft open with
				// Try again; a second Back leaves, so a full or read-only disk
				// never traps the reader here.
				if (leaveAnyway.current) leave();
				else {
					leaveAnyway.current = true;
					cancel?.();
				}
			} finally {
				mutation.current = false;
				if (alive.current) setBusy(false);
			}
		},
		[store],
	);
	const close = useCallback(() => closeThen(onClose), [closeThen, onClose]);
	useBackClose("note", true, close);
	// Any other way out (Ctrl+W, the window) writes it down first too,
	// and is held the same way when that fails.
	useLeaveGuard(dirty, (go, cancel) => void closeThen(go, cancel));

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

	const exportPdf = async () => {
		setMenu(false);
		try {
			await store();
			if (!alive.current) return;
			const { noteToPdf } = await import("./notePdf");
			if (!alive.current) return;
			const bytes = await noteToPdf(latest.current);
			if (!alive.current) return;
			const saved = await backend.saveFile(
				`${safeName(latest.current.title)}.pdf`,
				bytes,
				"application/pdf",
			);
			if (saved && alive.current) announceSaved(saved);
		} catch {
			if (alive.current)
				toast(
					t("Couldn't save a copy. Try another folder, or free some space."),
				);
		}
	};

	const remove = async () => {
		if (mutation.current) return;
		mutation.current = true;
		deletingNow.current = true;
		setBusy(true);
		window.clearTimeout(timer.current);
		try {
			await writing.current;
			await deleteNote(note.id);
			removed.current = true;
			if (alive.current) setDirty(false);
			onClose();
		} catch {
			if (alive.current) toast(t("Couldn't delete this note"));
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
		if (mutation.current || (locked && !key)) return;
		mutation.current = true;
		setBusy(true);
		window.clearTimeout(timer.current);
		const change = writing.current.then(async () => {
			const now = latest.current;
			const next: Note = { ...now, locked, updatedAt: Date.now() };
			try {
				await changeNoteLock(next, locked, key);
			} catch {
				return false;
			}
			if (key) keyRef.current = key;
			stored.current = next;
			leaveAnyway.current = false;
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
					setNote((was) => ({ ...was, locked }));
					timer.current = window.setTimeout(store, SAVE_AFTER);
				}
			}
			return true;
		});
		writing.current = change;
		try {
			const done = await change;
			if (!alive.current) return;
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
			mutation.current = false;
			if (alive.current) setBusy(false);
		}
	};

	/** Lock: with Notes open already, at once; else after its password,
	 * or a new one when none is set yet. */
	const askLock = async () => {
		setMenu(false);
		if (sessionKey()) return changeLock(true);
		try {
			const lock = await notesLock();
			if (alive.current) setAsking(lock ? "unlock" : "set");
		} catch {
			if (alive.current) toast(t("Couldn't lock this note"));
		}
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
								disabled={busy}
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
								disabled={busy || isEmptyNote(note)}
								onClick={() => void askLock()}
								testId="note-lock"
							>
								{t("Lock note")}
							</SheetItem>
						)}
						<SheetItem
							icon={<FileDown size={20} />}
							hint={
								note.locked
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
			{asking === "set" && (
				<SetPasswordDialog
					onClose={() => setAsking(null)}
					onDone={() => {
						setAsking(null);
						void changeLock(true);
					}}
				/>
			)}
			{asking === "unlock" && (
				<PasswordDialog
					title={t("Unlock notes")}
					go={t("Unlock")}
					onClose={() => setAsking(null)}
					onSubmit={async (password) => {
						const right = await unlockNotes(password);
						if (right && alive.current) {
							setAsking(null);
							void changeLock(true);
						}
						return right;
					}}
				>
					{t("Enter your Notes password to lock this note.")}
				</PasswordDialog>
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
