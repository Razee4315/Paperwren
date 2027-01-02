import { fromSides } from "./fallback";
import { type Quad, area, quadGap, validCrop } from "./geometry";
import type { Pixels } from "./pixels";

/** Live capture needs a margin on all four sides. The still-photo
 * detector is allowed to recover more difficult or incomplete pages. */
function visiblePage(photo: Pixels): Quad | null {
	const { width, height, data } = photo;
	const q = fromSides(photo);
	if (!q || !validCrop(q, width, height) || area(q) < width * height * 0.24)
		return null;
	const margin = Math.max(8, Math.min(width, height) * 0.035);
	if (
		q.some(
			({ x, y }) =>
				x < margin || y < margin || x > width - margin || y > height - margin,
		)
	)
		return null;
	// A printed rectangle or a grid can produce four convincing lines.
	// Check for light paper and a persistent colour step across each one.
	for (let i = 0; i < 4; i++) {
		const a = q[i];
		const b = q[(i + 1) % 4];
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const step = 7 / Math.hypot(dx, dy);
		const nx = -dy * step;
		const ny = dx * step;
		let hits = 0;
		for (let j = 1; j <= 12; j++) {
			const x = a.x + (dx * j) / 13;
			const y = a.y + (dy * j) / 13;
			const inside = 4 * (Math.floor(y + ny) * width + Math.floor(x + nx));
			const outside = 4 * (Math.floor(y - ny) * width + Math.floor(x - nx));
			if (data[inside] + 2 * data[inside + 1] + data[inside + 2] < 4 * 105)
				continue;
			if (
				Math.max(
					Math.abs(data[inside] - data[outside]),
					Math.abs(data[inside + 1] - data[outside + 1]),
					Math.abs(data[inside + 2] - data[outside + 2]),
				) >= 18
			)
				hits++;
		}
		if (hits < 8) return null;
	}
	return q;
}

/** Called only for fresh preview frames, with a monotonic time in ms.
 * Keeps corners, never the camera pixels. */
export class LivePage {
	private width = 0;
	private height = 0;
	private lastTime = Number.NEGATIVE_INFINITY;
	private latest: Quad | null = null;
	private anchor: Quad | null = null;
	private since = 0;
	private steady = 0;
	private locked = false;
	private taken: Quad | null = null;
	private away = 0;

	/** Manual and automatic shots both wait for a page change. */
	captured() {
		this.locked = true;
		this.taken = this.latest;
		this.anchor = null;
		this.away = 0;
	}

	sample(photo: Pixels, now: number, auto: boolean) {
		const { width, height } = photo;
		if (width !== this.width || height !== this.height) {
			this.width = width;
			this.height = height;
			this.taken = null;
			this.anchor = null;
			this.away = 0;
		}
		// Resuming a hidden viewfinder must start a new steady interval.
		if (now <= this.lastTime || now - this.lastTime > 600) {
			this.anchor = null;
			this.away = 0;
		}
		this.lastTime = now;
		const quad = visiblePage(photo);
		this.latest = quad;
		const side = Math.min(width, height);
		if (this.locked) {
			this.taken ??= quad;
			// One noisy corner should not rearm the shutter.
			let moved = 0;
			if (quad && this.taken) {
				for (let i = 0; i < 4; i++) {
					const p = this.taken[i];
					if (Math.hypot(p.x - quad[i].x, p.y - quad[i].y) > side * 0.09)
						moved++;
				}
			}
			this.away = !quad || moved >= 2 ? this.away + 1 : 0;
			if (this.away >= 3) this.locked = false;
		}
		if (!auto || !quad || this.locked) {
			this.anchor = null;
			return { quad, shoot: false };
		}
		// Compare to the first frame so a slow pan cannot look steady.
		if (!this.anchor || quadGap(this.anchor, quad) > side * 0.02) {
			this.anchor = quad;
			this.since = now;
			this.steady = 0;
		}
		this.steady++;
		const shoot = this.steady >= 6 && now - this.since >= 1000;
		if (shoot) this.captured();
		return { quad, shoot };
	}
}
