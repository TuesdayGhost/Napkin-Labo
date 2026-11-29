/* etching.js — a copper plate for the Napkin Lab.
 *
 * napkin.js is untouched. Everything the pencil does there is turned inside out here:
 * the pencil only reaches the PEAKS of the paper and skips every dent; an etching only
 * keeps ink in the DENTS of the plate and loses everything on the flat.
 *
 *   Plate    copper under a wax ground: where the ground is opened, acid can bite
 *   Needle   opens the ground. It does not cut metal, so pressure hardly matters
 *   bite     acid deepens (and slowly widens) every open line; time is darkness
 *   stopOut  varnish over lines that are dark enough, so the rest can go on biting
 *   inkUp    fill everything, flat and groove alike
 *   wipe     take the ink off the flat again. How much you leave is half the print
 *   print    damp paper is pressed INTO the grooves; it comes away mirrored and embossed
 */
'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./napkin.js'));
  else root.Etching = factory(root.Napkin);
})(typeof self !== 'undefined' ? self : this, function (N) {
  const { clamp, sstep, rng, noise1 } = N;
  const Tool = Object.getPrototypeOf(N.Pencil);   // napkin.js does not export Tool; every instrument inherits it

  function blur(src, w, h, r, passes) {            // separable box blur
    let a = src, b = new Float32Array(src.length);
    for (let p = 0; p < (passes || 1); p++) {
      for (let y = 0; y < h; y++) {
        let s = 0; const o = y * w;
        for (let x = -r; x <= r; x++) s += a[o + clamp(x, 0, w - 1)];
        for (let x = 0; x < w; x++) { b[o + x] = s / (2 * r + 1); s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
      }
      const c = a === src ? new Float32Array(src.length) : a;
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let y = -r; y <= r; y++) s += b[clamp(y, 0, h - 1) * w + x];
        for (let y = 0; y < h; y++) { c[y * w + x] = s / (2 * r + 1); s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; }
      }
      a = c;
    }
    return a;
  }

  function erode(src, w, h, r) {                    // local minimum
    const t = new Float32Array(src.length), o = new Float32Array(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = Infinity; for (let k = -r; k <= r; k++) { const v = src[y * w + clamp(x + k, 0, w - 1)]; if (v < m) m = v; } t[y * w + x] = m; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = Infinity; for (let k = -r; k <= r; k++) { const v = t[clamp(y + k, 0, h - 1) * w + x]; if (v < m) m = v; } o[y * w + x] = m; }
    return o;
  }

  class Plate {
    /** opts: seed, reversed (draw "as it will print": the plate flips x for you) */
    constructor(w, h, o) {
      o = o || {};
      this.w = w; this.h = h; this.reversed = !!o.reversed;
      const n = w * h;
      this.R = rng(o.seed || 3);
      this.open = new Float32Array(n);    // how far the ground is opened here, 0..1
      this.stop = new Uint8Array(n);      // varnished: the acid cannot reach
      this.depth = new Float32Array(n);   // how deep the metal is bitten
      this.ink = new Float32Array(n);     // ink sitting in the grooves
      this.film = new Float32Array(n);    // ink left on the flat of the plate
      this.minutes = 0;
      this.wet = null;                    // Sketch.drain() asks; a plate never bleeds
    }
    touch() {} bleed() { return false; }
    px(x) { return this.reversed ? this.w - x : x; }

    /** Acid. Every open, unvarnished point gets deeper; lines also creep sideways under the ground. */
    bite(minutes, o) {
      o = o || {};
      const { w, h, open, stop, depth, R } = this, rate = o.rate == null ? 0.06 : o.rate, foul = o.foul == null ? 0 : o.foul;
      for (let i = 0; i < open.length; i++) {
        if (stop[i]) continue;
        if (open[i] > 0) depth[i] += rate * minutes * open[i] * (0.85 + 0.3 * R());
        else if (foul && R() < foul * minutes) depth[i] += 0.12 + 0.2 * R();   // the ground fails: foul biting
      }
      for (let pass = 0; pass < Math.round(minutes / 5); pass++) {                // undercut
        const prev = open.slice();
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
          const i = y * w + x; if (stop[i]) continue;
          const m = Math.max(prev[i - 1], prev[i + 1], prev[i - w], prev[i + w]);
          if (m * 0.3 > open[i]) open[i] = m * 0.3;
        }
      }
      this.minutes += minutes;
      return this;
    }
    /** Varnish wherever inside(x, y) is true (coordinates as drawn). Those lines stop getting darker. */
    stopOut(inside) {
      const { w, h, stop } = this;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(this.px(x), y)) stop[y * w + x] = 1;
      return this;
    }
    /** Aquatint: dust the region with rosin and melt it on. Each grain protects a speck of copper, so the acid
     *  bites a fine pitted grain instead of one wide pool, and a flat area can hold ink. grain = share protected. */
    aquatint(inside, grain) {
      const { w, h, open, R } = this; grain = grain == null ? 0.36 : grain;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(this.px(x), y) && R() > grain) open[y * w + x] = Math.max(open[y * w + x], 0.75 + 0.25 * R());
      return this;
    }
    /** Varnish every line drawn so far, so later biting (an aquatint, say) leaves the line work as it is. */
    stopLines() { for (let i = 0; i < this.open.length; i++) if (this.open[i] > 0) this.stop[i] = 1; return this; }
    inkUp() {
      for (let i = 0; i < this.ink.length; i++) { this.ink[i] = this.depth[i]; this.film[i] = 1; }
      return this;
    }
    /** opts: tone (ink left on the flat, 0 = polished clean), angle (direction of the last wipe),
     *  streak (how visible that direction is), retroussage (ink teased back out of the lines),
     *  sag (how far the cloth dips into wide open areas; 0 = it never does) */
    wipe(o) {
      o = Object.assign({ tone: 0.1, angle: 0.5, streak: 0.3, retroussage: 0, sag: 0.8 }, o || {});
      const { w, h, depth, ink, film, R } = this, ca = Math.cos(o.angle), sa = Math.sin(o.angle), sd = R() * 1000;
      // The cloth rides on whatever copper is still standing nearby. A narrow line, or an aquatint with its
      // unbitten specks, holds it up and keeps all its ink; a wide open pool lets it reach down and scoop.
      const low = erode(depth, w, h, 2);
      for (let i = 0; i < ink.length; i++) ink[i] = Math.max(0, Math.min(ink[i], depth[i] - o.sag * low[i]));
      const halo = blur(ink, w, h, 2, 2);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, across = -x * sa + y * ca, along = x * ca + y * sa;
        const st = 0.5 + 0.5 * (0.45 * noise1(across * 0.3 + along * 0.01 + sd, 3) + 0.55 * noise1(across * 0.05 + along * 0.004 + sd, 4));
        film[i] = Math.min(1, o.tone * (1 - o.streak + 2 * o.streak * st) + (o.tone * 2 + o.retroussage * 3) * halo[i]);
      }
      return this;
    }
    /** A fingertip or a bit of chalk on the flat: cleans the film in one place, for a highlight. */
    polish(x, y, r, k) {
      const { w, h, film } = this; x = this.px(x); k = k == null ? 1 : k;
      for (let py = Math.max(0, y - r | 0); py < Math.min(h, y + r + 1); py++)
        for (let qx = Math.max(0, x - r | 0); qx < Math.min(w, x + r + 1); qx++) {
          const q = Math.hypot(qx - x, py - y) / r;
          if (q < 1) film[py * w + qx] *= 1 - k * (1 - q * q) * (1 - q * q);
        }
      return this;
    }
    /** Through the press. (x0, y0) is where the plate's top-left lands on the paper.
     *  opts: ink [od r,g,b], pressure 0..1, damp (how far ink spreads in the wet paper) */
    print(paper, x0, y0, o) {
      o = Object.assign({ ink: N.ink(46, 34, 28, 1.25), pressure: 1, damp: 1 }, o || {});
      const { w, h, ink, film } = this, P = paper, pr = o.pressure;
      let T = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const s = y * w + (w - 1 - x);                                   // the paper sees the plate mirrored
        const X = x0 + x, Y = y0 + y;
        if (X < 0 || Y < 0 || X >= P.w || Y >= P.h) continue;
        const grip = clamp(pr * 1.3 - 0.45 * (1 - P.toothAt(X, Y)), 0, 1);   // weak pressure only reaches the peaks of the paper
        const take = 0.78 * grip;
        T[y * w + x] = 2.3 * ink[s] * take * sstep(0, 0.25, pr * 0.5 + ink[s]) + film[s] * take * 0.55;
        ink[s] *= 1 - take; film[s] *= 1 - take;
      }
      if (o.damp > 0) { const B = blur(T, w, h, 1, 1); for (let i = 0; i < T.length; i++) T[i] += (B[i] - T[i]) * 0.35 * o.damp; }
      for (let y = -4; y < h + 4; y++) for (let x = -4; x < w + 4; x++) {
        const X = x0 + x, Y = y0 + y;
        if (X < 0 || Y < 0 || X >= P.w || Y >= P.h) continue;
        const i = Y * P.w + X, e = Math.min(x, y, w - 1 - x, h - 1 - y);    // distance inside the plate edge
        const inside = sstep(-3, 2, e);                                      // the bevel of the plate
        P.dent[i] = P.dent[i] * (1 - 0.8 * pr * inside) + 0.5 * pr * inside; // the plate mark; napkin emboss is ironed flat
        if (e < 0) continue;
        const t = T[y * w + x], j = 3 * i;
        if (t <= 0) continue;
        P.D[j] += o.ink[0] * t; P.D[j + 1] += o.ink[1] * t; P.D[j + 2] += o.ink[2] * t;
        P.dent[i] -= 0.22 * Math.min(1, t);                                  // ink stands up from the sheet
      }
      P.touch(x0 - 5, y0 - 5, x0 + w + 5, y0 + h + 5);
      return this;
    }
  }

  /** The etching needle. It only has to get through wax, so the line is the same width at any
   *  pressure; a hesitant touch can fail to open the ground at all. */
  class Needle extends Tool {
    constructor(o) { super({ spacing: 0.45, r: 0.6, seed: 91 }, o); }
    dab(P, x, y, p) {
      if (p < 0.18) return;
      const { w, h, open } = P, r = this.r, rr = r + 0.8; x = P.px(x);
      for (let py = Math.max(0, Math.floor(y - rr)); py <= Math.min(h - 1, Math.ceil(y + rr)); py++)
        for (let qx = Math.max(0, Math.floor(x - rr)); qx <= Math.min(w - 1, Math.ceil(x + rr)); qx++) {
          const a = 1 - sstep(r - 0.45, r + 0.55, Math.hypot(qx + 0.5 - x, py + 0.5 - y)), i = py * w + qx;
          if (a > open[i]) open[i] = a;
        }
    }
  }

  /** Stop-out varnish on a fine brush. Whatever it covers, the acid cannot touch again: this is how to keep
   *  a white line inside an aquatint. Draw with it through a Sketch like any other instrument. */
  class Varnish extends Tool {
    constructor(o) { super({ spacing: 0.8, r: 1.6, seed: 93 }, o); }
    dab(P, x, y, p) {
      const { w, h, stop } = P, r = this.r * (0.7 + 0.5 * p); x = P.px(x);
      for (let py = Math.max(0, Math.floor(y - r)); py <= Math.min(h - 1, Math.ceil(y + r)); py++)
        for (let qx = Math.max(0, Math.floor(x - r)); qx <= Math.min(w - 1, Math.ceil(x + r)); qx++)
          if (Math.hypot(qx + 0.5 - x, py + 0.5 - y) < r) stop[py * w + qx] = 1;
    }
  }

  return { Plate, Needle, Varnish, blur };
});
