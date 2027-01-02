import { type Page, expect, test } from "@playwright/test";
import { boot } from "./helpers";

declare global {
	interface Window {
		scanCamera: {
			paper: boolean;
			requests: MediaStreamConstraints[];
			tracks: MediaStreamTrack[];
			frames: number;
		};
	}
}

/** Use a real video track, but never ask for the runner's camera. Keep
 * painting even for an unmoving page so the detector gets fresh frames. */
async function openCamera(page: Page, denied = false) {
	await page.addInitScript((deny) => {
		window.scanCamera = { paper: true, requests: [], tracks: [], frames: 0 };
		const scene = window.scanCamera;
		Object.defineProperty(navigator, "mediaDevices", {
			value: {
				async getUserMedia(request: MediaStreamConstraints) {
					scene.requests.push(request);
					if (deny) throw new DOMException("Camera denied", "NotAllowedError");
					const canvas = document.createElement("canvas");
					canvas.width = 640;
					canvas.height = 480;
					const ctx = canvas.getContext("2d");
					if (!ctx) throw new Error("No canvas");
					const stream = canvas.captureStream(15);
					const [track] = stream.getVideoTracks();
					scene.tracks.push(track);
					const paint = () => {
						if (track.readyState === "ended") return;
						ctx.fillStyle = "#302a24";
						ctx.fillRect(0, 0, 640, 480);
						// Keep the video changing even when the paper is still.
						ctx.fillStyle = scene.frames % 2 ? "#504a44" : "#302a24";
						ctx.fillRect(0, 0, 4, 4);
						if (scene.paper) {
							ctx.fillStyle = "#fcfcfa";
							ctx.fillRect(96, 58, 448, 364);
						}
						scene.frames++;
						window.setTimeout(paint, 67);
					};
					paint();
					return stream;
				},
			},
		});
	}, denied);
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	await page.getByTestId("scan-camera").click();
	const session = page.getByTestId("scan-session");
	await expect(session).toBeVisible();
	await expect
		.poll(() => page.evaluate(() => window.scanCamera.requests.length))
		.toBe(1);
	const [request] = await page.evaluate(() => window.scanCamera.requests);
	expect(request.video).toBeTruthy();
	expect(request.audio).toBeFalsy();
	return session.locator("output").first();
}

const tracks = (page: Page) =>
	page.evaluate(() =>
		window.scanCamera.tracks.map((track) => track.readyState),
	);

async function setHidden(page: Page, hidden: boolean) {
	await page.evaluate((value) => {
		Object.defineProperty(document, "hidden", { configurable: true, value });
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			value: value ? "hidden" : "visible",
		});
		document.dispatchEvent(new Event("visibilitychange"));
	}, hidden);
}

/** Advance through more than a capture interval, including on slow runners. */
async function hold(page: Page) {
	const start = await page.evaluate(() => ({
		time: performance.now(),
		frames: window.scanCamera.frames,
	}));
	await page.waitForFunction(
		({ time, frames }) =>
			performance.now() - time >= 1700 &&
			window.scanCamera.frames - frames >= 16,
		start,
	);
}

test("the live shutter is manual by default and releases the camera on hide and close", async ({
	page,
}) => {
	const count = await openCamera(page);
	const outline = page.getByTestId("scan-outline");
	await expect(outline).toBeVisible({ timeout: 15000 });
	await expect(page.getByTestId("scan-auto")).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await hold(page);
	await expect(count).toContainText("0");
	await page.getByTestId("scan-shutter").click();
	await expect(count).toContainText("1");
	await expect.poll(() => tracks(page)).toEqual(["live"]);
	await setHidden(page, true);
	await expect.poll(() => tracks(page)).toEqual(["ended"]);
	await expect(outline).toBeHidden();
	await setHidden(page, false);
	await expect(outline).toBeVisible({ timeout: 15000 });
	await expect.poll(() => tracks(page)).toEqual(["ended", "live"]);
	await page.getByTestId("scan-finish").click();
	await expect.poll(() => tracks(page)).toEqual(["ended", "ended"]);
	await expect(page.getByTestId("scan-page")).toHaveCount(1);
});

test("auto capture waits for a stable page and needs a new page before the next shot", async ({
	page,
}) => {
	const count = await openCamera(page);
	const outline = page.getByTestId("scan-outline");
	await expect(outline).toBeVisible({ timeout: 15000 });
	await page.evaluate(() => {
		window.scanCamera.paper = false;
	});
	await expect(outline).toBeHidden();
	const auto = page.getByTestId("scan-auto");
	await auto.click();
	await expect(auto).toHaveAttribute("aria-pressed", "true");
	await hold(page);
	await expect(count).toContainText("0");
	for (const n of [1, 2]) {
		const start = await page.evaluate(() => {
			window.scanCamera.paper = true;
			return performance.now();
		});
		await expect(outline).toBeVisible({ timeout: 15000 });
		await expect(count).toContainText(String(n), { timeout: 15000 });
		expect(
			(await page.evaluate(() => performance.now())) - start,
		).toBeGreaterThanOrEqual(900);
		await hold(page);
		await expect(count).toContainText(String(n));
		if (n === 1) {
			await page.evaluate(() => {
				window.scanCamera.paper = false;
			});
			await expect(outline).toBeHidden();
			await hold(page);
		}
	}
	await page.getByTestId("scan-finish").click();
	await expect.poll(() => tracks(page)).toEqual(["ended"]);
	await expect(page.getByTestId("scan-page")).toHaveCount(2);
});

test("Done releases the camera during encoding and still keeps the photo", async ({
	page,
}) => {
	await openCamera(page);
	await expect(page.getByTestId("scan-outline")).toBeVisible();
	await page.evaluate(() => {
		const original = HTMLCanvasElement.prototype.toBlob;
		HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
			HTMLCanvasElement.prototype.toBlob = original;
			window.addEventListener(
				"resume-encoding",
				() => original.call(this, callback, type, quality),
				{ once: true },
			);
		};
	});
	await page.getByTestId("scan-shutter").click();
	await page.getByTestId("scan-finish").click();
	await expect.poll(() => tracks(page)).toEqual(["ended"]);
	await page.evaluate(() => window.dispatchEvent(new Event("resume-encoding")));
	await expect(page.getByTestId("scan-session")).toBeHidden();
	await expect(page.getByTestId("scan-page")).toHaveCount(1);
});

test("camera denial leaves the file chooser available without a permission loop", async ({
	page,
}) => {
	const count = await openCamera(page, true);
	const [chooser] = await Promise.all([
		page.waitForEvent("filechooser"),
		page.getByTestId("scan-shutter").click(),
	]);
	expect(await chooser.element().getAttribute("data-testid")).toBe(
		"scan-camera-input",
	);
	await chooser.setFiles("fixtures/sample.png");
	await expect(count).toContainText("1");
	await page.getByTestId("scan-finish").click();
	await expect(page.getByTestId("scan-page")).toHaveCount(1);
	expect(await page.evaluate(() => window.scanCamera.requests.length)).toBe(1);
	expect(await tracks(page)).toEqual([]);
});
