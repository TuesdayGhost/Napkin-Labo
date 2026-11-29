/* napkin.js — The Napkin Lab drawing engine.
 *
 * No canvas API, no dependencies. Everything is simulated on float fields
 * (paper tooth, dents, graphite, dye, wet ink, wax) and composited to RGBA
 * bytes, so the same code runs in a browser (putImageData) and in Node (PNG).
 *
 *   Paper    the napkin: tooth, fibres, emboss, and a memory of everything done to it
 *   Pencil   graphite stub that goes blunt and only reaches the peaks of the tooth
 *   Biro     ballpoint that starts dry, starves, blobs, and dents the paper
 *   Felt     felt-tip whose ink keeps bleeding along fibres after the pen has left
 *   Crayon   lumpy wax that skips valleys and repels felt ink
 *   Thumb    adds no pigment of its own: drags graphite and wet ink, leaves prints
 *   Rubber   lifts graphite, never quite all of it
 *   Hand     turns an intended path into a human one (aim error, tremor, speed, pressure)
 *   Sketch   a queue of strokes that can be played back in real time or drained
 */
'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Napkin = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sstep = (a, b, v) => { if (a === b) return v >= b ? 1 : 0; const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  function rng(seed) {
    let a = seed >>> 0;
    const f = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.range = (lo, hi) => lo + (hi - lo) * f();
    f.gauss = () => (f() + f() + f() + f() - 2) * 0.87;
    return f;
  }
  function hash(n) {
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  // smooth 1-D noise in [-1, 1]
  function noise1(t, seed) {
    const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
    const k = Math.imul(seed | 0, 668265263);
    const a = hash(Math.imul(i, 374761393) + k), b = hash(Math.imul(i + 1, 374761393) + k);
    return (a + (b - a) * u) * 2 - 1;
  }
  const EXP = new Float32Array(2048);
  for (let i = 0; i < 2048; i++) EXP[i] = Math.exp(-i / 128);

  /** RGB (0-255) of a colour at full strength -> optical density per channel. */
  function ink(r, g, b, k) {
    k = k || 1;
    return [-Math.log(Math.max(r, 3) / 255) * k, -Math.log(Math.max(g, 3) / 255) * k, -Math.log(Math.max(b, 3) / 255) * k];
  }

  // ---------------------------------------------------------------- paper
  const T = 512, TM = T - 1;
  function blurWrap(a) {
    const o = new Float32Array(a.length);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += a[((y + dy) & TM) * T + ((x + dx) & TM)];
      o[y * T + x] = s / 9;
    }
    return o;
  }
  function equalise(a) { // rank transform -> uniform [0,1], so pressure maps straight to coverage
    const idx = new Uint32Array(a.length);
    for (let i = 0; i < idx.length; i++) idx[i] = i;
    idx.sort((p, q) => a[p] - a[q]);
    const o = new Float32Array(a.length);
    for (let k = 0; k < idx.length; k++) o[idx[k]] = k / idx.length;
    return o;
  }
  function makeTiles(R) {
    let g = new Float32Array(T * T);
    for (let i = 0; i < g.length; i++) g[i] = R();
    g = blurWrap(g);
    let fib = new Float32Array(T * T);
    for (let k = 0; k < 5200; k++) {
      let x = R() * T, y = R() * T, a = R() * 6.2832;
      const len = 14 + R() * 60, wgt = 0.4 + R() * 0.6;
      for (let s = 0; s < len; s++) {
        fib[((y & TM) * T) + (x & TM)] += wgt;
        x += Math.cos(a); y += Math.sin(a); a += (R() - 0.5) * 0.16;
      }
    }
    fib = blurWrap(fib);
    let gmin = 1, gmax = 0, fmax = 0;
    for (let i = 0; i < g.length; i++) { if (g[i] < gmin) gmin = g[i]; if (g[i] > gmax) gmax = g[i]; if (fib[i] > fmax) fmax = fib[i]; }
    const mix = new Float32Array(T * T);
    for (let i = 0; i < g.length; i++) mix[i] = 0.6 * (g[i] - gmin) / (gmax - gmin) + 0.4 * Math.min(1, fib[i] / (fmax * 0.6));
    const fine = new Float32Array(T * T); // pencil grain: nearly per-pixel, with a hint of fibre
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const i = y * T + x;
      fine[i] = 0.5 * R() + 0.5 * (g[i] - gmin) / (gmax - gmin) * 1.6 + 0.22 * Math.min(1, fib[i] / (fmax * 0.6));
    }
    return { tooth: equalise(fine), lump: equalise(mix), fiber: equalise(fib) };
  }

  class Paper {
    /** opts: seed, tint [r,g,b], napkin (emboss + folds + deckle), rim, holes [[x,y,r],...] */
    constructor(w, h, o) {
      o = o || {};
      this.w = w; this.h = h;
      const n = w * h;
      this.R = rng(o.seed || 1);
      const t = makeTiles(this.R);
      this.tooth = t.tooth; this.lump = t.lump; this.fiber = t.fiber;
      this.dent = new Float32Array(n);   // + = pressed in, - = raised ridge
      this.G = new Float32Array(n);      // graphite: movable, erasable
      this.D = new Float32Array(3 * n);  // fixed dye density (biro, dried felt, crayon pigment)
      this.W = new Float32Array(3 * n);  // pigment still in solution
      this.Wa = new Float32Array(n);     // how much liquid is carrying it
      this.wax = new Float32Array(n);    // resist
      this.alpha = new Uint8Array(n).fill(255);
      this.px = new Uint8ClampedArray(4 * n);
      this.tint = o.tint || [249, 245, 237];
      this.cap = 0.9;                    // liquid a fibre holds before it spills on
      this.dirty = null; this.wet = null;
      if (o.napkin !== false) this._napkin(o);
      this.touch(0, 0, w, h);
    }
    _napkin(o) {
      const { w, h, dent, alpha } = this;
      const b0 = 16, b1 = o.rim == null ? 50 : o.rim, pitch = 11, rowH = pitch * 0.866;
      const fx = o.folds === false ? -99 : w * 0.5, fy = o.folds === false ? -99 : h * 0.5;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, e = Math.min(x, y, w - 1 - x, h - 1 - y);
        let d = 0;
        if (e >= b0 && e < b1) {
          const row = Math.round(y / rowH), ox = (row & 1) * pitch * 0.5;
          const cx = Math.round((x - ox) / pitch) * pitch + ox, cy = row * rowH;
          d += 0.46 * sstep(4.2, 1.2, Math.hypot(x - cx, y - cy)) * (0.6 + 0.4 * noise1(cx * 0.37 + cy * 0.71, 12));
        }
        const er = Math.abs(e - b1 - 3);
        if (er < 3) d -= 0.16 * (1 - er / 3);
        const dx = x - (fx + 2.5 * noise1(y / 130, 7)), dy = y - (fy + 2.5 * noise1(x / 130, 8));
        if (dx > -8 && dx < 8) d -= 0.25 * Math.exp(-dx * dx / 7) * (0.7 + 0.3 * noise1(y / 23, 17));
        if (dy > -8 && dy < 8) d -= 0.25 * Math.exp(-dy * dy / 7) * (0.7 + 0.3 * noise1(x / 23, 18));
        dent[i] = d;
        if (e < 2.2 + 1.6 * noise1((x + y * 1.3) / 11, 3)) alpha[i] = 0;
      }
      for (const [hx, hy, hr] of (o.holes || [])) {
        for (let y = Math.max(0, hy - hr - 2 | 0); y < Math.min(h, hy + hr + 2); y++)
          for (let x = Math.max(0, hx - hr - 2 | 0); x < Math.min(w, hx + hr + 2); x++) {
            const d = Math.hypot(x - hx, y - hy) + 0.8 * noise1(Math.atan2(y - hy, x - hx) * 3, 5);
            if (d < hr) alpha[y * w + x] = 0;
            else if (d < hr + 2.5) dent[y * w + x] += 0.25;
          }
      }
    }
    touch(x0, y0, x1, y1) {
      x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
      x1 = Math.min(this.w, Math.ceil(x1)); y1 = Math.min(this.h, Math.ceil(y1));
      if (x1 <= x0 || y1 <= y0) return;
      const d = this.dirty;
      if (!d) this.dirty = [x0, y0, x1, y1];
      else { if (x0 < d[0]) d[0] = x0; if (y0 < d[1]) d[1] = y0; if (x1 > d[2]) d[2] = x1; if (y1 > d[3]) d[3] = y1; }
    }
    wetTouch(x0, y0, x1, y1) {
      x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
      x1 = Math.min(this.w, Math.ceil(x1)); y1 = Math.min(this.h, Math.ceil(y1));
      const d = this.wet;
      if (!d) this.wet = [x0, y0, x1, y1];
      else { if (x0 < d[0]) d[0] = x0; if (y0 < d[1]) d[1] = y0; if (x1 > d[2]) d[2] = x1; if (y1 > d[3]) d[3] = y1; }
      this.touch(x0, y0, x1, y1);
    }
    /** Composite the dirty rectangle into this.px. Returns [x0,y0,x1,y1] or null. */
    flush() {
      const d = this.dirty; if (!d) return null;
      this.dirty = null;
      const { w, h, tooth, dent, G, D, W, px, alpha, tint } = this;
      const [x0, y0, x1, y1] = d;
      for (let y = y0; y < y1; y++) {
        const yu = y > 0 ? -w : 0, yd = y < h - 1 ? w : 0;
        for (let x = x0; x < x1; x++) {
          const i = y * w + x, j = 3 * i, o = 4 * i;
          const tt = tooth[(((y + (x >> 9) * 91) & TM) << 9) | ((x + (y >> 9) * 173) & TM)];
          let sh = 1 - 0.36 * ((dent[i + (x < w - 1 ? 1 : 0)] - dent[i - (x > 0 ? 1 : 0)]) + (dent[i + yd] - dent[i + yu]));
          sh = clamp(sh, 0.8, 1.12) * (0.962 + 0.038 * tt);
          let r = tint[0] * sh * EXP[Math.min(2047, (D[j] + W[j] * 1.15) * 128 | 0)];
          let g = tint[1] * sh * EXP[Math.min(2047, (D[j + 1] + W[j + 1] * 1.15) * 128 | 0)];
          let b = tint[2] * sh * EXP[Math.min(2047, (D[j + 2] + W[j + 2] * 1.15) * 128 | 0)];
          const gr = G[i];
          if (gr > 0.002) {
            const tr = EXP[Math.min(2047, gr * 1.9 * 128 | 0)];
            const gc = 50 + 30 * sstep(1.2, 2.3, gr); // burnished graphite goes silvery
            r = r * tr + gc * (1 - tr); g = g * tr + (gc + 1) * (1 - tr); b = b * tr + (gc + 8) * (1 - tr);
          }
          px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = alpha[i];
        }
      }
      return d;
    }
    /** Let wet felt ink creep along the fibres and dry. Returns true while anything is still wet. */
    bleed(steps) {
      for (let s = 0; s < (steps || 1); s++) {
        const b = this.wet; if (!b) return false;
        const { w, h, W, Wa, D, wax, fiber, cap } = this;
        const x0 = Math.max(1, b[0] - 1), y0 = Math.max(1, b[1] - 1), x1 = Math.min(w - 1, b[2] + 1), y1 = Math.min(h - 1, b[3] + 1);
        const bw = x1 - x0, bh = y1 - y0;
        if (bw <= 0 || bh <= 0) { this.wet = null; return false; }
        const need = bw * bh * 4;
        if (!this._dl || this._dl.length < need) this._dl = new Float32Array(need);
        const dl = this._dl; dl.fill(0, 0, need);
        const NB = [-1, 0, 1, 0, 0, -1, 0, 1];
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const i = y * w + x, a0 = Wa[i];
          if (a0 <= cap) continue;
          const ex = (a0 - cap) / a0 * 0.24, li = ((y - y0) * bw + (x - x0)) * 4;
          for (let k = 0; k < 8; k += 2) {
            const nx = x + NB[k], ny = y + NB[k + 1];
            if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) continue;
            const ni = ny * w + nx, an = Wa[ni];
            if (an >= a0) continue;
            const fb = fiber[(((ny + (nx >> 9) * 91) & TM) << 9) | ((nx + (ny >> 9) * 173) & TM)];
            const wx = 1 - Math.min(1, wax[ni]);
            const f = ex * (0.1 + 0.9 * fb * fb) * wx * wx * Math.min(1, (a0 - an) / a0 * 2);
            if (f <= 0) continue;
            const ln = ((ny - y0) * bw + (nx - x0)) * 4;
            let m = a0 * f; dl[li + 3] -= m; dl[ln + 3] += m;
            for (let c = 0; c < 3; c++) { m = W[3 * i + c] * Math.min(0.24, f * 1.35); dl[li + c] -= m; dl[ln + c] += m; }
          }
        }
        let nx0 = w, ny0 = h, nx1 = 0, ny1 = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const i = y * w + x, j = 3 * i, li = ((y - y0) * bw + (x - x0)) * 4;
          let a = Wa[i] + dl[li + 3];
          if (a <= 0 && dl[li + 3] === 0) continue;
          W[j] += dl[li]; W[j + 1] += dl[li + 1]; W[j + 2] += dl[li + 2];
          const fx = a < 0.03 ? 1 : a < cap * 0.9 && dl[li + 3] <= 1e-4 ? 0.05 : Math.min(0.05, 0.012 / a); // nothing dries while it is still being fed // dry a little each step; the last trace sets at once
          D[j] += W[j] * fx; D[j + 1] += W[j + 1] * fx; D[j + 2] += W[j + 2] * fx;
          W[j] *= 1 - fx; W[j + 1] *= 1 - fx; W[j + 2] *= 1 - fx;
          a *= 1 - fx; Wa[i] = a;
          if (a > 0) { if (x < nx0) nx0 = x; if (x >= nx1) nx1 = x + 1; if (y < ny0) ny0 = y; if (y >= ny1) ny1 = y + 1; }
        }
        this.touch(x0, y0, x1, y1);
        this.wet = nx1 > nx0 ? [nx0, ny0, nx1, ny1] : null;
      }
      return !!this.wet;
    }
    toothAt(x, y) { return this.tooth[(((y + (x >> 9) * 91) & TM) << 9) | ((x + (y >> 9) * 173) & TM)]; }
  }

  // ---------------------------------------------------------------- tools
  class Tool {
    constructor(defaults, o) { Object.assign(this, defaults, o || {}); this.R = rng(this.seed || 11); this.run = 0; }
    begin(P, x, y, p) {
      this.x = x; this.y = y; this.p = p == null ? 0.6 : p; this.ux = 1; this.uy = 0; this.left = this.spacing;
      this.start(P, x, y, this.p);
      this.dab(P, x, y, this.p, 0.3, this.spacing);
    }
    /** v is speed in px/ms. Dabs are laid every `spacing` px along the way. */
    move(P, x, y, p, v) {
      const dx = x - this.x, dy = y - this.y, d = Math.hypot(dx, dy);
      if (d < 1e-4) { this.p = p; return; }
      this.ux = dx / d; this.uy = dy / d;
      const sp = this.spacing; let t = this.left;
      while (t <= d) {
        const k = t / d; this.run += sp;
        this.dab(P, this.x + dx * k, this.y + dy * k, this.p + (p - this.p) * k, v || 0.6, sp);
        t += sp;
      }
      this.left = t - d; this.x = x; this.y = y; this.p = p;
    }
    end(P) { this.stop(P); }
    start() {} stop() {}
  }

  /** Graphite stub. Light pressure only reaches the peaks of the tooth; the tip wears
   *  into a blunt facet as it travels; dents in the paper stay white (frottage). */
  class Pencil extends Tool {
    constructor(o) { super({ spacing: 0.55, blunt: 0.15, angle: 0.6, dark: 1, seed: 21 }, o); }
    sharpen() { this.blunt = 0.05; }
    start() { this.angle += this.R.range(-0.6, 0.6); } // fingers roll the pencil between strokes
    dab(P, x, y, p, v, ds) {
      const { w, h, tooth, dent, G, wax } = P;
      const r = 0.7 + this.blunt * 1.6, a = r * 1.3, b = r * 0.8, ca = Math.cos(this.angle), sa = Math.sin(this.angle);
      const x0 = Math.max(0, Math.floor(x - a - 1)), x1 = Math.min(w - 1, Math.ceil(x + a + 1));
      const y0 = Math.max(0, Math.floor(y - a - 1)), y1 = Math.min(h - 1, Math.ceil(y + a + 1));
      const rate = 0.2 * this.dark / (0.6 + this.blunt); // a blunt tip spreads the same load wider
      for (let py = y0; py <= y1; py++) for (let qx = x0; qx <= x1; qx++) {
        const ex = qx + 0.5 - x, ey = py + 0.5 - y, u = (ex * ca + ey * sa) / a, vv = (ey * ca - ex * sa) / b, q = u * u + vv * vv;
        if (q >= 1.7) continue;
        const i = py * w + qx;
        const hh = tooth[(((py + (qx >> 9) * 91) & TM) << 9) | ((qx + (py >> 9) * 173) & TM)] - dent[i] * 4; // graphite bridges straight over a dent, and piles up on a ridge
        const reach = p * 1.25 - (1 - hh);
        if (reach <= 0) continue;
        const fall = q < 0.45 ? 1 : 1 - (q - 0.45) / 1.25;
        const g = G[i];
        G[i] = g + Math.min(1, reach * 2.2) * fall * rate * (1 - 0.8 * Math.min(1, wax[i])) * (1 - g / 2.4);
      }
      this.blunt = Math.min(1, this.blunt + ds * p * 0.00032);
      if (p > 0.72 && this.R() < 0.004) { // a crumb of graphite breaks off
        const cx = Math.round(x + this.R.gauss() * 5), cy = Math.round(y + this.R.gauss() * 5);
        if (cx >= 0 && cy >= 0 && cx < w && cy < h) G[cy * w + cx] += 0.7;
      }
      P.touch(x0, y0, x1 + 1, y1 + 1);
    }
  }

  /** Ballpoint. The ball has to roll before ink comes: it starts pale, starves in
   *  streaks, collects a blob and drops it where the hand slows — and it always
   *  dents the paper, ink or no ink. `dry: true` is a pen with no ink at all. */
  class Biro extends Tool {
    constructor(o) { super({ spacing: 0.45, r: 0.85, ink: ink(34, 42, 112), dry: false, goop: 0, seed: 31 }, o); }
    start(P, x, y) {
      this.flow = this.dry ? 0 : 0.3 + 0.5 * this.R(); this.ph = this.R() * 1000;
      if (!this.dry && this.goop > 0.8 && this.R() < 0.3) { this.blob(P, x, y); this.goop = 0; }
    }
    blob(P, x, y) {
      const { w, h, D } = P, r = 1.3 + this.R() * 0.9, ik = this.ink;
      for (let py = Math.max(0, y - r - 1 | 0); py <= Math.min(h - 1, y + r + 1); py++)
        for (let qx = Math.max(0, x - r - 1 | 0); qx <= Math.min(w - 1, x + r + 1); qx++) {
          const a = 0.85 * (1 - sstep(r - 0.8, r + 0.5, Math.hypot(qx + 0.5 - x, py + 0.5 - y)));
          if (a > 0) { const j = 3 * (py * w + qx); D[j] += ik[0] * a; D[j + 1] += ik[1] * a; D[j + 2] += ik[2] * a; }
        }
      P.touch(x - r - 2, y - r - 2, x + r + 3, y + r + 3);
    }
    dab(P, x, y, p, v, ds) {
      const { w, h, tooth, dent, D } = P, ik = this.ink, r = this.r, rr = r + 1.3;
      this.flow += (1 - this.flow) * ds * 0.08;
      const st = noise1(this.run * 0.012 + this.ph, 5);
      const f = this.flow * (st > 0.5 ? Math.max(0.3, 1 - (st - 0.5) * 2.2) : 1);
      this.goop += ds * 0.003 * (0.4 + this.R());
      if (!this.dry && this.goop > 1 && v < 0.3) { this.blob(P, x, y); this.goop = 0; }
      const x0 = Math.max(0, Math.floor(x - rr)), x1 = Math.min(w - 1, Math.ceil(x + rr));
      const y0 = Math.max(0, Math.floor(y - rr)), y1 = Math.min(h - 1, Math.ceil(y + rr));
      const press = p * (this.dry ? 0.11 : 0.03);
      for (let py = y0; py <= y1; py++) for (let qx = x0; qx <= x1; qx++) {
        const d = Math.hypot(qx + 0.5 - x, py + 0.5 - y);
        if (d >= rr) continue;
        const i = py * w + qx;
        if (!this.dry && d < r + 0.7) {
          const hh = tooth[(((py + (qx >> 9) * 91) & TM) << 9) | ((qx + (py >> 9) * 173) & TM)] - dent[i] * 0.5;
          const grip = sstep(-0.3, 0.1, p * 1.5 - (1 - hh) * 0.8);
          const j = 3 * i;
          const a = f * (1 - sstep(r - 0.5, r + 0.6, d)) * grip * 0.4 * Math.max(0, 1 - D[j] / (ik[0] * 1.15));
          D[j] += ik[0] * a; D[j + 1] += ik[1] * a; D[j + 2] += ik[2] * a;
        }
        const k = 1 - d / rr;
        dent[i] = Math.min(0.9, dent[i] + press * k * k);
      }
      P.touch(x0 - 1, y0 - 1, x1 + 2, y1 + 2);
    }
  }

  /** Felt-tip on tissue. Ink laid = time spent, not distance: dawdle and it floods,
   *  hurry and the tip runs dry in lanes. What it lays keeps moving — see Paper.bleed. */
  class Felt extends Tool {
    constructor(o) { super({ spacing: 1, r: 2.8, ink: ink(240, 120, 40), reserve: 1, wetness: 1, lane: 0, seed: 41 }, o); }
    color(r, g, b) { this.ink = ink(r, g, b); return this; }
    start() { this.reserve = Math.min(1, this.reserve + 0.5); this.lane = this.R() * 100; }
    dab(P, x, y, p, v, ds) {
      const { w, h, W, Wa, wax } = P, ik = this.ink;
      const dt = Math.min(40, ds / Math.max(v, 0.02));
      const amt = 0.16 * dt * (0.6 + 0.6 * p) * this.wetness;
      this.reserve = Math.max(0.12, this.reserve - ds * 0.001);
      const rr = this.r * (0.8 + 0.35 * p), ux = this.ux, uy = this.uy, res = this.reserve;
      const x0 = Math.max(0, Math.floor(x - rr - 1)), x1 = Math.min(w - 1, Math.ceil(x + rr + 1));
      const y0 = Math.max(0, Math.floor(y - rr - 1)), y1 = Math.min(h - 1, Math.ceil(y + rr + 1));
      for (let py = y0; py <= y1; py++) for (let qx = x0; qx <= x1; qx++) {
        const ex = qx + 0.5 - x, ey = py + 0.5 - y, d = Math.hypot(ex, ey);
        if (d > rr + 0.8) continue;
        const i = py * w + qx;
        let a = amt * (1 - sstep(rr - 1.2, rr + 0.8, d));
        if (res < 0.95) { // dry lanes run parallel to the direction of travel
          const lane = noise1((ey * ux - ex * uy) * 0.8 + this.lane, 9) * 0.5 + 0.5;
          a *= sstep(lane * 0.75, lane * 0.75 + 0.2, res);
        }
        const wx = 1 - Math.min(1, wax[i]); a *= wx * wx * wx;
        if (Wa[i] > 14) a *= 0.1;
        if (a <= 0) continue;
        Wa[i] += a; const j = 3 * i; W[j] += ik[0] * a; W[j + 1] += ik[1] * a; W[j + 2] += ik[2] * a;
      }
      P.wetTouch(x0, y0, x1 + 1, y1 + 1);
    }
    /** Rest the tip on the paper for `ms`. The tissue drinks: the blot's AREA grows with
     *  time, its edge follows the fibres. This is how a felt-tip paints a sun. */
    dwell(P, x, y, ms, p) {
      const { w, h, W, Wa, wax, fiber } = P, ik = this.ink;
      if (this.px !== x || this.py !== y) { this.px = x; this.py = y; this.pool = 0; this.pseed = this.R() * 100; }
      this.pool += 2.1 * ms * (0.6 + 0.6 * (p || 0.7)) * this.wetness;
      const depth = 1.7, rr = Math.sqrt(this.r * this.r + this.pool / (Math.PI * depth)), m = Math.ceil(rr * 1.2 + 4);
      const x0 = Math.max(0, Math.floor(x - m)), x1 = Math.min(w - 1, Math.ceil(x + m)), y0 = Math.max(0, Math.floor(y - m)), y1 = Math.min(h - 1, Math.ceil(y + m));
      for (let py = y0; py <= y1; py++) for (let qx = x0; qx <= x1; qx++) {
        const ex = qx + 0.5 - x, ey = py + 0.5 - y, d = Math.hypot(ex, ey), i = py * w + qx;
        const fb = fiber[(((py + (qx >> 9) * 91) & TM) << 9) | ((qx + (py >> 9) * 173) & TM)];
        const edge = rr * (1 + 0.07 * noise1(Math.atan2(ey, ex) * 2.2 + this.pseed, 6)) - 3.5 * (1 - fb) * Math.min(1, rr / 8);
        if (d > edge) continue;
        const wx = 1 - Math.min(1, wax[i]);
        const a = (depth - Wa[i]) * 0.35 * wx * wx * wx;
        if (a <= 0) continue;
        Wa[i] += a; const j = 3 * i; W[j] += ik[0] * a; W[j + 1] += ik[1] * a; W[j + 2] += ik[2] * a;
      }
      P.wetTouch(x0, y0, x1 + 1, y1 + 1);
    }
  }

  /** Wax crayon. A lumpy contact patch that only catches the high ground, so white
   *  specks survive any number of passes. The wax it leaves repels felt and pencil. */
  class Crayon extends Tool {
    constructor(o) { super({ spacing: 1.5, r: 4.6, ink: ink(70, 110, 200), seed: 51 }, o); }
    color(r, g, b) { this.ink = ink(r, g, b); return this; }
    start() { this.ox = this.R() * 512 | 0; this.oy = this.R() * 512 | 0; }
    dab(P, x, y, p, v, ds) {
      const { w, h, dent, D, wax } = P, tooth = P.lump, ik = this.ink, r = this.r, fx = Math.floor(x), fy = Math.floor(y);
      const x0 = Math.max(0, fx - Math.ceil(r) - 1), x1 = Math.min(w - 1, fx + Math.ceil(r) + 1);
      const y0 = Math.max(0, fy - Math.ceil(r) - 1), y1 = Math.min(h - 1, fy + Math.ceil(r) + 1);
      for (let py = y0; py <= y1; py++) for (let qx = x0; qx <= x1; qx++) {
        const d = Math.hypot(qx + 0.5 - x, py + 0.5 - y);
        const lump = tooth[(((py - fy + this.oy) & TM) << 9) | ((qx - fx + this.ox) & TM)]; // travels with the tip
        if (d > r * (0.62 + 0.5 * lump)) continue;
        const i = py * w + qx, wx = wax[i];
        const hh = tooth[(((py + (qx >> 9) * 91) & TM) << 9) | ((qx + (py >> 9) * 173) & TM)] - dent[i] * 1.7;
        const reach = p * 1.1 + 0.42 * (1 - d / r) - 0.12 - (1 - hh); // the middle of the stick bears down hardest
        if (reach <= 0 || wx >= 1.5) continue;
        const dep = sstep(0, 0.16, reach) * 0.22 * (1 - 0.66 * Math.min(1.5, wx));
        wax[i] = wx + dep; const j = 3 * i; D[j] += ik[0] * dep; D[j + 1] += ik[1] * dep; D[j + 2] += ik[2] * dep;
      }
      if (this.R() < 0.012 * p) { // a flake of wax comes off beside the stroke
        const cx = Math.round(x + this.R.gauss() * (r + 2)), cy = Math.round(y + this.R.gauss() * (r + 2));
        for (let k = 0; k < 3; k++) {
          const qx = cx + (k & 1), py = cy + (k >> 1);
          if (qx >= 0 && py >= 0 && qx < w && py < h) { const i = py * w + qx, j = 3 * i; wax[i] += 0.5; D[j] += ik[0] * 0.5; D[j + 1] += ik[1] * 0.5; D[j + 2] += ik[2] * 0.5; }
        }
      }
      P.touch(x0, y0, x1 + 1, y1 + 1);
    }
  }

  /** The thumb. No pigment of its own: it drags graphite and wet ink the way it is
   *  moving, picks some up, and gives it back as ridges. press() leaves a print. */
  class Thumb extends Tool {
    constructor(o) { super({ spacing: 2, r: 12, load: 0, rot: 0.3, seed: 61 }, o); this.tmp = new Float32Array(1); }
    start() { this.rot = this.R.range(-0.6, 0.6); }
    ridge(u, v) {
      const c = Math.cos(this.rot), s = Math.sin(this.rot), a = u * c + v * s, b = v * c - u * s;
      const rr = Math.hypot(a * 1.3, b + 3), an = Math.atan2(b + 3, a);
      return 0.5 + 0.5 * Math.sin(rr * 1.75 + 1.3 * Math.sin(an * 2 + 1) + 2.4 * Math.sin(b * 0.17 + 1.3) + 1.6 * Math.sin(a * 0.23 + b * 0.11) + (b > 6 ? (b - 6) * 0.9 * Math.sin(a * 0.2) : 0));
    }
    _smear(F, stride, c, P, x0, y0, bw, bh, x, y, R, sx, sy, k) {
      const w = P.w; let tmp = this.tmp;
      if (tmp.length < bw * bh) tmp = this.tmp = new Float32Array(bw * bh);
      for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) tmp[yy * bw + xx] = F[((y0 + yy) * w + x0 + xx) * stride + c];
      let lifted = 0;
      for (let yy = 1; yy < bh - 1; yy++) for (let xx = 1; xx < bw - 1; xx++) {
        const ex = x0 + xx + 0.5 - x, ey = y0 + yy + 0.5 - y, q = (ex * ex + ey * ey) / (R * R);
        if (q >= 1) continue;
        const wgt = (1 - q) * (1 - q) * k;
        const fx = clamp(xx - sx, 0, bw - 1.001), fy = clamp(yy - sy, 0, bh - 1.001), ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
        const a = tmp[iy * bw + ix], b = tmp[iy * bw + ix + 1], cc = tmp[(iy + 1) * bw + ix], dd = tmp[(iy + 1) * bw + ix + 1];
        const src = (a + (b - a) * tx) * (1 - ty) + (cc + (dd - cc) * tx) * ty;
        const o = ((y0 + yy) * w + x0 + xx) * stride + c;
        let val = F[o] + (src - F[o]) * wgt;
        const lift = val * 0.03 * wgt; val -= lift; lifted += lift;
        F[o] = val;
      }
      return lifted;
    }
    dab(P, x, y, p, v, ds) {
      const { w, h, G } = P, R = this.r * (0.8 + 0.4 * p), m = Math.ceil(R + ds + 2);
      const x0 = Math.max(0, Math.floor(x) - m), y0 = Math.max(0, Math.floor(y) - m);
      const bw = Math.min(w, Math.floor(x) + m + 1) - x0, bh = Math.min(h, Math.floor(y) + m + 1) - y0;
      if (bw < 3 || bh < 3) return;
      const sx = this.ux * ds * 1.4, sy = this.uy * ds * 1.4, k = Math.min(1, p * 1.4) * 0.92;
      this.load = Math.min(1.2, this.load + this._smear(G, 1, 0, P, x0, y0, bw, bh, x, y, R, sx, sy, k) * 0.012);
      const wb = P.wet;
      if (wb && x0 < wb[2] && x0 + bw > wb[0] && y0 < wb[3] && y0 + bh > wb[1]) {
        this._smear(P.Wa, 1, 0, P, x0, y0, bw, bh, x, y, R, sx, sy, k);
        for (let c = 0; c < 3; c++) this._smear(P.W, 3, c, P, x0, y0, bw, bh, x, y, R, sx, sy, k);
        P.wetTouch(x0, y0, x0 + bw, y0 + bh);
      }
      if (this.load > 0.03) { // a dirty thumb gives graphite back, in ridges
        let out = 0;
        for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
          const ex = x0 + xx + 0.5 - x, ey = y0 + yy + 0.5 - y, q = (ex * ex + ey * ey) / (R * R);
          if (q >= 1) continue;
          const dp = this.load * 0.035 * (1 - q) * this.ridge(ex, ey) * p;
          G[(y0 + yy) * w + x0 + xx] += dp; out += dp;
        }
        this.load = Math.max(0, this.load - out * 0.0012);
      }
      P.touch(x0, y0, x0 + bw, y0 + bh);
    }
    /** Press without moving: a fingerprint, as dark as the thumb is dirty. */
    press(P, x, y, p) {
      const { w, h, G } = P, rx = 15, ry = 20, pr = p == null ? 0.8 : p;
      this.rot = this.R.range(-0.5, 0.5);
      const c = Math.cos(this.rot), s = Math.sin(this.rot);
      for (let py = Math.max(0, y - ry - 6 | 0); py < Math.min(h, y + ry + 6); py++)
        for (let qx = Math.max(0, x - ry - 6 | 0); qx < Math.min(w, x + ry + 6); qx++) {
          const ex = qx + 0.5 - x, ey = py + 0.5 - y, a = (ex * c + ey * s) / rx, b = (ey * c - ex * s) / ry;
          const q = a * a + b * b + 0.18 * noise1(Math.atan2(b, a) * 2.5, 77);
          if (q >= 1) continue;
          const i = py * w + qx, tt = P.toothAt(qx, py);
          const on = sstep(0.42, 0.62, this.ridge(ex, ey)) * sstep(1, 0.72, q) * sstep(0.02, 0.3, tt + pr - 0.5);
          G[i] += this.load * 1.25 * on * (1 - G[i] / 2.4);
        }
      this.load *= 0.55;
      P.touch(x - ry - 6, y - ry - 6, x + ry + 7, y + ry + 7);
    }
  }

  /** Rubber. Lifts graphite from the peaks; the valleys and the dents keep theirs,
   *  which is why an erased drawing never completely leaves. */
  class Rubber extends Tool {
    constructor(o) { super({ spacing: 2, r: 8, strength: 0.5, seed: 71 }, o); }
    dab(P, x, y, p) {
      const { w, h, G, dent } = P, r = this.r;
      const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(w - 1, Math.ceil(x + r));
      const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(h - 1, Math.ceil(y + r));
      for (let py = y0; py <= y1; py++) for (let qx = x0; qx <= x1; qx++) {
        const q = ((qx + 0.5 - x) ** 2 + (py + 0.5 - y) ** 2) / (r * r);
        if (q >= 1) continue;
        const i = py * w + qx; if (G[i] <= 0) continue;
        const hh = clamp(P.toothAt(qx, py) - dent[i] * 2, 0, 1);
        G[i] *= 1 - (1 - q) * p * this.strength * (0.45 + 0.55 * hh);
      }
      P.touch(x0, y0, x1 + 1, y1 + 1);
    }
  }

  // ---------------------------------------------------------------- the hand
  function spline(pts, closed) { // Catmull-Rom through the points; a repeated point makes a corner
    const n = pts.length, out = [];
    const get = i => (closed ? pts[((i % n) + n) % n] : pts[clamp(i, 0, n - 1)]);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
      const d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      if (d < 1e-6) continue;
      const steps = Math.max(2, Math.ceil(d / 2));
      for (let s = 0; s < steps; s++) {
        const t = s / steps, t2 = t * t, t3 = t2 * t;
        out.push([
          0.5 * (2 * p1[0] + (p2[0] - p0[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (3 * p1[0] - p0[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * (2 * p1[1] + (p2[1] - p0[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (3 * p1[1] - p0[1] - 3 * p2[1] + p3[1]) * t3)]);
      }
    }
    out.push(closed ? pts[0] : pts[n - 1]);
    return out;
  }
  function resample(poly, step) {
    const out = [poly[0][0], poly[0][1]]; let need = step;
    for (let i = 1; i < poly.length; i++) {
      let ax = poly[i - 1][0], ay = poly[i - 1][1]; const bx = poly[i][0], by = poly[i][1];
      let d = Math.hypot(bx - ax, by - ay);
      while (d >= need) { const k = need / d; ax += (bx - ax) * k; ay += (by - ay) * k; out.push(ax, ay); d -= need; need = step; }
      need -= d;
    }
    return out;
  }

  class Hand {
    constructor(seed) { this.R = rng(seed || 5); this.loose = 1; this.n = 0; }
    /** Intended points -> Float32Array of [x, y, pressure, dt(ms)] per pixel travelled.
     *  opts: closed, smooth(false = keep corners), loose, speed, pressure, taperIn, taperOut */
    path(pts, o) {
      o = o || {};
      const R = this.R, loose = (o.loose == null ? 1 : o.loose) * this.loose;
      if (pts.length === 1) pts = [pts[0], pts[0]];
      const P = resample(o.smooth === false ? pts : spline(pts, o.closed), 1), n = P.length >> 1;
      const base = o.pressure == null ? 0.6 : o.pressure, vmax = (o.speed == null ? 1 : o.speed) * 0.9;
      if (n < 3) return new Float32Array([P[0] + R.gauss() * 0.4 * loose, P[1] + R.gauss() * 0.4 * loose, base, 30]);
      const L = n - 1, s1 = ++this.n * 17.3, s2 = this.n * 5.1, s3 = this.n * 9.7;
      // the hand never lands exactly where it aimed
      let cx = 0, cy = 0; for (let k = 0; k < n; k++) { cx += P[2 * k]; cy += P[2 * k + 1]; } cx /= n; cy /= n;
      const ang = R.gauss() * 0.008 * loose * Math.min(1, 60 / L + 0.25), sc = 1 + R.gauss() * 0.012 * loose;
      const ca = Math.cos(ang) * sc, sa = Math.sin(ang) * sc, tx = R.gauss() * 0.8 * loose, ty = R.gauss() * 0.8 * loose;
      const bow = o.closed ? 0 : clamp(R.gauss() * 0.011 * L, -5, 5) * loose; // wrist pivots: straight lines bow
      const out = new Float32Array(n * 4), vel = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const a = Math.max(0, k - 3), b = Math.min(L, k + 3);
        let dx = P[2 * b] - P[2 * a], dy = P[2 * b + 1] - P[2 * a + 1]; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        const a2 = Math.max(0, k - 6), b2 = Math.min(L, k + 6), m = k;
        const t1x = P[2 * m] - P[2 * a2], t1y = P[2 * m + 1] - P[2 * a2 + 1], t2x = P[2 * b2] - P[2 * m], t2y = P[2 * b2 + 1] - P[2 * m + 1];
        const l1 = Math.hypot(t1x, t1y), l2 = Math.hypot(t2x, t2y);
        const kappa = l1 > 1 && l2 > 1 ? Math.abs(Math.atan2(t1x * t2y - t1y * t2x, t1x * t2x + t1y * t2y)) / (0.5 * (l1 + l2)) : 0;
        const off = (noise1(k / 58 + s1, 1) * 0.95 + noise1(k / 17 + s2, 2) * 0.28) * loose + bow * Math.sin(Math.PI * k / L);
        const x = P[2 * k] - dy * off - cx, y = P[2 * k + 1] + dx * off - cy;
        out[4 * k] = cx + x * ca - y * sa + tx; out[4 * k + 1] = cy + x * sa + y * ca + ty;
        // curves are slower than straights; strokes ease in and out
        vel[k] = vmax / (1 + 6.5 * Math.sqrt(kappa)) * (0.4 + 0.6 * sstep(0, 7, k)) * (0.45 + 0.55 * sstep(0, 7, L - k));
      }
      const tin = o.taperIn == null ? 5 : o.taperIn, tout = o.taperOut == null ? 9 : o.taperOut;
      for (let k = 0; k < n; k++) {
        const v = (vel[Math.max(0, k - 2)] + vel[Math.max(0, k - 1)] + vel[k] + vel[Math.min(L, k + 1)] + vel[Math.min(L, k + 2)]) / 5;
        let p = base * (0.8 + 0.38 * (1 - v / vmax)) * (1 + 0.14 * noise1(k / 80 + s3, 3));
        p *= (0.45 + 0.55 * sstep(0, tin, k)) * (0.2 + 0.8 * sstep(0, tout, L - k));
        out[4 * k + 2] = p; out[4 * k + 3] = 1 / v;
      }
      return out;
    }
  }

  // ---------------------------------------------------------------- handwriting
  // Single-stroke letters on a grid: x-height = 1, baseline = 0, y up. '|' lifts the pen.
  const G_SRC = {
    a: [.68, '.52,.82 .3,1 .06,.52 .27,.02 .5,.35 .54,.98 .54,.98 .55,.3 .66,.03'],
    b: [.66, '.08,1.8 .08,.03 .08,.03 .12,.6 .34,.98 .56,.55 .34,.02 .1,.22'],
    c: [.58, '.52,.8 .32,1 .07,.52 .3,.02 .54,.2'],
    d: [.7, '.52,.8 .3,1 .06,.52 .27,.02 .5,.35 .55,1.8 .55,1.8 .56,.3 .67,.03'],
    e: [.62, '.1,.52 .5,.6 .34,1 .08,.55 .3,.02 .55,.2'],
    f: [.45, '.48,1.65 .34,1.8 .2,1.5 .2,0|.03,1 .42,1'],
    g: [.66, '.52,.82 .3,1 .06,.52 .27,.04 .5,.35 .54,.98 .54,.98 .54,-.3 .32,-.7 .08,-.5'],
    h: [.66, '.08,1.8 .08,0 .08,0 .12,.6 .34,.98 .52,.7 .54,0'],
    i: [.3, '.12,1 .12,.2 .22,.02|.12,1.42 .13,1.36'],
    j: [.34, '.2,1 .2,-.3 .05,-.7 -.12,-.5|.2,1.42 .21,1.36'],
    k: [.6, '.08,1.8 .08,0|.5,1 .1,.45 .1,.45 .54,0'],
    l: [.3, '.1,1.8 .1,.25 .22,.02'],
    m: [.98, '.06,1 .07,0 .07,0 .1,.6 .28,.98 .44,.7 .46,0 .46,0 .5,.6 .68,.98 .84,.7 .86,0'],
    n: [.66, '.07,1 .08,0 .08,0 .12,.6 .34,.98 .52,.7 .54,0'],
    o: [.66, '.34,1 .08,.6 .3,.02 .56,.45 .38,1 .28,.97'],
    p: [.66, '.07,1 .08,-.7 .08,-.7 .1,.6 .33,.98 .56,.55 .34,.02 .1,.22'],
    q: [.66, '.52,.82 .3,1 .06,.52 .27,.04 .5,.35 .54,.98 .54,.98 .54,-.7'],
    r: [.48, '.07,1 .08,0 .08,0 .12,.62 .3,.97 .46,.86'],
    s: [.52, '.46,.84 .28,1 .1,.76 .28,.5 .44,.26 .26,.01 .06,.16'],
    t: [.46, '.2,1.5 .2,.25 .34,.02 .44,.1|.02,1 .42,1'],
    u: [.66, '.07,1 .1,.3 .3,.02 .5,.4 .54,1 .54,1 .55,.3 .66,.03'],
    v: [.58, '.05,1 .28,0 .28,0 .52,1'],
    w: [.86, '.05,1 .22,0 .22,0 .42,.8 .42,.8 .6,0 .6,0 .8,1'],
    x: [.56, '.06,1 .5,0|.5,1 .05,0'],
    y: [.58, '.06,1 .28,.1|.52,1 .28,.1 .12,-.55 -.02,-.68'],
    z: [.56, '.06,1 .5,1 .5,1 .06,0 .06,0 .52,0'],
    0: [.66, '.33,1.6 .08,.9 .3,.02 .58,.8 .38,1.6 .28,1.57'],
    1: [.4, '.08,1.25 .26,1.6 .26,1.6 .26,0'],
    2: [.62, '.08,1.25 .3,1.6 .52,1.25 .08,0 .08,0 .56,0'],
    3: [.6, '.08,1.4 .3,1.6 .5,1.25 .26,.85 .26,.85 .52,.5 .3,0 .06,.2'],
    4: [.64, '.42,1.6 .06,.5 .06,.5 .6,.5|.44,1.1 .44,0'],
    5: [.6, '.5,1.6 .14,1.6 .14,1.6 .1,.9 .1,.9 .36,1 .54,.55 .3,0 .06,.2'],
    6: [.6, '.48,1.55 .14,.9 .1,.3 .32,.02 .52,.4 .32,.82 .12,.5'],
    7: [.58, '.06,1.6 .54,1.6 .54,1.6 .24,0'],
    8: [.6, '.32,.86 .1,1.25 .3,1.6 .5,1.25 .3,.86 .08,.4 .3,0 .52,.4 .3,.86'],
    9: [.6, '.5,1.2 .3,1.6 .1,1.2 .3,.85 .5,1.2 .5,1.2 .46,.5 .2,0'],
    '.': [.3, '.12,.06 .13,.02'], ',': [.3, '.14,.1 .12,-.05 .05,-.25'],
    '!': [.3, '.14,1.7 .13,.5|.13,.08 .14,.03'],
    '?': [.56, '.08,1.35 .28,1.7 .48,1.35 .27,.85 .26,.45|.26,.08 .27,.03'],
    '-': [.5, '.08,.55 .42,.57'], "'": [.24, '.12,1.75 .1,1.4'],
    ':': [.3, '.12,.8 .13,.76|.12,.1 .13,.06'],
    '(': [.36, '.3,1.8 .1,.8 .3,-.25'], ')': [.36, '.06,1.8 .26,.8 .06,-.25'],
    '/': [.5, '.44,1.7 .06,-.1'], '+': [.56, '.06,.6 .5,.6|.28,.95 .28,.25'],
    '=': [.56, '.06,.78 .5,.8|.06,.42 .5,.44'], '~': [.6, '.05,.5 .2,.7 .4,.5 .55,.7'],
  };
  const GLYPHS = {};
  for (const k in G_SRC) GLYPHS[k] = { w: G_SRC[k][0], s: G_SRC[k][1].split('|').map(s => s.split(' ').map(p => p.split(',').map(Number))) };

  // ---------------------------------------------------------------- sketch
  class Sketch {
    constructor(paper, seed) {
      this.paper = paper; this.hand = new Hand(seed || 5); this.R = rng((seed || 5) * 7 + 1);
      this.q = []; this.rate = 1; this.lx = 0; this.ly = 0;
    }
    get busy() { return this.q.length > 0; }
    /** Queue one stroke. Returns the samples (so callers can remember where it went). */
    stroke(tool, pts, o) {
      const s = this.hand.path(pts, o);
      this.q.push({ tool, s, i: 0 });
      return s;
    }
    /** Draw right now, skipping the queue (hidden marks, direct interaction). */
    now(tool, pts, o) {
      const s = this.hand.path(pts, o), P = this.paper;
      tool.begin(P, s[0], s[1], s[2]);
      for (let k = 4; k < s.length; k += 4) tool.move(P, s[k], s[k + 1], s[k + 2], 1 / s[k + 3]);
      tool.end(P);
      return s;
    }
    call(fn) { this.q.push({ fn }); }
    wait(ms) { this.q.push({ wait: ms }); }
    line(tool, x0, y0, x1, y1, o) { return this.stroke(tool, [[x0, y0], [x1, y1]], o); }
    /** Nobody closes a circle: this starts near 11 o'clock, drifts, and overlaps itself. */
    ellipse(tool, cx, cy, rx, ry, o) {
      o = o || {};
      const R = this.R, a0 = o.start == null ? -2.3 + R.gauss() * 0.35 : o.start, turns = (o.turns || 1.07) + R() * 0.07;
      const tilt = R.gauss() * 0.05, drift = R.gauss() * 0.035 * (o.loose == null ? 1 : o.loose), pts = [];
      const n = Math.max(10, Math.ceil(turns * 6.2832 / 0.33));
      for (let k = 0; k <= n; k++) {
        const t = k / n, a = a0 - t * turns * 6.2832, f = 1 + drift * (t - 0.5) * 2;
        const ex = Math.cos(a) * rx * f, ey = Math.sin(a) * ry * f;
        pts.push([cx + ex * Math.cos(tilt) - ey * Math.sin(tilt), cy + ex * Math.sin(tilt) + ey * Math.cos(tilt)]);
      }
      return this.stroke(tool, pts, o);
    }
    /** Fill a region the way a hand does: parallel strokes in arm's-reach patches,
     *  uneven gaps, ragged ends. inside(x,y) is any predicate; box = [x0,y0,x1,y1].
     *  opts: angle, gap, fan, reach, edge + anything Hand.path takes. */
    hatch(tool, inside, box, o) {
      o = Object.assign({ angle: -0.9, gap: 5, fan: 0.03, reach: 150, edge: 2, speed: 2.2, taperIn: 3, taperOut: 6 }, o || {});
      const R = this.R, [bx0, by0, bx1, by1] = box, mx = (bx0 + bx1) / 2, my = (by0 + by1) / 2;
      const Dg = Math.hypot(bx1 - bx0, by1 - by0) / 2 + 2;
      let flip = false;
      for (let off = -Dg; off < Dg; off += o.gap * (0.65 + 0.7 * R())) {
        const a = o.angle + R.gauss() * o.fan, dx = Math.cos(a), dy = Math.sin(a);
        const ox = mx - dy * off, oy = my + dx * off;
        let t0 = null;
        const runs = [];
        for (let t = -Dg; t <= Dg + 3; t += 3) {
          const x = ox + dx * t, y = oy + dy * t;
          const ok = t <= Dg && x >= bx0 && x <= bx1 && y >= by0 && y <= by1 && inside(x, y);
          if (ok && t0 == null) t0 = t;
          if (!ok && t0 != null) { if (t - 3 - t0 >= 3) runs.push([t0, t - 3]); t0 = null; }
        }
        if (flip) runs.reverse();
        for (const [r0, r1] of runs) {
          const segs = []; let pos = r0;
          while (pos < r1) {
            const e = Math.min(r1, pos + o.reach * (0.6 + 0.8 * R()));
            segs.push([pos + (pos > r0 ? -R() * 9 : R.gauss() * o.edge), e + (e < r1 ? R() * 4 : R.gauss() * o.edge)]);
            pos = e;
          }
          if (flip) segs.reverse();
          for (const [a0, b0] of segs) {
            const p = flip ? [[ox + dx * b0, oy + dy * b0], [ox + dx * a0, oy + dy * a0]] : [[ox + dx * a0, oy + dy * a0], [ox + dx * b0, oy + dy * b0]];
            this.stroke(tool, p, o);
          }
        }
        flip = !flip;
      }
    }
    dwell(tool, x, y, ms, p) {
      for (let t = 0; t < ms; t += 40) { this.q.push({ fn: () => tool.dwell(this.paper, x, y, 40, p) }); this.q.push({ wait: 40 }); }
    }
    /** Handwriting. Every letter is re-drawn from its skeleton, so no two match. Returns end x. */
    write(tool, text, x, y, size, o) {
      o = Object.assign({ slant: 0.16, pressure: 0.6, speed: 0.75, loose: 0.3, taperIn: 2, taperOut: 3 }, o || {});
      const R = this.R, sd = R() * 100; let cx = x;
      const slant = o.slant + R.gauss() * 0.03;
      for (const ch0 of String(text)) {
        const ch = ch0.toLowerCase(), g = GLYPHS[ch];
        if (!g) { cx += size * (0.5 + R() * 0.2); continue; }
        const sc = size * (1 + R.gauss() * 0.05), by = y + noise1(cx / 110 + sd, 4) * size * 0.14 + (o.climb || 0) * (cx - x);
        for (const st of g.s) {
          const pts = st.map(([gx, gy]) => {
            const jy = gy + R.gauss() * 0.035;
            return [cx + (gx + R.gauss() * 0.035 + jy * slant) * sc, by - jy * sc];
          });
          this.stroke(tool, pts, o);
        }
        cx += g.w * sc + size * 0.1 * (1 + R.gauss() * 0.5);
      }
      return cx;
    }
    /** The maker's mark. A small ghost drawn in one go — up the left, over the head, down
     *  the right, back along the hem — and the pen does not stop: it dips under and runs
     *  out as the line the name sits on. Then the name, then the eyes, last, like dotting
     *  an i. The habits never change (the gap at the lower left that is never closed, the
     *  bigger left eye, the forward lean, the order of strokes); everything else does.
     *  (x, y) is the ghost's lower left. opts: mood ('sleepy' | 'calm' | 'happy' |
     *  'mischief' | 'excited' or 0..1), wink, size (ghost height), name, short, pressure. */
    sign(tool, x, y, o) {
      o = o || {};
      const R = this.R, moods = { sleepy: 0.08, calm: 0.25, happy: 0.5, mischief: 0.62, excited: 0.9 };
      const e = clamp(typeof o.mood === 'number' ? o.mood : moods[o.mood] != null ? moods[o.mood] : 0.4, 0, 1);
      const wink = o.wink != null ? o.wink : o.mood === 'mischief';
      const tip = tool.r || 0.9, fat = tip > 2.4, h = Math.max(o.size || 22, tip * 15), w = h * (0.7 + R.gauss() * 0.03);
      const lean = 0.07 + 0.3 * e + R.gauss() * 0.03, pr = o.pressure || (tool instanceof Pencil ? 0.8 : 0.66), sp = fat ? 2.6 : 1, j = () => R.gauss() * 0.025;
      const P = (u, v) => [x + u * w + lean * v * h, y - v * h];
      let name = o.name == null ? 'fable' : String(o.name);
      if (fat) name = name.slice(0, 1);                       // a fat tip only manages the initial
      else if (o.short != null ? o.short : e >= 0.85) name = name.slice(0, 1) + '.';   // in a hurry
      const xh = h * 0.4, xN = x + w * 1.3 + lean * h * 0.3, nw = this.measure(name, xh);
      // body and hem
      const n = e > 0.7 ? 4 : 3, amp = 0.13 + 0.1 * e;
      const pts = [P(0.1 + j(), 0.15), P(j(), 0.55), P(0.2, 0.9 + j()), P(0.52 + j(), 1 + 0.07 * e), P(0.82, 0.88 + j()), P(1 + j(), 0.5), P(1.02, 0.06)];
      for (let k = 0; k < n; k++) { pts.push(P(1 - (k + 0.5) / n * 0.84 + j(), amp + j())); pts.push(P(1 - (k + 1) / n * 0.84 + j(), k === n - 1 ? -0.05 : j())); }
      // ...and out under the name
      const endX = xN + nw * (0.85 + 0.45 * e + R() * 0.15), uy = y + h * (0.2 + R.gauss() * 0.02);
      pts.push([x + w * 0.42, uy + h * 0.04], [xN + nw * 0.45, uy - h * 0.03 * R.gauss()], [endX, uy - h * 0.05]);
      if (e > 0.55) pts.push([endX + h * 0.35 * e, uy - h * (0.12 + 0.3 * e)]);                       // a flick
      else pts.push([endX + h * 0.12, uy + h * 0.02], [endX + h * 0.06, uy + h * 0.14], [endX - h * 0.1, uy + h * 0.1]);   // a curl
      this.stroke(tool, pts, { pressure: pr, speed: (0.7 + 1.1 * e) * sp, loose: 0.35 + 0.5 * e, taperIn: 2, taperOut: 6 + 20 * e });
      this.write(tool, name, xN, y - h * 0.02, xh, { slant: 0.14 + 0.22 * e, speed: (0.7 + 0.8 * e) * sp, loose: 0.3 + 0.4 * e, pressure: pr });
      // the eyes go in last
      const r = h * (0.045 + 0.03 * e), eo = { pressure: Math.min(1, pr + 0.25), speed: 0.5 * sp * sp, loose: 0.3 };
      [[0.33, 1.35], [0.66, 1]].forEach(([u, big], k) => {
        const [ex, ey] = P(u + j(), 0.6 + j()), q = r * big;
        if (e < 0.15) this.line(tool, ex - q * 1.6, ey, ex + q * 1.6, ey + q * 0.3, eo);
        else if (fat && !(wink && k === 1)) this.line(tool, ex, ey - q * 1.3, ex + 0.5, ey + q * 1.3, eo);   // a fat tip just taps
        else if (wink && k === 1) this.stroke(tool, [[ex - q * 2, ey + q * 0.7], [ex, ey - q * 0.9], [ex + q * 2, ey + q * 0.7]], eo);
        else if (e > 0.7) this.ellipse(tool, ex, ey, q * 1.5, q * 1.9, eo);
        else this.ellipse(tool, ex, ey, q, q * 1.3, Object.assign({ turns: 2.3 }, eo));
      });
      return endX;
    }
    measure(text, size) {
      let wd = 0;
      for (const ch of String(text)) { const g = GLYPHS[ch.toLowerCase()]; wd += g ? (g.w + 0.1) * size : size * 0.6; }
      return wd;
    }
    /** Advance the drawing by `ms` of (hand) time. Returns true while strokes remain. */
    run(ms) {
      const P = this.paper; let budget = ms * this.rate;
      while (budget > 0 && this.q.length) {
        const job = this.q[0];
        if (job.fn) { this.q.shift(); job.fn(); continue; }
        if (job.wait != null) { const t = Math.min(job.wait, budget); job.wait -= t; budget -= t; if (job.wait <= 0) this.q.shift(); continue; }
        const s = job.s, tool = job.tool;
        if (job.i === 0) {
          budget -= 30 + Math.hypot(s[0] - this.lx, s[1] - this.ly) / 2.2; // the pen has to travel there
          tool.begin(P, s[0], s[1], s[2]); job.i = 1;
        }
        while (job.i * 4 < s.length && budget > 0) {
          const k = job.i * 4; tool.move(P, s[k], s[k + 1], s[k + 2], 1 / s[k + 3]); budget -= s[k + 3]; job.i++;
        }
        if (job.i * 4 >= s.length) { tool.end(P); this.lx = s[s.length - 4]; this.ly = s[s.length - 3]; this.q.shift(); }
      }
      return this.q.length > 0;
    }
    /** Finish everything at once (Node rendering). Ink still gets its time to bleed. */
    drain() {
      while (this.q.length) { this.run(40); this.paper.bleed(2); }
      for (let k = 0; k < 1500 && this.paper.wet; k++) this.paper.bleed(1);
    }
  }

  /** Point-in-polygon predicate for hatch(). */
  function region(pts) {
    return (x, y) => {
      let c = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
  }

  /** Browser glue: returns present(), which pushes only what changed to the canvas. */
  function mount(canvas, paper) {
    canvas.width = paper.w; canvas.height = paper.h;
    const ctx = canvas.getContext('2d'), img = new ImageData(paper.px, paper.w, paper.h);
    return () => { const d = paper.flush(); if (d) ctx.putImageData(img, 0, 0, d[0], d[1], d[2] - d[0], d[3] - d[1]); return !!d; };
  }

  return { Paper, Pencil, Biro, Felt, Crayon, Thumb, Rubber, Hand, Sketch, GLYPHS, ink, rng, noise1, spline, region, mount, clamp, sstep };
});
