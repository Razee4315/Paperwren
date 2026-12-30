import { formatDate, t } from "./i18n";

let dayCache: {
	minute: number;
	today: string;
	yesterday: string;
	year: number;
} | null = null;

export function dayInfo(now: number) {
	const minute = Math.floor(now / 60_000);
	if (dayCache && dayCache.minute === minute) return dayCache;
	const today = new Date(now);
	// The previous local day may be 23 or 25 hours away. Noon also
	// avoids a clock change at midnight.
	const yesterday = new Date(now);
	yesterday.setHours(12, 0, 0, 0);
	yesterday.setDate(today.getDate() - 1);
	dayCache = {
		minute,
		today: today.toDateString(),
		yesterday: yesterday.toDateString(),
		year: today.getFullYear(),
	};
	return dayCache;
}

export function relativeTime(ts: number, now = Date.now()): string {
	if (!ts) return "";
	const d = new Date(ts);
	const { today, yesterday, year } = dayInfo(now);
	const day = d.toDateString();
	if (day === today)
		return formatDate(d, { hour: "numeric", minute: "2-digit" });
	if (day === yesterday) return t("Yesterday");
	return formatDate(d, {
		month: "short",
		day: "numeric",
		year: d.getFullYear() === year ? undefined : "numeric",
	});
}
