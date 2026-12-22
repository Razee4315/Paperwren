import { type SavedFile, requestForSaved } from "@/lib/backend";
import { formatFromName } from "@/lib/formats";
import { t } from "@/lib/i18n";
import type { OpenRequest, Position } from "@/lib/types";
import { useRecentsActions } from "@/state/recents";
import { toast } from "@/ui";
import { useCallback, useRef } from "react";

const savedNote = (saved: SavedFile) =>
	saved.ofOriginal
		? t("Saved as {name}. The original is unchanged.", { name: saved.name })
		: t("Saved as {name}", { name: saved.name });

/** Say where a copy went, offering to open it where it can be. */
export function announceSaved(
	saved: SavedFile,
	open?: (request: OpenRequest) => void,
	size = 0,
) {
	const request = requestForSaved(saved, size);
	toast(
		savedNote(saved),
		request && open
			? { label: t("Open"), run: () => open(request) }
			: undefined,
	);
}

/** Put a copy just made among the recent files, where it is looked for
 * next. Not one that could not be opened from there again. */
export function useKeepSaved() {
	const { record } = useRecentsActions();
	return useCallback(
		(saved: SavedFile, size: number) => {
			const request = requestForSaved(saved, size);
			const format = formatFromName(saved.name);
			if (!request || request.ephemeral || format === "unknown") return;
			record({
				id: request.id,
				name: saved.name,
				format,
				size,
				reopen: request.reopen,
			});
		},
		[record],
	);
}

/** What to do with a copy just made: it is among the recent files, and
 * where it went is said. With `at` it is opened there too: what was
 * signed is what the reader wants to see and send, not the paper
 * unsigned. */
export function useAnnounceSaved(open?: (request: OpenRequest) => void) {
	const keep = useKeepSaved();
	const openRef = useRef(open);
	openRef.current = open;
	return useCallback(
		(saved: SavedFile, size = 0, at?: Position) => {
			keep(saved, size);
			const request = requestForSaved(saved, size);
			if (at && request && openRef.current) {
				openRef.current({ ...request, position: at });
				toast(savedNote(saved));
			} else announceSaved(saved, openRef.current, size);
		},
		[keep],
	);
}
