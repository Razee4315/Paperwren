/** One page owns each request. An activity restored with the old token
 * cannot complete a new page's request, even when both are its first. */
type Callback =
	| "__paperwrenSameDocument"
	| "__paperwrenPhoto"
	| "__paperwrenRead"
	| "__paperwrenImported"
	| "__paperwrenFolder"
	| "__paperwrenFolderList"
	| "__paperwrenSaved"
	| "__paperwrenRenamed"
	| "__paperwrenPicked";

const owner = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
let sequence = 0;
export function androidToken(kind: string) {
	return `${kind}-${owner}-${++sequence}`;
}

interface Pending {
	callback: Callback;
	done: (value: unknown) => void;
}

const pending = new Map<string, Pending>();

export function cancelAndroidCall(token: string) {
	const call = pending.get(token);
	pending.delete(token);
	call?.done(null);
}

export function androidCallWithToken<T>(
	callback: Callback,
	token: string,
	start: () => boolean,
	timeoutMs?: number,
): Promise<T | null> {
	if (pending.has(token)) return Promise.resolve(null);
	// A recreated page can inherit a callback that closes over its old
	// owner. Every current request shares this module's pending map.
	window[callback] = (replyToken: string, value: unknown) => {
		const call = pending.get(replyToken);
		if (!call || call.callback !== callback) return;
		pending.delete(replyToken);
		try {
			if (
				callback === "__paperwrenSaved" ||
				callback === "__paperwrenPicked" ||
				callback === "__paperwrenFolder"
			)
				window.__paperwrenAndroidExtras?.acceptPicker?.(replyToken);
		} catch {
			// The page already owns the reply. Never replay an accepted write.
		} finally {
			call.done(value);
		}
	};
	return new Promise((resolve) => {
		const timer = timeoutMs
			? window.setTimeout(() => cancelAndroidCall(token), timeoutMs)
			: undefined;
		pending.set(token, {
			callback,
			done: (value) => {
				if (timer !== undefined) window.clearTimeout(timer);
				resolve((value as T) ?? null);
			},
		});
		try {
			if (!start()) cancelAndroidCall(token);
		} catch {
			cancelAndroidCall(token);
		}
	});
}

export function androidCall<T>(
	callback: Callback,
	start: (token: string) => boolean,
	timeoutMs?: number,
): Promise<T | null> {
	const token = androidToken(callback);
	return androidCallWithToken(callback, token, () => start(token), timeoutMs);
}
