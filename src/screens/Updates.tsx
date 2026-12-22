import { t } from "@/lib/i18n";
import {
	canUpdate,
	checkForUpdate,
	dismissUpdate,
	installUpdate,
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
import { useEffect, useRef, useState } from "react";

/** The first screen settles before anything is asked or checked. */
const ASK_AFTER_MS = 2500;
const CHECK_AFTER_MS = 4000;

/** A computer's updates: asks once whether to check for them, checks
 * at start when allowed, and offers a version it found. `paused` while
 * the welcome is on screen. `show` brings the document a leave question
 * is about into view, as for closing the window. */
export function UpdateHost({
	paused,
	show,
}: { paused: boolean; show?: (scope: string) => void }) {
	// Read narrow: this sits under every screen, and a change to any
	// other setting must not draw it again.
	const updates = useSetting("updates");
	const ready = useSettingsReady();
	const update = useUpdateSetting();
	const status = useUpdateState();
	const [asking, setAsking] = useState(false);
	const checked = useRef(false);

	useEffect(() => {
		if (!canUpdate || !ready || paused) return;
		if (updates === "ask") {
			const timer = window.setTimeout(() => {
				void isFirstWindow().then((first) => first && setAsking(true));
			}, ASK_AFTER_MS);
			return () => window.clearTimeout(timer);
		}
		if (updates !== "auto" || checked.current) return;
		const timer = window.setTimeout(() => {
			checked.current = true;
			// Once at start, from the first window: a window opened later
			// does not ask again.
			void isFirstWindow().then((first) => {
				if (first) checkForUpdate(true);
			});
		}, CHECK_AFTER_MS);
		return () => window.clearTimeout(timer);
	}, [ready, paused, updates]);

	useEffect(() => {
		if (status.phase !== "install-failed") return;
		toast(t("Couldn't install the update. Try again later from Settings."));
		dismissUpdate();
	}, [status.phase]);

	// Restarting would close the other windows without asking what their
	// documents would lose, so the update waits until this is the one.
	const starting = useRef(false);
	const install = async () => {
		if (starting.current) return;
		starting.current = true;
		try {
			if ((await windowCount()) > 1) {
				toast(t("Close the other Paperwren windows to install the update"));
				return;
			}
			await installUpdate();
		} finally {
			starting.current = false;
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

	const askOpen = asking && updates === "ask";
	const offered =
		status.phase === "available" || status.phase === "installing"
			? status
			: null;
	const installing = status.phase === "installing";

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
						"When it starts, Paperwren can ask GitHub whether a new version is out. Nothing about you or your files is sent. You can change this in Settings.",
					)}
			</Dialog>
			<Dialog
				open={offered !== null}
				title={t("Paperwren {version} is available", {
					version: offered?.version ?? "",
				})}
				onClose={() => !installing && dismissUpdate()}
				testId="updates-offer"
				actions={
					offered !== null ? (
						<>
							<Button
								variant="ghost"
								onClick={dismissUpdate}
								disabled={installing}
							>
								{t("Later")}
							</Button>
							<Button
								onClick={() =>
									// Installing ends the app, as closing the window does:
									// work that would be lost is asked about first.
									askLeave(null, () => void install(), show)
								}
								disabled={installing}
								aria-busy={installing || undefined}
								data-testid="updates-install"
							>
								{t("Install and restart")}
							</Button>
						</>
					) : null
				}
			>
				{offered !== null &&
					(status.phase === "installing" ? (
						<p aria-live="polite">
							{status.percent === null
								? t("Downloading the update")
								: t("Downloading the update: {percent}%", {
										percent: status.percent,
									})}
						</p>
					) : (
						// One line: what changed is in What's new, once it is installed.
						<p>{t("A new version of Paperwren is ready to install.")}</p>
					))}
			</Dialog>
		</>
	);
}
