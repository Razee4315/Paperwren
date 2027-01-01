// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fingersOn } from "./hooks";

const touches = (...targets: Node[]) =>
	({ touches: targets.map((target) => ({ target })) }) as unknown as TouchEvent;

describe("the fingers of a pinch", () => {
	it("leaves out a thumb at rest on the panel beside the page", () => {
		document.body.innerHTML =
			"<aside><button></button></aside><main><p><span></span></p></main>";
		const at = (query: string) => {
			const el = document.querySelector<HTMLElement>(query);
			if (!el) throw new Error(query);
			return el;
		};
		const page = at("main");
		expect(fingersOn(page, touches(at("span"), at("p")))).toHaveLength(2);
		expect(fingersOn(page, touches(at("button"), at("p")))).toHaveLength(1);
		// What was under a finger is drawn again in the middle of a pinch.
		const word = at("span");
		const both = touches(word, at("p"));
		word.remove();
		expect(fingersOn(page, both)).toHaveLength(2);
	});
});
