import { hasCamera } from "@/lib/env";
import { isRtl, msg, t } from "@/lib/i18n";
import { useBackClose } from "@/state/navigation";
import { useSettings } from "@/state/settings";
import { ThemePicker, Wren } from "@/ui";
import { useModalFocus } from "@/ui/Overlay";
import { ArrowRight, FolderOpen, Lock } from "lucide-react";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import s from "./Onboarding.module.css";
import { FilesScene, WorkScene } from "./Scenes";

/** The looks themselves, with the wren on the frame. */
function LookScene() {
	const { settings, update } = useSettings();
	return (
		<div className={s.look}>
			<span className={s.perch} aria-hidden="true">
				<Wren size={64} />
			</span>
			<div className={s.panel}>
				<ThemePicker
					value={settings.theme}
					onChange={(v) => update("theme", v)}
				/>
			</div>
		</div>
	);
}

const STEPS = [
	{
		title: msg("Read your documents"),
		body: msg(
			"PDF, Word, Excel, PowerPoint, OpenDocument, EPUB books, comics, pictures and text. Even old .doc and .ppt files.",
		),
		Scene: FilesScene,
	},
	{
		title: msg("Sign, scan and mark up"),
		body: hasCamera
			? msg(
					"Fill in a form and sign it. Turn paper into a clean PDF with your camera. Highlight words and add notes.",
				)
			: msg(
					"Fill in a form and sign it. Scan from pictures. Highlight words and add notes.",
				),
		Scene: WorkScene,
	},
	{
		title: msg("Pick a look"),
		body: msg(
			"Paper, Sand or Ink, all easy on the eyes. Change it any time in Settings.",
		),
		Scene: LookScene,
	},
];

/** First-run welcome, three slides. Swipe, tap Next, or skip; Back steps
 * back. The last one ends in the first file, or just in the app. */
export default function Onboarding({
	onDone,
	onOpenFile,
}: {
	onDone: () => void;
	/** The welcome is over, and a first file is wanted. */
	onOpenFile: () => void;
}) {
	const [step, setStep] = useState(0);
	// The side the next slide comes in from: 1 the far end of the line, -1
	// its start, 0 none (the first one is simply there).
	const [from, setFrom] = useState(0);
	const drag = useRef<{ x: number; y: number } | null>(null);
	const last = step === STEPS.length - 1;

	const go = useCallback(
		(to: number) => {
			const next = Math.max(0, Math.min(STEPS.length - 1, to));
			if (next === step) return;
			setFrom(next > step ? 1 : -1);
			setStep(next);
		},
		[step],
	);

	const done = useRef(false);
	const finish = useCallback(() => {
		if (done.current) return;
		done.current = true;
		onDone();
	}, [onDone]);
	const openFirst = () => {
		if (done.current) return;
		finish();
		onOpenFile();
	};

	useBackClose("onboarding-step", step > 0, () => go(step - 1));

	// The welcome covers the app: the keyboard starts inside it.
	const root = useRef<HTMLDivElement>(null);
	const owns = useModalFocus(root, finish);

	// "Forward" is towards the end of the line: left in Arabic and Urdu.
	const forward = isRtl() ? -1 : 1;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			// A dialog over the welcome has the keys.
			if (!owns()) return;
			if ((e.target as Element)?.closest("button, input, [role=radio]")) return;
			if (e.key === "ArrowRight") go(step + forward);
			if (e.key === "ArrowLeft") go(step - forward);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [go, step, forward, owns]);

	const { Scene } = STEPS[step];

	return createPortal(
		<div
			ref={root}
			tabIndex={-1}
			className={s.root}
			// biome-ignore lint/a11y/useSemanticElements: a full-screen surface, not a native dialog
			role="dialog"
			aria-modal="true"
			aria-label={t("Meet Paperwren")}
			data-testid="onboarding"
			data-step={step + 1}
			style={{ "--from": from * forward, "--dir": forward } as CSSProperties}
			onPointerDown={(e) => {
				drag.current = { x: e.clientX, y: e.clientY };
			}}
			onPointerUp={(e) => {
				const start = drag.current;
				drag.current = null;
				if (!start) return;
				const dx = e.clientX - start.x;
				if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - start.y))
					go(step + (dx < 0 ? forward : -forward));
			}}
			onPointerCancel={() => {
				drag.current = null;
			}}
		>
			<div className={s.top} data-tauri-drag-region="deep">
				<span className={s.brand}>
					Paper<span className="brand-accent">wren</span>
				</span>
			</div>
			<div className={s.main}>
				<div className={s.group}>
					<div key={step} className={s.scene}>
						<Scene />
					</div>
					{/* Every slide's words are laid out in one place, so the buttons
					 * under them stay put from slide to slide; only this slide's are
					 * seen and read out. */}
					<div className={s.words} aria-live="polite">
						{STEPS.map(({ title, body }, i) => (
							<div
								key={title}
								className={s.copy}
								data-on={i === step || undefined}
							>
								<h1 className={s.title}>{t(title)}</h1>
								<p className={s.body}>{t(body)}</p>
							</div>
						))}
					</div>
					<div className={s.actions}>
						<button
							type="button"
							className={s.next}
							onClick={() => (last ? openFirst() : go(step + 1))}
							data-testid={last ? "onboarding-open" : "onboarding-next"}
						>
							{last ? (
								<>
									<FolderOpen size={20} /> {t("Open file")}
								</>
							) : (
								<>
									{t("Next")} <ArrowRight size={20} className="pw-flip" />
								</>
							)}
						</button>
						{/* The way out, in one place: skip, then just start. */}
						<button
							type="button"
							className={s.skip}
							onClick={finish}
							data-testid={last ? "onboarding-next" : "onboarding-skip"}
						>
							{last ? t("Get started") : t("Skip")}
						</button>
					</div>
					<p className={s.promise}>
						<Lock size={16} aria-hidden="true" />
						<span>{t("Works offline. No accounts or ads.")}</span>
					</p>
				</div>
			</div>
			<div className={s.foot}>
				<div
					className={s.steps}
					role="tablist"
					data-roving-tabs
					aria-label={t("Steps")}
					style={{ "--i": step } as CSSProperties}
				>
					{STEPS.map(({ title }, i) => (
						<button
							type="button"
							key={title}
							role="tab"
							aria-selected={i === step}
							aria-label={t("Step {n}", { n: i + 1 })}
							className={s.step}
							onClick={() => go(i)}
						/>
					))}
				</div>
			</div>
		</div>,
		document.body,
	);
}
