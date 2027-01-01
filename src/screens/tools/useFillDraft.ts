import {
	type DraftMark,
	type DraftPictures,
	type FillDraft,
	dropDraft,
	keepDraft,
	loadDraft,
	ownDraft,
} from "@/lib/fillDrafts";
import type { Face } from "@/lib/handwriting";
import type { Ink } from "@/lib/inks";
import type { FieldValue } from "@/lib/pdfTools";
import { useCallback, useEffect, useRef, useState } from "react";

/** A mark as Fill & sign has it. A digital signature is never kept. */
interface Mark {
	kind: DraftMark["kind"] | "digital";
	page: number;
	x: number;
	y: number;
	w: number;
	h: number;
	src?: string;
	text?: string;
	lines?: string[];
}

/** How long opening waits for a draft before going on without it. */
const PATIENCE_MS = 600;
/** The same for forgetting one on the way out. */
const LAST_WORD_MS = 1500;

/**
 * Keeps the form being filled in (lib/fillDrafts) and puts back the one
 * left unfinished.
 *
 * `docKey`: what the file contains; null keeps nothing (a file opened with
 * a password), undefined is not known yet. Returns whether a draft has
 * been looked for, and a way to forget it once the form is saved or
 * discarded.
 */
export function useFillDraft({
	docKey,
	name,
	marks,
	values,
	ink,
	face,
	dirty,
	restore,
}: {
	docKey: string | null | undefined;
	name: string;
	marks: Mark[];
	values: Record<string, FieldValue["value"]>;
	ink: Ink;
	face: Face;
	/** There is something in it to keep. */
	dirty: boolean;
	restore: (draft: FillDraft, pictures: DraftPictures) => void;
}): { looked: boolean; forget: () => Promise<void> } {
	const [looked, setLooked] = useState(false);
	// The form this window keeps: with the same file open in two, the first.
	const [owned, setOwned] = useState<string | null>(null);
	/** Each picture's name in the draft. */
	const names = useRef(new Map<string, string>());
	// Something done here already is never written over by the draft.
	const touched = useRef(false);
	if (dirty) touched.current = true;
	const restoreRef = useRef(restore);
	restoreRef.current = restore;

	useEffect(() => {
		if (docKey === undefined) return;
		if (docKey === null) {
			setLooked(true);
			return;
		}
		let live = true;
		const release = ownDraft(docKey, () => {
			loadDraft(docKey)
				.then((found) => {
					if (!live || !found || touched.current) return;
					for (const [id, src] of Object.entries(found.pictures))
						names.current.set(src, id);
					restoreRef.current(found.draft, found.pictures);
				})
				// Unread, it is not there: the store has said why.
				.catch(() => {})
				.finally(() => {
					if (!live) return;
					setOwned(docKey);
					setLooked(true);
				});
		});
		const late = window.setTimeout(() => setLooked(true), PATIENCE_MS);
		return () => {
			live = false;
			window.clearTimeout(late);
			release();
		};
	}, [docKey]);

	useEffect(() => {
		if (!owned) return;
		if (!dirty) {
			void dropDraft(owned);
			return;
		}
		const pictures: DraftPictures = {};
		const kept: DraftMark[] = [];
		for (const { kind, page, x, y, w, h, text, lines, src } of marks) {
			if (kind === "digital") continue;
			let picture: string | undefined;
			if (src) {
				picture = names.current.get(src);
				if (!picture) {
					picture = `p${names.current.size}${Math.random().toString(36).slice(2, 8)}`;
					names.current.set(src, picture);
				}
				pictures[picture] = src;
			}
			kept.push({ kind, page, x, y, w, h, text, lines, picture });
		}
		keepDraft(
			owned,
			{ name, updatedAt: Date.now(), values, marks: kept, ink, face },
			pictures,
		);
	}, [owned, dirty, marks, values, ink, face, name]);

	const forget = useCallback(async () => {
		if (!owned) return;
		await Promise.race([
			dropDraft(owned).catch(() => {}),
			// Leaving never waits long for a slow disk.
			new Promise((done) => window.setTimeout(done, LAST_WORD_MS)),
		]);
	}, [owned]);
	return { looked, forget };
}
