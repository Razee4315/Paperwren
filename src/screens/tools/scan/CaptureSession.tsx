import { takeScanPhoto } from "@/lib/backend";
import { isTauri } from "@/lib/env";
import { t, tn } from "@/lib/i18n";
import { useBackClose } from "@/state/navigation";
import { Button, toast } from "@/ui";
import { useModalFocus } from "@/ui/Overlay";
import { Camera } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "./Scan.module.css";

/** Android owns the shutter. Leave time to finish between system camera
 * launches, and pause if the reader leaves the app or cancels a shot. */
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
	const [live, setLive] = useState(false);
	const [visible, setVisible] = useState(!document.hidden);
	const [advance, setAdvance] = useState(false);
	const [native, setNative] = useState(
		() => !!window.__paperwrenAndroidExtras?.takePhoto,
	);
	const finish = useCallback(() => {
		if (!busy.current) onDone();
	}, [onDone]);
	const close = useBackClose("scan-camera", true, finish);
	const onTop = useModalFocus(root, close);

	const capture = useCallback(async () => {
		if (busy.current || !alive.current || document.hidden || !onTop()) return;
		setAdvance(false);
		if (!native && !live) {
			input.current?.click();
			return;
		}
		busy.current = true;
		setTaking(true);
		try {
			const photo = native ? await takeScanPhoto() : await frame(video.current);
			if (!alive.current || !photo) return;
			// The next shot puts the camera app in front again: not before
			// this one is kept.
			await onPhotos([photo]);
			if (!alive.current) return;
			if (native) setAdvance(true);
		} catch {
			if (alive.current) {
				if (native) setNative(false);
				toast(t("Choose a photo or a picture"));
			}
		} finally {
			busy.current = false;
			if (alive.current) setTaking(false);
		}
	}, [native, live, onPhotos, onTop]);

	useEffect(() => {
		alive.current = true;
		const visibility = () => {
			setVisible(!document.hidden);
			if (document.hidden) {
				setAdvance(false);
				setLive(false);
			}
		};
		document.addEventListener("visibilitychange", visibility);
		return () => {
			alive.current = false;
			document.removeEventListener("visibilitychange", visibility);
		};
	}, []);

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

	// Browsers with camera access can keep the viewfinder open. Older
	// shells still have their one-tap file input in the same session.
	useEffect(() => {
		if (!visible || isTauri || native || !navigator.mediaDevices?.getUserMedia)
			return;
		let closed = false;
		let stream: MediaStream | undefined;
		const stop = () => stream?.getTracks().forEach((track) => track.stop());
		navigator.mediaDevices
			.getUserMedia({
				video: {
					facingMode: { ideal: "environment" },
					width: { ideal: 2560 },
					height: { ideal: 1920 },
				},
			})
			.then(async (camera) => {
				stream = camera;
				const view = video.current;
				if (closed || !view) return stop();
				view.srcObject = camera;
				await view.play();
				if (!closed) setLive(true);
			})
			.catch(stop);
		return () => {
			closed = true;
			stop();
		};
	}, [native, visible]);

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
				<strong className={s.title}>{t("Scan a document")}</strong>
				<output>{tn(count, "{n} page", "{n} pages")}</output>
			</header>
			<div className={s.viewfinder}>
				<video ref={video} playsInline muted hidden={!live} />
				{!live &&
					(thumbnail ? <img src={thumbnail} alt="" /> : <Camera size={40} />)}
			</div>
			<input
				ref={input}
				type="file"
				accept="image/*"
				capture="environment"
				data-no-focus
				hidden
				onChange={(event) => {
					const photo = event.target.files?.[0];
					if (photo) void onPhotos([photo]);
					event.target.value = "";
				}}
				data-testid="scan-camera-input"
			/>
			<footer className={s.footer}>
				<Button
					disabled={taking}
					variant="secondary"
					onClick={capture}
					data-testid="scan-shutter"
				>
					<Camera size={18} />
					{advance ? t("Next page") : t("Take a photo")}
					{advance && (
						<span
							className={s.countdown}
							style={{ animationDuration: `${NEXT_SHOT_MS}ms` }}
						/>
					)}
				</Button>
				<Button onClick={close} disabled={taking} data-testid="scan-finish">
					{t("Done")}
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
