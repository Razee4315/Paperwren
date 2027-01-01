import { backend } from "@/lib/backend";
import {
	type DocMark,
	hasWords,
	markText,
	marksToMarkdown,
	sortMarks,
} from "@/lib/docMarks";
import { splitName } from "@/lib/fileName";
import { t, tn } from "@/lib/i18n";
import { blockId, newNote, saveNote } from "@/lib/notes";
import { Button, IconButton, toast } from "@/ui";
import {
	Copy,
	Download,
	Eye,
	EyeOff,
	FileDown,
	Highlighter,
	NotebookPen,
	Trash2,
} from "lucide-react";
import {
	type ReactNode,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import s from "./PdfView.module.css";
import type { MarkStore } from "./useDocMarks";

/** A text field as tall as its words. */
function Growing(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
	const field = useRef<HTMLTextAreaElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: measured again whenever the words change
	useLayoutEffect(() => {
		const el = field.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight + 2}px`;
	}, [props.value]);
	// A list to read: opening it does not call up a phone's keyboard.
	return <textarea ref={field} dir="auto" data-no-focus="" {...props} />;
}

function MarkCard({
	mark,
	label,
	onShow,
	onNote,
	onRemove,
}: {
	mark: DocMark;
	label: string;
	onShow: (mark: DocMark) => void;
	onNote: MarkStore["typeMarkNote"];
	onRemove: (mark: DocMark) => void;
}) {
	// Echo keystrokes here until the editor publishes the updated list.
	// A refresh may have merged other words even while this field has focus.
	const [note, setNote] = useState("boxes" in mark ? (mark.note ?? "") : "");
	useLayoutEffect(() => {
		setNote("boxes" in mark ? (mark.note ?? "") : "");
	}, [mark]);
	const color = "color" in mark ? mark.color : "#ffd93b";
	return (
		<li
			className={s.markCard}
			style={{ "--mark": color } as React.CSSProperties}
			data-testid="mark-card"
		>
			<button
				type="button"
				className={s.markQuote}
				onClick={() => onShow(mark)}
			>
				<small>{label}</small>
				<span dir="auto">{markText(mark)}</span>
			</button>
			{"boxes" in mark && (
				<Growing
					className={s.markNote}
					rows={1}
					placeholder={t("Add a note")}
					aria-label={t("Note")}
					value={note}
					onChange={(event) => {
						const text = event.currentTarget.value;
						setNote(text);
						onNote(mark.id, text);
					}}
					onBlur={() => onNote(mark.id, null)}
				/>
			)}
			<IconButton
				className={s.markDelete}
				label={t("Remove")}
				onClick={() => onRemove(mark)}
				data-testid="mark-card-remove"
			>
				<Trash2 size={15} />
			</IconButton>
		</li>
	);
}

/** A document note goes in a text file, never in a marked PDF. */
export async function saveMarkText(
	name: string,
	text: string,
): Promise<boolean> {
	const [stem] = splitName(name);
	try {
		const saved = await backend.saveFile(
			`${stem} (${t("notes")}).md`,
			new TextEncoder().encode(text),
			"text/markdown",
		);
		if (!saved) return false;
		toast(t("Saved as {name}", { name: saved.name }));
		return true;
	} catch {
		toast(t("Couldn't save a copy. Try another folder, or free some space."));
		return false;
	}
}

/**
 * What the reader has marked in this document, in reading order, with a
 * place for a note on the whole of it. Everything here is kept as it is
 * typed; the buttons at the foot take it out of the app.
 */
export function MarksPanel({
	store,
	name,
	label,
	onShow,
	onNoteKept,
	onSaveCopy,
	savingCopy = false,
	marksVisible = true,
	onToggleMarksVisible,
	inFile,
}: {
	store: MarkStore;
	name: string;
	/** How the document names a page, from 0. */
	label: (page: number) => string;
	onShow: (mark: DocMark) => void;
	/** The note on the document was put somewhere outside the app's own
	 * record of it: a file of its own, or Notes. */
	onNoteKept?: (note: string) => void;
	onSaveCopy: () => void;
	/** True while saving a copy with marks is in flight. */
	savingCopy?: boolean;
	/** Whether highlights are shown on the document pages (default true). */
	marksVisible?: boolean;
	/** Toggle visibility of highlights on the document pages. */
	onToggleMarksVisible?: () => void;
	/** The marks and notes saved in the file itself, if it has any. */
	inFile?: ReactNode;
}) {
	const marks = store.list;
	const written = useMemo(() => sortMarks(marks).filter(hasWords), [marks]);
	const drawn = marks.length - written.length;
	const any = marks.length > 0 || !!store.note.trim();

	const markdown = () =>
		marksToMarkdown(name, { note: store.note, marks: store.list }, label);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(markdown());
			toast(t("Copied"));
		} catch {
			toast(t("Couldn't copy. Please try again."));
		}
	};
	const savingText = useRef(false);
	const [textBusy, setTextBusy] = useState(false);
	const saveText = async () => {
		if (savingText.current) return;
		savingText.current = true;
		setTextBusy(true);
		const { note } = store;
		try {
			if (await saveMarkText(name, markdown())) onNoteKept?.(note);
		} finally {
			savingText.current = false;
			setTextBusy(false);
		}
	};
	const addingNote = useRef(false);
	const [noteBusy, setNoteBusy] = useState(false);
	const toNotes = async () => {
		if (addingNote.current) return;
		addingNote.current = true;
		setNoteBusy(true);
		const { note } = store;
		const made = newNote();
		made.title = splitName(name)[0];
		made.blocks = [{ kind: "text", id: blockId(), text: markdown() }];
		await saveNote(made)
			.then(() => {
				onNoteKept?.(note);
				toast(t("Added to Notes"));
			})
			.catch(() => toast(t("Couldn't save this note")))
			.finally(() => {
				addingNote.current = false;
				setNoteBusy(false);
			});
	};

	const remove = (mark: DocMark) => {
		// Undo puts this mark back, not whatever was changed last.
		const putBack = store.takeOut(mark.id);
		if (putBack) toast(t("Mark removed"), { label: t("Undo"), run: putBack });
	};

	return (
		<div className={s.marksPanel} data-testid="marks-panel">
			{onToggleMarksVisible && store.list.length > 0 && (
				<button
					type="button"
					className={s.marksToggle}
					aria-pressed={!marksVisible}
					onClick={onToggleMarksVisible}
					data-testid="marks-visibility-toggle"
				>
					{marksVisible ? (
						<EyeOff size={16} aria-hidden="true" />
					) : (
						<Eye size={16} aria-hidden="true" />
					)}
					{marksVisible ? t("Hide highlights") : t("Show highlights")}
				</button>
			)}
			<Growing
				className={s.docNote}
				rows={2}
				placeholder={t("Notes about this document")}
				aria-label={t("Notes about this document")}
				data-testid="doc-note"
				value={store.note}
				onChange={(event) => store.setNote(event.currentTarget.value)}
			/>
			{written.length ? (
				<ul className={s.markList}>
					{written.map((mark) => (
						<MarkCard
							key={mark.id}
							mark={mark}
							label={label(mark.page)}
							onShow={onShow}
							onNote={store.typeMarkNote}
							onRemove={remove}
						/>
					))}
				</ul>
			) : store.ready && !store.readFailed ? (
				<div className={s.marksEmpty} data-testid="marks-empty">
					<Highlighter size={22} aria-hidden="true" />
					<p>
						{t(
							"Select words on a page, then pick a colour. What you mark shows up here and stays with this PDF.",
						)}
					</p>
				</div>
			) : null}
			{inFile}
			{drawn > 0 && (
				<p className={s.marksFoot}>
					{tn(
						drawn,
						"Plus {n} drawing on the pages",
						"Plus {n} drawings on the pages",
					)}
				</p>
			)}
			{any && (
				<div className={s.marksActions}>
					{store.list.length > 0 && (
						<Button
							variant="ghost"
							onClick={onSaveCopy}
							disabled={savingCopy}
							aria-busy={savingCopy}
							data-testid="marks-pdf"
						>
							<FileDown size={16} /> {t("Save a PDF with the highlights")}
						</Button>
					)}
					<Button variant="ghost" onClick={copy} data-testid="marks-copy">
						<Copy size={16} /> {t("Copy all")}
					</Button>
					<Button
						variant="ghost"
						onClick={saveText}
						disabled={textBusy}
						aria-busy={textBusy}
						data-testid="marks-save"
					>
						<Download size={16} /> {t("Save as a text file")}
					</Button>
					<Button
						variant="ghost"
						onClick={toNotes}
						disabled={noteBusy}
						aria-busy={noteBusy}
						data-testid="marks-notes"
					>
						<NotebookPen size={16} /> {t("Add to Notes")}
					</Button>
				</div>
			)}
			{store.retry ? (
				<div className={s.marksFoot}>
					{store.readFailed
						? t("Couldn't load your marks")
						: t("Couldn't save that change on this device")}
					<Button variant="ghost" onClick={store.retry}>
						{t("Try again")}
					</Button>
				</div>
			) : (
				store.ready &&
				!store.recovering && (
					<p className={s.marksFoot}>
						{store.persist
							? t("Kept on this device. The PDF itself is not changed.")
							: t(
									"This PDF has a password, so nothing is kept. Save a copy to keep your marks.",
								)}
					</p>
				)
			)}
		</div>
	);
}
