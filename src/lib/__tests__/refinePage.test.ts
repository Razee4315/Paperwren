// @vitest-environment node
import { expect, it } from "vitest";
import { type Quad, fullQuad, quadGap } from "../scan/geometry";
import { type Found, wholePhoto } from "../scan/pageEdges";
import { refinePage } from "../scan/refinePage";

const width = 320;
const height = 400;
const paper = [240, 240, 240];
const desk = [83, 68, 53];
const blue = [0, 57, 90];
function picture() {
	const data = new Uint8ClampedArray(width * height * 4);
	function paint(x: number, y: number, w: number, h: number, colour: number[]) {
		for (let j = y; j < y + h; j++)
			for (let i = x; i < x + w; i++) data.set(colour, 4 * (j * width + i));
	}
	return { data, width, height, paint };
}
const found = (quad: Quad): Found => ({ quad, found: true, by: "edges" });
const page = fullQuad(width, height, 0.15);

it("follows a coloured header only while both paper edges continue", () => {
	const photo = picture();
	photo.paint(0, 0, width, height, desk);
	photo.paint(48, 60, 224, 280, paper);
	photo.paint(48, 60, 224, 48, blue);
	const cut = found([{ x: 48, y: 108 }, { x: 272, y: 108 }, page[2], page[3]]);
	expect(quadGap(refinePage(photo, cut).quad, page)).toBeLessThan(2);
	expect(cut.quad[0].y).toBe(108);
	photo.paint(0, 60, 48, 48, blue);
	expect(refinePage(photo, cut)).toBe(cut);
});

it("can restore a sideways heading", () => {
	const photo = picture();
	photo.paint(0, 0, width, height, desk);
	photo.paint(48, 60, 224, 280, paper);
	photo.paint(224, 60, 48, 280, blue);
	const cut = found([page[0], { x: 224, y: 60 }, { x: 224, y: 340 }, page[3]]);
	expect(quadGap(refinePage(photo, cut).quad, page)).toBeLessThan(2);
});

it("keeps a card on a light table but offers the whole photo when surrounding text would be lost", () => {
	const photo = picture();
	photo.paint(0, 0, width, height, paper);
	photo.paint(80, 100, 160, 200, blue);
	const card = found(fullQuad(width, height, 0.25));
	expect(refinePage(photo, card)).toBe(card);
	for (let j = 0; j < 4; j++)
		for (let i = 0; i < 10; i++)
			photo.paint(88 + i * 14, 320 + j * 14, 9, 5, desk);
	expect(refinePage(photo, card)).toEqual(wholePhoto(width, height));
	photo.paint(80, 100, 160, 200, paper);
	expect(refinePage(photo, card)).toBe(card);
});

it("keeps missed outlines and frame-filling receipts unchanged", () => {
	const photo = picture();
	photo.paint(0, 0, width, height, blue);
	for (const result of [wholePhoto(width, height), found(fullQuad(60, height))])
		expect(refinePage(photo, result)).toBe(result);
});
