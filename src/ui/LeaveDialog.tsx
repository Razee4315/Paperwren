import { isDesktop } from "@/lib/env";
import { t } from "@/lib/i18n";
import type { ReactNode } from "react";
import { Button } from "./Button";
import s from "./LeaveDialog.module.css";
import { Dialog } from "./Overlay";

/**
 * "Leave without saving?", with the same look and order wherever work
 * would be lost: saving it first, going on with it next, and throwing it
 * away apart from both.
 *
 * It stays open while it saves. What holds the leaving (state/leave) takes
 * the question going away for "Keep editing", so whoever shows it calls
 * the leaving first and closes it after.
 */
export function LeaveDialog({
	open,
	onKeep,
	onDiscard,
	onSave,
	saving = false,
	waiting = false,
	children,
	testId,
	discardTestId,
	saveTestId,
}: {
	open: boolean;
	/** Keep editing, and every way of putting the question away. */
	onKeep: () => void;
	onDiscard: () => void;
	/** Left out where saving is not one clear action. */
	onSave?: () => void;
	saving?: boolean;
	/** Saving can't begin yet (a page is still being read). */
	waiting?: boolean;
	/** What is lost, if it is not the usual words. */
	children?: ReactNode;
	testId?: string;
	discardTestId?: string;
	saveTestId?: string;
}) {
	const save = onSave && (
		<Button
			key="save"
			onClick={onSave}
			disabled={saving || waiting}
			aria-busy={saving || waiting || undefined}
			data-testid={saveTestId}
		>
			{saving ? t("Saving…") : t("Save a copy")}
		</Button>
	);
	const keep = (
		<Button
			key="keep"
			variant={save ? "secondary" : "primary"}
			disabled={saving}
			onClick={onKeep}
		>
			{t("Keep editing")}
		</Button>
	);
	const discard = (
		<Button
			key="discard"
			variant="danger"
			className={s.discard}
			disabled={saving}
			onClick={onDiscard}
			data-testid={discardTestId}
		>
			{t("Leave without saving")}
		</Button>
	);
	return (
		<Dialog
			open={open}
			title={t("Leave without saving?")}
			onClose={() => !saving && onKeep()}
			alert
			wide={isDesktop && !!save}
			testId={testId}
			actions={
				<div className={s.choices}>
					{/* A desktop's main button ends the row; a phone's comes first. */}
					{isDesktop ? [discard, keep, save] : [save, keep, discard]}
				</div>
			}
		>
			{children ?? t("Your changes are lost unless you save a copy.")}
		</Dialog>
	);
}
