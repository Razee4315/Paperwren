/**
 * Icons hang from elastic cords as real pendulums: longer cords swing slower,
 * and a dropped icon falls on a slack cord and bounces when it goes taut.
 * Polar state keeps every swing bounded.
 */
export type Pendulum = { r: number; rv: number; th: number; w: number };
export const GRAVITY = 2400;
const STIFFNESS = 1400, CORD_DAMPING = 26, SWING_DAMPING = .55;
const MAX_ANGLE = 1.15, MAX_SPIN = 7, MAX_RADIAL = 900;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Advances one pendulum of rest length `length` by `dt` seconds; `wind` is a sideways push in px/s². */
export function stepPendulum(p: Pendulum, dt: number, length: number, wind = 0) {
 const time = Math.min(dt, .05), steps = Math.max(1, Math.ceil(time * 240)), h = time / steps;
 const natural = length - GRAVITY / STIFFNESS, shortest = length * .35;
 for (let i = 0; i < steps; i++) {
  const sin = Math.sin(p.th), cos = Math.cos(p.th);
  // A cord pulls but never pushes: below its natural length it is slack.
  const tension = p.r > natural ? STIFFNESS * (p.r - natural) + CORD_DAMPING * p.rv : 0;
  p.rv += (p.r * p.w * p.w + GRAVITY * cos - Math.max(0, tension)) * h;
  p.w += ((wind * cos - GRAVITY * sin - 2 * p.rv * p.w) / p.r - SWING_DAMPING * p.w) * h;
  p.rv = clamp(p.rv, -MAX_RADIAL, MAX_RADIAL); p.w = clamp(p.w, -MAX_SPIN, MAX_SPIN);
  p.r += p.rv * h; p.th += p.w * h;
  if (p.r < shortest) { p.r = shortest; p.rv = Math.max(0, p.rv); }
  if (Math.abs(p.th) > MAX_ANGLE) { p.th = Math.sign(p.th) * MAX_ANGLE; p.w *= -.3; }
 }
}

export function isOverstretched(x: number, y: number, length: number, threshold: number) {
 return Math.hypot(x, length + y) - length > threshold;
}

/** The washing line the files hang from: its height at the page's edges,
 * and how far it sags in the middle by itself. */
export const LINE_Y = 74;
const SAG = 26;
/** Height of the line at `u` (0 to 1 across the page) with nothing on it. */
export function lineAt(u: number) {
 const t = clamp(u, 0, 1) * 2 - 1;
 return LINE_Y + SAG * (1 - t * t);
}
/** A plucked string: how far point `s` (0 at the peg, 1 at the file) is off
 * its rest, `t` seconds after being plucked `size` pixels wide. */
export function pluckAt(size: number, t: number, s: number) {
 if (!size || t < 0 || t > 1.6) return 0;
 return size * Math.exp(-3.4 * t) * Math.sin(Math.PI * clamp(s, 0, 1)) * Math.cos(46 * t);
}
/** The draught a passing pointer or a scroll makes, in px/s²: it leans the
 * files over by a degree or two and no further, however fast or often. */
export const MOST_DRAUGHT = 45;
export function draught(speed: number, share: number) {
 return MOST_DRAUGHT * Math.tanh(speed * share / MOST_DRAUGHT);
}
/** Pulled far enough, and downwards: the file is opened. */
export function isOpened(x: number, y: number, threshold: number) {
 return y > threshold && y > Math.abs(x) * .8;
}

/** The lowest compact card has only 25 px above the heading. Leave
 * room for its peg to dip, and keep both thresholds above tap jitter. */
export function pullLimits(width: number, top: number, height: number, available: number) {
 const compact = width <= 600;
 const maxY = compact ? 290 - top - height : Math.min(210, available - top - height - 20);
 const release = Math.max(10, Math.min(compact ? 48 : 95, maxY * .6));
 return { maxY, release, open: release * .84 };
}

/** What the flying wren (scripts/wren.ts) needs to perch on a hanging file. */
export type Hanger = {
 /** False while the file is falling, held, hidden or reduced motion is on. */
 perchable(): boolean;
 held(): boolean;
 /** Viewport point on the flat top edge of the page, `u` from its left end towards the string. */
 perch(u: number): { x: number; y: number };
 /** Current tilt in degrees. */
 angle(): number;
 /** Adds a push in px/s, as a landing or departing bird would. */
 nudge(vx: number, vy: number): void;
};
export const hangers: Hanger[] = [];
export function initTethers(root: HTMLElement) {
 const reduced = matchMedia('(prefers-reduced-motion: reduce)');
 const cords = root.querySelectorAll<SVGGElement>('.strings .hang');
 const line = root.querySelectorAll<SVGPathElement>('.strings .line');
 const pegs = root.querySelectorAll<SVGGElement>('.strings .peg');
 const nodes = [...root.querySelectorAll<HTMLButtonElement>('[data-file]')].map((el, i) => ({
  el, paths: [...cords[i]!.querySelectorAll('path')], r: 0, rv: 0, th: 0, w: 0, length: 1, delay: 0, falling: false, fallV: 0,
  left: 0, top: 0, w0: 0, h: 0, x: 0, y: 0, dragVX: 0, dragVY: 0,
  dip: 0, dipV: 0, rest: LINE_Y, pluck: 0, plucked: -9, gust: 0,
  angle: 0, pointer: -1, lastX: 0, lastY: 0, startX: 0, startY: 0, lastTime: 0, rope: [] as { x: number; y: number; px: number; py: number }[],
 }));
 let visible = false, frame = 0, previous = 0, elapsed = 0;
 /** The draught of a scroll: where it is going, and where it is now. */
 let drawn = 0, drift = 0;
 let width = root.clientWidth;
 type Node = typeof nodes[number];
 /** Where its peg holds the line now: lower while something pulls on it. */
 const peg = (n: Node) => n.rest + n.dip;
 const syncXY = (n: Node) => { n.x = n.r * Math.sin(n.th); n.y = n.r * Math.cos(n.th) - n.length + n.dip; };
 const cancelHolds: Array<() => void> = [];
 const measure = () => {
  for (const cancel of cancelHolds) cancel();
  width = root.clientWidth;
  nodes.forEach(n => {
   n.left = n.el.offsetLeft; n.top = n.el.offsetTop;
   n.w0 = n.el.offsetWidth; n.h = n.el.offsetHeight;
   n.rest = lineAt((n.left + n.w0 / 2) / Math.max(1, width)); n.dip = 0; n.dipV = 0;
   n.length = Math.max(1, n.top + 5 - n.rest);
   n.r = n.length; n.rv = 0; n.th = 0; n.w = 0; n.delay = 0; n.falling = false;
   const ax = n.left + n.w0 / 2;
   n.rope = Array.from({length: 12}, (_, j) => ({x: ax, y: n.rest + n.length * j / 11, px: ax, py: n.rest + n.length * j / 11}));
   syncXY(n);
  });
  draw();
 };
 const limits = (n: typeof nodes[number]) => {
  const travel = width <= 600 ? 65 : 220;
  return { minX: Math.max(-travel, 8 - n.left), maxX: Math.min(travel, width - n.left - n.w0 - 8),
   minY: n.rest + 14 - n.top, ...pullLimits(width, n.top, n.h, root.clientHeight) };
 };
 const draw = () => {
  nodes.forEach(n => {
   if (!n.w0) { n.paths.forEach(p => { p.style.opacity = '0'; }); return; }
   const held = n.pointer !== -1;
   const angle = reduced.matches ? 0 : held
    ? -Math.atan2(n.x, n.length + n.y - n.dip) * 50 + clamp(n.dragVX * .02, -12, 12)
    : -n.th * 180 / Math.PI * .85 + clamp(n.w * 4, -10, 10);
   n.angle = angle;
   n.el.style.transform = `translate3d(${n.x}px, ${n.y}px, 0) rotate(${angle}deg)`;
   // Light comes from above, so the shadow stays put while the icon turns.
   const rad = -angle * Math.PI / 180, lift = held ? 1.6 : 1;
   n.el.style.setProperty('--sx', `${(4 * Math.cos(rad) - 11 * Math.sin(rad)) * lift}`);
   n.el.style.setProperty('--sy', `${(4 * Math.sin(rad) + 11 * Math.cos(rad)) * lift}`);
   const ax = n.left + n.w0 / 2, ay = peg(n);
   const ex = ax + n.x, ey = n.top + n.y + 5;
   const rope = n.rope, segment = n.length / 11;
   for (let j = 1; j < 11; j++) {
    const p = rope[j]!, vx = (p.x - p.px) * .94, vy = (p.y - p.py) * .94;
    p.px = p.x; p.py = p.y; p.x += vx; p.y += vy + .35;
   }
   for (let k = 0; k < 18; k++) {
    rope[0]!.x = ax; rope[0]!.y = ay; rope[11]!.x = ex; rope[11]!.y = ey;
    for (let j = 0; j < 11; j++) {
     const a = rope[j]!, b = rope[j + 1]!, dx = b.x - a.x, dy = b.y - a.y;
     const distance = Math.hypot(dx, dy) || .001;
     // Only a stretched segment pulls; a slack one is left to sag.
     const diff = Math.max(0, distance - segment) / distance;
     if (j > 0) { a.x += dx * diff * .5; a.y += dy * diff * .5; }
     if (j < 10) { b.x -= dx * diff * .5; b.y -= dy * diff * .5; }
    }
   }
   rope[11]!.x = ex; rope[11]!.y = ey;
   const since = elapsed - n.plucked;
   const shown = rope.map((p, j) => ({ x: p.x + pluckAt(n.pluck, since, j / 11), y: p.y }));
   let d = `M ${shown[0]!.x} ${shown[0]!.y}`;
   for (let j = 1; j < 11; j++) {
    const a = shown[j]!, b = shown[j + 1]!;
    d += ` Q ${a.x} ${a.y} ${(a.x + b.x) / 2} ${(a.y + b.y) / 2}`;
   }
   d += ` L ${ex} ${ey}`;
   n.paths.forEach(p => { p.setAttribute('d', d); p.style.opacity = n.falling || ey < ay ? '0' : '1'; });
  });
  drawLine();
 };
 /** The line through its pegs, as one smooth curve from edge to edge. */
 const drawLine = () => {
  if (!line.length) return;
  const held = nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.w0).map(({ n, i }) => ({ x: n.left + n.w0 / 2, y: peg(n), i })).sort((a, b) => a.x - b.x);
  const pts = [{ x: -40, y: LINE_Y - 6 }, ...held, { x: width + 40, y: LINE_Y - 6 }];
  let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
  for (let i = 0; i < pts.length - 1; i++) {
   const p0 = pts[Math.max(0, i - 1)]!, p1 = pts[i]!, p2 = pts[i + 1]!, p3 = pts[Math.min(pts.length - 1, i + 2)]!;
   // Between two far pegs the line hangs a little by its own weight.
   const slack = Math.max(0, p2.x - p1.x - 140) * .045;
   d += ` C ${p1.x + (p2.x - p0.x) / 7} ${p1.y + (p2.y - p0.y) / 7 + slack}, ${p2.x - (p3.x - p1.x) / 7} ${p2.y - (p3.y - p1.y) / 7 + slack}, ${p2.x} ${p2.y}`;
  }
  line.forEach(path => path.setAttribute('d', d));
  nodes.forEach((n, i) => {
   const g = pegs[i]; if (!g) return;
   g.style.opacity = n.w0 ? '1' : '0';
   g.setAttribute('transform', `translate(${n.left + n.w0 / 2} ${peg(n)}) rotate(${clamp(-n.th * 26, -16, 16)})`);
  });
 };
 const tick = (now: number) => {
  frame = 0;
  if (!visible || document.hidden || reduced.matches) return;
  const dt = previous ? Math.min((now - previous) / 1000, .033) : 1 / 60;
  previous = now; elapsed += dt;
  drift += (drawn - drift) * Math.min(1, dt * 3); drawn *= Math.exp(-5 * dt);
  // The line gives where a file pulls on its peg, and springs back.
  for (const n of nodes) {
   if (!n.w0) continue;
   const stretch = n.pointer !== -1 ? Math.hypot(n.x, n.length + n.y - n.dip) - n.length : n.falling || n.delay > 0 ? 0 : n.r - n.length;
   const goal = clamp(stretch * .22, -7, 30);
   const steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps;
   for (let k = 0; k < steps; k++) { n.dipV += ((goal - n.dip) * 260 - n.dipV * 11) * h; n.dip += n.dipV * h; }
  }
  nodes.forEach((n, i) => {
   if (n.pointer !== -1 || !n.w0) return;
   if (n.delay > 0) { n.delay -= dt; return; }
   if (n.falling) {
    n.fallV += GRAVITY * dt; n.y += n.fallV * dt;
    // Once the icon drops past the ceiling its cord pays out behind it, slack until it catches.
    if (n.top + n.y + 5 > peg(n) + 12) {
     n.falling = false;
     n.r = n.length + n.y - n.dip; n.rv = n.fallV; n.w = 0;
     n.th = (n.left + n.w0 / 2 < width / 2 ? 1 : -1) * (.04 + (i % 3) * .025);
     const ax = n.left + n.w0 / 2, ey = n.top + n.y + 5;
     n.rope.forEach((p, j) => { p.x = p.px = ax; p.y = p.py = peg(n) + (ey - peg(n)) * j / 11; });
     syncXY(n);
    }
    return;
   }
   // Two slow gusts per icon, out of phase, read as a draught rather than a loop.
   n.gust *= Math.exp(-2.6 * dt);
   const wind = 55 * Math.sin(elapsed * .37 + i * 1.9) + 30 * Math.sin(elapsed * .83 + i * .7) + n.gust + drift;
   stepPendulum(n, dt, n.length, wind);
   syncXY(n);
   // The page edges are walls: an icon knocks against them and swings back.
   const b = limits(n), edge = n.x < b.minX ? b.minX : n.x > b.maxX ? b.maxX : undefined;
   if (edge !== undefined) {
    n.th = Math.asin(clamp(edge / n.r, -.9, .9)); n.w = -Math.sign(edge) * Math.abs(n.w) * .4;
    syncXY(n);
   }
  });
  draw(); frame = requestAnimationFrame(tick);
 };
 const start = () => { if (!frame && visible && !document.hidden && !reduced.matches) { previous = 0; frame = requestAnimationFrame(tick); } };
 const stop = () => {
  for (const cancel of cancelHolds) cancel();
  cancelAnimationFrame(frame); frame = 0; previous = 0;
 };
 measure();
 hangers.length = 0;
 for (const n of nodes) hangers.push({
  perchable: () => !!n.w0 && !n.falling && n.delay <= 0 && n.pointer === -1 && !reduced.matches,
  held: () => n.pointer !== -1,
  angle: () => n.angle,
  perch: u => {
   // The icon SVG (48x50 viewBox) is centred in the button's padding box; its page's
   // flat top runs from x 11 to 31 at y 1, with the string tied at 24.
   const box = root.getBoundingClientRect(), pad = 4;
   const scale = Math.min((n.w0 - pad * 2) / 48, (n.h - pad * 2) / 50);
   const lx = pad + (n.w0 - pad * 2 - 48 * scale) / 2 + (11.5 + u * 8) * scale - n.w0 / 2;
   const ly = pad + (n.h - pad * 2 - 50 * scale) / 2 + scale - 5;
   const rad = n.angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
   return { x: box.left + n.left + n.w0 / 2 + n.x + lx * cos - ly * sin, y: box.top + n.top + 5 + n.y + lx * sin + ly * cos };
  },
  nudge: (vx, vy) => {
   const sin = Math.sin(n.th), cos = Math.cos(n.th);
   n.rv += vx * sin + vy * cos; n.w += (vx * cos - vy * sin) / n.r;
   start();
  },
 });
 if (!reduced.matches) {
  // Icons fall in from above the page, one after another, and bounce when their cords catch.
  nodes.forEach((n, i) => { n.falling = true; n.fallV = 0; n.x = 0; n.y = -n.top - n.h - 10; n.delay = .2 + [2, 0, 3, 1, 4, 5][i]! * .11; });
  draw();
 }
 for (const n of nodes) {
  n.el.addEventListener('pointerdown', event => {
   if (event.button !== 0 || n.pointer !== -1) return;
   n.el.dataset.dragged = 'false';
   if (reduced.matches) return;
   n.pointer = event.pointerId; n.delay = 0; n.falling = false;
   n.startX = n.lastX = event.clientX; n.startY = n.lastY = event.clientY;
   n.lastTime = event.timeStamp; n.dragVX = n.dragVY = 0;
   n.el.dataset.dragging = '';
   n.el.setPointerCapture(event.pointerId);
   start();
  });
  n.el.addEventListener('pointermove', event => {
   if (n.pointer !== event.pointerId) return;
   const b = limits(n), oldX = n.x, oldY = n.y;
   n.x = clamp(n.x + event.clientX - n.lastX, b.minX, b.maxX);
   n.y = clamp(n.y + event.clientY - n.lastY, b.minY, b.maxY);
   const dt = Math.max((event.timeStamp - n.lastTime) / 1000, .008);
   n.dragVX = clamp((n.x - oldX) / dt, -1400, 1400); n.dragVY = clamp((n.y - oldY) / dt, -1400, 1400);
   if (Math.hypot(event.clientX - n.startX, event.clientY - n.startY) > 5) n.el.dataset.dragged = 'true';
   n.lastX = event.clientX; n.lastY = event.clientY; n.lastTime = event.timeStamp;
   if (n.el.dataset.dragged === 'true' && isOverstretched(n.x, n.y - n.dip, n.length, b.release)) {
    // Pulled down like a light cord, the file opens; any other way it springs back.
    if (isOpened(n.x, n.y - n.dip, b.open)) n.el.dispatchEvent(new CustomEvent('file-open', { bubbles: true }));
    release(true);
   }
   draw();
  });
  const release = (cancel = false) => {
   if (n.pointer === -1) return;
   const pointer = n.pointer; n.pointer = -1;
   if (performance.now() - n.lastTime > 100) n.dragVX = n.dragVY = 0;
   // Hand the throw to the pendulum: split the release velocity into swing and stretch.
   n.r = Math.max(n.length * .35, Math.hypot(n.x, n.length + n.y - n.dip));
   n.th = clamp(Math.atan2(n.x, n.length + n.y - n.dip), -1.15, 1.15);
   const sin = Math.sin(n.th), cos = Math.cos(n.th);
   n.rv = n.dragVX * sin + n.dragVY * cos;
   n.w = (n.dragVX * cos - n.dragVY * sin) / n.r;
   if (cancel) n.el.dataset.dragged = 'true';
   delete n.el.dataset.dragging;
   if (n.el.hasPointerCapture(pointer)) n.el.releasePointerCapture(pointer);
   start();
  };
  cancelHolds.push(() => release(true));
  n.el.addEventListener('pointerup', e => { if (n.pointer === e.pointerId) release(); });
  n.el.addEventListener('pointercancel', e => { if (n.pointer === e.pointerId) release(true); });
  n.el.addEventListener('lostpointercapture', e => { if (n.pointer === e.pointerId) release(true); });
  n.el.addEventListener('keydown', event => {
   if (event.key === 'Escape') release(true);
   if (event.key === 'Enter' || event.key === ' ') n.el.dataset.dragged = 'false';
   if (!reduced.matches && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    n.w += event.key === 'ArrowLeft' ? -1.2 : event.key === 'ArrowRight' ? 1.2 : 0;
    n.rv += event.key === 'ArrowUp' ? -500 : event.key === 'ArrowDown' ? 300 : 0;
    start();
   }
  });
 }
 // A mouse crossing a string plucks it, and moving fast makes a breeze.
 let mouseX = 0, mouseY = 0, mouseT = 0;
 root.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || reduced.matches || event.buttons) return;
  const box = root.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
  const dt = (event.timeStamp - mouseT) / 1000, was = mouseX;
  mouseT = event.timeStamp; mouseX = x; mouseY = y;
  if (dt <= 0 || dt > .12) return;
  const speed = clamp((x - was) / dt, -2600, 2600);
  for (const n of nodes) {
   if (!n.w0 || n.falling || n.delay > 0 || n.pointer !== -1) continue;
   const from = peg(n), to = n.top + n.y;
   if (y > from + 6 && y < to - 4) {
    const at = n.rope[Math.round((y - from) / (to - from) * 11)]?.x ?? 0;
    if ((was - at) * (x - at) < 0) { n.pluck = clamp(speed * .012, -13, 13); n.plucked = elapsed; }
   }
   const near = Math.hypot(n.left + n.w0 / 2 + n.x - x, n.top + n.y + n.h / 2 - mouseY);
   if (near < 210) { const push = draught(speed, .06) * (1 - near / 210); if (Math.abs(push) > Math.abs(n.gust)) n.gust = push; }
  }
  start();
 }, { passive: true });
 // Scrolling barely stirs them: a lean that is eased in and out, never a kick.
 let scrolled = window.scrollY, scrollT = 0;
 addEventListener('scroll', event => {
  const dt = Math.max(.008, (event.timeStamp - scrollT) / 1000), by = window.scrollY - scrolled;
  scrolled = window.scrollY; scrollT = event.timeStamp;
  if (visible && dt < .2) drawn = draught(by / dt, .012);
 }, { passive: true });
 const observer = new IntersectionObserver(entries => {
  visible = entries[0]?.isIntersecting ?? false;
  if (visible) start(); else stop();
 });
 observer.observe(root);
 let measuredWidth = width;
 new ResizeObserver(() => { if (root.clientWidth !== measuredWidth) { measuredWidth = root.clientWidth; measure(); } }).observe(root);
 document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
 reduced.addEventListener('change', () => { stop(); measure(); if (!reduced.matches) start(); });
}
