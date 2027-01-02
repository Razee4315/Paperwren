import { strToU8, zipSync } from "fflate";
import { startsRtl } from "./bidi";

const types = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
	<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
	<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
const relationships = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
	<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

function run(line: string) {
	// Invalid XML characters can come from a PDF's own text layer.
	const text = line
		.replace(/[^\t\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "�")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll("\t", '</w:t><w:tab/><w:t xml:space="preserve">');
	const direction = startsRtl(line) ? "<w:rPr><w:rtl/></w:rPr>" : "";
	return `<w:r>${direction}<w:t xml:space="preserve">${text}</w:t></w:r>`;
}

/** textOfLines separates paragraphs by a blank line. Keep line breaks
 * within a paragraph editable, including when one page has no words. */
function pageXml(text: string, last: boolean) {
	const paragraphs = text.replace(/\r\n?/g, "\n").split("\n\n");
	return paragraphs
		.map((paragraph, i) => {
			const direction = startsRtl(paragraph) ? "<w:pPr><w:bidi/></w:pPr>" : "";
			const lines = paragraph.split("\n").map(run).join("<w:r><w:br/></w:r>");
			const end =
				!last && i === paragraphs.length - 1
					? '<w:r><w:br w:type="page"/></w:r>'
					: "";
			return `<w:p>${direction}${lines}${end}</w:p>`;
		})
		.join("");
}

/** Only the words and their page boundaries. No pictures or source metadata. */
export function ocrDocx(pages: string[]) {
	const body = pages
		.map((text, i) => pageXml(text, i === pages.length - 1))
		.join("");
	const document = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
	return zipSync(
		{
			"[Content_Types].xml": strToU8(types),
			"_rels/.rels": strToU8(relationships),
			"word/document.xml": strToU8(document),
		},
		{ level: 1, mtime: new Date(1980, 0, 1) },
	);
}
