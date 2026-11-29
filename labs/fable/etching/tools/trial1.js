// node tools/trial1.js  ->  out/trial1.png   The very first pull: does anything print at all?
'use strict';
const path = require('path');
const N = require('../napkin.js'), E = require('../etching.js');
const { writePNG } = require('./png.js');

const W = 900, H = 620;
const paper = new N.Paper(W, H, { seed: 5 });
const plate = new E.Plate(520, 360, { seed: 2 });
const sk = new N.Sketch(plate, 4), needle = new E.Needle();

sk.write(needle, 'boo!', 40, 90, 34);
for (let k = 0; k < 6; k++) sk.line(needle, 40, 130 + k * 9, 250, 128 + k * 9);
const ball = (x, y) => Math.hypot(x - 380, y - 150) < 80;
sk.ellipse(needle, 380, 150, 80, 80);
sk.hatch(needle, (x, y) => ball(x, y) && Math.hypot(x - 350, y - 120) > 55, [290, 60, 470, 240], { gap: 4, angle: -0.8 });
sk.hatch(needle, (x, y) => ball(x, y) && Math.hypot(x - 340, y - 110) > 85, [290, 60, 470, 240], { gap: 4, angle: 0.5 });
sk.hatch(needle, () => true, [40, 230, 250, 320], { gap: 1.1, angle: 0.2 });          // a solid black, I hope
sk.drain();

plate.bite(10).inkUp().wipe({ tone: 0.1 }).print(paper, 190, 130);
paper.flush();
writePNG(path.join(__dirname, '../out/trial1.png'), paper.px, W, H, [84, 62, 48]);
let dmax = 0, open = 0; for (let i = 0; i < plate.depth.length; i++) { if (plate.depth[i] > dmax) dmax = plate.depth[i]; if (plate.open[i] > 0) open++; }
console.log('max depth', dmax.toFixed(2), 'open px', open);
