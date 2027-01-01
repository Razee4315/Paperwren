// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Picture } from "../mail";
import { cleanPage } from "../webPage";

// What a page's style sheets do to it needs a browser's own style engine:
// tests/e2e/formats.spec.ts.

const clean = (html: string, more = {}) =>
	cleanPage(html, { prefix: "p-", ...more });
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);

describe("a page from a stranger", () => {
	it("keeps nothing that runs, asks or lies over the app", () => {
		const { html } = clean(
			`<body onload="x()"><p onclick="x()" class="pw-paper" data-theme="dark" data-testid="viewer" style="position:fixed;inset:0;background:url(http://x/a.png)">words</p>
			<script>x()</script><iframe src="http://x/"></iframe><object data="http://x/"></object><embed src="http://x/">
			<form action="http://x/"><input value="1"><button>Go</button></form><svg><image href="http://x/"/></svg>
			<video poster="http://x/"></video><link rel="stylesheet" href="http://x/"><meta http-equiv="refresh" content="0;url=http://x/">
			<table background="http://x/"><tr><td background="http://x/">cell</td></tr></table></body>`,
		);
		expect(html).toContain("<p>words</p>");
		expect(html).toContain("cell");
		expect(html).not.toMatch(
			/http:|on\w+=|class=|data-t|position|<(script|iframe|object|embed|form|input|button|svg|video|link|meta)/,
		);
	});

	it("follows only links a reader can see the end of", () => {
		const { html } = clean(
			'<h1 id="top">Hi</h1><a href="#top">up</a><a href="javascript:x()">js</a><a href="data:text/html,x">data</a><a href="next.html">next</a><a href="mailto:a@example.com">mail</a>',
		);
		// Its names are its own: no other document, nor the app, has them.
		expect(html).toBe(
			'<h1 id="p-top">Hi</h1><a href="#p-top">up</a><a>js</a><a>data</a><a>next</a><a href="mailto:a@example.com">mail</a>',
		);
	});

	it("never asks for a picture, and says when one is left out", () => {
		const page = clean(
			'<img src="http://x/a.png" srcset="http://x/b.png 2x" alt="A cat"><p>t</p>',
		);
		expect(page.html).toBe("A cat<p>t</p>");
		expect(page.missing).toBe(true);
		// One that only tells the sender the mail was opened is not missed.
		const dot = clean(
			'<p>t</p><img src="http://x/o.gif" width="1" height="1">',
		);
		expect([dot.html, dot.missing]).toEqual(["<p>t</p>", false]);
	});

	it("shows a picture that came with it, by what its bytes are", () => {
		const find = (ref: string): Picture | undefined =>
			ref === "cid:logo"
				? { type: "application/octet-stream", bytes: PNG }
				: undefined;
		const page = clean('<img src="cid:logo"><img src="cid:logo">', { find });
		expect(page.html).toBe('<img data-pw-src="0"><img data-pw-src="0">');
		expect(page.pictures).toEqual([{ type: "image/png", bytes: PNG }]);
		expect(page.missing).toBe(false);
		const data = clean(
			`<img src="data:image/png;base64,${Buffer.from(PNG).toString("base64")}"><img src="data:text/html,x">`,
		);
		expect(data.pictures).toHaveLength(1);
	});
});

describe("a page made calm", () => {
	it("keeps things in a row apart", () => {
		expect(
			clean(
				'<div style="display:flex;justify-content:space-between"><span>Total</span><span>12</span></div>',
			).html,
		).toBe(
			'<div style="display: flex; flex-wrap: wrap; gap: 2px 14px; justify-content: space-between"><span>Total</span><span>12</span></div>',
		);
	});

	it("leaves out what is hidden, and words for the list of emails", () => {
		expect(
			clean('<p style="display:none">a</p><p hidden>b</p><p>c</p>').html,
		).toBe("<p>c</p>");
		const preheader =
			'<div style="max-height:0;overflow:hidden">Look inside</div><p>c</p>';
		expect(clean(preheader, { mail: true }).html).toBe("<p>c</p>");
		expect(clean(preheader).html).toContain("Look inside");
	});

	it("tells a table of something from one that lays out the page", () => {
		const { html } = clean(
			"<table><tr><td><table><tr><th>Item</th><td>1</td></tr></table></td></tr></table>",
		);
		expect(html.match(/data-pw-table="\w+"/g)).toEqual([
			'data-pw-table="box"',
			'data-pw-table="lines"',
		]);
	});

	it("does not lose the page after a noscript left open inside", () => {
		expect(
			clean("<noscript><p>Turn on scripts</noscript><p>The words</p>").html,
		).toBe("<p>The words</p>");
	});

	it("reads a page written as XML", () => {
		const page = clean(
			'<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title><script src="x"/></head><body><p>in</p><div/><p>out</p></body></html>',
		);
		expect(page.html).toBe("<p>in</p><div></div><p>out</p>");
		expect(page.title).toBe("T");
	});

	it("says when there is nothing to read", () => {
		expect(clean('<div id="root"></div><script>1</script>').empty).toBe(true);
		expect(clean("<p>a</p>").empty).toBe(false);
	});
});
