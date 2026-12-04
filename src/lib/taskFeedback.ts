import { useSyncExternalStore } from "react";

const pending = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Jobs outlive the menu that started them; repeat presses share the job. */
export function withFeedback<T>(
	key: string,
	action: () => Promise<T>,
): Promise<T> {
	const previous = pending.get(key);
	if (previous) return previous as Promise<T>;
	const job = Promise.resolve()
		.then(action)
		.finally(() => {
			pending.delete(key);
			notify();
		});
	pending.set(key, job);
	notify();
	return job;
}

/** Asks under way inside a job: the reader is answering, not waiting. */
let asking = 0;

/** Run `ask` (a dialog the job needs an answer from) without the job's
 * "Loading" status showing over it. */
export async function askingReader<T>(ask: () => Promise<T>): Promise<T> {
	asking++;
	notify();
	try {
		return await ask();
	} finally {
		asking--;
		notify();
	}
}

export function usePendingTasks() {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		() => pending.size > asking,
	);
}
