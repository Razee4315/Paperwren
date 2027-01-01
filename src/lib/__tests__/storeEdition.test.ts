import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../env", () => ({ isDesktop: true, isTauri: true }));

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

describe("who updates the app", () => {
	it("is the app itself in the GitHub edition", async () => {
		vi.stubEnv("VITE_STORE_EDITION", "");
		expect((await import("../updates")).canUpdate).toBe(true);
	});

	it("is the Microsoft Store in its own edition", async () => {
		vi.stubEnv("VITE_STORE_EDITION", "1");
		expect((await import("../updates")).canUpdate).toBe(false);
	});
});
