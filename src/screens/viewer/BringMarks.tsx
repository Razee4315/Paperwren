import { t, tn, uiDir } from "@/lib/i18n";
import { Button, IconButton, toast } from "@/ui";
import { Highlighter, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import s from "./FileChanged.module.css";
import { type Brought, type KeptMarks, bringMarks } from "./carriedMarks";
import type { MarkStore } from "./useDocMarks";

/**
 * After a changed file was read again: offers the marks made on the
 * version before, those whose place is still there. Nothing is brought
 * unasked, and the old version keeps its own.
 */
export function BringMarks({
	doc,
	kept,
	store,
	onDone,
}: {
	doc: PDFDocumentProxy;
	kept: KeptMarks;
	store: MarkStore;
	/** The reader does not want them. */
	onDone: () => void;
}) {
	const [found, setFound] = useState<Brought | null>(null);
	const [taken, setTaken] = useState(false);
	const storeRef = useRef(store);
	storeRef.current = store;
	useEffect(() => {
		let live = true;
		bringMarks(doc, kept, storeRef.current, () => live)
			.then((next) => live && setFound(next))
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [doc, kept]);
	if (!found?.total || taken) return null;

	const count = found.marks.length + (found.note.trim() ? 1 : 0);
	const bring = () => {
		const { list, scales, note, add, setNote, setScales } = storeRef.current;
		const have = new Set(list.map((mark) => mark.id));
		const marks = found.marks.filter((mark) => !have.has(mark.id));
		if (marks.length) add(marks);
		if (Object.keys(found.scales).length)
			setScales({ ...found.scales, ...scales });
		const noted = found.note.trim() && !note.trim();
		if (noted) setNote(found.note);
		setTaken(true);
		toast(
			count === found.total
				? tn(count, "Brought {n} mark", "Brought {n} marks")
				: t(
						"Brought {n} of {total}. The others don't fit this version, and stay with the old one.",
						{ n: count, total: found.total },
					),
			{
				label: t("Undo"),
				run: () => {
					const now = storeRef.current;
					const gone = new Set(marks.map((mark) => mark.id));
					now.set(now.list.filter((mark) => !gone.has(mark.id)));
					if (noted && now.note === found.note) now.setNote("");
					setTaken(false);
				},
			},
		);
	};
	return (
		<div
			className={s.bar}
			dir={uiDir()}
			// biome-ignore lint/a11y/useSemanticElements: a live region, not form output
			role="status"
			data-testid="bring-marks"
		>
			<Highlighter size={18} className={s.icon} aria-hidden="true" />
			<span className={s.text}>
				{count
					? t("Bring your highlights and notes from the previous version?")
					: t("What you marked in the previous version isn't in this one.")}
			</span>
			{count > 0 && (
				<Button onClick={bring} data-testid="bring-marks-go">
					{t("Bring them")}
				</Button>
			)}
			<IconButton
				label={count ? t("Not now") : t("Close")}
				onClick={onDone}
				data-testid="bring-marks-dismiss"
			>
				<X size={18} />
			</IconButton>
		</div>
	);
}
