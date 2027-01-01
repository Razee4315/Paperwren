import { describe, expect, it } from "vitest";
import { parseCalendar } from "../calendar";

const calendar = (...lines: string[]) =>
	parseCalendar(
		new TextEncoder().encode(
			["BEGIN:VCALENDAR", ...lines, "END:VCALENDAR"].join("\r\n"),
		).buffer as ArrayBuffer,
	);
const event = (...lines: string[]) =>
	calendar("BEGIN:VEVENT", ...lines, "END:VEVENT")[0];

/** Outlook's own name for a zone, explained in the file. */
const EUROPE = [
	"BEGIN:VTIMEZONE",
	"TZID:W. Europe Standard Time",
	"BEGIN:STANDARD",
	"DTSTART:16010101T030000",
	"TZOFFSETTO:+0100",
	"RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10",
	"END:STANDARD",
	"BEGIN:DAYLIGHT",
	"DTSTART:16010101T020000",
	"TZOFFSETTO:+0200",
	"RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3",
	"END:DAYLIGHT",
	"END:VTIMEZONE",
];

describe("a calendar file", () => {
	it("reads what an event says, without its alarm's words", () => {
		const read = event(
			'ORGANIZER;CN="Dr. Khan: Front desk":mailto:desk@example.com',
			"DTSTART:20260305T140000Z",
			"DTEND:20260305T143000Z",
			"SUMMARY:Check-up\\, second visit",
			"LOCATION:Main Street 12\\nFloor 2",
			"DESCRIPTION:Bring your card\\; wat",
			" er is fine.",
			"RRULE:FREQ=WEEKLY",
			"BEGIN:VALARM",
			"DESCRIPTION:Reminder",
			"END:VALARM",
		);
		expect(read).toMatchObject({
			title: "Check-up, second visit",
			place: "Main Street 12\nFloor 2",
			notes: "Bring your card; water is fine.",
			organiser: "Dr. Khan: Front desk\ndesk@example.com",
			repeats: true,
			cancelled: false,
		});
		expect(read.start?.at?.toISOString()).toBe("2026-03-05T14:00:00.000Z");
		expect(read.start?.zone).toBe("");
	});

	it("knows the moment in a place's time, summer and winter", () => {
		const at = (line: string) => event(line).start?.at?.toISOString();
		expect(at("DTSTART;TZID=America/New_York:20260307T120000")).toBe(
			"2026-03-07T17:00:00.000Z",
		);
		// The clocks went forward in the night.
		expect(at("DTSTART;TZID=America/New_York:20260308T120000")).toBe(
			"2026-03-08T16:00:00.000Z",
		);
		const named = (time: string) =>
			calendar(
				...EUROPE,
				"BEGIN:VEVENT",
				`DTSTART;TZID=W. Europe Standard Time:${time}`,
				"END:VEVENT",
			)[0].start;
		expect(named("20260115T100000")?.at?.toISOString()).toBe(
			"2026-01-15T09:00:00.000Z",
		);
		expect(named("20260715T100000")?.at?.toISOString()).toBe(
			"2026-07-15T08:00:00.000Z",
		);
		// 29 March 2026, two hours after the change.
		expect(named("20260329T040000")?.at?.toISOString()).toBe(
			"2026-03-29T02:00:00.000Z",
		);
	});

	it("does not guess at a zone it cannot know, or at none", () => {
		const unknown = event("DTSTART;TZID=Office clock:20260305T090000").start;
		expect(unknown?.at).toBeNull();
		expect(unknown?.zone).toBe("Office clock");
		expect(unknown?.local.toISOString()).toBe("2026-03-05T09:00:00.000Z");
		expect(event("DTSTART:20260305T090000").start).toMatchObject({
			at: null,
			zone: "",
		});
	});

	it("ends whole days on the last of them", () => {
		const holiday = event(
			"DTSTART;VALUE=DATE:20260401",
			"DTEND;VALUE=DATE:20260404",
		);
		expect(holiday.start?.day).toBe(true);
		expect(holiday.end?.local.toISOString()).toBe("2026-04-03T00:00:00.000Z");
		expect(
			event("DTSTART;VALUE=DATE:20260401", "DTEND;VALUE=DATE:20260402").end,
		).toBeNull();
	});

	it("says when one is called off, and puts them in order", () => {
		const list = calendar(
			"METHOD:CANCEL",
			"BEGIN:VEVENT",
			"SUMMARY:Later",
			"DTSTART:20260306T090000Z",
			"DURATION:PT1H30M",
			"END:VEVENT",
			"BEGIN:VEVENT",
			"SUMMARY:Sooner",
			"DTSTART:20260305T090000Z",
			"END:VEVENT",
		);
		expect(list.map((e) => e.title)).toEqual(["Sooner", "Later"]);
		expect(list.every((e) => e.cancelled)).toBe(true);
		expect(list[1].end?.at?.toISOString()).toBe("2026-03-06T10:30:00.000Z");
	});

	it("has none in a file without any", () => {
		expect(calendar()).toEqual([]);
	});
});
