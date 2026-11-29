// node tools/etch-swatch.js  ->  out/etch-swatch.png
// Test sheet for the plate: what time in the acid, the wipe, and the press each do.
'use strict';
const path = require('path');
const N = require('../napkin.js'), E = require('../etching.js');
const { writePNG } = require('./png.js');

const W = 1240, H = 900;
const paper = new N.Paper(W, H, { seed: 3, folds: false, rim: 30 });
const notes = new N.Sketch(paper, 9), biro = new N.Biro();
const note = (t, x, y) => notes.write(biro, t, x, y, 11);

// ---- 1. time in the acid: one plate, six columns, stopped out one by one
{
  const p = new E.Plate(660, 150, { seed: 2, reversed: true }), sk = new N.Sketch(p, 4), nd = new E.Needle();
  const mins = [1, 2, 4, 8, 16, 32];
  mins.forEach((m, k) => {
    const x = 20 + k * 106;
    for (let j = 0; j < 4; j++) sk.line(nd, x, 22 + j * 8, x + 84, 21 + j * 8);
    sk.hatch(nd, () => true, [x, 62, x + 84, 104], { gap: 3.2, angle: -0.8 });
    sk.hatch(nd, () => true, [x + 42, 62, x + 84, 104], { gap: 3.2, angle: 0.6 });
    sk.write(nd, String(m), x + 30, 136, 13);
  });
  sk.drain();
  let done = 0;
  mins.forEach((m, k) => { p.bite(m - done); done = m; p.stopOut(x => x < 20 + (k + 1) * 106 - 11); });
  p.inkUp().wipe({ tone: 0.05 }).print(paper, 60, 70);
  note('1. minutes in the acid (same needle, same hand)', 60, 54);
}

// ---- 2 and 3 share a plate: a ball, some lines, a word
const ballPlate = () => {
  const p = new E.Plate(250, 170, { seed: 6, reversed: true }), sk = new N.Sketch(p, 12), nd = new E.Needle();
  const ball = (x, y) => Math.hypot(x - 90, y - 80) < 58;
  sk.ellipse(nd, 90, 80, 58, 58);
  sk.hatch(nd, (x, y) => ball(x, y) && Math.hypot(x - 70, y - 60) > 38, [30, 20, 150, 140], { gap: 3.4, angle: -0.8 });
  sk.hatch(nd, (x, y) => ball(x, y) && Math.hypot(x - 62, y - 52) > 62, [30, 20, 150, 140], { gap: 3.4, angle: 0.5 });
  sk.hatch(nd, (x, y) => !ball(x, y) && y > 128 - (x - 90) * 0.04 && Math.hypot((x - 150) / 70, (y - 138) / 9) < 1, [80, 125, 230, 150], { gap: 2.6, angle: 0.05 });
  for (let j = 0; j < 5; j++) sk.line(nd, 170, 30 + j * 9, 232, 29 + j * 9);
  sk.write(nd, 'boo', 172, 100, 20);
  sk.drain();
  return p.bite(12);
};
{
  const p = ballPlate();
  [['wiped clean', { tone: 0 }], ['plate tone', { tone: 0.16 }], ['tone, one highlight', { tone: 0.32, streak: 0.4 }], ['retroussage', { tone: 0.05, retroussage: 0.55 }]].forEach(([name, o], k) => {
    p.inkUp().wipe(o);
    if (k === 2) p.polish(72, 62, 30);
    p.print(paper, 60 + k * 285, 290);
    note(name, 60 + k * 285, 280);
  });
  note('2. the wipe (one plate, inked four times)', 60, 250);
}
{
  const p = ballPlate();
  [['press: light', 0.35], ['press: medium', 0.6], ['press: full', 1]].forEach(([name, pr], k) => {
    p.inkUp().wipe({ tone: 0.06 }).print(paper, 60 + k * 285, 530, { pressure: pr });
    note(name, 60 + k * 285, 520);
  });
  p.print(paper, 60 + 3 * 285, 530);            // not inked again: whatever the last pull left behind
  note('second pull, no new ink', 60 + 3 * 285, 520);
  note('3. the press', 60, 490);
}

// ---- 4. a flat black: scribbled solid, against aquatint
{
  const p = new E.Plate(660, 110, { seed: 8, reversed: true }), sk = new N.Sketch(p, 3), nd = new E.Needle();
  p.aquatint((px, y) => px >= 20 && px < 180 && y >= 18 && y < 92, 0);   // no rosin at all: one wide open pool
  const cols = [[210, 1], [320, 3], [430, 8], [540, 20]];
  for (const [x] of cols) p.aquatint((px, y) => px >= x && px < x + 96 && y >= 18 && y < 92);
  let done = 0;
  p.bite(14); p.stopOut(x => x < 195);          // the scribbled square gets a long bite and is then protected
  p.minutes = 0;
  for (const [x, m] of cols) { p.bite(m - done); done = m; p.stopOut(px => px < x + 103); }
  p.inkUp().wipe({ tone: 0.04 }).print(paper, 60, 770);
  note('4. flat tone: open bite, no rosin (left) against aquatint bitten 1, 3, 8, 20 min', 60, 754);
}

notes.drain();
paper.flush();
writePNG(path.join(__dirname, '../out/etch-swatch.png'), paper.px, W, H, [84, 62, 48]);
console.log('etch-swatch.png');
