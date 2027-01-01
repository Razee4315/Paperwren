import { t } from "@/lib/i18n";
import {
	canUpdate,
	checkForUpdate,
	installUpdate,
	putOffUpdate,
	useUpdateState,
} from "@/lib/updates";
import { isFirstWindow, windowCount } from "@/lib/windows";
import { askLeave } from "@/state/leave";
import {
	useSetting,
	useSettingsReady,
	useUpdateSetting,
} from "@/state/settings";
import { Button, Dialog, toast } from "@/ui";
import { modalOpen, watchModals } from "@/ui/Overlay";
import { useEffect, useRef, useState } from "react";

/** The first screen settles before anything is asked or checked. */
const ASK_AFTER_MS = 2500;
const CHECK_AFTER_MS = 4000;

/** A computer's updates: asks once whether to check for them, checks
 * at start when allowed, and offers a version it found. `paused` while
 * the welcome is on screen. A question nobody asked for waits until Home
 * is on show (`over`), and no offer is put over a document. `show` brings
 * the document a leave question is about into view, as for closing the
 * window. */
export function UpdateHost({
	paused,
	over,
	show,
}: {
	paused: boolean;
	over: "home" | "document" | "screen";
	show?: (scope: string) => void;
}) {
	const home = over === "home";
	// Read narrow: this sits under every screen, and a change to any
	// other setting must not draw it again.
	const updates = useSetting("updates");
	const ready = useSettingsReady();
	const update = useUpdateSetting();
	const status = useUpdateState();
	const [asking, setAsking] = useState(false);
	const checked = useRef(false);

	useEffect(() => {
		if (
			!canUpdate ||
			!ready ||
			paused ||
			checked.current ||
			status.phase !== "idle"
		)
			return;
		if (updates !== "auto" && !(updates === "ask" && home)) return;
		let timer = 0;
		let generation = 0;
		const schedule = () => {
			const attempt = ++generation;
			window.clearTimeout(timer);
			if (checked.current || document.hidden || modalOpen()) return;
			timer = window.setTimeout(
				async () => {
					const first = await isFirstWindow();
					if (attempt !== generation || document.hidden || modalOpen()) return;
					checked.current = true;
					if (!first) return;
					if (updates === "ask") setAsking(true);
					else void checkForUpdate(true);
				},
				updates === "ask" ? ASK_AFTER_MS : CHECK_AFTER_MS,
			);
		};
		const stop = watchModals(schedule);
		document.addEventListener("visibilitychange", schedule);
		schedule();
		return () => {
			generation++;
			stop();
			document.removeEventListener("visibilitychange", schedule);
			window.clearTimeout(timer);
		};
	}, [ready, paused, home, updates, status.phase]);

	// Restarting would close the other windows without asking what their
	// documents would lose, so the update waits until this is the one.
	const starting = useRef(false);
	const [preparing, setPreparing] = useState(false);
	const install = async () => {
		if (starting.current) return;
		starting.current = true;
		setPreparing(true);
		try {
			if ((await windowCount()) !== 1) {
				toast(t("Close the other Paperwren windows to install the update"));
				return;
			}
			await installUpdate();
		} finally {
			starting.current = false;
			setPreparing(false);
		}
	};

	const answer = (auto: boolean) => {
		setAsking(false);
		update("updates", auto ? "auto" : "off");
		if (auto) {
			checked.current = true;
			checkForUpdate(true);
		}
	};

	const askOpen = asking && updates === "ask" && home;
	const offered =
		(status.phase === "available" &&
			!status.later &&
			(home || (status.asked && over !== "document"))) ||
		status.phase === "installing" ||
		status.phase === "restart-failed" ||
		status.phase === "install-failed"
			? status
			: null;
	const installing = preparing || status.phase === "installing";
	const dismiss = () => {
		if (!starting.current && !installing) putOffUpdate();
	};

	return (
		<>
			<Dialog
				open={askOpen}
				title={t("Check for updates automatically?")}
				onClose={() => setAsking(false)}
				testId="updates-ask"
				actions={
					askOpen ? (
						<>
							<Button variant="ghost" onClick={() => answer(false)}>
								{t("No thanks")}
							</Button>
							<Button onClick={() => answer(true)} data-testid="updates-allow">
								{t("Check automatically")}
							</Button>
						</>
					) : null
				}
			>
				{askOpen &&
					t(
						"Paperwren can check GitHub for updates at startup. GitHub sees your IP address. No document details are sent. You can change this in Settings.",
					)}
			</Dialog>
			<Dialog
				open={offered !== null}
				title={t("Paperwren {version} is available", {
					version: offered?.version ?? "",
				})}
				onClose={dismiss}
				testId="updates-offer"
				actions={
					offered !== null ? (
						<>
							<Button variant="ghost" onClick={dismiss} disabled={installing}>
								{t("Not now")}
							</Button>
							<Button
								onClick={() =>
									// Installing ends the app, as closing the window does:
									// work that would be lost is asked about first.
									askLeave(null, install, show)
								}
								disabled={installing}
								aria-busy={installing || undefined}
								data-testid="updates-install"
							>
								{status.phase === "install-failed" ||
								status.phase === "restart-failed"
									? t("Try again")
									: t("Install and restart")}
							</Button>
						</>
					) : null
				}
			>
				{offered !== null &&
					(status.phase === "installing" ? (
						<p aria-live="polite">
							{status.restarting
								? t("Restarting Paperwren")
								: status.percent === null
									? t("Downloading the update")
									: t("Downloading the update: {percent}%", {
											percent: status.percent,
										})}
						</p>
					) : status.phase === "restart-failed" ? (
						<p role="alert">
							{t("The update is installed. Paperwren couldn't restart.")}
						</p>
					) : status.phase === "install-failed" ? (
						<p role="alert">
							{t("Couldn't install the update. Try again later from Settings.")}
						</p>
					) : (
						// One line: what changed is in What's new, once it is installed.
						<p>{t("A new version of Paperwren is ready to install.")}</p>
					))}
			</Dialog>
		</>
	);
}
