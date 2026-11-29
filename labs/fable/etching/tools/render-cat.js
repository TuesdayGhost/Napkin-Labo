// node tools/render-cat.js [state]  ->  out/cat.png  (or out/cat-state<N>.png)
// "The cat at my feet, dreaming." Seen from above, the way you see a cat that is asleep by your chair.
//
// What I saw in a photograph of a curled cat: almost a perfect oval; the face completely hidden; one ear
// sticking out at the edge; one seam spiralling in from the rim where the hind leg folds over.
// What I read: a cat in REM sleep, freed to move, stalks and pounces. Cats very probably dream of hunting.
//
// The whole plate is ONE flow: a steady current with a vortex in it. Where the current circles the vortex
// and closes on itself, it is fur. Further out the same lines open and run on, and part around three shapes
// that are not drawn at all. The cat is where the curve is asleep.
'use strict';
const path = require('path');
const N = require('../napkin.js'), E = require('../etching.js');
const { writePNG } = require('./png.js');
const { sstep, clamp } = N;

const STATE = +process.argv[2] || 4;
const W = 1000, H = 700, PW = 640, PH = 440, X0 = 180, Y0 = 112;
const paper = new N.Paper(W, H, { seed: 23 });
const plate = new E.Plate(PW, PH, { seed: 9, reversed: true });
const sk = new N.Sketch(plate, 33), nd = new E.Needle(), R = N.rng(41);

// ---- the cat, as an oval and an angle
const CX = 212, CY = 302, RX = 118, RY = 98;
const re = (x, y) => Math.hypot((x - CX) / RX, (y - CY) / RY), ang = (x, y) => Math.atan2(y - CY, x - CX);
const at = (a, r) => [CX + Math.cos(a) * RX * r, CY + Math.sin(a) * RY * r];
const DREAM = -0.85;                                                    // the direction the cat is coming undone in
const melt = (x, y) => 0.8 * Math.pow(Math.max(0, Math.cos(ang(x, y) - DREAM)), 1.5);
const fur = (x, y) => { const m = melt(x, y); return sstep(1.5 + m, 1.0 - 0.3 * m, re(x, y)); };
const seam = [];                                                        // the fold of the hind leg
for (let t = 0; t <= 1; t += 0.04) seam.push(at(0.15 + t * 1.75, 0.08 + 0.9 * t));
const nearSeam = (x, y) => { let m = 1e9; for (const p of seam) m = Math.min(m, Math.hypot(x - p[0], y - p[1])); return m; };
const inTail = (x, y) => { const a = ang(x, y), r = re(x, y); return r > 0.84 && r < 1.13 && a > 1.7 && a < 3.75 - 2 * Math.PI + 2 * Math.PI && (a > 1.7 && a < 3.75); };
const dark = (x, y) => {
  const r = re(x, y), a = ang(x, y);
  if (r > 1.14) return false;
  if (inTail(x, y)) return Math.sin(a * 13) > 0.1;                      // rings on the tail
  if (nearSeam(x, y) < 9 || r < 0.2) return true;                       // where the cat folds into itself
  return r > 0.36 && Math.sin(a * 8 + r * 2.4) > 0.25 && Math.cos(a - 1.2) < 0.55;   // tabby bars across the back
};
const lit = (x, y) => sstep(-0.2, 0.95, -((x - CX) / RX * 0.62 + (y - CY) / RY * 0.72));

// ---- what it is dreaming: three places the current has to go around
const FISH = [[452, 124, 40, 14], [548, 222, 27, 9.5], [338, 66, 20, 7.5]];
const inFish = (x, y, k = 1.03) => FISH.some(([fx, fy, a, b]) => ((x - fx) / a) ** 2 + ((y - fy) / b) ** 2 < k);

// ---- the flow
const GAMMA = +process.env.G || 400;
// Third attempt. A real vortex was wrong twice: weak, it left the cat empty; strong, it swallowed the plate.
// So the two are stated separately and blended. Outside, a calm wavy current. Inside the oval, plain rings.
// The blend weight is the cat itself (fur), which is thinner on the side where it is dreaming, so on that
// side the rings do not close: they leak out into the current.
const psi = (x, y) => {
  let s = y + 12 * Math.sin(x / 75) + 6 * Math.sin(x / 29 + 1);
  for (const [fx, fy, a, b] of FISH) { const X = (x - fx) / a, Y = (y - fy) / b, q = X * X + Y * Y; if (q > 0.25) s -= b * Y / q; }
  const f = fur(x, y);
  return s + (CY + RY * 1.15 * (re(x, y) - 1) - s) * f;
};
const vel = (x, y) => { const e = 0.6, vx = (psi(x, y + e) - psi(x, y - e)), vy = -(psi(x + e, y) - psi(x - e, y)), l = Math.hypot(vx, vy) || 1; return [vx / l, vy / l]; };
function trace(x, y, max) {
  const p = [[x, y]], sx = x, sy = y;
  for (let i = 0; i < max; i++) {
    const [ax, ay] = vel(x, y), [bx, by] = vel(x + ax, y + ay);
    x += (ax + bx); y += (ay + by);
    if (x < 3 || y < 3 || x > PW - 3 || y > PH - 3) return { p, closed: false };
    p.push([x, y]);
    if (i > 30 && Math.hypot(x - sx, y - sy) < 7) { p.push([sx, sy]); return { p, closed: true }; }
  }
  return { p, closed: false };
}
const lines = []; let closedN = 0;
for (let y = 9; y < PH - 6; y += 10) lines.push(trace(5, y + (R() - 0.5) * 3, 900).p);
for (let r = 0.07; r < 1.25; r += 0.036) { const s = at(DREAM + Math.PI, r), t = trace(s[0], s[1], 900); lines.push(t.p); if (t.closed) closedN++; }

// ---- turn the flow into needle strokes, sorted by how long they will sit in the acid
const A = [], B = [], Cc = [];
for (const p of lines) {
  let i = 0;
  while (i < p.length - 2) {
    const [x, y] = p[i], f = fur(x, y);
    if (inFish(x, y)) { i++; continue; }
    if (f < 0.04) {                                                      // open water: one long quiet line
      let j = i;
      while (j < p.length - 1 && fur(p[j][0], p[j][1]) < 0.04 && !inFish(p[j][0], p[j][1])) j++;
      if (j - i > 3) (re(p[(i + j) >> 1][0], p[(i + j) >> 1][1]) < 1.45 ? B : Cc).push([p.slice(i, j), { loose: 0.7 }]);
      i = j; continue;
    }
    const len = 7 + R() * 8 + 80 * (1 - f) * (1 - f), n = Math.max(3, Math.round(len / 2)), j = Math.min(p.length - 1, i + n);
    const keep = R() > 0.62 * lit(x, y) * f, k = 1.7 * f, jx = (R() - 0.5) * k * 2, jy = (R() - 0.5) * k * 2;
    if (keep && j - i > 2) (dark(x, y) ? A : B).push([p.slice(i, j + 1).map(q => [q[0] + jx, q[1] + jy]), { loose: 0.35, taperIn: 2, taperOut: 3 }]);
    i = j + Math.round((1 + R() * 2.5) * f);
  }
}
// guard hairs: the rim of a long-haired cat is not an edge
for (let a = 0; a < 6.283; a += 0.05 + R() * 0.04) {
  const r0 = 0.95 + R() * 0.05, [x, y] = at(a, r0);
  if (melt(x, y) > 0.3 && R() < 0.6) continue;
  const [vx, vy] = vel(x, y), ox = Math.cos(a), oy = Math.sin(a), L = 7 + R() * 9;
  B.push([[[x, y], [x + (vx * 0.6 + ox * 0.6) * L * 0.5, y + (vy * 0.6 + oy * 0.6) * L * 0.5], [x + (vx * 0.8 + ox * 0.4) * L, y + (vy * 0.8 + oy * 0.4) * L]], { loose: 0.3, taperOut: 5 }]);
}
// the seam, the inner edge of the tail, the one ear
A.push([seam, { loose: 0.5, pressure: 0.7 }], [seam.slice(4).map(p => [p[0] + 1.5, p[1] + 1]), { loose: 0.5 }]);
const tailIn = []; for (let a = 1.75; a <= 3.72; a += 0.08) tailIn.push(at(a, 0.845 + 0.02 * Math.sin(a * 5)));
A.push([tailIn, { loose: 0.6 }]);
const EAR = 1.32, e0 = at(EAR - 0.2, 0.97), e1 = at(EAR + 0.2, 0.98), e2 = at(EAR - 0.02, 1.27);
A.push([[e0, [(e0[0] + e2[0]) / 2 - 2, (e0[1] + e2[1]) / 2], e2], { loose: 0.3 }], [[e2, [(e1[0] + e2[0]) / 2 + 3, (e1[1] + e2[1]) / 2], e1], { loose: 0.3 }]);
B.push([[at(EAR - 0.08, 1.0), at(EAR - 0.03, 1.16)], { loose: 0.2 }], [[at(EAR + 0.02, 1.0), at(EAR, 1.15)], { loose: 0.2 }], [[at(EAR + 0.1, 1.0), at(EAR + 0.03, 1.13)], { loose: 0.2 }]);
// the dream gets the least acid of all: an eye, a tail, nothing else
for (const [fx, fy, a, b] of FISH) {
  Cc.push([[[fx + a, fy], [fx + a + b * 1.1, fy - b * 0.75]], { loose: 0.2 }], [[[fx + a, fy], [fx + a + b * 1.1, fy + b * 0.75]], { loose: 0.2 }]);
  Cc.push([[[fx - a * 0.62, fy - b * 0.18], [fx - a * 0.6, fy - b * 0.12]], { loose: 0.1, pressure: 0.9 }]);
}

const draw = list => { for (const [pts, o] of list) sk.stroke(nd, pts, o); sk.drain(); };
draw(A); plate.bite(9);
if (STATE >= 2) { draw(B); plate.bite(4); }
if (STATE >= 3) {
  draw(Cc); plate.bite(2);
  // a soft shadow under the cat, in aquatint, its edge broken up so it has no outline
  const D = N.rng(8);
  plate.aquatint((x, y) => re(x, y) > 0.98 && Math.hypot((x - CX - 15) / (RX + 15), (y - CY - 18) / (RY + 13)) < 1 + (D() - 0.5) * 0.2 && melt(x, y) < 0.25);
  plate.bite(0.9);
}

plate.inkUp().wipe(STATE >= 4 ? { tone: 0.075, streak: 0.3, angle: -0.25, retroussage: 0.5 } : { tone: 0.03 });
if (STATE >= 4) for (const [fx, fy, a] of FISH) plate.polish(fx, fy, a * 1.15, 0.9);
plate.print(paper, X0, Y0, { damp: 1.2 });

const sp = new N.Sketch(paper, 31), pencil = new N.Pencil({ dark: 0.9 });
if (STATE >= 4) {
  const pink = new N.Felt({ r: 1.1, wetness: 0.4 }).color(236, 150, 140), ec = at(EAR - 0.01, 1.1);
  sp.dwell(pink, X0 + ec[0], Y0 + ec[1], 120, 0.5);
}
const by = Y0 + PH + 30;
sp.write(pencil, STATE >= 4 ? '1/1' : 'state ' + STATE, X0 + 4, by, 13, { pressure: 0.9 });
sp.write(pencil, 'the cat at my feet, dreaming', X0 + PW / 2 - 118, by, 13, { pressure: 0.9 });
sp.stroke(pencil, [[X0 + PW - 86, by + 1], [X0 + PW - 86, by - 9], [X0 + PW - 79, by - 9], [X0 + PW - 76, by - 6], [X0 + PW - 76, by + 1], [X0 + PW - 86, by + 1]], { smooth: false, loose: 0.3, pressure: 0.9 });
sp.write(pencil, 'fable', X0 + PW - 66, by, 13, { pressure: 0.9, slant: 0.24 });
sp.drain();
paper.flush();
const out = STATE >= 4 ? 'cat.png' : `cat-state${STATE}.png`;
writePNG(path.join(__dirname, '../out', out), paper.px, W, H, [84, 62, 48]);
console.log(out, 'lines', lines.length, 'closed', closedN, 'strokes', A.length, B.length, Cc.length, 'bitten', plate.minutes, 'min');
