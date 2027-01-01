import { holdWindow } from "@/lib/closeGuard";
import {
	type Ask,
	type SaveFirst,
	askLeave,
	guardedScopes,
	onGuardsChange,
	setDefaultAsk,
} from "@/state/leave";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LeaveDialog } from "./LeaveDialog";

/**
 * The "Leave without saving?" of a guard with no question of its own
 * (state/leave), and the window's close held while anything would be
 * lost. `show` brings the document a question is about into view.
 */
export function LeaveHost({ show }: { show?: (scope: string) => void }) {
	const [asking, setAsking] = useState<{
		go: () => void;
		save?: SaveFirst;
	} | null>(null);
	const [saving, setSaving] = useState(false);
	const savingNow = useRef(false);
	useEffect(() => {
		const ask: Ask = (go, _cancel, save) => setAsking({ go, save });
		setDefaultAsk(ask);
		return () => setDefaultAsk(null);
	}, []);
	const saveFirst = async () => {
		if (!asking?.save || savingNow.current) return;
		savingNow.current = true;
		setSaving(true);
		try {
			// Kept: on with the leaving. Otherwise the work stays as it was.
			if (await asking.save()) asking.go();
		} catch {
			// Said by whoever could not save it.
		} finally {
			savingNow.current = false;
			setSaving(false);
			setAsking(null);
		}
	};

	const showRef = useRef(show);
	showRef.current = show;
	const held = useSyncExternalStore(
		onGuardsChange,
		() => guardedScopes() !== "",
	);
	useEffect(() => {
		if (!held) return;
		return holdWindow((close) =>
			askLeave(null, close, (scope) => showRef.current?.(scope)),
		);
	}, [held]);

	return (
		<LeaveDialog
			open={asking !== null}
			onKeep={() => setAsking(null)}
			onDiscard={() => {
				const go = asking?.go;
				setAsking(null);
				go?.();
			}}
			onSave={asking?.save && (() => void saveFirst())}
			saving={saving}
			testId="leave"
			saveTestId="leave-save"
			discardTestId="leave-discard"
		/>
	);
}
