import {
	type FileRef,
	type SavedFile,
	backend,
	requestForSaved,
} from "@/lib/backend";
import { onMarksSaved } from "@/lib/docMarks";
import { isTauri } from "@/lib/env";
import { t } from "@/lib/i18n";
import { capturePositions } from "@/lib/positionCapture";
import type { OpenRequest, Position, Reopen } from "@/lib/types";
import { saveCopy, watchCopies } from "@/screens/files/FileActions";
import { mergeBookmarks, useBookmarks } from "@/state/bookmarks";
import { setPlace, toldOf } from "@/state/places";
import { useRecentsActions } from "@/state/recents";
import { useSetting } from "@/state/settings";
import { modalOpen, toast } from "@/ui";
import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

/**
 * A file another app let Paperwren open for this visit only (a chat, a
 * mail). Recent files could not open it again, so it is not there, and no
 * hidden copy of it is made. Once it matters to the reader (a mark, a
 * bookmark, a few pages read) they are told so, once, and offered a copy.
 * The copy they save is the file they find again: the place and the
 * bookmarks go with it. Marks do by themselves, as they follow what is in
 * a file.
 */

/** Copies saved in this run, by the id of the file they are of. A
 * document under a tool is drawn anew when the reader comes back to it,
 * and is then still known by its copy. */
const copies = new Map<string, OpenRequest>();

/** This many pages on is reading, not a look. */
const A_FEW = 3;
/** How far into a document a place is, in pages or about that. */
function pagesIn(at: Position | undefined): number {
	switch (at?.kind) {
		case "pdf":
			return at.page - 1;
		case "pages":
			return at.page;
		case "slides":
			return at.slide;
		case "scroll":
			return at.ratio * 4 * A_FEW;
		case "sheet":
			return at.sheet * A_FEW + at.top / 1000;
		default:
			return 0;
	}
}
/** Whether the reader went a few pages on from where the file opened, or
 * to the end of a shorter one. */
export const hasRead = (from: Position | undefined, to: Position): boolean =>
	pagesIn(to) - pagesIn(from) >= A_FEW ||
	(to.kind === "pdf" && to.page === to.pages && pagesIn(to) > pagesIn(from));

/** The message waits for a quiet moment: after a mark or a bookmark for
 * the pen to rest, and for what was said of it ("Bookmark added", Undo)
 * to go. */
const AFTER_KEEPING = 6200;
const AFTER_READING = 600;

export function useOpenedOnce({
	request,
	file,
	active,
	opened,
	latest,
	place,
}: {
	request: OpenRequest;
	/** The file as it turned out, once it is read. */
	file: FileRef | null;
	active: boolean;
	/** Where it opened, and where the reader is. */
	opened: Position | undefined;
	latest: RefObject<Position | undefined>;
	/** What its place is kept by (lib/places). */
	place: RefObject<string | null>;
}) {
	const { record, list } = useRecentsActions();
	const keepRecents = useSetting("keepRecents");
	const [copy, setCopy] = useState(() => {
		const saved = copies.get(request.id);
		// Taken out of Recent files since, or gone: not its copy any more.
		return list().some((e) => e.id === saved?.id && !e.unavailable)
			? saved
			: undefined;
	});
	const lent =
		!!request.ephemeral &&
		!copy &&
		keepRecents &&
		!!file &&
		(!isTauri || backend.abilities(file).saveCopy);

	const now = useRef({ file, opened });
	now.current = { file, opened };
	const told = useRef(false);
	const heard = useRef<SavedFile>();
	/** A copy of it was saved: that one is known from here on. */
	const adopt = useCallback(
		(of: Reopen, saved: SavedFile, size: number) => {
			const { file, opened } = now.current;
			const kept = requestForSaved(saved, size);
			if (of !== request.reopen || !file || !kept) return;
			// Somewhere Android will not let the app read again, or heard twice.
			if (kept.ephemeral || heard.current === saved) return;
			heard.current = saved;
			capturePositions();
			told.current = true;
			copies.set(request.id, kept);
			record({
				id: kept.id,
				name: kept.name,
				format: file.format,
				size,
				reopen: kept.reopen,
				position: latest.current ?? opened,
			});
			mergeBookmarks(request.id, kept.id);
			setCopy(kept);
		},
		[request, record, latest],
	);
	// However it is saved while the file is open.
	useEffect(() => (lent ? watchCopies(adopt) : undefined), [lent, adopt]);
	// And from the message, which can outlast the document.
	const keep = useCallback(async () => {
		const { file } = now.current;
		if (!file) return;
		const stop = watchCopies((...copy) => adopt(...copy));
		await saveCopy(file);
		stop();
	}, [adopt]);

	const timer = useRef(0);
	const tell = useCallback(() => {
		timer.current = 0;
		// Under a menu or a tool it would be missed: the next chance will do.
		if (told.current || document.hidden || modalOpen()) return;
		told.current = true;
		if (place.current && latest.current)
			setPlace(place.current, latest.current, true);
		toast(t("Opened once. Save a copy to find it here again."), {
			label: t("Save a copy"),
			run: () => void keep(),
		});
	}, [keep, latest, place]);
	const soon = useCallback(
		(after: number) => {
			if (told.current) return;
			window.clearTimeout(timer.current);
			timer.current = window.setTimeout(tell, after);
		},
		[tell],
	);
	useEffect(() => {
		if (!lent || !active) return;
		if (place.current && toldOf(place.current)) told.current = true;
		const stop = onMarksSaved(() => soon(AFTER_KEEPING));
		return () => {
			stop();
			if (!timer.current) return;
			// Left before it was said: said on the screen they come to.
			window.clearTimeout(timer.current);
			timer.current = window.setTimeout(tell, 300);
		};
	}, [lent, active, soon, tell, place]);
	// A bookmark made on this visit, not one from a visit before.
	const [since] = useState(() => Date.now());
	const bookmarked = useBookmarks(lent ? request.id : null).list.some(
		(one) => one.at >= since,
	);
	useEffect(() => {
		if (bookmarked) soon(AFTER_KEEPING);
	}, [bookmarked, soon]);
	const read = useCallback(
		(to: Position) => {
			if (lent && hasRead(now.current.opened, to)) soon(AFTER_READING);
		},
		[lent, soon],
	);

	return {
		/** The file as it is known from here on: its copy, once there is one. */
		own: copy ?? request,
		/** Save a copy and go on with it; only for a file lent like this. */
		keep: lent ? keep : undefined,
		/** The reader moved to `to`. */
		read,
	};
}
