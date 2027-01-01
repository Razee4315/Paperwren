import { requestForBytes } from "@/lib/backend";
import { t, uiDir } from "@/lib/i18n";
import { unzipNamed } from "@/lib/safeZip";
import { sniffImageType } from "@/lib/sniff";
import { Button, FileIcon, Spinner, StateView } from "@/ui";
import { useContext, useEffect, useRef, useState } from "react";
import s from "./Apple.module.css";
import { ViewerFileContext } from "./FileMenu";
import { Shell, ZoomControl } from "./Shell";
import { useZoom, useZoomLevel } from "./hooks";
import type { ViewerProps } from "./types";

/** What the document carries to be looked at without Apple's app: a
 * picture of its first page, and in older files all its pages as a PDF.
 * The best first. */
const PICTURES = [
	/^preview\.(jpe?g|png)$/i,
	/^QuickLook\/Preview\.(jpe?g|png|tiff?)$/i,
	/^preview-web\.(jpe?g|png)$/i,
	/^QuickLook\/Thumbnail\.(jpe?g|png)$/i,
	/^preview-micro\.(jpe?g|png)$/i,
];
const PAGES = /^QuickLook\/Preview\.pdf$/i;

interface Preview {
	picture?: Blob;
	pages?: Uint8Array;
}

async function read(data: ArrayBuffer, signal: AbortSignal): Promise<Preview> {
	const files = await unzipNamed(
		new Uint8Array(data),
		(name) => PAGES.test(name) || PICTURES.some((test) => test.test(name)),
		signal,
	);
	const names = Object.keys(files);
	for (const test of PICTURES) {
		const found = names.find((name) => test.test(name));
		const type = found && sniffImageType(files[found]);
		// (Only what a browser draws: an old one may be a TIFF.)
		if (found && type && type !== "image/tiff")
			return {
				picture: new Blob([files[found] as BlobPart], { type }),
				pages: pagesOf(files),
			};
	}
	return { pages: pagesOf(files) };
}

const pagesOf = (files: Record<string, Uint8Array>) =>
	files[Object.keys(files).find((name) => PAGES.test(name)) ?? ""];

/** A document of Apple's Pages, Numbers or Keynote. Only those apps read
 * it; the preview they leave in it is shown, and said to be one. */
export default function AppleView({
	data,
	name,
	format,
	position,
	onClose,
	active,
}: ViewerProps) {
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const hud = useRef<HTMLDivElement>(null);
	const [zoom, commit] = useZoomLevel(position);
	const viewing = useContext(ViewerFileContext);
	const [preview, setPreview] = useState<Preview | null>(null);
	const [url, setUrl] = useState("");
	useEffect(() => {
		const abort = new AbortController();
		let made = "";
		read(data, abort.signal)
			.catch((): Preview => ({}))
			.then((found) => {
				if (abort.signal.aborted) return;
				if (found.picture) made = URL.createObjectURL(found.picture);
				setUrl(made);
				setPreview(found);
			});
		return () => {
			abort.abort();
			if (made) URL.revokeObjectURL(made);
		};
	}, [data]);

	const { zoomBy, zoomTo } = useZoom({
		scroller,
		content,
		stage,
		zoom,
		commit,
		hud,
		min: 1,
		max: 5,
		enabled: !!url,
		active,
	});

	const app =
		format === "key" ? "Keynote" : format === "numbers" ? "Numbers" : "Pages";
	const pages = preview?.pages;
	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			hud={hud}
			pager={
				url ? (
					<ZoomControl
						label={`${Math.round(zoom * 100)}%`}
						onOut={() => zoomBy(1 / 1.25)}
						onIn={() => zoomBy(1.25)}
						onReset={() => zoomTo(1)}
						testId="apple"
					/>
				) : undefined
			}
		>
			{!preview ? (
				<StateView>
					<Spinner label={t("Opening document")} />
				</StateView>
			) : (
				<div
					ref={scroller}
					className={s.scroll}
					dir={uiDir()}
					data-testid="apple-scroll"
				>
					<div className={s.about}>
						{!url && <FileIcon format={format} size={64} />}
						<p data-testid="apple-note">
							{pages
								? t(
										"Made in Apple's {app} app. All its pages are in it as a PDF.",
										{ app },
									)
								: url
									? t(
											"Made in Apple's {app} app. This is only a preview: ask for a PDF to see the whole document.",
											{ app },
										)
									: t(
											"Made in Apple's {app} app, which alone can open it. Ask whoever sent it for a PDF.",
											{ app },
										)}
						</p>
						{pages && (
							<Button
								onClick={() =>
									viewing?.openOver?.(
										requestForBytes(
											`${name.replace(/\.[^.]+$/, "")}.pdf`,
											pages,
										),
									)
								}
								data-testid="apple-pdf"
							>
								{t("Open the PDF")}
							</Button>
						)}
					</div>
					<div ref={stage} className={s.stage}>
						<div ref={content} className={s.sheet} style={{ zoom }}>
							{url && (
								<img
									className={s.preview}
									src={url}
									alt={t("Preview of {name}", { name })}
									data-testid="apple-preview"
								/>
							)}
						</div>
					</div>
				</div>
			)}
		</Shell>
	);
}
