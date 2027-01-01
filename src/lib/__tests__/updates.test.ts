// @vitest-environment jsdom
import type { Update } from "@tauri-apps/plugin-updater";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	checkForUpdate,
	dismissUpdate,
	getUpdateState,
	installUpdate,
	putOffUpdate,
} from "../updates";

type Progress = Parameters<Update["download"]>[0];

/** A stand-in for what the updater plugin finds: its download reports
 * a 1000-byte file in four pieces. */
function fakeUpdate(fail = false): Update {
	return {
		close: vi.fn(async () => {}),
		version: "1.5.0",
		body: "  Faster PDFs.\nFixed the bars.  ",
		install: vi.fn(async () => {}),
		download: vi.fn(async (progress?: Progress) => {
			progress?.({ event: "Started", data: { contentLength: 1000 } });
			for (let i = 0; i < 4; i++)
				progress?.({ event: "Progress", data: { chunkLength: 250 } });
			if (fail) throw new Error("signature mismatch");
			progress?.({ event: "Finished" });
		}),
	} as unknown as Update;
}

beforeEach(() => dismissUpdate());

describe("updates", () => {
	it("offers a newer version with its notes", async () => {
		expect(await checkForUpdate(true, async () => fakeUpdate())).toBe(
			"available",
		);
		expect(getUpdateState()).toEqual({
			phase: "available",
			version: "1.5.0",
			notes: "Faster PDFs.\nFixed the bars.",
		});
	});

	it("offers a version once the reader said Not now only when asked", async () => {
		const at = (version: string) => async () =>
			({ ...fakeUpdate(), version }) as Update;
		await checkForUpdate(true, at("1.5.0"));
		expect(getUpdateState()).not.toHaveProperty("later");
		putOffUpdate();
		// Settings still says there is one.
		expect(getUpdateState()).toMatchObject({
			phase: "available",
			version: "1.5.0",
			later: true,
		});
		await checkForUpdate(true, at("1.5.0"));
		expect(getUpdateState()).toMatchObject({ later: true });
		// Asked for, it is answered where the reader is.
		await checkForUpdate(false, at("1.5.0"));
		expect(getUpdateState()).toMatchObject({ asked: true });
		expect(getUpdateState()).not.toHaveProperty("later");
		// The next version is news again.
		await checkForUpdate(true, at("1.6.0"));
		expect(getUpdateState()).not.toHaveProperty("later");
	});

	it("says nothing at start when there is nothing new, or no network", async () => {
		expect(await checkForUpdate(true, async () => null)).toBe("idle");
		expect(
			await checkForUpdate(true, async () => {
				throw new Error("offline");
			}),
		).toBe("idle");
	});

	it("answers a check the reader asked for either way", async () => {
		expect(await checkForUpdate(false, async () => null)).toBe("latest");
		expect(
			await checkForUpdate(false, async () => {
				throw new Error("offline");
			}),
		).toBe("failed");
	});

	it("installs, counts the download and restarts", async () => {
		const update = fakeUpdate();
		await checkForUpdate(true, async () => update);
		const seen: Array<number | null> = [];
		const relaunch = vi.fn(async () => {
			const state = getUpdateState();
			if (state.phase === "installing") seen.push(state.percent);
		});
		await installUpdate(relaunch);
		expect(update.download).toHaveBeenCalledOnce();
		expect(update.install).toHaveBeenCalledOnce();
		expect(relaunch).toHaveBeenCalledOnce();
		expect(seen).toEqual([100]);
	});

	it("writes what waits before the installer can end the app", async () => {
		const update = fakeUpdate();
		await checkForUpdate(true, async () => update);
		const order: string[] = [];
		vi.mocked(update.install).mockImplementationOnce(async () => {
			order.push("install");
		});
		let signalStart!: () => void;
		const started = new Promise<void>((resolve) => {
			signalStart = resolve;
		});
		let release!: () => void;
		const flush = vi
			.fn(async () => true)
			.mockImplementationOnce(
				() =>
					new Promise<boolean>((done) => {
						signalStart();
						release = () => {
							order.push("flushed");
							done(true);
						};
					}),
			);
		const relaunch = vi.fn(async () => {});
		const installing = installUpdate(relaunch, flush);
		// A second press while it runs does nothing.
		await installUpdate(relaunch, flush);
		await started;
		expect(flush).toHaveBeenCalledOnce();
		expect(update.download).not.toHaveBeenCalled();
		expect(update.install).not.toHaveBeenCalled();
		release();
		await installing;
		expect(order).toEqual(["flushed", "install"]);
		expect(relaunch).toHaveBeenCalledOnce();
	});

	it("blocks a failed write and lets the reader retry", async () => {
		const update = fakeUpdate();
		await checkForUpdate(true, async () => update);
		const relaunch = vi.fn(async () => {});
		await installUpdate(relaunch, async () => {
			throw new Error("store gone");
		});
		expect(update.download).not.toHaveBeenCalled();
		expect(update.install).not.toHaveBeenCalled();
		expect(relaunch).not.toHaveBeenCalled();
		await installUpdate(relaunch, async () => true);
		expect(relaunch).toHaveBeenCalledOnce();
	});

	it.each([0, 2])("blocks an initial or late count of %i", async (n) => {
		const update = fakeUpdate();
		await checkForUpdate(true, async () => update);
		const restart = vi.fn(async () => {});
		const flush = async () => true;
		await installUpdate(restart, flush, async () => n);
		expect(update.download).not.toHaveBeenCalled();
		const count = vi.fn(async (_reserve?: boolean): Promise<number> => n);
		count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
		await installUpdate(restart, flush, count);
		expect(update.download).toHaveBeenCalledOnce();
		expect(update.install).not.toHaveBeenCalled();
		expect(count).toHaveBeenLastCalledWith(false);
		expect(restart).not.toHaveBeenCalled();
	});

	it.each([0, 1, 2])("stops at write barrier %i", async (step) => {
		const update = fakeUpdate();
		await checkForUpdate(true, async () => update);
		const restart = vi.fn(async () => {});
		let i = 0;
		await installUpdate(restart, async () => i++ !== step);
		expect(update.install).toHaveBeenCalledTimes(step === 2 ? 1 : 0);
		expect(restart).not.toHaveBeenCalled();
		await installUpdate(restart, async () => true);
		expect(update.download).toHaveBeenCalledOnce();
		expect(update.install).toHaveBeenCalledOnce();
		expect(restart).toHaveBeenCalledOnce();
		expect(update.close).toHaveBeenCalledOnce();
	});

	it("retries only the restart after a successful install", async () => {
		const update = fakeUpdate();
		await checkForUpdate(true, async () => update);
		const restart = vi
			.fn(async () => {})
			.mockRejectedValueOnce(new Error("busy"));
		await installUpdate(restart, async () => true);
		expect(getUpdateState().phase).toBe("restart-failed");
		await installUpdate(restart, async () => true);
		expect(update.download).toHaveBeenCalledOnce();
		expect(update.install).toHaveBeenCalledOnce();
		expect(restart).toHaveBeenCalledTimes(2);
		expect(getUpdateState().phase).toBe("idle");
	});

	it("keeps retries disabled until the window reservation is released", async () => {
		const update = fakeUpdate(true);
		await checkForUpdate(true, async () => update);
		const phases: string[] = [];
		await installUpdate(
			vi.fn(),
			async () => true,
			async (reserve) => {
				if (reserve === false) phases.push(getUpdateState().phase);
				return 1;
			},
		);
		expect(phases).toEqual(["installing"]);
		expect(getUpdateState().phase).toBe("install-failed");
	});

	it("says so when the install fails, and stays put", async () => {
		await checkForUpdate(true, async () => fakeUpdate(true));
		const relaunch = vi.fn(async () => {});
		await installUpdate(relaunch);
		expect(relaunch).not.toHaveBeenCalled();
		expect(getUpdateState()).toEqual({
			phase: "install-failed",
			version: "1.5.0",
		});
	});

	it("lets a version found wait until later", async () => {
		await checkForUpdate(true, async () => fakeUpdate());
		dismissUpdate();
		expect(getUpdateState()).toEqual({ phase: "idle" });
	});
});
