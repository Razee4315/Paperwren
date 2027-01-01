import { formatFromName, formatLabel } from "@/lib/formats";
import { t } from "@/lib/i18n";
import { binaryText, decodePage, parseSavedPage } from "@/lib/mail";
import { looksLikeSavedPage } from "@/lib/markup";
import { type WebPage, cleanPage } from "@/lib/webPage";
import { Button, SheetItem } from "@/ui";
import { Code } from "lucide-react";
import { Suspense, lazy, useEffect, useId, useState } from "react";
import { FlowView, PageBody, missingPictures } from "./FlowView";
import p from "./Page.module.css";
import type { ViewerProps } from "./types";

const TextView = lazy(() => import("./TextView"));

function read(data: ArrayBuffer, prefix: string): WebPage {
	const bytes = new Uint8Array(data);
	const saved = looksLikeSavedPage(binaryText(bytes.subarray(0, 8192)))
		? parseSavedPage(bytes)
		: null;
	return cleanPage(saved?.html ?? decodePage(bytes), {
		prefix,
		find: saved?.picture,
	});
}

/** A file whose name promises something else. A shop's or a school's site
 * answers a download with its sign-in page, and that is what was saved.
 * ("Word" files that are web pages are made so by many programs.) */
function notWhatItSays(name: string): string | null {
	const said = formatFromName(name);
	if (said === "pdf")
		return t(
			"This is a web page, not a PDF. The download probably needed you to sign in.",
		);
	return ["html", "doc", "xls", "unknown"].includes(said)
		? null
		: t(
				"This is a web page, not a {type} file. The download probably needed you to sign in.",
				{ type: formatLabel(said) },
			);
}

/** A web page, saved or sent as a file: its words, tables and the pictures
 * in it on a clean sheet, or its source. Nothing in it runs, and nothing
 * is fetched (lib/webPage.ts). */
export default function HtmlView(props: ViewerProps) {
	const { data, name } = props;
	const prefix = `page-${useId().replace(/[^\w-]/g, "")}-`;
	const [page, setPage] = useState<WebPage | null>(null);
	const [source, setSource] = useState(false);

	useEffect(() => {
		// After the opening screen has been drawn: a long page takes a moment.
		const timer = window.setTimeout(() => setPage(read(data, prefix)));
		return () => window.clearTimeout(timer);
	}, [data, prefix]);

	if (source)
		return (
			<Suspense fallback={null}>
				<TextView {...props} onPage={() => setSource(false)} />
			</Suspense>
		);

	const other = notWhatItSays(name);
	const notes = [
		...(other ? [other] : []),
		...(page?.missing ? [missingPictures()] : []),
	];
	return (
		<FlowView
			{...props}
			testId="page"
			relayout={page}
			notes={notes}
			details={page?.title ? [[t("Title"), page.title]] : undefined}
			menu={(close) => (
				<SheetItem
					icon={<Code size={20} />}
					checked={false}
					onClick={() => {
						close();
						setSource(true);
					}}
					testId="text-source"
				>
					{t("Show source")}
				</SheetItem>
			)}
		>
			{page &&
				(page.empty ? (
					<div className={p.nothing}>
						<p>{t("This file has no readable text.")}</p>
						<Button variant="secondary" onClick={() => setSource(true)}>
							{t("Show source")}
						</Button>
					</div>
				) : (
					<PageBody page={page} />
				))}
		</FlowView>
	);
}
