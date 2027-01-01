import { formatBytes } from "@/lib/backend";
import { isolate, t } from "@/lib/i18n";
import { folderOf, sharedNames } from "@/lib/recents";
import { relativeTime } from "@/lib/time";
import type { RecentEntry } from "@/lib/types";
import { useRecentsActions, useRecentsReady } from "@/state/recents";
import { useSetting } from "@/state/settings";
import { FileBadge } from "@/ui";
import { useId, useLayoutEffect, useMemo } from "react";
import s from "./Tools.module.css";
import type { Takes, useToolFiles } from "./kit";

/** Enough to find the file just read, few enough for a phone. */
const OFFERED = 4;

/** The latest recent files a tool can start from: of a kind it takes, and
 * not known to have gone. */
export function recentsFor(
	list: RecentEntry[],
	takes: Takes,
	most = OFFERED,
): RecentEntry[] {
	return list
		.filter(
			(e) =>
				!e.unavailable &&
				((e.format === "pdf" && takes !== "image") ||
					(e.format === "image" && takes !== "pdf")),
		)
		.sort((a, b) => b.openedAt - a.openedAt)
		.slice(0, most);
}

/**
 * The files just had open, one tap each: nobody has to find again what
 * Home shows. In a tool that puts several together the rest stay for the
 * next tap, until its own list has grown long.
 */
export function RecentPicks({
	kit,
	disabled,
	onShown,
}: {
	kit: ReturnType<typeof useToolFiles>;
	disabled: boolean;
	/** Whether there is any to show, for what is said around them. */
	onShown: (shown: boolean) => void;
}) {
	const { files, several, takes, tries, addRecent } = kit;
	const title = useId();
	const ready = useRecentsReady();
	const keeps = useSetting("keepRecents");
	const { list } = useRecentsActions();
	const empty = !files.length;
	// The same ones while files are put in; looked at again for a new
	// start, and when one turned out to be gone.
	// biome-ignore lint/correctness/useExhaustiveDependencies: read again then
	const { latest, twins } = useMemo(() => {
		const all = ready && keeps ? list() : [];
		return { latest: recentsFor(all, takes), twins: sharedNames(all) };
	}, [ready, keeps, list, takes, empty, tries]);
	const room = empty || (several && files.length <= OFFERED);
	const taken = new Set(files.map((file) => file.from));
	const offered = room ? latest.filter((e) => !taken.has(e.id)) : [];
	const any = offered.length > 0;
	// Before it is drawn, so the two never show one after the other.
	useLayoutEffect(() => onShown(any), [any, onShown]);
	if (!any) return null;
	return (
		<section
			className={s.recents}
			aria-labelledby={title}
			data-testid="tool-recents"
		>
			<h3 id={title}>{t("Recent")}</h3>
			{offered.map((e) => (
				<button
					key={e.id}
					type="button"
					className={s.recent}
					disabled={disabled}
					onClick={() => void addRecent(e)}
					data-testid="tool-recent"
				>
					<FileBadge format={e.format} size={32} />
					<span className={s.recentText}>
						<span className={s.recentName}>{isolate(e.name)}</span>
						<span className={s.recentMeta}>
							{[
								twins.has(e.name.toLowerCase())
									? (folderOf(e.reopen) ?? "")
									: "",
								e.size > 0 ? formatBytes(e.size) : "",
								relativeTime(e.openedAt),
							]
								.filter(Boolean)
								.map(isolate)
								.join(" · ")}
						</span>
					</span>
				</button>
			))}
		</section>
	);
}
