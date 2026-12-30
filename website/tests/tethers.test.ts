import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepPendulum, isOverstretched, isOpened, lineAt, pluckAt, draught, MOST_DRAUGHT, LINE_Y, GRAVITY, pullLimits } from '../src/scripts/tethers.ts';

const settled = (p: { r: number; rv: number; th: number; w: number }, length: number) =>
 Math.abs(p.r - length) < .5 && Math.abs(p.th) < .005 && Math.abs(p.rv) < 1 && Math.abs(p.w) < .01;

test('a hard throw swings out and settles back at rest without runaway', () => {
 const p = { r: 260, rv: 900, th: .9, w: 7 };
 for (let i = 0; i < 60 * 20; i++) {
  stepPendulum(p, 1 / 60, 200);
  assert.ok(Object.values(p).every(Number.isFinite));
  assert.ok(Math.abs(p.th) <= 1.15 && p.r >= 70 && p.r < 400);
 }
 assert.ok(settled(p, 200));
});
test('longer cords swing more slowly, like a real pendulum', () => {
 const period = (length: number) => {
  const p = { r: length, rv: 0, th: .1, w: 0 };
  let t = 0, crossings = 0, last = p.th;
  while (crossings < 2) { stepPendulum(p, 1 / 240, length); t += 1 / 240; if (Math.sign(p.th) !== Math.sign(last)) crossings++; last = p.th; }
  return t;
 };
 const short = period(120), long = period(360);
 assert.ok(Math.abs(long / short - Math.sqrt(3)) < .15);
 assert.ok(Math.abs(short - 1.5 * Math.PI * Math.sqrt(120 / GRAVITY)) < .08);
});
test('a dropped icon falls on a slack cord and bounces when it catches', () => {
 const p = { r: 70, rv: 0, th: 0, w: 0 };
 let lowest = 0;
 for (let i = 0; i < 60 * 4; i++) { stepPendulum(p, 1 / 60, 200); lowest = Math.max(lowest, p.r); }
 assert.ok(lowest > 206, 'the cord stretches on impact');
 assert.ok(settled(p, 200));
});
test('drop motion stays consistent across frame rates', () => {
 const states = [30, 60, 120].map(fps => {
  const p = { r: 70, rv: 0, th: .12, w: 0 };
  for (let i = 0; i < fps; i++) stepPendulum(p, 1 / fps, 200);
  return p;
 });
 for (const p of states) assert.ok(Math.abs(p.r - states[0]!.r) < .5 && Math.abs(p.th - states[0]!.th) < .005);
});
test('a long suspended frame is capped instead of exploding', () => {
 const p = { r: 300, rv: 400, th: 1, w: 5 };
 stepPendulum(p, 30, 200);
 assert.ok(Object.values(p).every(Number.isFinite));
 assert.ok(Math.abs(p.th) <= 1.15 && p.r < 400);
});

test('over-pull releases in every direction beyond the rope length', () => {
 assert.equal(isOverstretched(0, 96, 160, 95), true);
 assert.equal(isOverstretched(210, 0, 160, 95), true);
 assert.equal(isOverstretched(20, 20, 160, 95), false);
});

test('the washing line is level at the edges and lowest in the middle', () => {
 assert.equal(lineAt(0), LINE_Y); assert.equal(lineAt(1), LINE_Y);
 assert.ok(lineAt(.5) > lineAt(.25) && lineAt(.25) > lineAt(.05));
 assert.equal(lineAt(-3), LINE_Y);
});
test('a plucked string is still at both ends, and dies away', () => {
 assert.ok(Math.abs(pluckAt(12, .1, 0)) < 1e-9);
 assert.ok(Math.abs(pluckAt(12, .1, 1)) < 1e-9);
 assert.ok(Math.abs(pluckAt(12, 0, .5)) === 12);
 const loudest = (from: number) => Math.max(...Array.from({ length: 20 }, (_, i) => Math.abs(pluckAt(12, from + i * .01, .5))));
 assert.ok(loudest(1) < loudest(0) * .1);
 assert.equal(pluckAt(12, 5, .5), 0);
});
test('a file opens when pulled down, not when swung aside', () => {
 assert.equal(isOpened(10, 96, 80), true);
 assert.equal(isOpened(200, 96, 80), false);
 assert.equal(isOpened(0, -96, 80), false);
 assert.equal(isOpened(0, 60, 80), false);
});

test('every compact card can open before hitting the heading, including at the CSS breakpoint', () => {
 for (const width of [320, 375, 599, 600]) {
  for (const [top, height] of [[175, 70], [115, 60], [135, 60], [195, 70]] as const) {
   const { maxY, release, open } = pullLimits(width, top, height, 690);
   assert.equal(top + height + maxY, 290);
   const down = maxY * .7; // allow a 30% peg dip
   assert.ok(isOverstretched(0, down, top - LINE_Y, release));
   assert.ok(isOpened(0, down, open));
   assert.ok(!isOverstretched(0, 5, top - LINE_Y, release));
   assert.ok(!isOpened(0, 5, open));
  }
 }
 assert.equal(pullLimits(900, 300, 112, 690).release, 95);
});

test('no scroll or pointer, however fast, leans a file more than two degrees', () => {
 assert.ok(Math.abs(draught(1e6, 1)) <= MOST_DRAUGHT && draught(-900, .012) < 0);
 const p = { r: 240, rv: 0, th: 0, w: 0 };
 let most = 0;
 for (let i = 0; i < 60 * 6; i++) { stepPendulum(p, 1 / 60, 240, MOST_DRAUGHT * Math.min(1, i / 40)); most = Math.max(most, Math.abs(p.th)); }
 assert.ok(most * 180 / Math.PI < 2, String(most));
});
