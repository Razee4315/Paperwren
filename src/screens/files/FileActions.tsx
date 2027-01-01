import {
	type FileRef,
	type SavedFile,
	backend,
	formatBytes,
} from "@/lib/backend";
import { isTauri } from "@/lib/env";
import {
	extensionOf,
	formatFromName,
	formatLabel,
	kindLabel,
	kindOf,
	mimeOf,
} from "@/lib/formats";
import { t } from "@/lib/i18n";
import { holdSources } from "@/lib/openFiles";
import { withFeedback } from "@/lib/taskFeedback";
import type { OpenRequest, Reopen } from "@/lib/types";
import { announceSaved } from "@/screens/tools/saved";
import { Button, Dialog, SheetItem, SheetTile, toast } from "@/ui";
import { AppWindow, Download, EyeOff, FolderOpen, Share2 } from "lucide-react";
import { type ReactNode, Suspense, lazy, useRef, useState } from "react";
import s from "./FileActions.module.css";

const HiddenDetails = lazy(() =>
	import("./HiddenDetails").then((m) => ({ default: m.HiddenDetails })),
);

const CLEANABLE = ["pdf", "docx", "xlsx", "pptx", "odt", "ods", "odp"];
const CLEANABLE_PICTURES = /^(jpe?g|png|webp|gif|heic|heif|avif)$/;

/** Whether a copy can be saved without what the file says about its
 * maker: PDFs, Office files and the pictures cameras make. */
function cleanable(file: FileRef): boolean {
	return (
		(CLEANABLE.includes(file.format) ||
			(file.format === "image" &&
				CLEANABLE_PICTURES.test(extensionOf(file.name)))) &&
		(!isTauri || backend.abilities(file).saveCopy)
	);
}

/** "Remove hidden details" as a menu row, for the files it works on. */
export function HiddenDetailsItem({
	file,
	onClick,
	testId,
}: {
	file: FileRef;
	onClick: () => void;
	testId: string;
}) {
	if (!cleanable(file)) return null;
	return (
		<SheetItem
			icon={<EyeOff size={20} />}
			hint={t("Save a copy without names, places and dates")}
			onClick={onClick}
			testId={testId}
		>
			{t("Remove hidden details")}
		</SheetItem>
	);
}

/** The dialog behind it, loaded when it is first wanted. */
export function HiddenDetailsHost(props: {
	file: FileRef;
	onClose: () => void;
}) {
	return (
		<Suspense fallback={null}>
			<HiddenDetails {...props} />
		</Suspense>
	);
}

/** The same, from a list of tools: choose the file, then the dialog. */
export function useHiddenDetails() {
	const [file, setFile] = useState<FileRef | null>(null);
	const picking = useRef(false);
	const pick = () => {
		if (picking.current) return;
		picking.current = true;
		backend
			.pickFile()
			.then(
				(request) =>
					request &&
					setFile({
						name: request.name,
						format: formatFromName(request.name),
						reopen: request.reopen,
					}),
			)
			.catch(() => toast(t("Couldn't show your files. Please try again.")))
			.finally(() => {
				picking.current = false;
			});
	};
	return {
		pick,
		dialog: file && (
			<HiddenDetailsHost file={file} onClose={() => setFile(null)} />
		),
	};
}

/** Where the file lives, in words a person would use. */
function whereabouts(file: FileRef): string {
	switch (file.reopen.kind) {
		case "path":
			return file.reopen.path;
		case "managed":
			return t("A private copy kept by Paperwren");
		case "uri":
			return t("Provided by another app");
		case "memory":
			return t("Inside another document");
		default:
			return t("This browser");
	}
}

/** "DOCX · Document"; a format named like its family ("PDF") once. */
function typeLabel(file: FileRef): string {
	const format = formatLabel(file.format);
	const kind = kindLabel(kindOf(file.format));
	return format.toLowerCase() === kind.toLowerCase()
		? format
		: `${format} · ${kind}`;
}

export function FileDetails({
	file,
	size,
	extra,
	onClose,
}: {
	file: FileRef;
	size: number;
	/** Further rows: [label, value]. */
	extra?: Array<[string, string]>;
	onClose: () => void;
}) {
	const [cleaning, setCleaning] = useState(false);
	if (cleaning) return <HiddenDetailsHost file={file} onClose={onClose} />;
	const rows: Array<[string, string]> = [
		[t("Name"), file.name],
		[t("File type"), typeLabel(file)],
		[t("Size"), size > 0 ? formatBytes(size) : t("Unknown")],
		[t("Location"), whereabouts(file)],
		...(extra ?? []),
	];
	return (
		<Dialog
			open
			title={t("Details")}
			onClose={onClose}
			testId="file-details"
			actions={
				<>
					{cleanable(file) && (
						<Button
							variant="ghost"
							onClick={() => setCleaning(true)}
							data-testid="details-clean"
						>
							{t("Remove hidden details")}
						</Button>
					)}
					<Button onClick={onClose}>{t("Done")}</Button>
				</>
			}
		>
			<dl className={s.details}>
				{rows.map(([label, value]) => (
					<div key={label}>
						<dt>{label}</dt>
						<dd>{value}</dd>
					</div>
				))}
			</dl>
		</Dialog>
	);
}

type CopyHeard = (of: Reopen, saved: SavedFile, size: number) => void;
const copyWatchers = new Set<CopyHeard>();
/** Hear of each copy saved of a file as it is. Returns a stop. */
export function watchCopies(heard: CopyHeard): () => void {
	copyWatchers.add(heard);
	return () => {
		copyWatchers.delete(heard);
	};
}

/** Save a copy of a file from a message or a menu row: the same job as
 * the menus' own. */
export const saveCopy = (file: FileRef) =>
	withFeedback(`handoff-${JSON.stringify(file.reopen)}`, () =>
		saveCopyOf(file),
	).catch(() =>
		toast(t("Couldn't save a copy. Try another folder, or free some space.")),
	);

/** A copy of the file as it is, saved as a new file where the reader
 * picks (the file itself is never touched). */
export async function saveCopyOf(
	file: FileRef,
	onOpen?: (request: OpenRequest) => void,
) {
	const release = holdSources([file.reopen]);
	try {
		const bytes = new Uint8Array(await backend.read(file.reopen));
		const saved = await backend.saveFile(
			file.name,
			bytes,
			mimeOf(file.format, file.name),
			[file.reopen],
		);
		if (!saved) return;
		announceSaved(saved, onOpen, bytes.length);
		for (const heard of [...copyWatchers])
			heard(file.reopen, saved, bytes.length);
	} finally {
		release();
	}
}

/** Asked in place of sharing a file or saving a copy of it, where the
 * reader may want another version of it than the file itself. `original`
 * goes on as if nothing had been asked. */
export type HandOff = (how: "share" | "save", original: () => void) => void;

type ItemProps = {
	icon: ReactNode;
	children: ReactNode;
	onClick: () => void;
	testId?: string;
};
const RowItem = (props: ItemProps) => <SheetItem {...props} />;
const TileItem = (props: ItemProps) => <SheetTile {...props} />;

/**
 * Share, save a copy, open in another app, show in folder: the ways a
 * file leaves the app, as menu items. Those the platform cannot do for this file
 * are left out rather than shown disabled.
 */
export function HandOffItems({
	file,
	onDone,
	onOpen,
	onHandOff,
	testPrefix,
	tiles = false,
}: {
	file: FileRef;
	/** Runs as soon as one is chosen (close the menu). */
	onDone: () => void;
	/** Open the saved copy when the reader taps Open in the toast. */
	onOpen?: (request: OpenRequest) => void;
	/** Asked first, before Share and Save a copy. */
	onHandOff?: HandOff;
	testPrefix: string;
	/** As tiles (inside `SheetTiles`) rather than rows. */
	tiles?: boolean;
}) {
	const can = backend.abilities(file);
	const run = (action: () => Promise<void>, failure: string) => {
		onDone();
		withFeedback(`handoff-${JSON.stringify(file.reopen)}`, action).catch(() =>
			toast(failure),
		);
	};
	const handOff = (how: "share" | "save", original: () => void) => {
		if (!onHandOff) return original();
		onDone();
		onHandOff(how, original);
	};
	const Item = tiles ? TileItem : RowItem;
	return (
		<>
			{can.share && (
				<Item
					icon={
						can.shareIsDownload ? <Download size={20} /> : <Share2 size={20} />
					}
					onClick={() =>
						handOff(can.shareIsDownload ? "save" : "share", () =>
							run(
								() => backend.share(file),
								t(
									"Couldn't share this file. Save a copy and send that instead.",
								),
							),
						)
					}
					testId={`${testPrefix}-share`}
				>
					{can.shareIsDownload ? t("Save a copy") : t("Share")}
				</Item>
			)}
			{can.saveCopy && (
				<Item
					icon={<Download size={20} />}
					onClick={() =>
						handOff("save", () =>
							run(
								() => saveCopyOf(file, onOpen),
								t(
									"Couldn't save a copy. Try another folder, or free some space.",
								),
							),
						)
					}
					testId={`${testPrefix}-save-copy`}
				>
					{t("Save a copy")}
				</Item>
			)}
			{can.openWith && (
				<Item
					icon={<AppWindow size={20} />}
					onClick={() =>
						run(
							() => backend.openWith(file),
							t("No other app can open this file"),
						)
					}
					testId={`${testPrefix}-open-with`}
				>
					{t("Open in another app")}
				</Item>
			)}
			{can.reveal && (
				<Item
					icon={<FolderOpen size={20} />}
					onClick={() =>
						run(() => backend.reveal(file), t("Couldn't show the folder"))
					}
					testId={`${testPrefix}-reveal`}
				>
					{t("Show in folder")}
				</Item>
			)}
		</>
	);
}
