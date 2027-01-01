import { type FileRef, backend } from "@/lib/backend";
import { isDesktop } from "@/lib/env";
import { t } from "@/lib/i18n";
import { type PrintJob, printDocument } from "@/lib/print";
import { hintFor, matches } from "@/lib/shortcuts";
import { withFeedback } from "@/lib/taskFeedback";
import type { OpenRequest, Reopen } from "@/lib/types";
import {
	IconButton,
	Sheet,
	SheetDivider,
	SheetItem,
	SheetTile,
	SheetTiles,
	ownsKeys,
	toast,
} from "@/ui";
import {
	ArrowLeftRight,
	Columns2,
	FileDown,
	FilePlus,
	FileText,
	Info,
	MoreVertical,
	PencilLine,
	Printer,
} from "lucide-react";
import {
	type ReactNode,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	FileDetails,
	type HandOff,
	HandOffItems,
	HiddenDetailsHost,
	HiddenDetailsItem,
} from "../files/FileActions";
import { RenameDialog } from "../files/RenameDialog";
import { SideBySideContext } from "./pane";

/** The file a viewer is showing, for the actions that leave the app. */
export interface ViewerFile {
	file: FileRef;
	/** Its id in recents. */
	id: string;
	/** Session-only Android grant: never saved to recents or thumbs. */
	ephemeral?: boolean;
	/** Save a copy of such a file, which is then the one listed. */
	keep?: () => void;
	/** The file was renamed: show it under its new name. */
	onRenamed?: (name: string, reopen: Reopen, id: string) => void;
	/** Bytes, as read. */
	size: number;
	/** Show another file in place of this one (the next picture of a
	 * folder): Back then leaves the viewer, not a trail of files. */
	openOther?: (request: OpenRequest) => void;
	/** Open another file over this one (a PDF's attachment): Back
	 * returns here. */
	openOver?: (request: OpenRequest) => void;
	/** Open the tools (or one of them) with this file in them. */
	openTools?: (tool?: string) => void;
}

export const ViewerFileContext = createContext<ViewerFile | null>(null);

/**
 * The "more" menu every viewer shares: print, share, open elsewhere,
 * rename and details first, then the viewer's own items. Items the
 * platform cannot do are left out rather than shown disabled.
 */
export function FileMenu({
	lead,
	extra,
	details: more,
	onPrint,
	onHandOff,
	active,
}: {
	/** Tiles before the file's own: what this kind of file is most often
	 * opened for. `close` dismisses the menu. */
	lead?: (close: () => void) => ReactNode;
	/** The viewer's own items, after the file's. */
	extra?: (close: () => void) => ReactNode;
	/** What the viewer knows about the document, for Details. */
	details?: Array<[string, string]> | (() => Array<[string, string]>);
	/** Lay the document out for paper inside `root`. */
	onPrint?: PrintJob;
	/** Asked first, before Share and Save a copy. */
	onHandOff?: HandOff;
	active: boolean;
}) {
	const context = useContext(ViewerFileContext);
	const [open, setOpen] = useState(false);
	const [details, setDetails] = useState(false);
	const [renaming, setRenaming] = useState(false);
	const [cleaning, setCleaning] = useState(false);
	const pair = useContext(SideBySideContext);
	const [besideOpen, setBesideOpen] = useState(false);
	const close = useCallback(() => setOpen(false), []);
	const canRetry = useRef(active ? context?.file : undefined);
	useEffect(() => {
		canRetry.current = active ? context?.file : undefined;
		return () => {
			canRetry.current = undefined;
		};
	}, [active, context?.file]);

	const print = useCallback((): void => {
		if (!context || !onPrint) return;
		setOpen(false);
		withFeedback("print", () => printDocument(context.file, onPrint)).catch(
			() =>
				toast(
					t(
						"Couldn't get this file ready to print. Close it, open it again, then try once more.",
					),
					{
						label: t("Try again"),
						run: () => {
							if (canRetry.current === context.file) printRef.current();
						},
					},
				),
		);
	}, [context, onPrint]);

	// Ctrl/Cmd+P prints the document, not the app's chrome.
	const printRef = useRef(print);
	printRef.current = print;
	const printable = !!context && !!onPrint;
	useEffect(() => {
		// With nothing to print the shortcut is left alone.
		if (!active || !printable) return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys()) return;
			if (matches(e, "print")) {
				e.preventDefault();
				printRef.current();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, printable]);

	if (!context) return null;
	const { file, size } = context;

	return (
		<>
			<IconButton
				label={t("More")}
				onClick={() => setOpen(true)}
				data-testid="file-more"
			>
				<MoreVertical size={20} />
			</IconButton>
			<Sheet open={open} title={file.name} onClose={close} testId="file-menu">
				{open && (
					<>
						{/* First what people open the menu for: what can be done with
						 * the file. Tiles, so all of it shows without a scroll. */}
						<SheetTiles>
							{lead?.(close)}
							{onPrint && (
								<SheetTile
									icon={<Printer size={20} />}
									hint={isDesktop ? hintFor("print") : undefined}
									onClick={print}
									testId="file-print"
								>
									{t("Print")}
								</SheetTile>
							)}
							<HandOffItems
								file={file}
								onDone={close}
								onHandOff={onHandOff}
								testPrefix="file"
								tiles
							/>
							{backend.abilities(file).rename && context.onRenamed && (
								<SheetTile
									icon={<PencilLine size={20} />}
									onClick={() => {
										setOpen(false);
										setRenaming(true);
									}}
									testId="file-rename"
								>
									{t("Rename")}
								</SheetTile>
							)}
							<SheetTile
								icon={<Info size={20} />}
								onClick={() => {
									setOpen(false);
									setDetails(true);
								}}
								testId="file-details-open"
							>
								{t("Details")}
							</SheetTile>
						</SheetTiles>
						{context.keep && (
							<SheetItem
								icon={<FileDown size={20} />}
								hint={t("Opened once. Save a copy to find it here again.")}
								onClick={() => {
									setOpen(false);
									context.keep?.();
								}}
								testId="file-keep"
							>
								{t("Keep this file")}
							</SheetItem>
						)}
						{extra?.(close)}
						{pair?.room && (
							<SheetItem
								icon={<Columns2 size={20} />}
								checked={pair.on}
								onClick={() => {
									setOpen(false);
									if (pair.on) pair.leave();
									else if (pair.others.length) setBesideOpen(true);
									else pair.pickBeside();
								}}
								testId="file-side-by-side"
								extra={
									pair.on ? (
										<IconButton
											label={t("Swap sides")}
											onClick={() => {
												setOpen(false);
												pair.swap();
											}}
											data-testid="file-swap-sides"
										>
											<ArrowLeftRight size={18} />
										</IconButton>
									) : undefined
								}
							>
								{t("Side by side")}
							</SheetItem>
						)}
						{/* Last: wanted now and then, and Details offers it too. */}
						<HiddenDetailsItem
							file={file}
							onClick={() => {
								setOpen(false);
								setCleaning(true);
							}}
							testId="file-hidden-details"
						/>
					</>
				)}
			</Sheet>
			{details && (
				<FileDetails
					file={file}
					size={size}
					extra={typeof more === "function" ? more() : more}
					onClose={() => setDetails(false)}
				/>
			)}
			{cleaning && (
				<HiddenDetailsHost file={file} onClose={() => setCleaning(false)} />
			)}
			{pair && (
				<Sheet
					open={besideOpen}
					title={t("Show beside this")}
					onClose={() => setBesideOpen(false)}
					testId="side-by-side-pick"
				>
					{besideOpen && (
						<>
							{pair.others.map((tab) => (
								<SheetItem
									key={tab.key}
									icon={<FileText size={20} />}
									onClick={() => {
										setBesideOpen(false);
										pair.beside(tab);
									}}
									testId="side-by-side-tab"
								>
									<span dir="auto">{tab.request.name}</span>
								</SheetItem>
							))}
							<SheetDivider />
							<SheetItem
								icon={<FilePlus size={20} />}
								onClick={() => {
									setBesideOpen(false);
									pair.pickBeside();
								}}
								testId="side-by-side-file"
							>
								{t("Choose a file")}
							</SheetItem>
						</>
					)}
				</Sheet>
			)}
			{renaming && (
				<RenameDialog
					file={file}
					id={context.id}
					onClose={() => setRenaming(false)}
					onRenamed={context.onRenamed}
				/>
			)}
		</>
	);
}
