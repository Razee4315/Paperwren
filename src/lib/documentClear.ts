import { type StoredRecord, readStoredRecord } from "./storedValue";

type Group = "marks" | "reads";
type Journal = { generation: number; pending: string[] };
const prefix = (group: Group) => (group === "marks" ? "marks_" : "read_");
const validKey = (key: unknown) =>
	typeof key === "string" && /^[a-f0-9]{32}$/.test(key);

function journal(group: Group) {
	return readStoredRecord(`${group}_clear_v1`, (raw): Journal | null => {
		if (raw === null) return null;
		const value = raw as Journal;
		if (
			!Number.isSafeInteger(value.generation) ||
			value.generation < 0 ||
			!Array.isArray(value.pending) ||
			!value.pending.every(validKey)
		)
			throw new Error("Invalid deletion record");
		return value;
	});
}

/** Call under withDocumentWrites before accessing the group. Only IDs
 * survive an interrupted deletion. Replaying the same removals is safe. */
export async function recoverClear(group: Group): Promise<number> {
	const log = await journal(group);
	const prior = log.value;
	if (!prior) return 0;
	if (prior.pending.length) {
		const ids = new Set(prior.pending);
		const index = await readStoredRecord(`${group}_v1`, (raw) => {
			if (raw === null) return [];
			if (
				!Array.isArray(raw) ||
				raw.some((row) => !validKey(group === "marks" ? row?.key : row))
			)
				throw new Error("Invalid document list");
			return raw;
		});
		for (const id of ids) {
			const body = await readStoredRecord(prefix(group) + id, (value) => value);
			if (body.value !== null) {
				// A different window may already have finished replay
				// and saved new work under the same content key.
				await log.assertCurrent();
				await body.replace(null);
			}
		}
		await log.assertCurrent();
		await index.replace(
			index.value.filter((row) => !ids.has(group === "marks" ? row.key : row)),
		);
		await log.replace({ generation: prior.generation, pending: [] });
	}
	return prior.generation;
}

/** Preflight is complete before the first write. An ordinary failure
 * restores the previous values. If restoration itself fails, the IDs
 * remain for the next visit to finish the requested deletion. */
export async function clearDocuments<T, Row>(
	group: Group,
	expected: number,
	index: StoredRecord<Row[]>,
	bodies: Array<{ key: string; record: StoredRecord<T | null> }>,
) {
	const log = await journal(group);
	const before = log.value;
	if (before?.pending.length || (before?.generation ?? 0) !== expected)
		throw new Error("Deletion changed");
	await index.assertCurrent();
	const generation = expected + 1;
	if (!Number.isSafeInteger(generation)) throw new Error("Invalid generation");
	const pending = bodies.map(({ key }) => key);
	await log.replace({ generation, pending });
	const undo: Array<() => Promise<void>> = [];
	try {
		for (const { record } of bodies) {
			const previous = record.value;
			if (!previous) continue;
			await record.replace(null);
			undo.push(() => record.replace(previous));
		}
		const list = index.value;
		await index.replace([]);
		undo.push(() => index.replace(list));
		await log.replace({ generation, pending: [] });
	} catch (error) {
		// Another window may already have completed this intent.
		// A rollback must not resurrect the documents it cleared.
		await log.assertCurrent();
		let restored = true;
		for (const back of undo.reverse()) {
			try {
				await back();
			} catch {
				restored = false;
			}
		}
		if (restored) await log.replace(before).catch(() => {});
		throw error;
	}
}
