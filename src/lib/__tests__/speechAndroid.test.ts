// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { Stopped, speaker } from "../speech";

it("stops pending Android speech before replacement and ignores late answers", async () => {
	const calls: string[] = [];
	const bridge = {
		speak: (_text: string, _lang: string, _rate: number, token: string) => {
			calls.push(token);
			return true;
		},
		stopSpeaking: () => calls.push("stop"),
	};
	vi.stubGlobal("__paperwrenAndroidExtras", bridge);
	vi.stubGlobal("__paperwrenSpoken", undefined);
	try {
		const voice = speaker();
		if (!voice) throw new Error("Missing test speaker");
		const first = voice.say("one", "en", 1);
		const second = voice.say("two", "en", 1);
		await expect(first).rejects.toBeInstanceOf(Stopped);
		window.__paperwrenSpoken?.("s1", "done");
		voice.stop();
		window.__paperwrenSpoken?.("s2", "done");
		await expect(second).rejects.toBeInstanceOf(Stopped);
		expect(calls).toEqual(["s1", "stop", "s2", "stop"]);
		const third = voice.say("three", "en", 1);
		window.__paperwrenSpoken?.("s3", "no-voice");
		await expect(third).rejects.toThrow("no-voice");
	} finally {
		vi.unstubAllGlobals();
	}
});
