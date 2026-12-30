import type { Screen } from "@/lib/navigation";
import { createContext, useContext, useEffect, useRef } from "react";

/**
 * "Can I leave?": one check that every way out of a screen asks first.
 *
 * A screen or a tool with work that leaving would lose (a form being
 * filled, pages put in a new order, marks on a file with a password)
 * holds a guard while it has that work. Whatever takes it away (Back,
 * the close arrow, Ctrl+W, a tab's X, the window closing) asks the
 * guards where it is going; each shows its "Leave without saving?", and
 * the leaving goes on only once every one has been answered Discard.
 */

/** A guard's question: show it, and call `go` on Discard. Keep editing
 * just closes the question (or calls `cancel`), and nothing leaves. */
export type Ask = (go: () => void, cancel?: () => void) => void;

/** Where a guard is: one screen of the stack, or one desktop tab. */
export const LeaveScope = createContext("app");

/** The scope of a screen in the stack: a document's is its key, so a
 * desktop tab and its screen are one. */
export function screenScope(screen: Screen | undefined, index: number) {
	if (!screen) return "none";
	return screen.kind === "viewer"
		? docScope(screen.key)
		: `${screen.kind}:${index}`;
}
export const docScope = (key: number) => `doc:${key}`;

interface Guard {
	scope: string;
	ask: Ask;
	release?: () => () => void;
}
/** In the order they were taken: the last is the innermost (a tool
 * over the document it was opened from). */
const guards: Guard[] = [];
const listeners = new Set<() => void>();
let scopes = "";
const emit = () => {
	scopes = [...new Set(guards.map((guard) => guard.scope))].sort().join(" ");
	for (const listener of [...listeners]) listener();
};

/** The question shown for a guard that has none of its own (the host
 * draws it; see ui/LeaveHost). */
let defaultAsk: Ask | null = null;
export function setDefaultAsk(ask: Ask | null) {
	defaultAsk = ask;
}

interface ActivePrompt {
	guard: Guard;
	depthBefore: number;
	sawModal: boolean;
	proceeded: boolean;
}
/** Prompt currently awaiting an answer: blocks re-entrant askLeave calls so
 * a second trigger cannot overwrite `asking` or orphan the first continuation. */
let active: ActivePrompt | null = null;
let currentModalDepth = 0;

// Closing a dialog can leave a pending Discard callback until the next
// turn. A shared file arriving then must wait for the original decision.
const waiting = new Set<() => void>();
export function waitForLeavePrompt(resume: () => void): boolean {
	if (!active) return false;
	waiting.add(resume);
	return true;
}
function clearPrompt() {
	active = null;
	for (const resume of waiting) window.setTimeout(resume, 0);
	waiting.clear();
}

/** Called by Overlay when the modal stack depth changes so dismissing a
 * leave dialog via "Keep editing" / Escape releases the active prompt. */
export function notifyModalDepth(depth: number) {
	currentModalDepth = depth;
	if (!active) return;
	if (depth > active.depthBefore) {
		active.sawModal = true;
	} else if (
		active.sawModal &&
		!active.proceeded &&
		depth <= active.depthBefore
	) {
		clearPrompt();
	}
}

/** Register a leave guard directly; returns an unregister callback. */
export function registerLeaveGuard(
	scope: string,
	ask?: Ask,
	release?: () => () => void,
): () => void {
	const guard: Guard = {
		scope,
		release,
		ask: (go, cancel) => {
			const own = ask ?? defaultAsk;
			// Nothing can ask (no host yet): leaving goes on, as before.
			if (own) own(go, cancel);
			else go();
		},
	};
	guards.push(guard);
	emit();
	return () => {
		const at = guards.indexOf(guard);
		if (at >= 0) guards.splice(at, 1);
		if (active && active.guard === guard && !active.proceeded) clearPrompt();
		emit();
	};
}

/** While `dirty`, leaving this screen asks first: `ask` shows the
 * question, or the app's own "Leave without saving?" when left out.
 * A store can temporarily release its discarded draft for the duration
 * of this exit. Return a cleanup so a failed exit leaves it intact. */
export function useLeaveGuard(
	dirty: boolean,
	ask?: Ask,
	release?: () => () => void,
) {
	const scope = useContext(LeaveScope);
	const askRef = useRef(ask);
	askRef.current = ask;
	useEffect(() => {
		if (!dirty) return;
		let prompted = false;
		return registerLeaveGuard(
			scope,
			(go, cancel) => {
				const own = askRef.current ?? defaultAsk;
				prompted = !!own;
				if (own) own(go, cancel);
				else go();
			},
			release ? () => (prompted ? release() : () => {}) : undefined,
		);
	}, [dirty, scope, release]);
}

/** Guards answered Discard, while the leaving they allowed runs: a
 * close that leaving makes on its way (Back that goes on to close the
 * document) does not ask the same thing again. */
const released = new Set<Guard>();

const within = (guard: Guard, where: string[] | null) =>
	!released.has(guard) && (!where || where.includes(guard.scope));

/** Whether leaving `where` (null: the whole window) would lose work. */
export function holdsWork(where: string[] | null = null): boolean {
	return guards.some((guard) => within(guard, where));
}

/**
 * Leave `where` (null: the whole window). With work there, each guard
 * asks in turn, the innermost first, and `go` runs once every one has
 * been answered Discard; `show` is told whose question is next, so it
 * can bring that document into view. With none, `go` runs at once.
 */
export function askLeave(
	where: string[] | null,
	go: () => unknown,
	show?: (scope: string) => void,
) {
	if (active) return;
	const asked = new Set<Guard>();
	const next = () => {
		const guard = [...guards]
			.reverse()
			.find((one) => !asked.has(one) && within(one, where));
		if (!guard) {
			clearPrompt();
			for (const one of asked) released.add(one);
			const restore: Array<() => void> = [];
			const finish = () => {
				for (const stop of restore) stop();
			};
			let result: unknown;
			try {
				// All the questions were accepted. Installation can take
				// several asynchronous checks before it actually restarts.
				for (const one of asked)
					if (one.release && guards.includes(one)) restore.push(one.release());
				result = go();
			} finally {
				if (restore.length && result instanceof Promise)
					void result.then(finish, finish);
				else finish();
				window.setTimeout(() => {
					for (const one of asked) released.delete(one);
				});
			}
			return;
		}
		asked.add(guard);
		show?.(guard.scope);
		const step: ActivePrompt = {
			guard,
			depthBefore: currentModalDepth,
			sawModal: false,
			proceeded: false,
		};
		active = step;
		const proceed = () => {
			if (active !== step || step.proceeded) return;
			step.proceeded = true;
			// On after the Discard has been drawn: a guard it cleared (Mark up
			// and the reader share one document's marks) has let go by then,
			// and is not asked the same thing twice.
			window.setTimeout(() => {
				if (active === step) next();
			});
		};
		const cancel = () => {
			if (active === step && !step.proceeded) clearPrompt();
		};
		try {
			guard.ask(proceed, cancel);
		} catch (err) {
			if (active === step) clearPrompt();
			throw err;
		}
	};
	next();
}

/** The scopes holding work now, as one string ("doc:3 tools:1"), for a
 * reader that keeps them drawn. */
export const guardedScopes = () => scopes;
export function onGuardsChange(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
