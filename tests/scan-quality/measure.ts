type Point = [number, number];
export type Corners = [Point, Point, Point, Point];

function side([ax, ay]: Point, [bx, by]: Point, [x, y]: Point) {
	return (bx - ax) * (y - ay) - (by - ay) * (x - ax);
}

function area(points: Point[]) {
	return points.reduce((sum, p, i) => {
		const next = points[(i + 1) % points.length];
		return sum + (p[0] * next[1] - next[0] * p[1]) / 2;
	}, 0);
}

/** Clip against each labelled edge in turn, keeping the clockwise interior. */
function intersection(crop: Corners, label: Corners) {
	let points: Point[] = crop;
	for (const [i, a] of label.entries()) {
		const b = label[(i + 1) % label.length];
		const kept: Point[] = [];
		for (const [j, p] of points.entries()) {
			const q = points[(j + 1) % points.length];
			const from = side(a, b, p);
			const to = side(a, b, q);
			if (from >= 0) kept.push(p);
			if (from >= 0 !== to >= 0) {
				const k = from / (from - to);
				kept.push([p[0] + k * (q[0] - p[0]), p[1] + k * (q[1] - p[1])]);
			}
		}
		points = kept;
	}
	return area(points);
}

export function measure(crop: Corners, label: Corners) {
	for (const points of [crop, label]) {
		if (
			points.length !== 4 ||
			!points.every(
				(p, i) => side(p, points[(i + 1) % 4], points[(i + 2) % 4]) > 0,
			)
		)
			throw new Error("Expected four clockwise corners");
	}
	const common = intersection(crop, label);
	const total = area(label);
	const errors = crop.map(([x, y], i) =>
		Math.hypot(x - label[i][0], y - label[i][1]),
	);
	return {
		iou: common / (area(crop) + total - common),
		clipped: Math.max(0, 1 - common / total),
		worstCornerPx: Math.max(...errors),
	};
}
