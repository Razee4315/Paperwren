import { describe, expect, it } from "vitest";
import { sniffImageType } from "../sniff";

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("sniffImageType SVG detection", () => {
	it("recognises valid SVG documents with prolog, comments, and doctype", () => {
		expect(sniffImageType(utf8("<svg></svg>"))).toBe("image/svg+xml");
		expect(
			sniffImageType(
				utf8(
					'\uFEFF  <?xml version="1.0"?><!-- a --><!-- b --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><!-- c --><SVG width="10">',
				),
			),
		).toBe("image/svg+xml");
		expect(
			sniffImageType(utf8("<svg\nxmlns='http://www.w3.org/2000/svg'/>")),
		).toBe("image/svg+xml");
	});

	it("rejects non-SVG XML and unclosed comments", () => {
		expect(sniffImageType(utf8("<svga></svga>"))).toBeNull();
		expect(sniffImageType(utf8("<!-- <svg>"))).toBeNull();
		expect(sniffImageType(utf8("<!DOCTYPE html><html></html>"))).toBeNull();
	});

	it("scans 2,000 bytes of empty comments in linear time without backtracking", () => {
		const payload = utf8("<!---->".repeat(286));
		expect(payload.length).toBeGreaterThanOrEqual(2000);
		const started = performance.now();
		expect(sniffImageType(payload)).toBeNull();
		expect(performance.now() - started).toBeLessThan(5);
	});
});
