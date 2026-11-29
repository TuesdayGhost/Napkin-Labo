// node tools/render-etching.js [state]  ->  out/etching.png  (or out/etching-state<N>.png)
// "Winter night": line etching in two bites, aquatint in four, wiped with plate tone, hand-coloured.
// Pass 1, 2 or 3 to stop early and pull a working proof, the way a printer checks a plate between bites.
'use strict';
const path = require('path');
const N = require('../napkin.js'), E = require('../etching.js');
const { writePNG } = require('./png.js');

const STATE = +process.argv[2] || 4;
const W = 1000, H = 700, PW = 640, PH = 440, X0 = 180, Y0 = 112;
const paper = new N.Paper(W, H, { seed: 14 });
const plate = new E.Plate(PW, PH, { seed: 5, reversed: true });        // drawn the way it will print
const sk = new N.Sketch(plate, 21), nd = new E.Needle(), R = N.rng(77);

// ---- where things are
const hill = x => 338 + 10 * Math.sin(x / 120 + 0.8) + 4 * Math.sin(x / 37);
const GX = 318, HEAD = 262;
const ghost = (x, y) => {
  const dx = x - GX, hem = 326 + 8 * Math.abs(Math.sin(Math.PI * dx / 20.5));
  return Math.hypot(dx, y - HEAD) < 40 || (Math.abs(dx) < 40 + 3 * N.sstep(HEAD, 330, y) && y >= HEAD && y < hem);
};
const L = [390, 300], glow = (x, y) => Math.hypot(x - L[0], y - L[1]);
const glass = (x, y) => Math.abs(x - L[0]) < 7 && Math.abs(y - L[1] - 1) < 10;
const MOON = [548, 76, 24], moon = (x, y) => Math.hypot(x - MOON[0], y - MOON[1]);
const stars = [];
while (stars.length < 30) {
  const s = [20 + R() * (PW - 40), 16 + R() * 270, 1.3 + R() * R() * 1.9];
  if (moon(s[0], s[1]) > 60 && glow(s[0], s[1]) > 150 && !ghost(s[0], s[1]) && s[1] < hill(s[0]) - 30) stars.push(s);
}
const star = (x, y) => stars.some(s => Math.abs(x - s[0]) < 3 && Math.hypot(x - s[0], y - s[1]) < s[2]);

// ---- first state: the lines that must be strongest
{
  const pts = [];
  for (let x = 14; x <= PW - 14; x += 18) pts.push([x, hill(x)]);
  sk.stroke(nd, pts.filter(p => p[0] < GX - 125), { loose: 0.5 });
  sk.stroke(nd, pts.filter(p => p[0] > L[0] + 30), { loose: 0.5 });
  // ghost: up the left, over the head, down the right, back along the hem
  const g = [[GX - 41, 322], [GX - 41, HEAD + 6], [GX - 30, HEAD - 27], [GX, HEAD - 40], [GX + 30, HEAD - 27], [GX + 41, HEAD + 6], [GX + 42, 322]];
  for (let k = 0; k < 4; k++) g.push([GX + 41 - (k + 0.5) * 20.5, 334], [GX + 41 - (k + 1) * 20.5, 325]);
  sk.stroke(nd, g, { pressure: 0.7, loose: 0.5 });
  sk.ellipse(nd, GX - 11, HEAD - 3, 4.2, 6, { turns: 3.2, loose: 0.4 });
  sk.ellipse(nd, GX + 13, HEAD - 5, 3.6, 5.2, { turns: 3.2, loose: 0.4 });
  // lantern: a little arm, a ring, a frame
  sk.stroke(nd, [[GX + 41, 290], [GX + 55, 283], [L[0] - 4, 281]], { loose: 0.4 });
  sk.ellipse(nd, L[0], 284, 4, 4, { loose: 0.3 });
  sk.stroke(nd, [[L[0] - 9, 289], [L[0] + 9, 289], [L[0] + 9, 289], [L[0] + 8, 313], [L[0] + 8, 313], [L[0] - 8, 313], [L[0] - 8, 313], [L[0] - 9, 289]], { smooth: false, loose: 0.3 });
  sk.stroke(nd, [[L[0] - 11, 314], [L[0] + 11, 314]], { loose: 0.2 });
  sk.stroke(nd, [[L[0], 307], [L[0] - 2, 302], [L[0], 296], [L[0] + 2, 302], [L[0], 307]], { loose: 0.2 });
}
// the persimmon tree: trunk and main limbs go in now, the twigs wait for the second state
const limb = { twigs: [], tips: [], all: [] };
(function grow(x, y, a, len, d) {
  const p = [[x, y]];
  for (let i = 0; i < 3; i++) { a += (R() - 0.5) * 0.7 + (-Math.PI / 2 - a) * 0.12; x += Math.cos(a) * len / 3; y += Math.sin(a) * len / 3; p.push([x, y]); }
  if (d >= 3) { sk.stroke(nd, p, { loose: 0.6 }); if (d >= 5) sk.stroke(nd, p.map(q => [q[0] + 1.6, q[1] + 0.4]), { loose: 0.6 }); }
  else limb.twigs.push(p);
  limb.all.push([p, d]);
  if (d > 0) for (const s of R() < 0.3 ? [-0.7, 0.1, 0.8] : [-0.55, 0.6]) grow(x, y, a + s * (0.8 + R() * 0.5), len * (0.66 + R() * 0.14), d - 1);
  else limb.tips.push([x, y]);
})(110, hill(110) + 2, -Math.PI / 2 + 0.1, 66, 5);
const FRUIT = limb.tips.filter(t => t[1] > 215 && t[1] < 285).sort((a, b) => b[0] - a[0])[0] || limb.tips[0];
sk.stroke(nd, [[FRUIT[0], FRUIT[1]], [FRUIT[0] + 1, FRUIT[1] + 5]], { loose: 0.2 });
sk.ellipse(nd, FRUIT[0] + 1, FRUIT[1] + 10, 5, 4.6, { loose: 0.3, turns: 1.3 });
sk.drain();
plate.bite(9);

// ---- second state: everything that should stay quiet
if (STATE >= 2) {
  for (const p of limb.twigs) sk.stroke(nd, p, { loose: 0.6 });
  sk.hatch(nd, (x, y) => ghost(x, y) && glow(x, y) > 92 - (y - HEAD) * 0.15, [GX - 42, HEAD - 40, GX + 42, 336], { gap: 4.2, angle: -1.0, reach: 60 });
  sk.hatch(nd, (x, y) => ghost(x, y) && glow(x, y) > 106, [GX - 42, HEAD - 40, GX + 42, 336], { gap: 4.6, angle: 0.35, reach: 60 });
  // the ghost's shadow lies away from the lantern; the tree's is lost in the dark
  sk.hatch(nd, (x, y) => Math.hypot((x - (GX - 62)) / 62, (y - 349) / 8) < 1, [GX - 130, 338, GX + 10, 360], { gap: 2.6, angle: 0.06, reach: 80 });
  for (let k = 0; k < 26; k++) {                                          // grass through the snow
    const x = 20 + R() * (PW - 40), y = hill(x) + 6 + R() * 70;
    if (Math.abs(x - GX) < 70 && y < 362) continue;
    for (let j = 0; j < 3; j++) sk.stroke(nd, [[x + j * 2.5, y], [x + j * 2.5 + (R() - 0.5) * 6, y - 5 - R() * 8]], { loose: 0.3, taperOut: 4 });
  }
  sk.drain();
  plate.bite(7);
}

// ---- third state: aquatint. First protect what must stay white, and all the line work.
if (STATE >= 3) {
  // The lines are NOT varnished: they go on biting under the aquatint and only get stronger.
  const D = N.rng(5), soft = k => (D() - 0.5) * k;                       // a ragged brush edge, so the steps melt into each other
  // Second try at the tree. Black branches vanish against a black sky, so before the aquatint each limb gets
  // a stripe of varnish along its upper side: snow on the branch, kept white by the same trick as the stars.
  const brush = new E.Varnish();
  for (const [p, d] of limb.all) { brush.r = 1.3 + 0.45 * d; sk.stroke(brush, p.map(q => [q[0] - 0.6, q[1] - 1.2 - 0.25 * d]), { loose: 0.4, pressure: 0.6 }); }
  sk.drain();
  const fruit = (x, y) => Math.hypot(x - FRUIT[0] - 1, y - FRUIT[1] - 10) < 6.5;
  plate.stopOut((x, y) => ghost(x, y) || glass(x, y) || star(x, y) || fruit(x, y) || moon(x, y) < MOON[2]);
  const ground = (x, y) => y > hill(x), pool = (x, y) => Math.hypot((x - L[0]) / 2.1, (y - 338) * 1.5);
  plate.aquatint((x, y) => x > 6 && y > 6 && x < PW - 6 && y < PH - 6 && !(ground(x, y) && pool(x, y) < 26 + soft(22)));
  // graded by stopping out in rings: the longer a place stays open, the darker it prints
  const steps = [[0.6, 34, 70, 30], [0.9, 52, 999, 36], [1.5, 74, 999, 44], [2.5, 100, 999, 54], [4, 132, 999, 0], [7, 170, 999, 0]];
  for (const [min, rg, rp, rm] of steps) {
    plate.bite(min);
    plate.stopOut((x, y) => ground(x, y) ? pool(x, y) < rp + soft(50) : glow(x, y) < rg + soft(46) || moon(x, y) < rm + soft(16));
  }
  plate.bite(9);
}

// ---- ink, wipe, print
plate.inkUp().wipe(STATE >= 4 ? { tone: 0.13, streak: 0.35, angle: 0.35, retroussage: 0.2 } : { tone: 0.04 });
if (STATE >= 4) { plate.polish(L[0], L[1], 46).polish(MOON[0], MOON[1], 40, 0.9).polish(GX + 6, HEAD + 20, 52, 0.75); }
plate.print(paper, X0, Y0, { damp: 1.5 });

// ---- on the napkin itself: one touch of colour, and the pencil
const sp = new N.Sketch(paper, 31), pencil = new N.Pencil({ dark: 0.9 });
if (STATE >= 4) {
  const felt = new N.Felt({ r: 1.3, wetness: 0.55 }).color(238, 118, 24);
  sp.dwell(felt, X0 + FRUIT[0] + 1, Y0 + FRUIT[1] + 10, 190, 0.5);
  const flame = new N.Felt({ r: 1.1, wetness: 0.45, seed: 43 }).color(250, 176, 40);
  sp.dwell(flame, X0 + L[0], Y0 + L[1] + 2, 150, 0.5);
}
const by = Y0 + PH + 30;
sp.write(pencil, STATE >= 4 ? '1/1' : 'state ' + STATE, X0 + 4, by, 13, { pressure: 0.9 });
sp.write(pencil, 'winter night', X0 + PW / 2 - 58, by, 13, { pressure: 0.9 });
sp.stroke(pencil, [[X0 + PW - 86, by + 1], [X0 + PW - 86, by - 9], [X0 + PW - 79, by - 9], [X0 + PW - 76, by - 6], [X0 + PW - 76, by + 1], [X0 + PW - 86, by + 1]], { smooth: false, loose: 0.3, pressure: 0.9 });
sp.write(pencil, 'fable', X0 + PW - 66, by, 13, { pressure: 0.9, slant: 0.24 });
sp.drain();
paper.flush();
const out = STATE >= 4 ? 'etching.png' : `etching-state${STATE}.png`;
writePNG(path.join(__dirname, '../out', out), paper.px, W, H, [84, 62, 48]);
console.log(out, 'bitten', plate.minutes, 'min');
