/**
 * Outlines of PowerPoint's named shapes. A shape says only its name
 * ("leftArrow") and how its yellow handles are set; the outline itself
 * is Office's. These are the ones decks really use, worked out from the
 * same guide formulas, in CSS px of the shape's own box. A name not
 * listed here is drawn as its box, as before.
 */

/** Handle values by name ("adj1"), in 1/100,000. */
export type Handles = Record<string, number>;

export interface PresetPath {
	d: string;
	fill: boolean;
	stroke: boolean;
}

/** Names drawn as a simpler shape the viewer already knows. */
const ALIAS: Record<string, string> = {
	flowChartProcess: "rect",
	flowChartDecision: "diamond",
	flowChartConnector: "ellipse",
	flowChartAlternateProcess: "roundRect",
	flowChartExtract: "triangle",
	cloud: "ellipse",
	cloudCallout: "ellipse",
	wedgeEllipseCallout: "ellipse",
	smileyFace: "ellipse",
	notchedRightArrow: "rightArrow",
	curvedConnector4: "curvedConnector3",
	curvedConnector5: "curvedConnector3",
};
export const presetName = (geom: string) => ALIAS[geom] ?? geom;

const STAR: Record<string, [points: number, adj: number]> = {
	star4: [4, 12500],
	star6: [6, 28868],
	star8: [8, 37500],
	star10: [10, 42533],
	star12: [12, 37500],
	star16: [16, 37500],
	star24: [24, 37500],
	star32: [32, 37500],
};

type Pt = readonly [number, number];
const n = (v: number) => Math.round(v * 100) / 100;
const poly = (...pts: Pt[]) =>
	`M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
const line = (...pts: Pt[]) =>
	`M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}`;
/** An elliptical arc to (x, y); `turn` 1 is clockwise. */
const arc = (rx: number, ry: number, turn: 0 | 1, x: number, y: number) =>
	`A${n(rx)} ${n(ry)} 0 0 ${turn} ${n(x)} ${n(y)}`;
const ellipse = (cx: number, cy: number, rx: number, ry: number, turn: 0 | 1) =>
	`M${n(cx - rx)} ${n(cy)}${arc(rx, ry, turn, cx + rx, cy)}${arc(rx, ry, turn, cx - rx, cy)}Z`;
/** A box whose corners are rounded (or cut) by a size each: top left,
 * top right, bottom right, bottom left. */
const corners = (
	w: number,
	h: number,
	[a, b, c, d]: [number, number, number, number],
	cut: boolean,
) => {
	const to = (r: number, x: number, y: number) =>
		cut || !r ? `L${n(x)} ${n(y)}` : arc(r, r, 1, x, y);
	return `M${n(a)} 0L${n(w - b)} 0${to(b, w, b)}L${n(w)} ${n(h - c)}${to(c, w - c, h)}L${n(d)} ${n(h)}${to(d, 0, h - d)}L0 ${n(a)}${to(a, a, 0)}Z`;
};

/** The outline of a named shape `w` by `h`, or null when it is not one
 * of these. */
export function presetPaths(
	geom: string,
	w: number,
	h: number,
	handles: Handles = {},
): PresetPath[] | null {
	const ss = Math.min(w, h);
	const cx = w / 2;
	const cy = h / 2;
	/** A handle as a fraction, kept within what the shape allows. */
	const at = (name: string, fallback: number, max = 100000) => {
		// One handle is named "adj", several "adj1", "adj2", ...
		const given =
			handles[name] ?? (name === "adj" ? handles.adj1 : undefined) ?? fallback;
		return Math.max(0, Math.min(max, given)) / 100000;
	};
	const free = (name: string, fallback: number) =>
		(handles[name] ?? fallback) / 100000;
	const solid = (d: string): PresetPath[] => [{ d, fill: true, stroke: true }];
	const open = (d: string): PresetPath[] => [{ d, fill: false, stroke: true }];

	const star = STAR[geom];
	if (star) {
		const [points, adj] = star;
		const inner = at("adj", adj, 50000) * 2;
		return solid(
			poly(
				...Array.from({ length: points * 2 }, (_, i): Pt => {
					const angle = (i * Math.PI) / points - Math.PI / 2;
					const r = i % 2 ? inner : 1;
					return [cx + cx * r * Math.cos(angle), cy + cy * r * Math.sin(angle)];
				}),
			),
		);
	}

	switch (geom) {
		case "rightArrow":
		case "leftArrow": {
			const half = (h * at("adj1", 50000)) / 2;
			const tip = ss * at("adj2", 50000, (100000 * w) / (ss || 1));
			const pts: Pt[] = [
				[0, cy - half],
				[w - tip, cy - half],
				[w - tip, 0],
				[w, cy],
				[w - tip, h],
				[w - tip, cy + half],
				[0, cy + half],
			];
			return solid(
				poly(
					...(geom === "leftArrow" ? pts.map(([x, y]): Pt => [w - x, y]) : pts),
				),
			);
		}
		case "downArrow":
		case "upArrow": {
			const half = (w * at("adj1", 50000)) / 2;
			const tip = ss * at("adj2", 50000, (100000 * h) / (ss || 1));
			const pts: Pt[] = [
				[cx - half, 0],
				[cx - half, h - tip],
				[0, h - tip],
				[cx, h],
				[w, h - tip],
				[cx + half, h - tip],
				[cx + half, 0],
			];
			return solid(
				poly(
					...(geom === "upArrow" ? pts.map(([x, y]): Pt => [x, h - y]) : pts),
				),
			);
		}
		case "leftRightArrow": {
			const half = (h * at("adj1", 50000)) / 2;
			const tip = ss * at("adj2", 50000, (50000 * w) / (ss || 1));
			return solid(
				poly(
					[0, cy],
					[tip, 0],
					[tip, cy - half],
					[w - tip, cy - half],
					[w - tip, 0],
					[w, cy],
					[w - tip, h],
					[w - tip, cy + half],
					[tip, cy + half],
					[tip, h],
				),
			);
		}
		case "upDownArrow": {
			const half = (w * at("adj1", 50000)) / 2;
			const tip = ss * at("adj2", 50000, (50000 * h) / (ss || 1));
			return solid(
				poly(
					[cx, 0],
					[w, tip],
					[cx + half, tip],
					[cx + half, h - tip],
					[w, h - tip],
					[cx, h],
					[0, h - tip],
					[cx - half, h - tip],
					[cx - half, tip],
					[0, tip],
				),
			);
		}
		case "homePlate":
		case "chevron": {
			const tip = ss * at("adj", 50000, (100000 * w) / (ss || 1));
			const pts: Pt[] = [
				[0, 0],
				[w - tip, 0],
				[w, cy],
				[w - tip, h],
				[0, h],
			];
			if (geom === "chevron") pts.push([tip, cy]);
			return solid(poly(...pts));
		}
		case "parallelogram": {
			const x = ss * at("adj", 25000, (100000 * w) / (ss || 1));
			return solid(poly([0, h], [x, 0], [w, 0], [w - x, h]));
		}
		case "flowChartInputOutput":
			return solid(poly([0, h], [w / 5, 0], [w, 0], [(w * 4) / 5, h]));
		case "trapezoid": {
			const x = ss * at("adj", 25000, (50000 * w) / (ss || 1));
			return solid(poly([0, h], [x, 0], [w - x, 0], [w, h]));
		}
		case "flowChartManualOperation":
			return solid(poly([0, 0], [w, 0], [(w * 4) / 5, h], [w / 5, h]));
		case "flowChartManualInput":
			return solid(poly([0, h / 5], [w, 0], [w, h], [0, h]));
		case "flowChartMerge":
			return solid(poly([0, 0], [w, 0], [cx, h]));
		case "flowChartPreparation":
		case "hexagon": {
			const x =
				geom === "hexagon"
					? ss * at("adj", 25000, (50000 * w) / (ss || 1))
					: w / 5;
			return solid(
				poly([0, cy], [x, 0], [w - x, 0], [w, cy], [w - x, h], [x, h]),
			);
		}
		case "octagon": {
			const x = ss * at("adj", 29289, 50000);
			return solid(corners(w, h, [x, x, x, x], true));
		}
		case "pentagon":
		case "star5": {
			// A regular pentagon stretched to touch all four sides.
			const rx = cx * 1.05146;
			const ry = cy * 1.10557;
			const inner = at("adj", 19098, 50000) * 2;
			const pts: Pt[] = [];
			for (let i = 0; i < 10; i++) {
				if (i % 2 && geom === "pentagon") continue;
				const angle = (i * Math.PI) / 5 - Math.PI / 2;
				const r = i % 2 ? inner : 1;
				pts.push([
					cx + rx * r * Math.cos(angle),
					ry + ry * r * Math.sin(angle),
				]);
			}
			return solid(poly(...pts));
		}
		case "plus":
		case "mathPlus": {
			const x = ss * at("adj", 25000, 50000);
			return solid(
				poly(
					[0, x],
					[x, x],
					[x, 0],
					[w - x, 0],
					[w - x, x],
					[w, x],
					[w, h - x],
					[w - x, h - x],
					[w - x, h],
					[x, h],
					[x, h - x],
					[0, h - x],
				),
			);
		}
		case "round1Rect":
			return solid(
				corners(w, h, [0, ss * at("adj", 16667, 50000), 0, 0], false),
			);
		case "round2SameRect":
		case "snip2SameRect": {
			const a = ss * at("adj1", 16667, 50000);
			const b = ss * at("adj2", 0, 50000);
			return solid(corners(w, h, [a, a, b, b], geom === "snip2SameRect"));
		}
		case "round2DiagRect":
		case "snip2DiagRect": {
			const snip = geom === "snip2DiagRect";
			const a = ss * at("adj1", snip ? 0 : 16667, 50000);
			const b = ss * at("adj2", snip ? 16667 : 0, 50000);
			return solid(corners(w, h, [a, b, a, b], snip));
		}
		case "snip1Rect":
			return solid(
				corners(w, h, [0, ss * at("adj", 16667, 50000), 0, 0], true),
			);
		case "flowChartTerminator": {
			const rx = (w * 3475) / 21600;
			return solid(
				`M${n(rx)} 0L${n(w - rx)} 0${arc(rx, cy, 1, w - rx, h)}L${n(rx)} ${n(h)}${arc(rx, cy, 1, rx, 0)}Z`,
			);
		}
		case "flowChartDocument": {
			const y = (v: number) => n((v * h) / 21600);
			return solid(
				`M0 0L${n(w)} 0L${n(w)} ${y(17322)}C${n(cx)} ${y(17322)} ${n(cx)} ${y(23922)} 0 ${y(20172)}Z`,
			);
		}
		case "flowChartPredefinedProcess":
			return [
				...solid(poly([0, 0], [w, 0], [w, h], [0, h])),
				...open(
					line([w / 8, 0], [w / 8, h]) +
						line([(w * 7) / 8, 0], [(w * 7) / 8, h]),
				),
			];
		case "wedgeRectCallout":
		case "wedgeRoundRectCallout": {
			const dx = w * free("adj1", -20833);
			const dy = h * free("adj2", 62500);
			const tip = `L${n(cx + dx)} ${n(cy + dy)}`;
			const r =
				geom === "wedgeRoundRectCallout" ? ss * at("adj3", 16667, 50000) : 0;
			// The tail leaves the side it points away from most.
			const upright = Math.abs(dy) * w > Math.abs(dx) * h;
			const side = upright ? (dy > 0 ? "b" : "t") : dx > 0 ? "r" : "l";
			const [x1, x2] =
				dx > 0 ? [w * (7 / 12), w * (10 / 12)] : [w / 6, w * (5 / 12)];
			const [y1, y2] =
				dy > 0 ? [h * (7 / 12), h * (10 / 12)] : [h / 6, h * (5 / 12)];
			const tail = (on: string, a: Pt, b: Pt) =>
				side === on ? `L${n(a[0])} ${n(a[1])}${tip}L${n(b[0])} ${n(b[1])}` : "";
			const turn = (x: number, y: number) => (r ? arc(r, r, 1, x, y) : "");
			return solid(
				`M${n(r)} 0${tail("t", [x1, 0], [x2, 0])}L${n(w - r)} 0${turn(w, r)}${tail("r", [w, y1], [w, y2])}L${n(w)} ${n(h - r)}${turn(w - r, h)}${tail("b", [x2, h], [x1, h])}L${n(r)} ${n(h)}${turn(0, h - r)}${tail("l", [0, y2], [0, y1])}L0 ${n(r)}${turn(r, 0)}Z`,
			);
		}
		case "can":
		case "flowChartMagneticDisk": {
			const ry =
				geom === "can"
					? (ss * at("adj", 25000, (50000 * h) / (ss || 1))) / 2
					: h / 6;
			return [
				...solid(
					`M0 ${n(ry)}${arc(cx, ry, 1, w, ry)}L${n(w)} ${n(h - ry)}${arc(cx, ry, 1, 0, h - ry)}Z`,
				),
				...open(`M0 ${n(ry)}${arc(cx, ry, 0, w, ry)}`),
			];
		}
		case "donut": {
			const d = ss * at("adj", 25000, 50000);
			return solid(
				ellipse(cx, cy, cx, cy, 1) + ellipse(cx, cy, cx - d, cy - d, 0),
			);
		}
		case "frame": {
			const d = ss * at("adj1", 12500, 50000);
			return solid(
				poly([0, 0], [w, 0], [w, h], [0, h]) +
					poly([d, d], [d, h - d], [w - d, h - d], [w - d, d]),
			);
		}
		case "foldedCorner": {
			const d = ss * at("adj", 16667, 50000);
			return [
				...solid(poly([0, 0], [w, 0], [w, h - d], [w - d, h], [0, h])),
				...open(line([w - d, h], [w - d * 0.8, h - d * 0.8], [w, h - d])),
			];
		}
		case "heart": {
			const x = (v: number) => n(cx + (w * v) / 48);
			return solid(
				`M${n(cx)} ${n(h / 4)}C${x(10)} ${n(-h / 3)} ${x(49)} ${n(h / 4)} ${n(cx)} ${n(h)}C${x(-49)} ${n(h / 4)} ${x(-10)} ${n(-h / 3)} ${n(cx)} ${n(h / 4)}Z`,
			);
		}
		case "teardrop":
			return solid(
				`M0 ${n(cy)}${arc(cx, cy, 1, cx, 0)}L${n(w)} 0L${n(w)} ${n(cy)}${arc(cx, cy, 1, cx, h)}${arc(cx, cy, 1, 0, cy)}Z`,
			);
		case "leftBrace":
		case "rightBrace": {
			const r = ss * at("adj1", 8333, 50000);
			const mid = Math.max(r * 2, Math.min(h - r * 2, h * at("adj2", 50000)));
			const flip = geom === "rightBrace";
			const x = (v: number) => n(flip ? w - v : v);
			const inward: 0 | 1 = flip ? 0 : 1;
			const outward: 0 | 1 = flip ? 1 : 0;
			const bend = (turn: 0 | 1, px: number, py: number) =>
				`A${n(cx)} ${n(r)} 0 0 ${turn} ${x(px)} ${n(py)}`;
			return open(
				`M${x(w)} ${n(h)}${bend(inward, cx, h - r)}L${x(cx)} ${n(mid + r)}${bend(outward, 0, mid)}${bend(outward, cx, mid - r)}L${x(cx)} ${n(r)}${bend(inward, w, 0)}`,
			);
		}
		case "leftBracket":
		case "rightBracket": {
			const r = ss * at("adj", 8333, 50000);
			const flip = geom === "rightBracket";
			const x = (v: number) => n(flip ? w - v : v);
			const turn = flip ? 0 : 1;
			return open(
				`M${x(w)} ${n(h)}A${n(w)} ${n(r)} 0 0 ${turn} ${x(0)} ${n(h - r)}L${x(0)} ${n(r)}A${n(w)} ${n(r)} 0 0 ${turn} ${x(w)} 0`,
			);
		}
		case "bentConnector2":
			return open(line([0, 0], [w, 0], [w, h]));
		case "bentConnector3": {
			const x = w * free("adj1", 50000);
			return open(line([0, 0], [x, 0], [x, h], [w, h]));
		}
		case "bentConnector4": {
			const x = w * free("adj1", 50000);
			const y = h * free("adj2", 50000);
			return open(line([0, 0], [x, 0], [x, y], [w, y], [w, h]));
		}
		case "bentConnector5": {
			const x = w * free("adj1", 50000);
			const y = h * free("adj2", 50000);
			const x2 = w * free("adj3", 50000);
			return open(line([0, 0], [x, 0], [x, y], [x2, y], [x2, h], [w, h]));
		}
		case "curvedConnector2":
			return open(`M0 0C${n(cx)} 0 ${n(w)} ${n(cy)} ${n(w)} ${n(h)}`);
		case "curvedConnector3": {
			const x = w * free("adj1", 50000);
			return open(
				`M0 0C${n(x / 2)} 0 ${n(x)} ${n(h / 4)} ${n(x)} ${n(cy)}C${n(x)} ${n((h * 3) / 4)} ${n((w + x) / 2)} ${n(h)} ${n(w)} ${n(h)}`,
			);
		}
		default:
			return null;
	}
}
