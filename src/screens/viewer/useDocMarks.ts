import {
	type DocMark,
	type Scales,
	loadMarks,
	saveMarks,
	watchMarks,
} from "@/lib/docMarks";
import { registerFlush, storeFailed } from "@/lib/storedValue";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
	list: DocMark[];
	note: string;
	scales: Scales;
	/** Change the marks, as one step of undo. */
	set: (next: DocMark[]) => void;
	add: (marks: DocMark[]) => void;
	/** Change one mark in place. */
	edit: (id: string, patch: Partial<DocMark>) => void;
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

/**
 * The marks of the document with this content key: read when it opens,
 * and written shortly after every change, and at once when the app goes
 * to the background (a phone may never bring it back).
 */
export function useDocMarks(
	key: string | null,
	name: string,
	persist: boolean,
): MarkStore {
	const [list, setList] = useState<DocMark[]>([]);
	const [note, setNoteState] = useState("");
	const [scales, setScalesState] = useState<Scales>({});
	const [ready, setReady] = useState(false);
	const [steps, setSteps] = useState({ back: 0, forward: 0 });
	const past = useRef<DocMark[][]>([]);
	const future = useRef<DocMark[][]>([]);
	const current = useRef({ key, name, list, note, scales, persist });
	const unsaved = useRef(false);
	const saveGen = useRef(0);
	const flushedGen = useRef(0);
	const inFlight = useRef(0);
	/** The writes on their way, for flushAllStores to wait on. */
	const writing = useRef(new Set<Promise<void>>());
	const pendingFollow = useRef(false);
	const followRef = useRef<(() => void) | null>(null);
	const timer = useRef(0);
	/** What was kept has been read for the document now open: nothing is
	 * written before, or it would go over what is stored. */
	const loaded = useRef<string | null>(null);

	/** Write `doc` down. One that cannot be is said, and stays unsaved
	 * (here, while it is the one open) to be written with the next change
	 * or Try again. */
	const write = useCallback((doc: typeof current.current, gen?: number) => {
		if (!doc.key || !doc.persist) return;
		const sameDoc = current.current.key === doc.key;
		if (sameDoc && gen !== undefined) flushedGen.current = gen;
		inFlight.current++;
		const run = saveMarks(
			{
				key: doc.key,
				name: doc.name,
				note: doc.note,
				marks: doc.list,
				scales: doc.scales,
				updatedAt: Date.now(),
			},
			current,
		)
			.then(
				() => {
					if (
						current.current.key === doc.key &&
						gen !== undefined &&
						saveGen.current === gen
					)
						unsaved.current = false;
				},
				() => {
					const retry = () => {
						if (current.current.key === doc.key) {
							unsaved.current = true;
							flushedGen.current = -1;
							flushRef.current();
						} else write(doc);
					};
					if (current.current.key === doc.key) {
						unsaved.current = true;
						flushedGen.current = -1;
					}
					storeFailed(retry);
				},
			)
			.finally(() => {
				inFlight.current = Math.max(0, inFlight.current - 1);
				writing.current.delete(run);
				if (
					inFlight.current === 0 &&
					!unsaved.current &&
					pendingFollow.current
				) {
					pendingFollow.current = false;
					followRef.current?.();
				}
			});
		writing.current.add(run);
	}, []);

	const flush = useCallback(() => {
		window.clearTimeout(timer.current);
		if (!unsaved.current) return;
		const doc = current.current;
		if (loaded.current !== doc.key) return;
		const gen = saveGen.current;
		if (flushedGen.current === gen && inFlight.current > 0) return;
		write(doc, gen);
	}, [write]);
	const flushRef = useRef(flush);
	flushRef.current = flush;

	// Another document: what is waiting to be written belongs to the last
	// one, and goes under its key (once drawn, below) before this one's
	// takes over.
	const outgoing = useRef<typeof current.current | null>(null);
	if (current.current.key !== key) {
		if (unsaved.current && loaded.current === current.current.key)
			outgoing.current = current.current;
		unsaved.current = false;
		pendingFollow.current = false;
		saveGen.current++;
		flushedGen.current = 0;
	}
	current.current = { key, name, list, note, scales, persist };
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the document changes
	useEffect(() => {
		const doc = outgoing.current;
		outgoing.current = null;
		if (doc) write(doc);
	}, [key, write]);

	const changed = useCallback(() => {
		saveGen.current++;
		unsaved.current = true;
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(flush, SAVE_AFTER);
	}, [flush]);

	useEffect(() => {
		setReady(false);
		setList([]);
		setNoteState("");
		setScalesState({});
		past.current = [];
		future.current = [];
		setSteps({ back: 0, forward: 0 });
		loaded.current = null;
		if (!key) return;
		if (!persist) {
			loaded.current = key;
			setReady(true);
			return;
		}
		let alive = true;
		loadMarks(key).then((doc) => {
			if (!alive) return;
			// Marks made before what was kept came (a stroke as the editor
			// opened) are added to it, and written with it.
			const early = unsaved.current ? current.current : null;
			const kept = doc?.marks ?? [];
			const marks = early
				? [
						...kept,
						...early.list.filter((m) => !kept.some((k) => k.id === m.id)),
					]
				: kept;
			const text = early?.note || (doc?.note ?? "");
			const sizes = { ...doc?.scales, ...early?.scales };
			current.current = {
				...current.current,
				list: marks,
				note: text,
				scales: sizes,
			};
			setList(marks);
			setNoteState(text);
			setScalesState(sizes);
			loaded.current = key;
			setReady(true);
			if (early) changed();
		});
		return () => {
			alive = false;
		};
	}, [key, persist, changed]);

	// Changed elsewhere (Mark up from the tools, another tab or window,
	// Settings): what is shown here follows, or the next save here would
	// put the old marks back. Work not yet written here comes first.
	useEffect(() => {
		if (!key || !persist) return;
		let alive = true;
		const follow = () => {
			if (unsaved.current || inFlight.current > 0) {
				pendingFollow.current = true;
				return;
			}
			const genAtStart = saveGen.current;
			loadMarks(key)
				.then((doc) => {
					if (
						!alive ||
						unsaved.current ||
						inFlight.current > 0 ||
						saveGen.current !== genAtStart
					)
						return;
					const marks = doc?.marks ?? [];
					const same =
						JSON.stringify(marks) === JSON.stringify(current.current.list);
					if (!same) {
						past.current = [];
						future.current = [];
						setSteps({ back: 0, forward: 0 });
						current.current.list = marks;
						setList(marks);
					}
					const text = doc?.note ?? "";
					current.current.note = text;
					setNoteState(text);
					const sizes = doc?.scales ?? {};
					current.current.scales = sizes;
					setScalesState(sizes);
				})
				.catch(() => {});
		};
		followRef.current = follow;
		const stop = watchMarks(key, (from) => {
			if (from !== current) follow();
		});
		// A desktop's other windows write to the same store.
		window.addEventListener("focus", follow);
		return () => {
			alive = false;
			if (followRef.current === follow) followRef.current = null;
			stop();
			window.removeEventListener("focus", follow);
		};
	}, [key, persist]);

	// Written now, and waited for, when the app is about to end without
	// a word to the page (an update installing).
	useEffect(
		() =>
			registerFlush(async () => {
				flushRef.current();
				await Promise.all([...writing.current]);
				// Marks of a file opened with a password are never kept.
				return !unsaved.current || !current.current.persist;
			}),
		[],
	);

	// Written before the document goes, and whenever the app is put away.
	useEffect(() => {
		const hide = () => {
			if (document.visibilityState === "hidden") flush();
		};
		document.addEventListener("visibilitychange", hide);
		window.addEventListener("pagehide", flush);
		return () => {
			document.removeEventListener("visibilitychange", hide);
			window.removeEventListener("pagehide", flush);
			flush();
		};
	}, [flush]);

	const step = useCallback(() => {
		setSteps({ back: past.current.length, forward: future.current.length });
		changed();
	}, [changed]);

	const set = useCallback(
		(next: DocMark[]) => {
			past.current = [...past.current, current.current.list].slice(-MAX_STEPS);
			future.current = [];
			current.current.list = next;
			setList(next);
			step();
		},
		[step],
	);

	const undo = useCallback(() => {
		const last = past.current[past.current.length - 1];
		if (!last) return;
		past.current = past.current.slice(0, -1);
		future.current = [current.current.list, ...future.current];
		current.current.list = last;
		setList(last);
		step();
	}, [step]);

	const redo = useCallback(() => {
		const [next, ...rest] = future.current;
		if (!next) return;
		future.current = rest;
		past.current = [...past.current, current.current.list];
		current.current.list = next;
		setList(next);
		step();
	}, [step]);

	const add = useCallback(
		(marks: DocMark[]) => set([...current.current.list, ...marks]),
		[set],
	);
	const edit = useCallback(
		(id: string, patch: Partial<DocMark>) =>
			set(
				current.current.list.map((mark) =>
					mark.id === id ? ({ ...mark, ...patch } as DocMark) : mark,
				),
			),
		[set],
	);
	const remove = useCallback(
		(id: string) => set(current.current.list.filter((mark) => mark.id !== id)),
		[set],
	);
	const takeOut = useCallback(
		(id: string) => {
			const doc = current.current.key;
			const list = current.current.list;
			const at = list.findIndex((mark) => mark.id === id);
			if (at < 0) return null;
			const mark = list[at];
			set(list.filter((m) => m.id !== id));
			return () => {
				// Another document is open in this place now: the mark is not
				// its to take.
				if (current.current.key !== doc) return;
				const next = withMarkBack(current.current.list, mark, at);
				if (next) set(next);
			};
		},
		[set],
	);
	const setNote = useCallback(
		(text: string) => {
			// Also from a field going away, when state no longer updates.
			current.current.note = text;
			setNoteState(text);
			changed();
		},
		[changed],
	);
	const setScales = useCallback(
		(next: Scales) => {
			current.current.scales = next;
			setScalesState(next);
			changed();
		},
		[changed],
	);

	return useMemo(
		() => ({
			ready,
			persist,
			list,
			note,
			scales,
			set,
			add,
			edit,
			remove,
			takeOut,
			setNote,
			setScales,
			undo,
			redo,
			canUndo: steps.back > 0,
			canRedo: steps.forward > 0,
		}),
		[
			ready,
			persist,
			list,
			note,
			scales,
			set,
			add,
			edit,
			remove,
			takeOut,
			setNote,
			setScales,
			undo,
			redo,
			steps,
		],
	);
}
