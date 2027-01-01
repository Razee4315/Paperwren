// @vitest-environment jsdom
import {
	askLeave,
	docScope,
	guardedScopes,
	holdsWork,
	notifyModalDepth,
	onGuardsChange,
	registerLeaveGuard,
	screenScope,
	waitForLeavePrompt,
} from "@/state/leave";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("leave guards", () => {
	const cleanups: Array<() => void> = [];

	beforeEach(() => {
		vi.useFakeTimers();
		notifyModalDepth(0);
	});

	afterEach(() => {
		for (const stop of cleanups.splice(0)) stop();
		notifyModalDepth(0);
		vi.runAllTimers();
		vi.useRealTimers();
	});

	it("runs go immediately when no matching guards exist", () => {
		const go = vi.fn();
		askLeave(["doc:1"], go);
		expect(go).toHaveBeenCalledTimes(1);
	});

	it("asks guards innermost-first, shows each scope, and runs go after all proceed", () => {
		const order: string[] = [];
		const shown: string[] = [];
		const proceeds: Array<() => void> = [];

		cleanups.push(
			registerLeaveGuard("doc:1", (proceed) => {
				order.push("outer");
				proceeds.push(proceed);
			}),
		);
		cleanups.push(
			registerLeaveGuard("doc:2", (proceed) => {
				order.push("inner");
				proceeds.push(proceed);
			}),
		);

		const go = vi.fn();
		askLeave(null, go, (scope) => shown.push(scope));

		expect(order).toEqual(["inner"]);
		expect(shown).toEqual(["doc:2"]);
		expect(go).not.toHaveBeenCalled();

		proceeds[0]();
		vi.runAllTimers();
		expect(order).toEqual(["inner", "outer"]);
		expect(shown).toEqual(["doc:2", "doc:1"]);
		expect(go).not.toHaveBeenCalled();

		proceeds[1]();
		vi.runAllTimers();
		expect(go).toHaveBeenCalledTimes(1);
	});

	it("asks Mark up before the reader even if the reader registered last", () => {
		const reader = vi.fn();
		const go = vi.fn();
		let saved!: () => void;
		cleanups.push(
			registerLeaveGuard("doc:1", (proceed) => {
				saved = proceed;
			}),
		);
		const stopReader = registerLeaveGuard(
			"doc:1",
			reader,
			undefined,
			"document",
		);
		cleanups.push(stopReader);
		askLeave(null, go);
		expect(reader).not.toHaveBeenCalled();
		saved();
		// Saving the marks also clears the reader's unsaved marks.
		stopReader();
		vi.runAllTimers();
		expect(reader).not.toHaveBeenCalled();
		expect(go).toHaveBeenCalledTimes(1);
	});

	it("blocks re-entrant askLeave calls while a prompt is active", () => {
		const proceeds: Array<() => void> = [];
		const ask = vi.fn((proceed: () => void) => {
			proceeds.push(proceed);
		});
		cleanups.push(registerLeaveGuard("doc:1", ask));

		const firstGo = vi.fn();
		const secondGo = vi.fn();

		askLeave(["doc:1"], firstGo);
		askLeave(["doc:1"], secondGo);

		expect(ask).toHaveBeenCalledTimes(1);
		proceeds[0]?.();
		vi.runAllTimers();

		expect(firstGo).toHaveBeenCalledTimes(1);
		expect(secondGo).not.toHaveBeenCalled();
	});

	it("releases the re-entrancy lock when dismissed via cancel or modal close", () => {
		const cancels: Array<(() => void) | undefined> = [];
		const ask = vi.fn((_proceed: () => void, cancel?: () => void) => {
			cancels.push(cancel);
		});
		cleanups.push(registerLeaveGuard("doc:1", ask));

		askLeave(["doc:1"], vi.fn());
		expect(ask).toHaveBeenCalledTimes(1);
		cancels[0]?.();

		// A second askLeave now runs because cancel cleared the active prompt.
		askLeave(["doc:1"], vi.fn());
		expect(ask).toHaveBeenCalledTimes(2);

		// Simulate a modal dialog opening (depth 0 -> 1) and closing without proceed (1 -> 0).
		notifyModalDepth(1);
		notifyModalDepth(0);

		askLeave(["doc:1"], vi.fn());
		expect(ask).toHaveBeenCalledTimes(3);
	});

	it.each(["keep", "discard"])(
		"resumes a queued handoff once after %s",
		(answer) => {
			const resume = vi.fn();
			let reply!: () => void;
			cleanups.push(
				registerLeaveGuard("doc:1", (go, cancel) => {
					reply = answer === "keep" ? () => cancel?.() : go;
				}),
			);
			const leave = vi.fn();
			askLeave(["doc:1"], leave);
			expect(waitForLeavePrompt(resume)).toBe(true);
			expect(waitForLeavePrompt(resume)).toBe(true);
			reply();
			expect(resume).not.toHaveBeenCalled();
			vi.runAllTimers();
			expect(resume).toHaveBeenCalledOnce();
			expect(leave).toHaveBeenCalledTimes(answer === "keep" ? 0 : 1);
			expect(waitForLeavePrompt(resume)).toBe(false);
		},
	);

	it("tracks scopes, holdsWork and guard change listeners", () => {
		const listener = vi.fn();
		cleanups.push(onGuardsChange(listener));

		const unregister = registerLeaveGuard(docScope(5), (proceed) => proceed());
		cleanups.push(unregister);

		expect(holdsWork(["doc:5"])).toBe(true);
		expect(holdsWork(["doc:9"])).toBe(false);
		expect(guardedScopes()).toBe("doc:5");
		expect(listener).toHaveBeenCalledTimes(1);

		expect(screenScope({ kind: "tools" }, 2)).toBe("tools:2");
		expect(screenScope(undefined, 0)).toBe("none");

		unregister();
		expect(holdsWork(["doc:5"])).toBe(false);
		expect(guardedScopes()).toBe("");
	});
});
