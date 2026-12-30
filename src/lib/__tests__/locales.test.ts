// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { formatBytes } from "../backend";
import {
	LANGUAGES,
	type Table,
	isRtl,
	loadLanguage,
	resolveLanguage,
	setLanguage,
	t,
	tn,
} from "../i18n";
import { ar } from "../locales/ar";
import { es } from "../locales/es";
import { fr } from "../locales/fr";
import { hi } from "../locales/hi";
import { it as italian } from "../locales/it";
import { pt } from "../locales/pt";
import { ru } from "../locales/ru";
import { tr } from "../locales/tr";
import { ur } from "../locales/ur";
import { zh } from "../locales/zh";

const TABLES: Record<string, Table> = {
	ar,
	es,
	fr,
	hi,
	it: italian,
	pt,
	ru,
	tr,
	ur,
	zh,
};
const STRING = String.raw`"((?:[^"\\]|\\.)*)"`;

/** Every interface string in the source: what `t`, `tn` and `msg`
 * are called with. */
function sourceKeys(): Set<string> {
	const keys = new Set<string>();
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) {
				if (name !== "locales" && name !== "__tests__") walk(path);
				continue;
			}
			if (!/\.tsx?$/.test(name) || name.includes(".test.")) continue;
			if (name === "i18n.ts") continue;
			const source = readFileSync(path, "utf-8");
			for (const m of source.matchAll(
				new RegExp(String.raw`\b(?:t|msg)\(\s*${STRING}`, "g"),
			))
				keys.add(JSON.parse(`"${m[1]}"`));
			for (const m of source.matchAll(
				new RegExp(String.raw`\btn\(\s*[^,]+,\s*${STRING},\s*${STRING}`, "g"),
			))
				keys.add(JSON.parse(`"${m[2]}"`));
		}
	};
	walk("src");
	return keys;
}

beforeAll(() => Promise.all(LANGUAGES.map(([lang]) => loadLanguage(lang))));
afterEach(() => setLanguage("en"));

describe("translations", () => {
	const keys = sourceKeys();

	it("finds the interface's strings", () => {
		expect(keys.size).toBeGreaterThan(200);
		expect(keys.has("Open file")).toBe(true);
	});

	it.each(Object.keys(TABLES))(
		"%s has every string, and no stale ones",
		(lang) => {
			const table = TABLES[lang];
			const missing = [...keys].filter((key) => !(key in table));
			const stale = Object.keys(table).filter((key) => !keys.has(key));
			expect(missing).toEqual([]);
			expect(stale).toEqual([]);
		},
	);

	it.each(Object.keys(TABLES))("%s keeps every {placeholder}", (lang) => {
		const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
		for (const [key, entry] of Object.entries(TABLES[lang])) {
			const forms = typeof entry === "string" ? [entry] : Object.values(entry);
			for (const form of forms)
				for (const hole of holes(form)) expect(holes(key)).toContain(hole);
			if (typeof entry === "string") expect(holes(entry)).toEqual(holes(key));
		}
	});

	it("offers each language under its own name", () => {
		expect(LANGUAGES.map(([code]) => code).sort()).toEqual(
			["en", ...Object.keys(TABLES)].sort(),
		);
	});
});

describe("t and tn", () => {
	it("counts sheet rows and columns separately", () => {
		expect(tn(1, "{n} row", "{n} rows")).toBe("1 row");
		expect(tn(1, "{n} column", "{n} columns")).toBe("1 column");
		setLanguage("ru");
		const rows = [0, 1, 2, 11, 21].map((n) => tn(n, "{n} row", "{n} rows"));
		expect(rows).toEqual([
			"0 строк",
			"1 строка",
			"2 строки",
			"11 строк",
			"21 строка",
		]);
		setLanguage("ar");
		expect(tn(2, "{n} column", "{n} columns")).toBe("عمودان");
		setLanguage("zh");
		expect(t("Not now")).toBe("暂不更新");
		expect(t("Later")).toBe("后移");
		expect(t("Watermark text")).toBe("水印文字");
		expect(t("Words")).toBe("字数");
	});

	it("is English until told otherwise, and falls back to English", () => {
		expect(t("Open file")).toBe("Open file");
		setLanguage("es");
		expect(t("Open file")).toBe("Abrir archivo");
		setLanguage("it");
		expect(t("Open file")).toBe("Apri file");
		expect(t("Find in document")).toBe("Cerca nel documento");
		expect(tn(1, "{n} page", "{n} pages")).toBe("1 pagina");
		expect(tn(3, "{n} page", "{n} pages")).toBe("3 pagine");
		expect(t("A string nobody translated")).toBe("A string nobody translated");
	});

	it("fills placeholders in the translated order", () => {
		setLanguage("ur");
		// Values are isolated, so numbers and names keep their own order.
		expect(t("{n} of {total}", { n: 2, total: 9 })).toBe(
			"\u20689\u2069 میں سے \u20682\u2069",
		);
		setLanguage("zh");
		expect(t("Page {n}", { n: 4 })).toBe("第 4 页");
	});

	it("picks the plural form the language calls for", () => {
		expect(tn(1, "{n} page", "{n} pages")).toBe("1 page");
		expect(tn(3, "{n} page", "{n} pages")).toBe("3 pages");
		setLanguage("ar");
		expect(tn(1, "{n} page", "{n} pages")).toBe("صفحة واحدة");
		expect(tn(2, "{n} page", "{n} pages")).toBe("صفحتان");
		expect(tn(5, "{n} page", "{n} pages")).toBe("\u20685\u2069 صفحات");
		expect(tn(40, "{n} page", "{n} pages")).toBe("\u206840\u2069 صفحة");
		setLanguage("fr");
		expect(tn(1, "{n} page", "{n} pages")).toBe("1 page");
		setLanguage("ru");
		expect(tn(1, "{n} page", "{n} pages")).toBe("1 страница");
		expect(tn(3, "{n} page", "{n} pages")).toBe("3 страницы");
		expect(tn(5, "{n} page", "{n} pages")).toBe("5 страниц");
		expect(tn(21, "{n} page", "{n} pages")).toBe("21 страница");
		setLanguage("pt");
		expect(tn(2, "{n} page", "{n} pages")).toBe("2 páginas");
	});

	it("writes sizes and counts the reader's way", () => {
		expect(formatBytes(730)).toBe("730 B");
		expect(formatBytes(1_572_864)).toBe("1.5 MB");
		expect(tn(1500, "{n} page", "{n} pages")).toBe("1,500 pages");
		setLanguage("ru");
		expect(formatBytes(1_572_864)).toBe("1,5 МБ");
		expect(tn(1500, "{n} page", "{n} pages")).toBe("1 500 страниц");
		setLanguage("fr");
		expect(formatBytes(2048)).toBe("2 Ko");
		setLanguage("ar");
		// Latin digits, as everywhere else in the app.
		expect(formatBytes(1_572_864)).toBe("⁨1.5⁩ م.ب");
	});

	it("turns the page around for Arabic and Urdu only", () => {
		setLanguage("ar");
		expect(document.documentElement.dir).toBe("rtl");
		expect(document.documentElement.lang).toBe("ar");
		setLanguage("hi");
		expect(document.documentElement.dir).toBe("ltr");
		expect(isRtl("ur")).toBe(true);
		expect(isRtl("zh")).toBe(false);
	});

	it("follows the phone's languages when set to system", () => {
		expect(resolveLanguage("system", ["de-DE", "fr-CA", "en"])).toBe("fr");
		expect(resolveLanguage("system", ["zh-Hans-CN"])).toBe("zh");
		expect(resolveLanguage("system", ["ja"])).toBe("en");
		expect(resolveLanguage("system", ["pt-BR"])).toBe("pt");
		expect(resolveLanguage("system", ["ru-RU"])).toBe("ru");
		expect(resolveLanguage("system", ["tr-TR"])).toBe("tr");
		expect(resolveLanguage("system", ["it-IT"])).toBe("it");
		expect(resolveLanguage("system", ["arn-CL", "trv-TW", "ES_mx"])).toBe("es");
		expect(resolveLanguage("system", ["arn-CL"])).toBe("en");
		expect(resolveLanguage("ur", ["en-US"])).toBe("ur");
	});
});
