import { formatNumber, t, tn } from "@/lib/i18n";
import type { ReactNode } from "react";
import s from "./ExportSummary.module.css";

// Show the actual order, including duplicates. Joining only the endpoints
// would make “3, 1, 2” look like two pages in reverse. Keep a large, mixed
// selection short. The complete selection is in the field above the line.
export function pageOrder(pages: readonly number[]): string {
	const runs: string[] = [];
	for (let i = 0; i < pages.length; i++) {
		if (runs.length === 4) return `${runs.join(", ")}, …`;
		const first = pages[i];
		while (i + 1 < pages.length && pages[i + 1] === pages[i] + 1) i++;
		const start = formatNumber(first + 1, { useGrouping: false });
		runs.push(
			first === pages[i]
				? start
				: `${start}–${formatNumber(pages[i] + 1, { useGrouping: false })}`,
		);
	}
	return runs.join(", ");
}

type Review = {
	id?: string;
	/** The output count, including repeated pages and all ZIP members. */
	total: number;
	order?: readonly number[];
	merge?: boolean;
	split?: boolean;
	/** Only set when attachments were found. Zero means intentionally omitted. */
	attachments?: number;
	fields?: "kept" | "flattened" | "possible";
	/** Page additions, separate from digital IDs and changed form answers. */
	marks?: number;
	annotations?: boolean;
	/** "boxes": there are black boxes among them, so the copy shows what the
	 * reader has hidden. */
	localMarksExcluded?: boolean | "boxes";
	/** Some pages have a black box: what could still say what is under it
	 * is not in the copy (lib/blackout). */
	blackedOut?: boolean;
	/** Signature and protection warnings must stay in view when collapsed. */
	children?: ReactNode;
};

/** Review the current export choices, without a separate confirmation
 * step. Never infer a clean PDF from an unknown or partial inventory. */
export function ExportSummary({
	id,
	total,
	order,
	merge,
	split,
	attachments,
	fields,
	marks,
	annotations,
	localMarksExcluded,
	blackedOut,
	children,
}: Review) {
	if (!total) return <>{children}</>;
	const details =
		attachments !== undefined || fields || annotations || localMarksExcluded;
	const line = (
		<span aria-live="polite" aria-atomic="true">
			<span data-testid="tool-page-summary">
				{merge
					? tn(total, "{n} page in all", "{n} pages in all")
					: tn(total, "{n} page", "{n} pages")}
				{order && (
					<>
						{" · "}
						<bdi dir="ltr">{pageOrder(order)}</bdi>
					</>
				)}
			</span>
			{split && <> · ZIP · {t("One PDF per page")}</>}
			{attachments !== undefined && (
				<>
					{" · "}
					{split ? t("Attachments per PDF") : t("Attachments")}{" "}
					<bdi>{formatNumber(attachments)}</bdi>
				</>
			)}
			{fields === "flattened" && <> · {t("Form flattened")}</>}
			{fields === "kept" && <> · {t("Form fields kept")}</>}
			{!!marks && (
				<>
					{" · "}
					{t("Page marks")} <bdi>{formatNumber(marks)}</bdi>
				</>
			)}
		</span>
	);
	return (
		<div id={id} className={s.review} data-testid="export-summary">
			{details ? (
				<details data-testid="tool-export-details">
					{/* Modal keyboard navigation includes explicit tab stops. */}
					<summary tabIndex={0}>
						{line} · <span className={s.link}>{t("Details")}</span>
					</summary>
					{fields === "possible" && (
						<p>
							{t("Form answers on the included pages can stay in the copy.")}
						</p>
					)}
					{annotations && (
						<p>{t("Other PDF readers may let people edit these marks.")}</p>
					)}
					{!order && !merge && attachments === undefined && !blackedOut && (
						<p>{t("Attachments can stay in the copy.")}</p>
					)}
					{!blackedOut && (
						<p>
							{t(
								"Document details such as title and author can stay in the copy.",
							)}
						</p>
					)}
				</details>
			) : (
				line
			)}
			{blackedOut && (
				<p data-testid="blacked-out">
					{t(
						"Pages with a black box become pictures. Attached files, and details such as title and author, are left out.",
					)}
				</p>
			)}
			{localMarksExcluded && (
				<p>
					{t("Your local highlights and notes won’t be added to this copy.")}
				</p>
			)}
			{localMarksExcluded === "boxes" && (
				<p data-testid="boxes-excluded">
					{t(
						"Your black boxes won’t be in this copy either: what is under them can be read.",
					)}
				</p>
			)}
			{children}
		</div>
	);
}
