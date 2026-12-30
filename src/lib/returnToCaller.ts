/** A committed navigation owns the hand-off until the last store write.
 * Both Android Back and the viewer arrow use the same pending request. */
export function createCallerReturn() {
	let pending = false;
	return async (
		flush: () => Promise<boolean>,
		current: () => boolean,
		leave: () => void,
		failed: () => void,
	) => {
		if (pending || !current()) return;
		pending = true;
		try {
			const saved = await flush();
			if (!current()) return;
			if (saved) leave();
			else failed();
		} catch {
			if (current()) failed();
		} finally {
			pending = false;
		}
	};
}
