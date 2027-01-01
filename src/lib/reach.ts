/**
 * Calling or writing to someone from their card. Paperwren does neither:
 * it hands the number to the phone's own dialler, or the address to its
 * mail app, and that app waits for the person there. Nothing goes online
 * from here, and Android asks no permission for it.
 *
 * The card came from somebody else, so what is handed over is made anew
 * here from the digits or the address alone. A dialler may act on a code
 * by itself ("*#06#", or one that wipes a phone), so nothing with a star,
 * a hash or a letter in it is ever offered. The shell checks again
 * (MainActivity.kt, reach).
 */

/** Digits as Arabic, Persian and Urdu write them. */
const digit = (c: string) =>
	String((c.codePointAt(0) ?? 0) - (c < "\u06f0" ? 0x0660 : 0x06f0));

/** A number as the dialler takes it, "+922112345678", or null for one
 * that is not plainly a phone number. */
export function callable(value: string, types: string[] = []): string | null {
	// A fax answers with a whistle.
	if (types.includes("fax") && !types.includes("voice")) return null;
	const number = value
		.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit)
		// Marks that only set its direction, as phones put around it.
		.replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, "")
		.trim()
		// "+44 (0)20 7946 0000": the zero is for calls inside the country.
		.replace(/^(\+[\d\s.-]*)\(0\)/, "$1")
		.replace(/[\s.()/\u2010-\u2015\u2212-]/g, "");
	return /^\+?\d{3,20}$/.test(number) ? number : null;
}

/** An address a mail app can write to, or null. */
export function writable(value: string): string | null {
	const address = value
		.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
		.trim()
		.replace(/^mailto:/i, "");
	return address.length <= 254 &&
		/^[\w.%+'-]{1,64}@[a-z\d-]+(\.[a-z\d-]+)+$/i.test(address)
		? address
		: null;
}

/** Whether there is anything to hand over to: the Android app. */
export const canReach = () => !!window.__paperwrenAndroidExtras?.reach;

/** Opens the dialler or the mail app. False where the phone has none. */
export function reach(kind: "tel" | "mailto", to: string): boolean {
	try {
		return window.__paperwrenAndroidExtras?.reach?.(kind, to) === true;
	} catch {
		return false;
	}
}
