// @vitest-environment jsdom
import { strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { type ChunkNode, chunkNodes } from "./altChunk";

/** One line a paragraph, a table's cells between bars. */
const said = (nodes: ChunkNode[] | null): string[] =>
	(nodes ?? []).map((node) => {
		if (node.type === "table")
			return (node.children ?? [])
				.map((row) =>
					(row.children ?? [])
						.map((cell) => said(cell.children ?? []).join("/"))
						.join("|"),
				)
				.join(" || ");
		return (node.children ?? [])
			.map((run) =>
				run.type === "break"
					? "\n"
					: (run.children ?? []).map((t) => t.text).join(""),
			)
			.join("");
	});

describe("a page put into a Word file", () => {
	it("keeps paragraphs, lists and tables, and nothing that runs", () => {
		const nodes = chunkNodes(
			strToU8(
				`<body><style>p{}</style><div>One <i>two</i>
				three<br>four</div><p hidden>no</p><p style="display: none">no</p>
				<ol start="3"><li>c</li><li>d<ul><li>e</li></ul></li></ol>
				<table><tr><th>Item</th><td colspan="2">Price</td></tr><tr><td>Chair</td><td>20</td><td></td></tr></table>
				<script>alert(1)</script><iframe src="x"></iframe>
				<img src="t.gif" width="1"><a href="javascript:x()">link</a></body>`,
			),
		);
		expect(said(nodes)).toEqual([
			"One two three\nfour",
			"3. c",
			"4. d",
			"• e",
			"Item|Price || Chair|20|",
			"link",
		]);
		const [row] = nodes?.find((n) => n.type === "table")?.children ?? [];
		expect(row.children?.[1].span).toBe(2);
	});

	it("reads the alphabet the page names, and a page without one", () => {
		const cyrillic = new Uint8Array([
			...strToU8('<meta charset="windows-1251"><p>'),
			0xcf,
			0xf0,
		]);
		expect(said(chunkNodes(cyrillic))).toEqual(["Пр"]);
		expect(said(chunkNodes(strToU8("<p>Zoë</p>")))).toEqual(["Zoë"]);
		expect(
			said(chunkNodes(new Uint8Array([...strToU8("<p>Zo"), 0xeb]))),
		).toEqual(["Zoë"]);
	});

	it("finds the page in a web archive", () => {
		const archive = [
			"MIME-Version: 1.0",
			'Content-Type: multipart/related;\r\n\tboundary="--B"',
			"",
			"----B",
			"Content-Type: image/png",
			"",
			"xx",
			"----B",
			"Content-Type: text/html; charset=utf-8",
			"Content-Transfer-Encoding: quoted-printable",
			"",
			"<p>900=C2=A0=E2=82=AC a mo=",
			"nth</p>",
			"----B--",
		].join("\r\n");
		expect(said(chunkNodes(strToU8(archive)))).toEqual(["900\u00a0€ a month"]);
	});

	it("reads rich and plain text, and not another Word file", () => {
		expect(said(chunkNodes(strToU8("{\\rtf1 a\\par b}")))).toEqual(["a", "b"]);
		expect(said(chunkNodes(strToU8("a\r\nb")))).toEqual(["a", "b"]);
		expect(chunkNodes(strToU8("PK\x03\x04"))).toBeNull();
	});
});
