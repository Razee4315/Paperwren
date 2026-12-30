import {
	type DocMark,
	type DocMarks,
	MarksCleared,
	type Scales,
	isEmptyMarks,
	loadMarks,
	marksClearEvents,
	readMarksGeneration,
	saveMarks,
	watchMarks,
} from "@/lib/docMarks";
import { t } from "@/lib/i18n";
import { StoreChanged } from "@/lib/serializedWriter";
import { registerMarksFlush, storeFailed } from "@/lib/storedValue";
import { useLeaveGuard } from "@/state/leave";
import { createStore } from "@/state/store";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

/** A step that can be undone: the marks as they were. */
const MAX_STEPS = 100;
const SAVE_AFTER = 250;

/**
 * `list` with `mark` back at `at` (or at the end when the list is now
 * shorter), or null when a mark with its id is there already.
 */
export function withMarkBack(
	list: DocMark[],
	mark: DocMark,
	at = list.length,
): DocMark[] | null {
	if (list.some((m) => m.id === mark.id)) return null;
	const next = [...list];
	next.splice(Math.max(0, Math.min(at, list.length)), 0, mark);
	return next;
}

/** One document's marks, while it is open. */
export interface MarkStore {
	/** False until what was kept has been read. */
	ready: boolean;
	/** They are kept on the device (not for a password-protected file). */
	persist: boolean;
	/** Read again before trying to save a change that failed. */
	retry: (() => void) | null;
	readFailed: boolean;
	/** Edits that are waiting for a safe read and a successful save. */
	recovering: boolean;
	list: DocMark[];
	note: string;
	scales: Scales;
	/** Change the marks, as one step of undo. */
	set: (next: DocMark[]) => void;
	add: (marks: DocMark[]) => void;
	/** Change one mark in place. */
	edit: (id: string, patch: Partial<DocMark>) => void;
	/** Type a highlight's note as one undo step. Null ends the edit. */
	typeMarkNote: (id: string, text: string | null) => void;
	remove: (id: string) => void;
	/** Take one mark out, as one step of undo. Gives back what puts that
	 * same mark back (as a new step), for a message's Undo: the newest
	 * change may be another one by then. Null when there is no such mark. */
	takeOut: (id: string) => (() => void) | null;
	setNote: (note: string) => void;
	setScales: (scales: Scales) => void;
	undo: () => void;
	redo: () => void;
	canUndo: boolean;
	canRedo: boolean;
}

type Draft = Pick<MarkStore, "list" | "note" | "scales">;

function mergeMark(old: DocMark, local: DocMark, kept: DocMark): DocMark {
	if (local === old) return kept;
	if ("boxes" in old && "boxes" in local && "boxes" in kept) {
		const note = mergeNote(old.note ?? "", local.note ?? "", kept.note ?? "");
		return {
			...kept,
			color: local.color === old.color ? kept.color : local.color,
			note: note || undefined,
		};
	}
	return local;
}

/**
 * Apply local changes to what we just read. Undo steps share unchanged
 * marks by reference. A deletion can only apply to a mark we had seen.
 */
function mergeLists(before: DocMark[], kept: DocMark[]) {
	const seen = new Map(before.map((mark) => [mark.id, mark]));
	return (list: DocMark[]) => {
		const local = new Map(list.map((mark) => [mark.id, mark]));
		const next: DocMark[] = [];
		for (const mark of kept) {
			const old = seen.get(mark.id);
			const edit = local.get(mark.id);
			if (edit) {
				next.push(old ? mergeMark(old, edit, mark) : mark);
				local.delete(mark.id);
			} else if (!old) next.push(mark);
		}
		for (const mark of local.values()) {
			if (mark !== seen.get(mark.id)) next.push(mark);
		}
		return next;
	};
}

function mergeNote(before: string, local: string, kept: string) {
	if (local === before || local === kept) return kept;
	if (kept === before || !kept) return local;
	// Both sides have words we couldn't see while typing.
	return local ? [kept, local].join("\n\n") : kept;
}

function mergeScales(before: Scales, local: Scales, kept: Scales) {
	const next = { ...kept };
	for (const page of Object.keys(before)) {
		if (!local[page]) delete next[page];
	}
	for (const [page, scale] of Object.entries(local)) {
		if (scale !== before[page]) next[page] = scale;
	}
	return next;
}

/** A final save failed after the editor closed. Retain just the record and
 * its precondition. A retry must never merge old ink into a file that has
 * since been changed or cleared. */
function keepFinalWrite(
	doc: DocMarks,
	expected: DocMarks | null,
	generation: number,
) {
	let pending: Promise<boolean> | null = null;
	let finished = false;
	const retry = (): Promise<boolean> => {
		if (finished) return Promise.resolve(false);
		pending ??= saveMarks(doc, undefined, expected, generation)
			.then(
				() => {
					finished = true;
					return true;
				},
				(error) => {
					if (error instanceof StoreChanged || error instanceof MarksCleared)
						finished = true;
					else storeFailed(retry);
					return false;
				},
			)
			.finally(() => {
				pending = null;
				if (finished) unregister();
			});
		return pending;
	};
	const unregister = registerMarksFlush(
		async (backup) => pending ?? (backup ? retry() : false),
	);
	storeFailed(retry);
}

/** Each editor owns its draft, undo steps and outstanding writes. A late
 * read, retry or field cleanup cannot change the next document. */
function createEditor() {
	let base: Draft = { list: [], note: "", scales: {} };
	let draft = base;
	let past: DocMark[][] = [];
	let future: DocMark[][] = [];
	let dirty = false;
	let ready = false;
	let open = false;
	let clearCount = 0;
	let editedAfter = 0;
	let earlyGeneration: Promise<number | undefined> | null = null;
	let released: { draft: Draft } | null = null;
	const release = () => {
		const permission = { draft };
		released = permission;
		return () => {
			if (released === permission) released = null;
		};
	};
	let typing: string | null = null;
	const snapshot = (
		recovering: boolean,
		retry: (() => void) | null = null,
		readFailed = false,
	) => ({
		...draft,
		ready,
		recovering,
		retry,
		readFailed,
		canUndo: past.length > 0,
		canRedo: future.length > 0,
	});
	const view = createStore(snapshot(false));
	let changed: (defer?: boolean) => void = () => view.set(snapshot(true));

	const editDraft = (next: Partial<Draft>, defer = false) => {
		if (!dirty) editedAfter = marksClearEvents();
		draft = { ...draft, ...next };
		dirty = true;
		changed(defer);
	};

	const set = (list: DocMark[]) => {
		typing = null;
		past = [...past, draft.list].slice(-MAX_STEPS);
		future = [];
		editDraft({ list });
	};

	const actions = {
		set,
		add: (marks: DocMark[]) => set([...draft.list, ...marks]),
		edit: (id: string, patch: Partial<DocMark>) =>
			set(
				draft.list.map((mark) =>
					mark.id === id ? ({ ...mark, ...patch } as DocMark) : mark,
				),
			),
		typeMarkNote(id: string, text: string | null) {
			if (text === null && typing !== id) return;
			const at = draft.list.findIndex((mark) => mark.id === id);
			const mark = draft.list[at];
			if (!mark || !("boxes" in mark)) return;
			if (typing !== id) {
				past = [...past, draft.list].slice(-MAX_STEPS);
				future = [];
			}
			typing = text === null ? null : id;
			const note = text ?? mark.note?.trim();
			if (text === null && mark.note === note) {
				changed();
				return;
			}
			const list = [...draft.list];
			list[at] = { ...mark, note: note || undefined };
			editDraft({ list }, typing !== null);
		},
		remove: (id: string) => set(draft.list.filter((mark) => mark.id !== id)),
		takeOut(id: string) {
			const at = draft.list.findIndex((mark) => mark.id === id);
			if (at < 0) return null;
			const mark = draft.list[at];
			const version = clearCount;
			set(draft.list.filter((m) => m.id !== id));
			return () => {
				if (!open || version !== clearCount) return;
				const next = withMarkBack(draft.list, mark, at);
				if (next) set(next);
			};
		},
		setNote: (note: string) => editDraft({ note }),
		setScales: (scales: Scales) => editDraft({ scales }),
		undo() {
			const last = past.pop();
			if (!last) return;
			typing = null;
			future.push(draft.list);
			editDraft({ list: last });
		},
		redo() {
			const next = future.pop();
			if (!next) return;
			typing = null;
			past.push(draft.list);
			editDraft({ list: next });
		},
	};

	const accept = (doc: DocMarks | null) => {
		const kept = {
			list: doc?.marks ?? [],
			note: doc?.note ?? "",
			scales: doc?.scales ?? {},
		};
		let list = draft.list;
		if (JSON.stringify(kept.list) === JSON.stringify(base.list)) {
			kept.list = base.list;
		} else if (dirty) {
			// Undoing an early stroke must leave the stored ink intact.
			const merge = mergeLists(base.list, kept.list);
			list = merge(list);
			past = past.map(merge);
			future = future.map(merge);
		} else {
			typing = null;
			past = [];
			future = [];
		}
		draft = dirty
			? {
					list,
					note: mergeNote(base.note, draft.note, kept.note),
					scales: mergeScales(base.scales, draft.scales, kept.scales),
				}
			: kept;
		base = kept;
		ready = true;
	};

	function connect(key: string | null, name: string, persist: boolean) {
		open = true;
		if (!key || !persist) {
			// While the key is being worked out, retain early edits. Once
			// identified, protected files have their own leave question.
			ready = !!key;
			changed = () => {
				// No document data leaves this editor. Remember only the global
				// clear generation from the first edit before identification.
				if (!key && dirty)
					earlyGeneration ??= readMarksGeneration().catch(() => undefined);
				view.set(snapshot(!key && dirty));
			};
			changed();
			const stop = key
				? null
				: registerMarksFlush(
						async (backup) => !dirty || (!backup && released?.draft === draft),
					);
			return () => {
				open = false;
				stop?.();
			};
		}

		let timer = 0;
		let reload = false;
		let reading = false;
		let failed: "read" | "write" | null = null;
		let due = false;
		let cancelled = false;
		let expected: DocMarks | null = null;
		let generation: number | undefined;
		let pending: Promise<void> | null = null;
		const blocked = () => !ready || reading || reload || failed !== null;
		const retry = () => {
			if (open && !cancelled && failed && !pending) follow();
		};
		const show = () => {
			// Once a draft has needed recovery, keep the leave question
			// until the write succeeds, even after a successful reread.
			const guard = dirty && (blocked() || view.get().recovering);
			view.set(snapshot(guard, failed ? retry : null, failed === "read"));
		};

		const read = async () => {
			reload = false;
			reading = true;
			let doc: DocMarks | null;
			let before: number;
			try {
				if (earlyGeneration) generation ??= await earlyGeneration;
				before = await readMarksGeneration();
				if (
					generation === undefined &&
					before > 0 &&
					dirty &&
					editedAfter !== marksClearEvents()
				)
					generation = -1;
				generation ??= before;
				if (cancelled || reload) return;
				doc = await loadMarks(key);
				if (cancelled || reload) return;
				if (before !== (await readMarksGeneration())) {
					reload = true;
					return;
				}
			} catch (error) {
				if (cancelled || reload) return;
				throw error;
			}
			// A second change during the read supersedes that read.
			if (cancelled || reload) return;
			if (generation !== before) {
				// Clear applies to every draft and undo step from before it,
				// including edits made on a previously unmarked document.
				clearCount++;
				typing = null;
				past = [];
				future = [];
				dirty = false;
				due = false;
				generation = before;
			}
			accept(doc);
			expected = doc;
			reading = false;
			failed = null;
			show();
		};

		const record = (): DocMarks => ({
			key,
			name,
			marks: draft.list,
			note: draft.note,
			scales: draft.scales,
			updatedAt: Date.now(),
		});
		const write = async () => {
			due = false;
			const sent = draft;
			const doc = record();
			if (generation === undefined) throw new Error("Marks not read");
			try {
				await saveMarks(doc, view, expected, generation);
			} catch (error) {
				if (!(error instanceof MarksCleared)) throw error;
				// A clear won the race with the debounce or a final save.
				if (open) reload = true;
				else cancelled = true;
				return;
			}
			expected = isEmptyMarks(doc) ? null : doc;
			base = sent;
			dirty = draft !== sent;
			if (!dirty && view.get().recovering) show();
		};

		// Read and write one at a time. A refresh requested during a write
		// goes before any further edits can be written.
		const run = () => {
			pending ??= Promise.resolve().then(async () => {
				try {
					while (!cancelled && (reload || (due && dirty && !failed))) {
						if (reload) await read();
						else await write();
					}
				} catch {
					if (cancelled) return;
					failed = reading ? "read" : "write";
					if (!open && failed === "write" && generation !== undefined) {
						keepFinalWrite(record(), expected, generation);
						return;
					}
					reading = false;
					show();
					storeFailed(
						retry,
						failed === "read" ? t("Couldn't load your marks") : undefined,
					);
				} finally {
					pending = null;
				}
			});
			return pending;
		};

		const flush = async () => {
			window.clearTimeout(timer);
			if (view.get().list !== draft.list) show();
			due = dirty;
			if (pending || (due && !blocked())) await run();
			return !failed && !dirty;
		};
		const follow = () => {
			reload = true;
			if (dirty) {
				due = true;
				show();
			}
			void run();
		};
		changed = (defer) => {
			// The field has the typed text already. Publish the list on
			// pause or blur so each key does not repaint every PDF page.
			if (!defer || blocked()) show();
			window.clearTimeout(timer);
			if (blocked()) due = true;
			else if (!open) void flush();
			else timer = window.setTimeout(flush, SAVE_AFTER);
		};

		const stop = watchMarks(key, (from) => {
			if (from !== view) follow();
		});
		const unregister = registerMarksFlush(async (backup) => {
			// Discard authorizes only this draft and only the pending exit.
			// Keep it on screen if another store or the installer fails.
			if (!backup && released?.draft === draft) {
				const leaving = draft;
				if (pending && ready && !reading) await pending;
				return !dirty || draft === leaving;
			}
			const ok = await flush();
			// Capture a new edit made during the save. If edits keep coming,
			// refuse the backup instead of waiting indefinitely.
			if (backup && !cancelled && dirty && !blocked()) return flush();
			return ok;
		});
		const hide = () => {
			if (document.visibilityState === "hidden") void flush();
		};
		document.addEventListener("visibilitychange", hide);
		window.addEventListener("pagehide", flush);
		window.addEventListener("focus", follow);
		follow();
		return () => {
			open = false;
			stop();
			document.removeEventListener("visibilitychange", hide);
			window.removeEventListener("pagehide", flush);
			window.removeEventListener("focus", follow);
			window.clearTimeout(timer);
			// The guard covers drafts that cannot safely be written. A
			// cancelled read or stale Try again must never revive them.
			if (blocked() || view.get().recovering) {
				cancelled = true;
				// A write already sent may still be finishing before a
				// requested refresh. A discarded read needs no such wait.
				if (pending && !reading && ready) void pending.finally(unregister);
				else unregister();
			} else {
				// Backups must wait for this write even after the tab closes.
				void flush().finally(unregister);
			}
		};
	}

	return { actions, view, connect, release };
}

/** Start a fresh editor on a document change. Resolving the first key
 * belongs to the document already being marked. */
export function useDocMarks(
	key: string | null,
	name: string,
	persist: boolean,
): MarkStore {
	const [file, setFile] = useState(() => ({
		key,
		name,
		persist,
		editor: createEditor(),
	}));
	if (file.key !== key || file.name !== name || file.persist !== persist) {
		const resolving = !file.key && file.name === name;
		setFile({
			key,
			name,
			persist,
			editor: resolving ? file.editor : createEditor(),
		});
	}

	const { view, actions, connect } = file.editor;
	useEffect(() => connect(key, name, persist), [connect, key, name, persist]);
	const state = useSyncExternalStore(view.subscribe, view.get);
	useLeaveGuard(state.recovering, undefined, file.editor.release);
	return useMemo(
		() => ({ ...state, ...actions, persist }),
		[state, actions, persist],
	);
}
