/**
 * Per-key serialized async writes (audit 15.1): rapid open/position/
 * pin events must never complete out of order and let a stale array
 * win the persisted state. Each key has one chained queue.
 */

/** An absent key has a value of null. Omitting the check is different. */
export interface ExpectedValue {
	value: unknown;
}

export class StoreChanged extends Error {}

/** Compare JSON snapshots as the native store does. An object can come
 * back with its keys in a different order. Optional properties that
 * were undefined on write are absent from the saved JSON. */
export function sameStoredValue(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
			return false;
		for (let i = 0; i < a.length; i++)
			if (!sameStoredValue(a[i] ?? null, b[i] ?? null)) return false;
		return true;
	}
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	let count = 0;
	for (const key of Object.keys(left)) {
		if (left[key] === undefined) continue;
		if (
			!Object.prototype.hasOwnProperty.call(right, key) ||
			!sameStoredValue(left[key], right[key])
		)
			return false;
		count++;
	}
	for (const key of Object.keys(right)) if (right[key] !== undefined) count--;
	return count === 0;
}

type Write = (
	key: string,
	value: unknown,
	expected?: ExpectedValue,
) => Promise<void>;

/** One queue per key; a write that fails is reported to its caller, and
 * the writes after it for that key still run. */
export function createCheckedWriter(write: Write): Write {
	const queues = new Map<string, Promise<void>>();
	return (key, value, expected) => {
		const previous = queues.get(key) ?? Promise.resolve();
		const next = previous.then(() => write(key, value, expected));
		// A failed write must not poison the chain for the key.
		queues.set(
			key,
			next.catch(() => {}),
		);
		return next;
	};
}

/** The same, with failures kept quiet. */
export function createSerializedWriter(write: Write): Write {
	const checked = createCheckedWriter(write);
	return (key, value, expected) =>
		checked(key, value, expected).catch(() => {});
}
