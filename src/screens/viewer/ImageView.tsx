import { backend } from "@/lib/backend";
import { isDesktop } from "@/lib/env";
import { explainFailure } from "@/lib/errors";
import { exifDate, readExif } from "@/lib/exif";
import { fitWhenSettled } from "@/lib/fullscreen";
import { formatNumber, isolate, locale, t, tn } from "@/lib/i18n";
import { type Pictures, readPictures, systemDecode } from "@/lib/pictures";
import { usePositionCapture } from "@/lib/positionCapture";
import { idForReopen } from "@/lib/recents";
import { hintFor } from "@/lib/shortcuts";
import { picturesAround, watchPictures } from "@/lib/siblings";
import type { OpenRequest } from "@/lib/types";
import { useDelayed } from "@/lib/useDelayed";
import { type ReadSource, pictureSource } from "@/screens/tools/readSource";
import { useAnnounceSaved } from "@/screens/tools/saved";
import { useSettingsOf } from "@/state/settings";
import {
	Button,
	ErrorArt,
	IconButton,
	SheetHeading,
	SheetItem,
	SheetTile,
	SheetTiles,
	Spinner,
	StateView,
	toast,
} from "@/ui";
import {
	ChevronLeft,
	ChevronRight,
	FlipHorizontal2,
	FlipVertical2,
	ImageDown,
	RotateCcw,
	RotateCw,
	ScanLine,
	ScanText,
} from "lucide-react";
import {
	Suspense,
	lazy,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { PageJump } from "./Dialogs";
import { ViewerFileContext } from "./FileMenu";
import s from "./Image.module.css";
import {
	type BookmarkSource,
	Shell,
	ZoomControl,
	percentPresets,
	shellStyles,
} from "./Shell";
import { useZoom, useZoomLevel } from "./hooks";
import { PaneContext, onShow } from "./pane";
import { pageFileName, savePicture } from "./savePicture";
import type { ViewerProps } from "./types";

const ReadText = lazy(() =>
	import("@/screens/tools/ReadText").then((m) => ({ default: m.ReadText })),
);

const ZOOM_LEVELS = [25, 50, 100, 200, 400];
/** A swipe this long, mostly sideways, turns to the next picture. */
const SWIPE = 60;

/** How a picture is turned and mirrored on screen. */
interface Pose {
	turn: number;
	flipX: boolean;
	flipY: boolean;
}

/** A picture as it is shown (turned, mirrored), as a file to print. */
async function posed(image: HTMLImageElement, pose: Pose): Promise<string> {
	const { turn, flipX, flipY } = pose;
	const sideways = turn % 180 !== 0;
	const canvas = document.createElement("canvas");
	canvas.width = sideways ? image.naturalHeight : image.naturalWidth;
	canvas.height = sideways ? image.naturalWidth : image.naturalHeight;
	const context = canvas.getContext("2d");
	if (!context) return image.src;
	context.translate(canvas.width / 2, canvas.height / 2);
	context.rotate((turn * Math.PI) / 180);
	context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
	context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
	const blob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, "image/png"),
	);
	canvas.width = canvas.height = 0;
	return blob ? URL.createObjectURL(blob) : image.src;
}

/** A picture's own place: "34.0525° N, 118.2500° W". */
function place([lat, lon]: [number, number]): string {
	const part = (v: number, pos: string, neg: string) =>
		`${Math.abs(v).toFixed(4)}° ${v >= 0 ? pos : neg}`;
	return `${part(lat, "N", "S")}, ${part(lon, "E", "W")}`;
}

/** Pictures: a photo or a scan (PNG, JPEG, GIF, WebP, BMP, SVG, AVIF,
 * HEIC, TIFF), and pictures that come several to a file (a TIFF's
 * pages, a comic book). Fitted to the screen, zoomable, turned and
 * mirrored at will; several turn like pages. */
export default function ImageView({
	data,
	name,
	format,
	position,
	onPosition,
	onClose,
	active,
	onBroken,
	passwordProtected,
}: ViewerProps) {
	const brokenRef = useRef(onBroken);
	brokenRef.current = onBroken;
	const settings = useSettingsOf("rememberPosition", "tapToTurn");
	const visible = onShow(active, useContext(PaneContext));
	const visibleRef = useRef(visible);
	visibleRef.current = visible;
	const awayResized = useRef(false);
	const remeasure = useRef(() => {});
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const frame = useRef<HTMLDivElement>(null);
	const picture = useRef<HTMLImageElement>(null);
	const savingPage = useRef(false);
	const hud = useRef<HTMLDivElement>(null);
	const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
	const [failed, setFailed] = useState<"damaged" | "unshown" | null>(null);
	const [fault, setFault] = useState<unknown>(null);
	const [fit, setFit] = useState(1);
	const [zoom, commit] = useZoomLevel();
	// Quarter turns clockwise: 0, 90, 180, 270; and mirrored either way.
	const [pose, setPose] = useState<Pose>({
		turn: 0,
		flipX: false,
		flipY: false,
	});
	const { turn } = pose;
	const [chromeHidden, setChromeHidden] = useState(false);

	// --- the file's pictures, and the one on show ---
	const [pictures, setPictures] = useState<Pictures | null>(null);
	useEffect(() => {
		let alive = true;
		setPictures(null);
		setFailed(null);
		setFault(null);
		setUrl(null);
		readPictures(data, format)
			.then((found) => {
				if (!alive) return;
				if (!found.count) {
					setFailed("damaged");
					brokenRef.current?.();
					return;
				}
				setPictures(found);
			})
			.catch((err) => {
				if (!alive) return;
				setFault(err);
				setFailed("damaged");
				brokenRef.current?.();
			});
		return () => {
			alive = false;
		};
	}, [data, format]);
	const count = pictures?.count ?? 0;
	const several = count > 1;
	const [index, setIndex] = useState(() =>
		position?.kind === "pages" && settings.rememberPosition ? position.page : 0,
	);
	const shown = Math.min(index, Math.max(0, count - 1));

	// Made and revoked by the same effect, so a re-run never leaves the
	// picture pointing at a revoked URL.
	const [url, setUrl] = useState<string | null>(null);
	const fallback = useRef<() => void>(() => {});
	const [decoding, setDecoding] = useState(false);
	useEffect(() => {
		if (!pictures) return;
		let alive = true;
		let made: string | null = null;
		let decoded = false;
		setDecoding(false);
		fallback.current = async () => {
			if (!alive) return;
			if (decoded) {
				setFailed("unshown");
				brokenRef.current?.();
				return;
			}
			decoded = true;
			setDecoding(true);
			try {
				const blob = await pictures.page(shown);
				if (!alive) return;
				const jpeg = await systemDecode(
					new Uint8Array(await blob.arrayBuffer()),
				);
				if (!alive) return;
				if (!jpeg) {
					setFailed("unshown");
					brokenRef.current?.();
					return;
				}
				if (made) URL.revokeObjectURL(made);
				made = URL.createObjectURL(jpeg);
				setUrl(made);
			} catch (err) {
				if (alive) {
					setFault(err);
					setFailed("unshown");
					brokenRef.current?.();
				}
			} finally {
				if (alive) setDecoding(false);
			}
		};
		setNatural(null);
		setFailed(null);
		pictures
			.page(shown)
			.then((blob) => {
				if (!alive) return;
				made = URL.createObjectURL(blob);
				setUrl(made);
			})
			.catch((err) => {
				if (!alive) return;
				setFault(err);
				setFailed("damaged");
				brokenRef.current?.();
			});
		return () => {
			alive = false;
			if (made) URL.revokeObjectURL(made);
		};
	}, [pictures, shown]);

	// The place among several, kept for next time.
	const onPositionRef = useRef(onPosition);
	const capture = usePositionCapture();
	onPositionRef.current = onPosition;
	useLayoutEffect(() => {
		if (!several || !settings.rememberPosition) {
			capture.cancel();
			return;
		}
		capture.schedule(
			() => onPositionRef.current({ kind: "pages", page: shown }),
			300,
		);
	}, [several, shown, settings.rememberPosition, capture]);

	// A large scan takes a few seconds to draw.
	const waiting = useDelayed((decoding || !natural) && !failed);

	// The picture as it stands on screen: a quarter turn swaps its sides.
	const size =
		natural && turn % 180 !== 0 ? { w: natural.h, h: natural.w } : natural;

	// A large scan may be drawn smaller than it is: what is said of it is
	// its own size.
	const own = pictures?.full?.(shown) ?? natural;

	// t("Fit") shows the whole picture, never enlarged past its own pixels.
	const wide = size?.w ?? 0;
	const tall = size?.h ?? 0;
	useLayoutEffect(() => {
		const el = scroller.current;
		if (!el || !wide || !tall) return;
		const measure = () => {
			// A tab not on show has no size, or is kept behind another:
			// refitting waits until it is shown.
			if (!el.clientWidth || !el.clientHeight) return;
			if (!visibleRef.current) {
				awayResized.current = true;
				return;
			}
			setFit(
				Math.min(
					1,
					(el.clientWidth - 16) / wide,
					(el.clientHeight - 16) / tall,
				),
			);
		};
		measure();
		remeasure.current = measure;
		const fit = fitWhenSettled(measure);
		const ro = new ResizeObserver(() => {
			if (!visibleRef.current) {
				awayResized.current = true;
				return;
			}
			fit.run();
		});
		ro.observe(el);
		return () => {
			ro.disconnect();
			fit.stop();
			remeasure.current = () => {};
		};
	}, [wide, tall]);
	useLayoutEffect(() => {
		if (!visible || !awayResized.current) return;
		awayResized.current = false;
		remeasure.current();
	}, [visible]);

	// --- several pictures: turned like pages ---
	const goTo = (n: number) => {
		if (n < 0 || n >= count) return;
		setIndex(n);
		zoomTo(1);
	};
	const goToRef = useRef(goTo);
	goToRef.current = goTo;
	const shownRef = useRef(shown);
	shownRef.current = shown;

	const { zoomBy, zoomTo } = useZoom({
		scroller,
		content: frame,
		stage,
		zoom,
		commit,
		hud,
		// From a thumbnail of itself up to well past its own pixels.
		min: 0.5,
		max: Math.max(8, 4 / fit),
		label: (z) => `${Math.round(fit * z * 100)}%`,
		enabled: !!size,
		active,
		onTap: (_target, x) => {
			// Several pictures turn with a tap on either side, as a book's
			// pages do; one alone where the reader asked for that.
			const box = scroller.current?.getBoundingClientRect();
			if (box && (several || settings.tapToTurn)) {
				const at = (x - box.left) / box.width;
				const dir = at < 0.25 ? -1 : at > 0.75 ? 1 : 0;
				if (dir) return stepRef.current(dir);
			}
			setChromeHidden((h) => !h);
		},
	});
	const scale = fit * zoom;
	const rotate = (by: 90 | -90) => {
		setPose((now) => ({ ...now, turn: (now.turn + by + 360) % 360 }));
		zoomTo(1);
	};
	const flip = (axis: "flipX" | "flipY") =>
		setPose((now) => ({ ...now, [axis]: !now[axis] }));

	// A swipe across turns to the next picture, while it fits the screen.
	const fitted = Math.abs(zoom - 1) < 0.01;
	useEffect(() => {
		const el = scroller.current;
		if (!el || !several || !fitted) return;
		let from: { x: number; y: number } | null = null;
		const onStart = (e: TouchEvent) => {
			from =
				e.touches.length === 1
					? { x: e.touches[0].clientX, y: e.touches[0].clientY }
					: null;
		};
		const onEnd = (e: TouchEvent) => {
			const start = from;
			from = null;
			const touch = e.changedTouches[0];
			if (!start || !touch) return;
			const dx = touch.clientX - start.x;
			const dy = touch.clientY - start.y;
			if (Math.abs(dx) > SWIPE && Math.abs(dx) > 2 * Math.abs(dy))
				goToRef.current(shownRef.current + (dx < 0 ? 1 : -1));
		};
		el.addEventListener("touchstart", onStart, { passive: true });
		el.addEventListener("touchend", onEnd);
		return () => {
			el.removeEventListener("touchstart", onStart);
			el.removeEventListener("touchend", onEnd);
		};
	}, [several, fitted]);

	// --- one picture: the others of its folder, to step through ---
	const context = useContext(ViewerFileContext);
	const announce = useAnnounceSaved(context?.openOver);
	const [reading, setReading] = useState<ReadSource | null>(null);
	const file = context?.file;
	const openOther = context?.openOther;
	const [beside, setBeside] = useState<OpenRequest[]>([]);
	useEffect(() => {
		if (!file || !openOther) return;
		let alive = true;
		const id = idForReopen(file.reopen);
		const here = picturesAround(id);
		let fromFolder = here.length > 0;
		setBeside(here);
		// This tab may have been opened separately before a filtered
		// listing reused it. A late desktop scan must not replace that list.
		const stop = watchPictures(() => {
			const list = picturesAround(id);
			if (list.length) fromFolder = true;
			if (fromFolder) setBeside(list);
		});
		if (isDesktop && !fromFolder)
			backend
				.picturesBeside(file)
				.then((list) => alive && !fromFolder && setBeside(list))
				.catch(() => {});
		return () => {
			alive = false;
			stop();
		};
	}, [file, openOther]);
	const fileId = file ? idForReopen(file.reopen) : "";
	const at = beside.findIndex((other) => other.id === fileId);
	const stepFolder = (dir: 1 | -1) => {
		const other = at >= 0 ? beside[at + dir] : undefined;
		if (other) openOther?.(other);
	};
	const stepping = !several && at >= 0 && beside.length > 1;
	const scope = stepping
		? `${t("Pictures in this list")} · ${at + 1} / ${beside.length}`
		: "";
	const step = (dir: 1 | -1) => (several ? goTo(shown + dir) : stepFolder(dir));
	const stepRef = useRef(step);
	stepRef.current = step;

	// --- what the file says (parsed lazily when Details is opened) ---
	const exifCache = useRef<{
		data: ArrayBuffer;
		facts: ReturnType<typeof readExif>;
	} | null>(null);
	const details = useCallback((): Array<[string, string]> => {
		const rows: Array<[string, string | undefined]> = [
			[t("Size in pixels"), own ? isolate(`${own.w} × ${own.h}`) : undefined],
			[t("Pages"), several ? String(count) : undefined],
		];
		let facts: ReturnType<typeof readExif>;
		if (exifCache.current && exifCache.current.data === data) {
			facts = exifCache.current.facts;
		} else {
			facts = readExif(new Uint8Array(data));
			exifCache.current = { data, facts };
		}
		const taken = exifDate(facts.taken);
		rows.push(
			[t("Camera"), facts.camera],
			[t("Lens"), facts.lens],
			[
				t("Taken"),
				taken
					? taken.toLocaleString(locale(), {
							dateStyle: "medium",
							timeStyle: "short",
						})
					: undefined,
			],
			[t("Exposure"), facts.exposure],
			[t("Place"), facts.place ? place(facts.place) : undefined],
		);
		return rows.filter((row): row is [string, string] => !!row[1]);
	}, [data, own, several, count]);

	const marks = useMemo<BookmarkSource | undefined>(
		() =>
			several
				? {
						here: () => ({
							label: t("Page {n}", { n: shownRef.current + 1 }),
							position: { kind: "pages", page: shownRef.current },
						}),
						go: (p) => {
							if (p.kind === "pages") goToRef.current(p.page);
						},
					}
				: undefined,
		[several],
	);

	const { flipX, flipY } = pose;
	const mirror =
		flipX || flipY ? ` scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})` : "";

	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			hud={hud}
			chromeHidden={chromeHidden}
			onStep={several || stepping ? step : undefined}
			details={details}
			bookmarks={passwordProtected ? undefined : marks}
			menu={
				size
					? (close) => (
							<>
								{several && pictures && (
									<SheetItem
										icon={<ImageDown size={20} />}
										hint={t("Page {n}, as a picture of its own", {
											n: shown + 1,
										})}
										onClick={() => {
											if (savingPage.current) return;
											savingPage.current = true;
											close();
											const n = shown;
											const showing = picture.current;
											void savePicture(
												async () => {
													// As it is shown: turned or mirrored, it is drawn
													// again; otherwise its own bytes, untouched.
													let blob: Blob;
													if ((turn || flipX || flipY) && showing) {
														const made = await posed(showing, pose);
														if (made === showing.src)
															throw new Error("picture unavailable");
														try {
															blob = await (await fetch(made)).blob();
														} finally {
															URL.revokeObjectURL(made);
														}
													} else blob = await pictures.page(n);
													const type = blob.type || "image/png";
													return {
														bytes: new Uint8Array(await blob.arrayBuffer()),
														type,
														name: pageFileName(name, n + 1, type),
													};
												},
												context?.openOver,
												file?.reopen,
											).finally(() => {
												savingPage.current = false;
											});
										}}
										testId="image-save-page"
									>
										{t("Save this picture")}
									</SheetItem>
								)}
								{!several && (
									<SheetItem
										icon={<ScanText size={20} />}
										hint={t("Copy the words in this picture")}
										onClick={() => {
											close();
											const image = picture.current;
											if (!image) return;
											pictureSource(image, name)
												.then(setReading)
												.catch(() => toast(t("Couldn't read this page")));
										}}
										testId="image-read-text"
									>
										{t("Read text")}
									</SheetItem>
								)}
								{!several && context?.openTools && (
									<SheetItem
										icon={<ScanLine size={20} />}
										hint={t("Straighten it and clean it up as a PDF")}
										onClick={() => {
											close();
											context.openTools?.("scan");
										}}
										testId="image-scan"
									>
										{t("Scan this photo")}
									</SheetItem>
								)}
								<SheetHeading>{t("Rotate and mirror")}</SheetHeading>
								<SheetTiles>
									<SheetTile
										icon={<RotateCw size={20} />}
										onClick={() => {
											close();
											rotate(90);
										}}
										testId="image-rotate"
									>
										{t("Rotate")}
									</SheetTile>
									<SheetTile
										icon={<RotateCcw size={20} />}
										onClick={() => {
											close();
											rotate(-90);
										}}
										testId="image-rotate-left"
									>
										{t("Rotate left")}
									</SheetTile>
									<SheetTile
										icon={<FlipHorizontal2 size={20} />}
										checked={flipX}
										onClick={() => {
											close();
											flip("flipX");
										}}
										testId="image-flip-x"
									>
										{t("Mirror left to right")}
									</SheetTile>
									<SheetTile
										icon={<FlipVertical2 size={20} />}
										checked={flipY}
										onClick={() => {
											close();
											flip("flipY");
										}}
										testId="image-flip-y"
									>
										{t("Mirror top to bottom")}
									</SheetTile>
								</SheetTiles>
							</>
						)
					: undefined
			}
			actions={
				<>
					{stepping && (
						<>
							<IconButton
								label={`${t("Previous picture")} · ${scope}`}
								shortcut={hintFor("prevPage")}
								disabled={at <= 0}
								onClick={() => stepFolder(-1)}
								data-testid="image-prev"
							>
								<ChevronLeft size={20} className="pw-flip" />
							</IconButton>
							<IconButton
								label={`${t("Next picture")} · ${scope}`}
								shortcut={hintFor("nextPage")}
								disabled={at >= beside.length - 1}
								onClick={() => stepFolder(1)}
								data-testid="image-next"
							>
								<ChevronRight size={20} className="pw-flip" />
							</IconButton>
						</>
					)}
					{size && isDesktop && (
						<IconButton
							label={t("Rotate")}
							onClick={() => rotate(90)}
							data-testid="image-rotate-button"
						>
							<RotateCw size={18} />
						</IconButton>
					)}
				</>
			}
			onPrint={
				size && url && pictures
					? async (root) => {
							// Every picture of several; the one shown as it is shown.
							const add = (src: string) => {
								const page = new Image();
								page.className = `pw-page ${s.printed}`;
								page.src = src;
								root.appendChild(page);
								return page;
							};
							const release = (img: HTMLImageElement, src: string) => {
								const revoke = () => URL.revokeObjectURL(src);
								img.onload = revoke;
								img.onerror = revoke;
							};
							if (several) {
								for (let i = 0; i < count; i++) {
									const src = URL.createObjectURL(await pictures.page(i));
									release(add(src), src);
								}
								return;
							}
							const showing = picture.current;
							if ((turn || flipX || flipY) && showing) {
								const made = await posed(showing, pose);
								const img = add(made);
								if (made !== url) release(img, made);
							} else add(url);
						}
					: undefined
			}
			pager={
				size ? (
					<>
						{several ? (
							<PageJump
								page={shown + 1}
								pages={count}
								onGo={(n) => goTo(n - 1)}
								testId="picture"
							/>
						) : (
							<span className={shellStyles.meta} data-testid="image-size">
								{own &&
									isolate(
										(turn % 180 ? [own.h, own.w] : [own.w, own.h])
											.map((n) => formatNumber(n))
											.join(" × "),
									)}
							</span>
						)}
						<ZoomControl
							label={fitted ? t("Fit") : `${Math.round(scale * 100)}%`}
							onOut={() => zoomBy(1 / 1.25)}
							onIn={() => zoomBy(1.25)}
							onReset={() => zoomTo(1)}
							resetLabel={t("Fit to screen")}
							presets={[
								{
									label: t("Fit"),
									run: () => zoomTo(1),
									on: fitted,
								},
								...percentPresets(ZOOM_LEVELS, scale, (to) => zoomTo(to / fit)),
							]}
							testId="image"
						/>
					</>
				) : undefined
			}
		>
			<div
				ref={scroller}
				className={`${s.scroller} ${several && fitted ? s.paged : ""}`}
				data-testid="image-scroll"
			>
				<div ref={stage} className={s.stage}>
					<div
						ref={frame}
						className={s.frame}
						style={
							size
								? { width: size.w * scale, height: size.h * scale }
								: undefined
						}
					>
						{!failed && url && (
							<img
								ref={picture}
								// Hidden until it has drawn: a picture the webview cannot
								// draw (HEIC) would show its broken-image sign while it is
								// decoded another way.
								className={`${s.picture} ${turn ? s.turned : ""} ${natural ? "" : s.unloaded}`}
								src={url}
								alt={several ? t("Page {n}", { n: shown + 1 }) : name}
								draggable={false}
								style={
									turn && natural
										? {
												width: natural.w * scale,
												height: natural.h * scale,
												transform: `translate(-50%, -50%) rotate(${turn}deg)${mirror}`,
											}
										: mirror
											? { transform: mirror.trim() }
											: undefined
								}
								onLoad={(e) =>
									setNatural({
										w: e.currentTarget.naturalWidth,
										h: e.currentTarget.naturalHeight,
									})
								}
								onError={() => {
									if (pictures?.type === "image/heic") fallback.current();
									else {
										setFailed("damaged");
										brokenRef.current?.();
									}
								}}
								data-testid="image"
								data-turn={turn}
								data-page={several ? shown + 1 : undefined}
							/>
						)}
					</div>
				</div>
			</div>
			{waiting && (
				<StateView>
					<Spinner label={t("Opening")} />
				</StateView>
			)}
			{failed && (
				<StateView
					icon={<ErrorArt />}
					title={t("Can't show this picture")}
					action={<Button onClick={onClose}>{t("Close")}</Button>}
					testId="image-error"
				>
					{failed === "unshown"
						? t(
								"This device can't draw HEIC pictures. Open it in another app from the menu.",
							)
						: explainFailure(
								fault,
								t(
									"The file is damaged or isn't a picture format Paperwren shows.",
								),
							)}
				</StateView>
			)}
			{several && !size && !failed && !waiting && (
				<span className={s.counting}>
					{tn(count, "{n} picture", "{n} pictures")}
				</span>
			)}
			{reading && (
				<Suspense fallback={null}>
					<ReadText
						source={reading}
						original={file?.reopen}
						onClose={() => setReading(null)}
						onSaved={(saved, size) => announce(saved, size)}
					/>
				</Suspense>
			)}
		</Shell>
	);
}
