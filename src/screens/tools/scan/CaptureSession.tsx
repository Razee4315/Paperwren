import { takeScanPhoto } from "@/lib/backend";
import { isTauri } from "@/lib/env";
import { t, tn } from "@/lib/i18n";
import { LivePage } from "@/lib/scan/live";
import { useBackClose } from "@/state/navigation";
import { Button, toast } from "@/ui";
import { useModalFocus } from "@/ui/Overlay";
import { Camera, Check, Images } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "./Scan.module.css";

/** Allow older shells to finish between system camera launches. */
const NEXT_SHOT_MS = 2500;

export function CaptureSession({
	count,
	thumbnail,
	onPhotos,
	onDone,
}: {
	count: number;
	thumbnail?: string | null;
	/** Resolves once the photos are safe if Android stops the app. */
	onPhotos: (photos: Blob[]) => void | Promise<void>;
	onDone: () => void;
}) {
	const root = useRef<HTMLDivElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const video = useRef<HTMLVideoElement>(null);
	const busy = useRef(false);
	const alive = useRef(false);
	const [taking, setTaking] = useState(false);
	const [finishing, setFinishing] = useState(false);
	const [auto, setAuto] = useState(false);
	const [tracker] = useState(() => new LivePage());
	const [outline, setOutline] = useState<{
		box: string;
		points: string;
	} | null>(null);
	const [live, setLive] = useState(false);
	const [visible, setVisible] = useState(!document.hidden);
	const [advance, setAdvance] = useState(false);
	const [canPreview] = useState(
		() =>
			typeof navigator.mediaDevices?.getUserMedia === "function" &&
			(!isTauri || !!window.__paperwrenAndroidExtras?.liveCamera?.()),
	);
	const [mode, setMode] = useState(() => {
		const shell = window.__paperwrenAndroidExtras;
		if (shell?.takePhoto && !shell.liveCamera) return "system";
		return canPreview ? "preview" : "import";
	});
	const native = mode === "system";
	const finish = useCallback(() => {
		// The count can update before the draft transaction finishes.
		// Honour Done during that interval without abandoning the photo.
		if (busy.current) setFinishing(true);
		else onDone();
	}, [onDone]);
	const close = useBackClose("scan-camera", true, finish);
	const onTop = useModalFocus(root, close);
	useEffect(() => {
		if (finishing && !taking) close();
	}, [finishing, taking, close]);

	const capture = useCallback(async () => {
		if (busy.current || !alive.current || document.hidden || !onTop()) return;
		setAdvance(false);
		if (mode === "import") {
			input.current?.click();
			return;
		}
		if (!native && !live) return;
		busy.current = true;
		setTaking(true);
		try {
			const photo = native ? await takeScanPhoto() : await frame(video.current);
			if (!alive.current || !photo) return;
			if (!native) tracker.captured();
			// The next shot puts the camera app in front again: not before
			// this one is kept.
			await onPhotos([photo]);
			if (!alive.current) return;
			if (native) setAdvance(true);
		} catch {
			if (alive.current) {
				setMode("import");
				toast(t("Choose a photo or a picture"));
			}
		} finally {
			busy.current = false;
			if (alive.current) setTaking(false);
		}
	}, [native, mode, live, onPhotos, onTop, tracker]);

	useEffect(() => {
		alive.current = true;
		const visibility = () => {
			const shown = !document.hidden && onTop();
			setVisible(shown);
			if (!shown) {
				setAdvance(false);
				setLive(false);
				setAuto(false);
			}
		};
		// Dialogs are portalled to the body. Stop the stream underneath one.
		const layers = new MutationObserver(visibility);
		layers.observe(document.body, { childList: true });
		visibility();
		document.addEventListener("visibilitychange", visibility);
		return () => {
			alive.current = false;
			layers.disconnect();
			document.removeEventListener("visibilitychange", visibility);
		};
	}, [onTop]);

	useEffect(() => {
		if (!native) return;
		const timer = window.setTimeout(capture, 0);
		return () => window.clearTimeout(timer);
	}, [native, capture]);

	useEffect(() => {
		if (!advance || !native || !visible) return;
		const timer = window.setTimeout(() => {
			setAdvance(false);
			if (document.hasFocus()) void capture();
		}, NEXT_SHOT_MS);
		return () => window.clearTimeout(timer);
	}, [advance, capture, native, visible]);

	// Only mounted after Take a photo. A denial stays in the picker until
	// the reader explicitly asks for the camera again.
	useEffect(() => {
		if (
			finishing ||
			!visible ||
			mode !== "preview" ||
			!onTop() ||
			document.hidden
		)
			return;
		let closed = false;
		let stream: MediaStream | undefined;
		const view = video.current;
		if (!view) return;
		const stop = () => stream?.getTracks().forEach((track) => track.stop());
		const unavailable = () => {
			stop();
			if (closed) return;
			setLive(false);
			setAuto(false);
			setMode("import");
		};
		// Defer by one task so a mount immediately undone never prompts.
		const start = window.setTimeout(() => {
			if (document.hidden || !onTop()) return;
			navigator.mediaDevices
				.getUserMedia({
					audio: false,
					video: {
						facingMode: { ideal: "environment" },
						frameRate: { ideal: 15 },
						width: { ideal: 2560 },
						height: { ideal: 1920 },
					},
				})
				.then(async (camera) => {
					stream = camera;
					if (closed || document.hidden || !onTop()) return stop();
					for (const track of camera.getVideoTracks())
						track.addEventListener("ended", unavailable);
					view.srcObject = camera;
					await view.play();
					if (!closed) setLive(true);
				})
				.catch(unavailable);
		}, 0);
		return () => {
			closed = true;
			window.clearTimeout(start);
			for (const track of stream?.getVideoTracks() ?? [])
				track.removeEventListener("ended", unavailable);
			stop();
			view.srcObject = null;
		};
	}, [mode, visible, onTop, finishing]);

	useEffect(() => {
		if (finishing || !live || !visible || mode !== "preview") {
			setOutline(null);
			return;
		}
		const view = video.current;
		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("2d", { willReadFrequently: true });
		if (!view || !ctx) return;
		let previous = -1;
		const timer = window.setInterval(() => {
			if (
				busy.current ||
				document.hidden ||
				!onTop() ||
				view.readyState < 2 ||
				previous === view.currentTime
			)
				return;
			previous = view.currentTime;
			const scale = 320 / Math.max(view.videoWidth, view.videoHeight);
			const w = Math.round(view.videoWidth * scale);
			const h = Math.round(view.videoHeight * scale);
			if (!w || !h) return;
			if (canvas.width !== w || canvas.height !== h) {
				canvas.width = w;
				canvas.height = h;
			}
			try {
				ctx.drawImage(view, 0, 0, w, h);
				const { quad, shoot } = tracker.sample(
					ctx.getImageData(0, 0, w, h),
					performance.now(),
					auto,
				);
				setOutline(
					quad
						? {
								box: `0 0 ${w} ${h}`,
								points: quad.map((p) => `${p.x},${p.y}`).join(" "),
							}
						: null,
				);
				if (shoot) void capture();
			} catch {
				// A lost preview must not keep attempting automatic shots.
				window.clearInterval(timer);
				setOutline(null);
				setAuto(false);
			}
		}, 200);
		return () => {
			window.clearInterval(timer);
			canvas.width = canvas.height = 0;
		};
	}, [auto, capture, live, mode, onTop, tracker, visible, finishing]);

	return createPortal(
		<div
			ref={root}
			tabIndex={-1}
			className={s.editor}
			// biome-ignore lint/a11y/useSemanticElements: same full-screen surface as the crop editor
			role="dialog"
			aria-modal="true"
			aria-label={t("Camera")}
			data-testid="scan-session"
		>
			<header className={s.bar}>
				{live ? (
					<Button
						variant={auto ? "primary" : "secondary"}
						aria-pressed={auto}
						data-testid="scan-auto"
						className={s.auto}
						onClick={() => setAuto((value) => !value)}
					>
						{auto && <Check size={16} aria-hidden="true" />}
						{t("Auto capture")}
					</Button>
				) : (
					<strong className={s.title}>{t("Scan a document")}</strong>
				)}
				<output>{tn(count, "{n} page", "{n} pages")}</output>
			</header>
			<div className={s.viewfinder}>
				<video ref={video} playsInline muted hidden={!live} />
				{live && outline && (
					<svg aria-hidden="true" className={s.outline} viewBox={outline.box}>
						<polygon
							points={outline.points}
							strokeWidth="5"
							stroke="var(--surface)"
							vectorEffect="non-scaling-stroke"
						/>
						<polygon
							data-testid="scan-outline"
							points={outline.points}
							strokeWidth="3"
							stroke="var(--accent)"
							vectorEffect="non-scaling-stroke"
						/>
					</svg>
				)}
				{!live &&
					(thumbnail ? <img src={thumbnail} alt="" /> : <Camera size={40} />)}
			</div>
			<input
				ref={input}
				type="file"
				accept="image/*"
				capture={!canPreview && !isTauri ? "environment" : undefined}
				data-no-focus
				hidden
				onChange={async (event) => {
					const photo = event.target.files?.[0];
					event.target.value = "";
					if (!photo || busy.current) return;
					busy.current = true;
					setTaking(true);
					try {
						await onPhotos([photo]);
					} finally {
						busy.current = false;
						if (alive.current) setTaking(false);
					}
				}}
				data-testid="scan-camera-input"
			/>
			{mode === "import" && canPreview && (
				<div className={s.unavailable}>
					{t("Camera unavailable. Allow camera access or choose a photo.")}
					<Button
						disabled={taking}
						variant="secondary"
						onClick={() => setMode("preview")}
					>
						{t("Try again")}
					</Button>
				</div>
			)}
			<footer className={s.footer}>
				<Button
					disabled={taking || (mode === "preview" && !live)}
					variant="secondary"
					onClick={capture}
					data-testid="scan-shutter"
				>
					{mode === "import" ? <Images size={18} /> : <Camera size={18} />}
					{mode === "import"
						? t("Choose photos")
						: advance
							? t("Next page")
							: t("Take a photo")}
					{advance && (
						<span
							className={s.countdown}
							style={{ animationDuration: `${NEXT_SHOT_MS}ms` }}
						/>
					)}
				</Button>
				<Button onClick={close} disabled={finishing} data-testid="scan-finish">
					{finishing ? t("Saving…") : t("Done")}
				</Button>
			</footer>
		</div>,
		document.body,
	);
}

async function frame(video: HTMLVideoElement | null): Promise<Blob> {
	if (!video?.videoWidth || !video.videoHeight) throw new Error("no frame");
	const canvas = document.createElement("canvas");
	canvas.width = video.videoWidth;
	canvas.height = video.videoHeight;
	try {
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		ctx.drawImage(video, 0, 0);
		const photo = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, "image/jpeg", 0.95),
		);
		if (!photo) throw new Error("no picture");
		return photo;
	} finally {
		canvas.width = canvas.height = 0;
	}
}
