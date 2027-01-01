import { t } from "@/lib/i18n";
import { checkForUpdate, useUpdateState } from "@/lib/updates";
import { useSetting, useUpdateSetting } from "@/state/settings";
import { Switch } from "@/ui";
import s from "./Settings.module.css";

const VERSION = import.meta.env.VITE_APP_VERSION ?? "dev";

export default function Updates() {
	const updates = useSetting("updates");
	const update = useUpdateSetting();
	const updateStatus = useUpdateState();
	return (
		<div className={s.card}>
			<Switch
				label={t("Check for updates automatically")}
				hint={t("When it starts, Paperwren asks GitHub for a new version.")}
				checked={updates === "auto"}
				onChange={(v) => update("updates", v ? "auto" : "off")}
				testId="updates-auto"
			/>
			<button
				type="button"
				className={s.action}
				onClick={() => checkForUpdate(false)}
				disabled={updateStatus.phase === "checking"}
				data-testid="updates-check"
			>
				<span className={s.actionText}>
					{t("Check for updates")}
					<span className={s.hint} aria-live="polite">
						{updateStatus.phase === "checking"
							? t("Checking for updates")
							: updateStatus.phase === "latest"
								? t("You have the latest version")
								: updateStatus.phase === "failed"
									? t(
											"Couldn't check for updates. See that you're online, then try again.",
										)
									: updateStatus.phase === "available"
										? t("Paperwren {version} is available", {
												version: updateStatus.version,
											})
										: `v${VERSION}`}
					</span>
				</span>
			</button>
		</div>
	);
}
