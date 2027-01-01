import { type FileRef, backend } from "@/lib/backend";
import { isDesktop } from "@/lib/env";
import { type OtherKind, mayHandOn, otherMime } from "@/lib/fileKinds";
import { t } from "@/lib/i18n";
import { withFeedback } from "@/lib/taskFeedback";
import type { OpenRequest } from "@/lib/types";
import { Button, toast } from "@/ui";
import { useMemo } from "react";
import { saveCopyOf } from "./FileActions";

/**
 * The way on with a file Paperwren can't open: another app, or its folder;
 * and out of the email or ZIP it lies in, as a file of its own. Only what
 * this device can do with it, and never a way to run a program.
 */
export function Elsewhere({
	request,
	kind,
}: {
	request: OpenRequest;
	kind: OtherKind | undefined;
}) {
	const file = useMemo<FileRef>(
		() => ({
			name: request.name,
			format: "unknown",
			reopen: request.reopen,
			other: {
				mime: otherMime(kind),
				handOn: mayHandOn(request.name, kind, isDesktop),
			},
		}),
		[request, kind],
	);
	const can = backend.abilities(file);
	// The shell touches no program at all, not even to show where it is
	// (open.rs).
	const safe = kind !== "program" && kind !== "disk";
	const inside = request.reopen.kind === "memory" && safe;
	const run = (action: () => Promise<void>, failure: string) => {
		withFeedback(`handoff-${JSON.stringify(file.reopen)}`, action).catch(() =>
			toast(failure),
		);
	};
	return (
		<>
			{can.reveal && safe && (
				<Button
					variant="ghost"
					onClick={() =>
						run(() => backend.reveal(file), t("Couldn't show the folder"))
					}
					data-testid="error-reveal"
				>
					{t("Show in folder")}
				</Button>
			)}
			{can.openWith && (
				<Button
					variant="secondary"
					onClick={() =>
						run(
							() => backend.openWith(file),
							t("No other app can open this file"),
						)
					}
					data-testid="error-open-with"
				>
					{t("Open in another app")}
				</Button>
			)}
			{inside && (can.saveCopy || can.share) && (
				<Button
					variant="secondary"
					onClick={() =>
						run(
							() => (can.saveCopy ? saveCopyOf(file) : backend.share(file)),
							t(
								"Couldn't save a copy. Try another folder, or free some space.",
							),
						)
					}
					data-testid="error-save"
				>
					{can.saveCopy || can.shareIsDownload ? t("Save a copy") : t("Share")}
				</Button>
			)}
		</>
	);
}
