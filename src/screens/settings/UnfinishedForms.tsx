import { clearDrafts, draftCount, restoreDrafts } from "@/lib/fillDrafts";
import { t, tn } from "@/lib/i18n";
import { onStoreChanged } from "@/lib/storeSync";
import { toast } from "@/ui";
import { useEffect, useRef, useState } from "react";
import s from "./Settings.module.css";

/**
 * Forms left unfinished in Fill & sign (lib/fillDrafts), in "Saved on this
 * device". They go by themselves when saved, discarded or a month old, so
 * the row is there only while there are some.
 *
 * `busy` and `act` are the panel's own: one thing is cleared at a time, and
 * a failure is said with Try again.
 */
export function UnfinishedForms({
	busy,
	act,
}: {
	busy: boolean;
	act: (work: () => Promise<void>) => Promise<void>;
}) {
	/** null: could not be read. */
	const [count, setCount] = useState<number | null>(0);
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	const refresh = useRef(async () => {
		const n = await draftCount();
		if (alive.current) setCount(n);
	}).current;
	useEffect(() => {
		if (busy) return;
		const look = () =>
			void refresh().catch(() => alive.current && setCount(null));
		look();
		return onStoreChanged("fill_drafts_v1", look);
	}, [busy, refresh]);

	if (count === 0) return null;
	return (
		<button
			type="button"
			className={s.action}
			disabled={busy}
			aria-busy={busy || undefined}
			onClick={() =>
				void act(async () => {
					if (count === null) return refresh();
					const gone = await clearDrafts();
					if (alive.current) setCount(0);
					toast(t("Unfinished forms deleted"), {
						label: t("Undo"),
						run: () =>
							void act(async () => {
								await restoreDrafts(gone);
								await refresh();
							}),
					});
				})
			}
			data-testid="clear-drafts"
		>
			<span className={s.actionText}>
				{t("Delete unfinished forms")}
				<span className={s.hint}>
					{count === null
						? t("Try again")
						: tn(
								count,
								"In {n} document, kept only on this device",
								"In {n} documents, kept only on this device",
							)}
				</span>
			</span>
		</button>
	);
}
