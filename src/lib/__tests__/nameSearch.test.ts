import { describe, expect, it } from "vitest";
import { findByName, wordsOf } from "../nameSearch";

const files = (...names: string[]) => names.map((name) => ({ name }));
const found = (names: string[], query: string) =>
	findByName(files(...names), query).map((f) => f.name);

describe("finding a file by its name", () => {
	it.each([
		["contract 2026", "Contract_final_2026.pdf"],
		["2026 contract", "Contract_final_2026.pdf"],
		["resume", "Résumé.pdf"],
		["RÉSUMÉ", "resume.pdf"],
		// As a Mac writes it: each accent a letter of its own.
		["resume", "Re\u0301sume\u0301.pdf"],
		["résumé", "Re\u0301sume\u0301.pdf"],
		["istanbul", "İstanbul otel.pdf"],
		["ISPARTA", "ısparta.pdf"],
		["meeting notes", "Meeting-notes.docx"],
		["invoice_0042", "Invoice 0042.pdf"],
		["tract", "Contract.pdf"],
		["report.pdf", "Report.pdf"],
		["عقد الايجار", "عَقْد الإيجار.pdf"],
		["合同", "租房合同2026.pdf"],
		["2026", "２０２６ 報告.pdf"],
	])("%s finds %s", (query, name) => {
		expect(found([name, "holiday.jpg"], query)).toEqual([name]);
	});

	it("asks for every word", () => {
		expect(found(["Contract 2025.pdf", "Budget 2026.xlsx"], "contract 2026"))
			// Neither has both.
			.toEqual([]);
	});

	it("puts the words as typed first, and keeps the order otherwise", () => {
		const names = [
			"2026 notes on the contract.pdf",
			"Contract_final_2026.pdf",
			"My contract 2026.pdf",
			"contract-2026.docx",
		];
		expect(found(names, "contract 2026")).toEqual([
			"My contract 2026.pdf",
			"contract-2026.docx",
			"2026 notes on the contract.pdf",
			"Contract_final_2026.pdf",
		]);
		expect(found(names, "contract")).toEqual(names);
	});

	it("looks for signs as they are, and gives every file to an empty search", () => {
		const names = ["Budget (1).xlsx", "Budget.xlsx"];
		expect(found(names, "(")).toEqual(["Budget (1).xlsx"]);
		const all = files(...names);
		expect(findByName(all, "  ")).toBe(all);
	});

	it("parts a name where no letter or number is", () => {
		expect(wordsOf("Lease_agreement-v2 (signed).pdf")).toEqual([
			"lease",
			"agreement",
			"v2",
			"signed",
			"pdf",
		]);
	});
});
