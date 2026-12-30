// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { takeScanPhoto } from "../backend";

const read = vi.hoisted(() =>
	vi.fn(async (_uri: string) => new Uint8Array([1, 2, 3])),
);
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: read }));

afterEach(() => {
	window.__paperwrenAndroidExtras = undefined;
	window.__paperwrenRead = undefined;
	read.mockClear();
});

it("transfers a recovered capture once even if a second reader starts before release", async () => {
	const uri = "content://app.paperwren.docs.fileprovider/photos/ready.jpg";
	const token = "pending-camera";
	const releasePhoto = vi.fn();
	const endRead = vi.fn();
	window.__paperwrenAndroidExtras = {
		recoveredPhoto: () => JSON.stringify({ token, uri }),
		beginRead: (_uri: string, readToken: string) => {
			window.__paperwrenRead?.(readToken, 3);
			return true;
		},
		readPart: () => btoa("jpg"),
		endRead,
		releasePhoto,
	} as unknown as Window["__paperwrenAndroidExtras"];
	const first = takeScanPhoto(true);
	expect(await takeScanPhoto(true)).toBeNull();
	expect((await first)?.size).toBe(3);
	expect(await takeScanPhoto(true)).toBeNull();
	expect(endRead).toHaveBeenCalledOnce();
	expect(releasePhoto).toHaveBeenCalledExactlyOnceWith(token);
	expect(read).not.toHaveBeenCalled();
});

it("accepts an interrupted capture once without taking another picture", async () => {
	const uri = "content://app.paperwren.docs.fileprovider/photos/camera.jpg";
	const token = "old-page";
	let pending: string | null = JSON.stringify({ uri, token });
	const takePhoto = vi.fn();
	const releasePhoto = vi.fn((owner: string) => {
		if (owner === token) pending = null;
	});
	window.__paperwrenAndroidExtras = {
		takePhoto,
		recoveredPhoto: () => pending,
		releasePhoto,
	} as unknown as Window["__paperwrenAndroidExtras"];
	const photo = await takeScanPhoto(true);
	expect(photo?.size).toBe(3);
	expect(photo?.type).toBe("image/jpeg");
	expect(await takeScanPhoto(true)).toBeNull();
	expect(read).toHaveBeenCalledExactlyOnceWith(uri);
	expect(releasePhoto).toHaveBeenCalledExactlyOnceWith(token);
	expect(takePhoto).not.toHaveBeenCalled();
});

it("does not read a stale capture from outside the provider", async () => {
	const releasePhoto = vi.fn();
	window.__paperwrenAndroidExtras = {
		recoveredPhoto: () =>
			JSON.stringify({ token: "expired", uri: "file:///photo" }),
		releasePhoto,
	} as unknown as Window["__paperwrenAndroidExtras"];
	await expect(takeScanPhoto(true)).rejects.toThrow();
	expect(read).not.toHaveBeenCalled();
	expect(releasePhoto).toHaveBeenCalledWith("expired");
});
