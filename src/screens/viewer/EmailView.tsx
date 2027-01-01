import { formatBytes, requestForBytes } from "@/lib/backend";
import { explainFailure } from "@/lib/errors";
import { formatFromName } from "@/lib/formats";
import { formatDate, t, uiDir } from "@/lib/i18n";
import { type Mail, type MailFile, type Person, parseMail } from "@/lib/mail";
import { type WebPage, cleanPage } from "@/lib/webPage";
import { Button, ErrorArt, FileIcon, StateView, toast } from "@/ui";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { ViewerFileContext } from "./FileMenu";
import { FlowView, PageBody, missingPictures } from "./FlowView";
import p from "./Page.module.css";
import type { ViewerProps } from "./types";

interface Opened {
	mail: Mail;
	/** The message as a page; null when it is only plain words. */
	page: WebPage | null;
}

async function read(
	data: ArrayBuffer,
	format: string,
	prefix: string,
): Promise<Opened | null> {
	const bytes = new Uint8Array(data);
	let mail: Mail | null;
	if (format === "msg") {
		const { parseOutlook } = await import("@/lib/outlook");
		mail = parseOutlook(bytes);
	} else mail = parseMail(bytes);
	if (!mail) return null;
	const page = mail.html
		? cleanPage(mail.html, { prefix, find: mail.picture, mail: true })
		: null;
	return { mail, page: page?.empty ? null : page };
}

/** How many names are shown before the rest are asked for. */
const FEW = 3;

/** Who it is from or to. The address is always there: a name alone can be
 * anyone's. */
function People({ label, list }: { label: string; list: Person[] }) {
	const [all, setAll] = useState(false);
	if (!list.length) return null;
	const rest = list.length - FEW;
	return (
		<div>
			<dt>{label}</dt>
			<dd>
				{list.map((one, i) => (
					<span
						key={i}
						className={p.person}
						hidden={!all && rest >= 2 && i >= FEW}
					>
						{one.name && <bdi>{one.name}</bdi>}{" "}
						{one.address && (
							<bdi className={one.name ? p.address : undefined}>
								{one.address}
							</bdi>
						)}
					</span>
				))}
				{!all && rest >= 2 && (
					<button
						type="button"
						className={p.rest}
						onClick={() => setAll(true)}
						data-testid="email-more-people"
					>
						{t("Show {n} more", { n: rest })}
					</button>
				)}
			</dd>
		</div>
	);
}

function Files({
	list,
	onOpen,
}: {
	list: MailFile[];
	onOpen: (file: MailFile) => void;
}) {
	if (!list.length) return null;
	return (
		<section className={p.files} aria-label={t("Attachments")} dir={uiDir()}>
			<h2>{t("Attachments")}</h2>
			<ul>
				{list.map((file, i) => (
					<li key={i}>
						<button
							type="button"
							onClick={() => onOpen(file)}
							data-testid="email-attachment"
						>
							<FileIcon format={formatFromName(file.name)} size={28} />
							<span>
								<bdi>{file.name}</bdi>
								{file.size > 0 && <small>{formatBytes(file.size)}</small>}
							</span>
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}

/** An email as a file (.eml, .msg): who, when, the message, and the files
 * that came with it. To read only: nothing is sent, and the sender is not
 * told that it was opened, as nothing is fetched (lib/webPage.ts). */
export default function EmailView(props: ViewerProps) {
	const { data, format, onClose, onBroken } = props;
	const prefix = `mail-${useId().replace(/[^\w-]/g, "")}-`;
	const [opened, setOpened] = useState<Opened | null>(null);
	const [failed, setFailed] = useState<{ fault?: unknown } | null>(null);
	const viewing = useContext(ViewerFileContext);
	const broken = useRef(onBroken);
	broken.current = onBroken;

	useEffect(() => {
		let alive = true;
		const fail = (fault?: unknown) => {
			if (!alive) return;
			setFailed({ fault });
			broken.current?.();
		};
		// After the opening screen has been drawn.
		const timer = window.setTimeout(() => {
			read(data, format, prefix)
				.then((found) => {
					if (!found) fail();
					else if (alive) setOpened(found);
				})
				.catch(fail);
		});
		return () => {
			alive = false;
			window.clearTimeout(timer);
		};
	}, [data, format, prefix]);

	const openFile = (file: MailFile) => {
		try {
			viewing?.openOver?.(requestForBytes(file.name, file.read()));
		} catch {
			toast(t("{name} couldn't be read", { name: file.name }));
		}
	};

	if (failed)
		return (
			<StateView
				icon={<ErrorArt />}
				title={t("Can't open this file")}
				action={<Button onClick={onClose}>{t("Close")}</Button>}
				testId="email-error"
			>
				{explainFailure(
					failed.fault,
					t("The file is damaged or uses a variant Paperwren can't read."),
				)}
			</StateView>
		);

	const mail = opened?.mail;
	const page = opened?.page;
	return (
		<FlowView
			{...props}
			testId="email"
			relayout={opened}
			notes={page?.missing ? [missingPictures()] : []}
		>
			{mail && (
				<>
					<header className={p.head}>
						<h1 dir="auto">{mail.subject || t("No subject")}</h1>
						<dl dir={uiDir()}>
							<People label={t("From")} list={mail.from} />
							<People label={t("To")} list={mail.to} />
							<People label={t("Cc")} list={mail.cc} />
							{mail.date && (
								<div>
									<dt>{t("Date")}</dt>
									<dd data-testid="email-date">
										{formatDate(mail.date, {
											weekday: "short",
											day: "numeric",
											month: "short",
											year: "numeric",
											hour: "numeric",
											minute: "2-digit",
										})}
									</dd>
								</div>
							)}
						</dl>
					</header>
					<Files list={mail.files} onOpen={openFile} />
					{mail.locked ? (
						<p className={p.aside} dir={uiDir()}>
							{t(
								"This email is encrypted. Only the app it was sent to can show what it says.",
							)}
						</p>
					) : page ? (
						<PageBody page={page} />
					) : mail.text.trim() ? (
						<pre className={p.words}>{mail.text}</pre>
					) : (
						<p className={p.aside} dir={uiDir()}>
							{t("This email has no text.")}
						</p>
					)}
				</>
			)}
		</FlowView>
	);
}
