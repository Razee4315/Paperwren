/**
 * Calendar files (.ics): the events in one, to read. An invitation from a
 * clinic, a ticket, a whole calendar saved as a file.
 *
 * A time in it is written one of three ways: in UTC, in a named place's
 * time, or in no place's (the same hour anywhere). The names are often
 * Windows' own ("Pakistan Standard Time"), which only the rules in the
 * same file explain.
 */

import { decodeText } from "./text";

export interface When {
	/** The moment, when it is known. */
	at: Date | null;
	/** As written, as if it were UTC: year, month, day, hour, minute. */
	local: Date;
	/** A whole day. */
	day: boolean;
	/** The place's time it is in: "" for the reader's own or for none. */
	zone: string;
}

export interface CalendarEvent {
	title: string;
	start: When | null;
	/** The last day of whole days, the end of the rest. */
	end: When | null;
	place: string;
	notes: string;
	organiser: string;
	repeats: boolean;
	cancelled: boolean;
}

const MAX_BYTES = 40 * 1024 * 1024;
const MAX_EVENTS = 5000;
const DAY = 86_400_000;

interface Line {
	name: string;
	params: Record<string, string>;
	value: string;
}

function readLine(text: string): Line | null {
	// "ORGANIZER;CN="Khan: Anna":mailto:a@example.com": a colon in quotes
	// does not end the name.
	let quoted = false;
	let colon = -1;
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '"') quoted = !quoted;
		else if (text[i] === ":" && !quoted) {
			colon = i;
			break;
		}
	}
	if (colon < 1) return null;
	const [name, ...rest] =
		text.slice(0, colon).match(/(?:[^;"]|"[^"]*"?)+/g) ?? [];
	const params: Record<string, string> = {};
	for (const one of rest) {
		const at = one.indexOf("=");
		if (at > 0)
			params[one.slice(0, at).toUpperCase()] = one
				.slice(at + 1)
				.replace(/^"|"$/g, "");
	}
	return {
		name: (name ?? "").split(".").pop()?.toUpperCase() ?? "",
		params,
		value: text.slice(colon + 1),
	};
}

const words = (value: string) =>
	value
		.replace(/\\([nN,;\\])/g, (_, c: string) => (/n/i.test(c) ? "\n" : c))
		.trim();

/** "+0530" in milliseconds. */
function offset(text: string): number | null {
	const found = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(text.trim());
	if (!found) return null;
	const [, sign, h, m, s = "0"] = found;
	const size = (Number(h) * 60 + Number(m)) * 60_000 + Number(s) * 1000;
	return sign === "-" ? -size : size;
}

/** "20270105T090000" as a date whose UTC parts are what is written. */
function parts(text: string): Date | null {
	const found = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?/.exec(
		text.trim(),
	);
	if (!found) return null;
	const [y, mo, d, h = 0, mi = 0, s = 0] = found
		.slice(1)
		.map((n) => Number(n ?? 0));
	const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
	return date.getUTCMonth() === mo - 1 ? date : null;
}

// ---------- time zones ----------

/** One half of a zone's year: from when, and how far from UTC. */
interface Half {
	to: number;
	from: Date;
	/** The month it begins in each year, and the day: "2SU", "-1SU". */
	month?: number;
	week?: number;
	day?: number;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** When a half begins in a year. */
function begins(half: Half, year: number): number {
	const time = half.from.getTime() % DAY;
	if (half.month === undefined || half.day === undefined)
		return (
			Date.UTC(
				year,
				half.month ?? half.from.getUTCMonth(),
				half.from.getUTCDate(),
			) + time
		);
	const week = half.week ?? 1;
	if (week > 0) {
		const first = new Date(Date.UTC(year, half.month, 1));
		const ahead = (half.day - first.getUTCDay() + 7) % 7;
		return first.getTime() + (ahead + (week - 1) * 7) * DAY + time;
	}
	const last = new Date(Date.UTC(year, half.month + 1, 0));
	const back = (last.getUTCDay() - half.day + 7) % 7;
	return last.getTime() - (back + (-week - 1) * 7) * DAY + time;
}

/** How far a zone of the file's own is from UTC at a time written in it. */
function offsetIn(halves: Half[], local: Date): number | null {
	if (!halves.length) return null;
	const at = local.getTime();
	let best: { since: number; to: number } | null = null;
	for (const half of halves)
		for (const year of [local.getUTCFullYear() - 1, local.getUTCFullYear()]) {
			const since =
				half.month === undefined ? half.from.getTime() : begins(half, year);
			if (since <= at && (!best || since > best.since))
				best = { since, to: half.to };
		}
	return (best ?? halves[0]).to;
}

const clocks = new Map<string, Intl.DateTimeFormat | null>();

/** How far a zone the browser knows is from UTC at a moment. */
function offsetOf(zone: string, at: number): number | null {
	let clock = clocks.get(zone);
	if (clock === undefined) {
		try {
			clock = new Intl.DateTimeFormat("en-US", {
				timeZone: zone,
				hourCycle: "h23",
				year: "numeric",
				month: "numeric",
				day: "numeric",
				hour: "numeric",
				minute: "numeric",
				second: "numeric",
			});
		} catch {
			clock = null;
		}
		clocks.set(zone, clock);
	}
	if (!clock) return null;
	const n: Record<string, number> = {};
	for (const { type, value } of clock.formatToParts(at))
		n[type] = Number(value);
	return (
		Date.UTC(n.year, n.month - 1, n.day, n.hour, n.minute, n.second) -
		Math.floor(at / 1000) * 1000
	);
}

/** The moment a clock in `zone` shows `local`. */
function moment(local: Date, zone: string, own?: Half[]): Date | null {
	const written = local.getTime();
	const first = offsetOf(zone, written);
	if (first !== null) {
		// Near a clock change the first answer can be for the wrong side.
		const second = offsetOf(zone, written - first) ?? first;
		return new Date(written - second);
	}
	const fixed = own && offsetIn(own, local);
	return fixed === null || fixed === undefined
		? null
		: new Date(written - fixed);
}

// ---------- events ----------

function readWhen(line: Line, zones: Map<string, Half[]>): When | null {
	const local = parts(line.value);
	if (!local) return null;
	if (line.params.VALUE === "DATE" || !/T/.test(line.value))
		return { at: null, local, day: true, zone: "" };
	if (/Z\s*$/.test(line.value))
		return { at: local, local, day: false, zone: "" };
	const id = line.params.TZID ?? "";
	// "/mozilla.org/20050126_1/Europe/London" ends in a name that is known.
	const zone = /([A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)$/.exec(id)?.[1] ?? id;
	return {
		at: zone ? moment(local, zone, zones.get(id)) : null,
		local,
		day: false,
		zone: zone.replace(/_/g, " "),
	};
}

/** "PT1H30M", "P2D" in milliseconds. */
function duration(text: string): number | null {
	const found =
		/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
			text.trim(),
		);
	if (!found) return null;
	const [w = 0, d = 0, h = 0, m = 0, s = 0] = found
		.slice(1)
		.map((n) => Number(n ?? 0));
	return (w * 7 + d) * DAY + ((h * 60 + m) * 60 + s) * 1000;
}

const later = (when: When, by: number): When => ({
	...when,
	at: when.at && new Date(when.at.getTime() + by),
	local: new Date(when.local.getTime() + by),
});

/** The events of a calendar file, in order of time. A damaged one is
 * read as far as it can be. */
export function parseCalendar(data: ArrayBuffer): CalendarEvent[] {
	const text = decodeText(
		data.byteLength > MAX_BYTES ? data.slice(0, MAX_BYTES) : data,
	);
	// A long line goes on in the next, after one space.
	const lines = text
		.replace(/^\uFEFF/, "")
		.replace(/\r?\n[ \t]/g, "")
		.split(/\r?\n/);

	// The zones first: some files put them after the events.
	const zones = new Map<string, Half[]>();
	let zone: { id: string; halves: Half[] } | null = null;
	let half: Partial<Half> | null = null;
	for (const raw of lines) {
		if (!/^(BEGIN|END|TZID|TZOFFSETTO|DTSTART|RRULE)/i.test(raw)) continue;
		const line = readLine(raw);
		if (!line) continue;
		const value = line.value.trim().toUpperCase();
		if (line.name === "BEGIN" && value === "VTIMEZONE")
			zone = { id: "", halves: [] };
		else if (!zone) continue;
		else if (line.name === "END" && value === "VTIMEZONE") {
			if (zone.id) zones.set(zone.id, zone.halves);
			zone = null;
		} else if (line.name === "BEGIN") half = {};
		else if (line.name === "END") {
			if (half?.to !== undefined && half.from) zone.halves.push(half as Half);
			half = null;
		} else if (line.name === "TZID") zone.id = line.value.trim();
		else if (!half) continue;
		else if (line.name === "TZOFFSETTO") half.to = offset(value) ?? undefined;
		else if (line.name === "DTSTART") half.from = parts(value) ?? undefined;
		else if (line.name === "RRULE") {
			const month = /BYMONTH=(\d+)/.exec(value)?.[1];
			const day = /BYDAY=([+-]?\d+)?([A-Z]{2})/.exec(value);
			if (month) half.month = Number(month) - 1;
			if (day) {
				half.week = Number(day[1] ?? 1);
				half.day = WEEKDAYS.indexOf(day[2]);
			}
		}
	}

	const events: CalendarEvent[] = [];
	let event: (CalendarEvent & { length?: number }) | null = null;
	// An alarm inside an event has words of its own.
	let inside = 0;
	let called = false;
	for (const raw of lines) {
		const line = readLine(raw);
		if (!line) continue;
		const { name, value } = line;
		if (name === "BEGIN") {
			if (/^VEVENT\s*$/i.test(value))
				event = {
					title: "",
					start: null,
					end: null,
					place: "",
					notes: "",
					organiser: "",
					repeats: false,
					cancelled: false,
				};
			else if (event) inside++;
			continue;
		}
		if (name === "END") {
			if (inside) inside--;
			else if (event) {
				const { length, ...done } = event;
				if (done.start && !done.end && length)
					done.end = later(done.start, length);
				// The end of whole days is the day after the last.
				if (done.end?.day) {
					const last = later(done.end, -DAY);
					done.end = done.start && last.local <= done.start.local ? null : last;
				}
				if (events.length < MAX_EVENTS) events.push(done);
				event = null;
			}
			continue;
		}
		if (!event) {
			if (name === "METHOD" && /^CANCEL/i.test(value)) called = true;
			continue;
		}
		if (inside) continue;
		if (name === "SUMMARY") event.title = words(value);
		else if (name === "DTSTART") event.start = readWhen(line, zones);
		else if (name === "DTEND") event.end = readWhen(line, zones);
		else if (name === "DURATION") event.length = duration(value) ?? undefined;
		else if (name === "LOCATION") event.place = words(value);
		else if (name === "DESCRIPTION") event.notes = words(value);
		else if (name === "RRULE" || name === "RDATE") event.repeats = true;
		else if (name === "STATUS") event.cancelled = /^CANCELLED/i.test(value);
		else if (name === "ORGANIZER") {
			const address = value.trim().replace(/^mailto:/i, "");
			const person = line.params.CN ?? "";
			event.organiser =
				person && person !== address ? `${person}\n${address}` : address;
		}
	}
	const time = ({ start }: CalendarEvent) =>
		start ? (start.at ?? start.local).getTime() : 0;
	return events
		.map((one) => (called ? { ...one, cancelled: true } : one))
		.sort((a, b) => time(a) - time(b));
}
