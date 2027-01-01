import { type When, parseCalendar } from "@/lib/calendar";
import { isolate, locale, t, tn, uiDir } from "@/lib/i18n";
import { sheet } from "@/lib/print";
import { hintFor } from "@/lib/shortcuts";
import { IconButton, toast } from "@/ui";
import { Copy, Search } from "lucide-react";
import { useMemo, useRef } from "react";
import s from "./Contacts.module.css";
import { FindBar, Shell } from "./Shell";
import shellStyles from "./Shell.module.css";
import { useScrollMemory } from "./hooks";
import type { ViewerProps } from "./types";
import { useDomFind } from "./useDomFind";

const clocks = new Map<string, Intl.DateTimeFormat>();

/** From a start to an end, as the reader's language writes it: a day
 * that is the same for both is said once. `written`: the date holds what
 * the file says as if it were UTC (lib/calendar.ts), so it is read back
 * the same way, whatever place's time it is. */
function span(
	start: Date,
	end: Date | null,
	day: boolean,
	written: boolean,
): string {
	const id = `${locale()}|${day}|${written}`;
	let clock = clocks.get(id);
	if (!clock) {
		clock = new Intl.DateTimeFormat(locale(), {
			weekday: "long",
			day: "numeric",
			month: "long",
			year: "numeric",
			...(day ? {} : { hour: "numeric", minute: "2-digit" }),
			...(written ? { timeZone: "UTC" } : {}),
		});
		clocks.set(id, clock);
	}
	return end && end > start
		? clock.formatRange(start, end)
		: clock.format(start);
}

/** When an event is. One in another place's time is given in that time,
 * as the ticket or the invitation says it, and then in the reader's. */
function times(start: When, end: When | null): string[] {
	const there = span(start.local, end?.local ?? null, start.day, true);
	if (start.day) return [there];
	const mine = start.at && span(start.at, end?.at ?? null, false, false);
	if (!start.zone) return [mine ?? there];
	return [
		`${there} (${isolate(start.zone)})`,
		...(mine && mine !== there
			? [t("In your time: {when}", { when: mine })]
			: []),
	];
}

function copy(value: string) {
	if (!navigator.clipboard) {
		toast(t("Couldn't copy. Please try again."));
		return;
	}
	navigator.clipboard
		.writeText(value)
		.then(() => toast(t("Copied")))
		.catch(() => toast(t("Couldn't copy. Please try again.")));
}

/** A calendar file (.ics): each event a card, as a contact is
 * (ContactsView.tsx). A tap copies a detail; nothing is added to any
 * calendar. */
export default function CalendarView({
	data,
	name,
	format,
	onClose,
	active,
	position,
	onPosition,
}: ViewerProps) {
	const events = useMemo(() => parseCalendar(data), [data]);
	const scroller = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const find = useDomFind(content, scroller);
	useScrollMemory(scroller, true, position, onPosition, 1);
	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			progressOf={scroller}
			onFind={find.start}
			onPrint={(root) => {
				const clone = content.current?.cloneNode(true);
				if (clone) root.appendChild(sheet(clone));
			}}
			actions={
				<IconButton
					label={t("Find in document")}
					shortcut={hintFor("find")}
					onClick={() => find.start()}
					active={find.open}
				>
					<Search size={20} />
				</IconButton>
			}
			pager={
				<span className={shellStyles.meta}>
					{tn(events.length, "{n} event", "{n} events")}
				</span>
			}
			find={
				find.open ? (
					<FindBar
						state={find.state}
						onQuery={find.setQuery}
						onStep={find.step}
						onClose={find.close}
						options={find.options}
						onOptions={find.setOptions}
					/>
				) : undefined
			}
		>
			<div
				ref={scroller}
				className={s.scroll}
				dir={uiDir()}
				data-testid="calendar-scroll"
			>
				<div
					ref={content}
					className={s.list}
					data-finding={find.open || undefined}
				>
					{!events.length && (
						<p className={shellStyles.sideEmpty}>{t("No events found")}</p>
					)}
					{events.map((event, index) => {
						const when = event.start ? times(event.start, event.end) : [];
						if (event.repeats) when.push(t("Repeats"));
						const fields: Array<[string, string]> = [
							[t("When"), when.join("\n")],
							[t("Place"), event.place],
							[t("Organiser"), event.organiser],
							[t("Note"), event.notes],
						];
						return (
							<article
								key={index}
								className={s.card}
								data-testid="calendar-event"
							>
								<div className={s.heading}>
									<h2 dir="auto">
										{event.cancelled && (
											<small className={s.label}>{t("Cancelled")}</small>
										)}
										<button
											type="button"
											className={s.name}
											onClick={() => copy(event.title)}
											title={t("Copy")}
										>
											{event.title || t("Event without a name")}
										</button>
									</h2>
								</div>
								{fields
									.filter(([, value]) => value)
									.map(([label, value]) => (
										<button
											type="button"
											key={label}
											className={s.field}
											onClick={() => copy(value)}
											title={t("Copy")}
										>
											<span className={s.label}>{label}</span>
											<span className={s.value} dir="auto">
												{value}
											</span>
											<Copy size={15} className={s.copy} aria-hidden="true" />
										</button>
									))}
							</article>
						);
					})}
				</div>
			</div>
		</Shell>
	);
}
