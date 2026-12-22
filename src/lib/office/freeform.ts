import type { GeomPath } from "../pptx/parse";
import { type Props, i16, i32, u16 } from "./escher";

/** Its left, top, right and bottom; its points; its strokes. */
const P = {
	left: 0x0140,
	top: 0x0141,
	right: 0x0142,
	bottom: 0x0143,
	kind: 0x0144,
	points: 0x0145,
	segments: 0x0146,
};
const MOST_POINTS = 20_000;

/** An array of a shape's table: how many, how big each is, and where. */
function list(b: Uint8Array, props: Props, id: number) {
	const range = props.data.get(id);
	if (!range || range[1] - range[0] < 6) return null;
	const count = u16(b, range[0]);
	const size = u16(b, range[0] + 4);
	// 0xfff0 says four bytes, by an old rule.
	const step = size === 0xfff0 ? 4 : size;
	const at = range[0] + 6;
	return step > 0 && at + count * step <= range[1] ? { count, step, at } : null;
}

/**
 * The outline of a hand-drawn shape in a .ppt ([MS-ODRAW] pVertices and
 * pSegmentInfo), in px of a box `w` by `h`. PowerPoint 2007 and later
 * keep many of their own shapes this way in the old format too.
 * Undefined when there is none, or it uses parts not read here (arcs,
 * guide formulas): the shape is then drawn as its box.
 */
export function freeform(
	b: Uint8Array,
	props: Props,
	w: number,
	h: number,
): GeomPath[] | undefined {
	const points = list(b, props, P.points);
	if (!points || points.count < 2 || points.count > MOST_POINTS) return;
	if (points.step !== 8 && points.step !== 4) return;
	const num = (id: number, otherwise: number) => {
		const value = props.values.get(id);
		return value === undefined ? otherwise : value | 0;
	};
	const left = num(P.left, 0);
	const top = num(P.top, 0);
	const wide = num(P.right, 21600) - left;
	const high = num(P.bottom, 21600) - top;
	if (wide <= 0 || high <= 0) return;
	const xy: string[] = [];
	for (let i = 0; i < points.count; i++) {
		const at = points.at + i * points.step;
		const read = points.step === 8 ? i32 : i16;
		const x = read(b, at);
		const y = read(b, at + points.step / 2);
		// The lowest numbers stand for a guide, worked out by a formula.
		if (points.step === 8 && (x < -0x7fff0000 || y < -0x7fff0000)) return;
		const px = ((x - left) * w) / wide;
		const py = ((y - top) * h) / high;
		xy.push(`${Math.round(px * 100) / 100} ${Math.round(py * 100) / 100}`);
	}
	const whole = (d: string, fill = true, stroke = true): GeomPath => ({
		d,
		w: Math.max(1, w),
		h: Math.max(1, h),
		fill,
		stroke,
	});

	const segments = list(b, props, P.segments);
	if (!segments) {
		const kind = num(P.kind, 1);
		if (kind > 3) return;
		const curved = kind >= 2;
		const rest = xy.slice(1);
		if (curved && rest.length % 3) return;
		const closed = kind === 1 || kind === 3;
		return [
			whole(
				`M${xy[0]}${curved ? "C" : "L"}${rest.join(" ")}${closed ? "Z" : ""}`,
				closed,
			),
		];
	}
	if (segments.step !== 2) return;

	const out: GeomPath[] = [];
	let d = "";
	let fill = true;
	let stroke = true;
	let next = 0;
	const take = (count: number) => {
		const got = xy.slice(next, next + count);
		next += count;
		return got.length === count ? got.join(" ") : null;
	};
	const finish = () => {
		if (d) out.push(whole(d, fill, stroke));
		d = "";
		fill = true;
		stroke = true;
	};
	for (let i = 0; i < segments.count; i++) {
		const word = u16(b, segments.at + i * 2);
		const kind = word >> 13;
		const count = word & 0x1fff;
		if (kind === 0 || kind === 1) {
			const got = take(Math.max(1, count) * (kind === 0 ? 1 : 3));
			if (got === null || !d) return;
			d += `${kind === 0 ? "L" : "C"}${got}`;
		} else if (kind === 2) {
			const got = take(1);
			if (got === null) return;
			d += `M${got}`;
		} else if (kind === 3) d += d ? "Z" : "";
		else if (kind === 4) finish();
		else if (word >> 8 === 0xaa) fill = false;
		else if (word >> 8 === 0xab) stroke = false;
		else return;
	}
	finish();
	return out.length ? out : undefined;
}
