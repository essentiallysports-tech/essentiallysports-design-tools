// FrameUp Hero FI: the pixel pipeline for the ES homepage "black and white"
// feature image (fi-studio.html). Pure functions on plain RGBA buffers
// ({ width, height, data: Uint8ClampedArray }), so the same code runs in the
// browser and in Node tests (scripts/test-fi-render.mjs). No network, no DOM.
//
// The look (measured on the live Braden D/M hero pair, 2026-12-08):
//   - each person cut out, faces/skin/hair/headwear in punchy B&W, team
//     colours on the kit kept at full colour;
//   - flat light-grey paper (#ECECEC) with fine mono grain (lum sd ~5);
//   - a fade to solid black at the bottom (desktop: light to 45%, black from
//     87%; mobile: black by ~72%), where the HTML headline sits;
//   - 1-4 people, the lead centred, larger and in front.
//
// Per subject: the AI restyle (fi-restyle.js) is only a GUIDE. The default
// "Original face" render takes every pixel from the licensed photo: the AI
// image is lined up with it (register), its plain-grey background gives the
// cut-out (aiSilhouette) and its kept colours say where colour stays
// (keepFromAi). Faces are never redrawn. "AI retouch" (opt-in, disclosed)
// shows the AI pixels instead. With no AI image (free mode) or a failed
// line-up, hueKeepFallback keeps strong non-skin hues and asks for a check.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FrameUpFI = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ─── Sizes (ES WordPress uploads) ───────────────────────────────────────
  // D is uploaded at ~2.06:1 and shown with object-fit: cover in a 2.2713:1
  // slot (about 4.6% lost top + bottom); M at 0.577:1 in a 0.6309:1 slot.
  const TARGETS = Object.freeze({
    d: { id: 'd', kind: 'd', label: 'Hero desktop', width: 2560, height: 1240, slot: 2.2713 },
    m: { id: 'm', kind: 'm', label: 'Hero mobile', width: 1478, height: 2560, slot: 0.6309 },
    newsletter: { id: 'newsletter', kind: 'n', label: 'Newsletter FI', width: 1347, height: 654, slot: 0 },
  });
  const PAPER = { d: 236, m: 236, n: 245 };
  // Black-fade stops [height share, black opacity]. D: lum 236 -> 190 at 50%,
  // 125 at 70%, 27 at 82%, #000 from 87% (measured). M: black by 72%.
  const FADES = {
    d: [[0, 0], [0.43, 0], [0.47, 0.06], [0.5, 0.195], [0.7, 0.47], [0.82, 0.886], [0.87, 1], [1, 1]],
    m: [[0, 0], [0.54, 0], [0.62, 0.36], [0.68, 0.8], [0.72, 1], [1, 1]],
    n: null,
  };
  // Grade presets: sigmoid contrast and clarity (local contrast).
  const GRADES = {
    soft: { contrast: 4.5, clarity: 0.18, sat: 1.0 },
    es: { contrast: 6, clarity: 0.32, sat: 1.08 },
    punchy: { contrast: 8, clarity: 0.45, sat: 1.15 },
  };
  // Two layouts only: "punchy" duplicated the B&W grade control and "Tight
  // crop" was a few percent off "Lead centre" at preview size.
  const VARIANTS = Object.freeze([
    { id: 'centre', label: 'Lead centre', layout: 'centre', zoom: 1 },
    { id: 'left', label: 'Lead left', layout: 'left', zoom: 1 },
  ]);

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lumOf = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
  const chromaOf = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);

  function makeImage(width, height, fill) {
    const data = new Uint8ClampedArray(width * height * 4);
    if (fill) for (let i = 0; i < data.length; i += 4) { data[i] = fill[0]; data[i + 1] = fill[1]; data[i + 2] = fill[2]; data[i + 3] = fill[3] ?? 255; }
    return { width, height, data };
  }

  // Seeded xorshift32 (same family as the newsletter FI grain in index.html).
  function rng(seed) {
    let s = (seed >>> 0) || 0x2545F491;
    return () => {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  // Box-average downscale then bilinear: good enough for analysis sizes.
  function resize(img, width, height) {
    let src = img;
    while (src.width / 2 >= width && src.height / 2 >= height) src = half(src);
    const out = makeImage(width, height);
    const sx = src.width / width;
    const sy = src.height / height;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        sampleInto(src, (x + 0.5) * sx - 0.5, (y + 0.5) * sy - 0.5, out.data, (y * width + x) * 4);
      }
    }
    return out;
  }
  function half(img) {
    const w = Math.floor(img.width / 2);
    const h = Math.floor(img.height / 2);
    const out = makeImage(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = ((2 * y) * img.width + 2 * x) * 4;
        const b = a + 4;
        const c = a + img.width * 4;
        const e = c + 4;
        const o = (y * w + x) * 4;
        for (let k = 0; k < 4; k++) out.data[o + k] = (d[a + k] + d[b + k] + d[c + k] + d[e + k] + 2) >> 2;
      }
    }
    return out;
  }
  // Bilinear sample (clamped to the edge) into out[o..o+3].
  function sampleInto(img, fx, fy, out, o) {
    const w = img.width;
    const h = img.height;
    const x0 = clamp(Math.floor(fx), 0, w - 1);
    const y0 = clamp(Math.floor(fy), 0, h - 1);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const ax = clamp(fx - x0, 0, 1);
    const ay = clamp(fy - y0, 0, 1);
    const d = img.data;
    const i00 = (y0 * w + x0) * 4;
    const i10 = (y0 * w + x1) * 4;
    const i01 = (y1 * w + x0) * 4;
    const i11 = (y1 * w + x1) * 4;
    for (let k = 0; k < 4; k++) {
      const top = d[i00 + k] + (d[i10 + k] - d[i00 + k]) * ax;
      const bottom = d[i01 + k] + (d[i11 + k] - d[i01 + k]) * ax;
      out[o + k] = top + (bottom - top) * ay;
    }
  }
  function sampleMask(mask, w, h, fx, fy) {
    const x0 = clamp(Math.floor(fx), 0, w - 1);
    const y0 = clamp(Math.floor(fy), 0, h - 1);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const ax = clamp(fx - x0, 0, 1);
    const ay = clamp(fy - y0, 0, 1);
    const top = mask[y0 * w + x0] + (mask[y0 * w + x1] - mask[y0 * w + x0]) * ax;
    const bottom = mask[y1 * w + x0] + (mask[y1 * w + x1] - mask[y1 * w + x0]) * ax;
    return top + (bottom - top) * ay;
  }

  function lumaArray(img) {
    const n = img.width * img.height;
    const out = new Float32Array(n);
    const d = img.data;
    for (let p = 0; p < n; p++) out[p] = lumOf(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]);
    return out;
  }

  // Separable box blur (radius r) of a float plane, via running sums.
  function boxBlur(plane, w, h, r) {
    if (r < 1) return Float32Array.from(plane);
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let sum = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) sum += plane[row + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / (2 * r + 1);
        sum += plane[row + Math.min(w - 1, x + r + 1)] - plane[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += tmp[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = sum / (2 * r + 1);
        sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  }

  // ─── Paper and fade ─────────────────────────────────────────────────────
  // Mono grain around `tone` (lum sd ~5), seeded so every export matches.
  // cell > 1 gives the coarser clumps the hero shows at full size.
  function grain(width, height, { seed = 0x2545F491, tone = 236, amount = 17, cell = 1 } = {}) {
    const random = rng(seed);
    const gw = Math.ceil(width / cell) + 1;
    const gh = Math.ceil(height / cell) + 1;
    const noise = new Float32Array(gw * gh);
    for (let i = 0; i < noise.length; i++) noise[i] = random() + random() + random() - 1.5;
    const fine = cell > 1 ? rng(seed ^ 0x9E3779B9) : null;
    const out = new Uint8ClampedArray(width * height);
    for (let y = 0; y < height; y++) {
      const gy = Math.floor(y / cell);
      for (let x = 0; x < width; x++) {
        const gx = Math.floor(x / cell);
        const p = gy * gw + gx;
        let g = noise[p] * 0.6 + ((gx ? noise[p - 1] : noise[p]) + (gy ? noise[p - gw] : noise[p])) * 0.2;
        if (fine) g = g * 0.8 + (fine() - 0.5) * 0.35;
        out[y * width + x] = Math.round(tone + g * amount);
      }
    }
    return out;
  }

  function fadeAt(share, kind) {
    const stops = FADES[kind];
    if (!stops) return 0;
    for (let i = 1; i < stops.length; i++) {
      if (share <= stops[i][0]) {
        const [s0, a0] = stops[i - 1];
        const [s1, a1] = stops[i];
        return a0 + (a1 - a0) * ((share - s0) / Math.max(1e-6, s1 - s0));
      }
    }
    return stops[stops.length - 1][1];
  }
  // One black opacity per row.
  function fade(target) {
    const kind = target.kind || 'd';
    const out = new Float32Array(target.height);
    for (let y = 0; y < target.height; y++) out[y] = fadeAt((y + 0.5) / target.height, kind);
    return out;
  }

  // ─── Grade ──────────────────────────────────────────────────────────────
  function curve(preset) {
    const a = (GRADES[preset] || GRADES.es).contrast;
    const sig = t => 1 / (1 + Math.exp(-a * (t - 0.5)));
    const lo = sig(0);
    const hi = sig(1);
    const table = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) table[i] = Math.round(255 * (sig(i / 255) - lo) / (hi - lo));
    return table;
  }
  // Graded B&W luminance for a whole image (clarity, then the contrast curve).
  function gradeLuma(img, preset = 'es') {
    const g = GRADES[preset] || GRADES.es;
    const w = img.width;
    const h = img.height;
    const L = lumaArray(img);
    const blur = boxBlur(L, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.012)));
    const table = curve(preset);
    const out = new Uint8ClampedArray(w * h);
    for (let p = 0; p < L.length; p++) out[p] = table[clamp(Math.round(L[p] + g.clarity * (L[p] - blur[p])), 0, 255)];
    return out;
  }

  // ─── The AI guide ───────────────────────────────────────────────────────
  // The AI image's background is a flat light grey (measured: within ~4 of
  // its median on every restyle). Background = what a flood fill from the
  // top, left and right edges reaches through pixels that are BOTH close to
  // that grey (a tight tolerance from the measured noise) AND flat (no step
  // to a neighbour above `edge`). White kit panels, helmets and headbands
  // sit within a loose distance of the grey but are shaded and outlined, so
  // the fill stops at them (a single loose tolerance used to eat Dak's white
  // shoulders). One ring of loose-tolerance pixels is then taken off (the
  // anti-aliased edge), detached specks are dropped, and holes the person
  // encloses (arms on hips) that are the same grey AND differ from the photo
  // there count as background too.
  function aiSilhouette(ai, { tolerance = 0, loose = 26, edge = 7, holeCheck = null } = {}) {
    const w = ai.width;
    const h = ai.height;
    const d = ai.data;
    const samples = [];
    const step = Math.max(1, Math.floor(Math.max(w, h) / 300));
    for (let x = 0; x < w; x += step) samples.push(x);
    for (let y = 0; y < h * 0.7; y += step) samples.push(y * w, y * w + w - 1);
    const med = c => { const v = samples.map(p => d[p * 4 + c]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
    const bg = [med(0), med(1), med(2)];
    const n = w * h;
    const distOf = p => {
      const i = p * 4;
      const dr = d[i] - bg[0]; const dg = d[i + 1] - bg[1]; const db = d[i + 2] - bg[2];
      return Math.sqrt(dr * dr + dg * dg + db * db);
    };
    // Tight tolerance from the background's own noise (the edge samples'
    // 75th percentile; some samples are the person, so not a high quantile).
    const spread = samples.map(distOf).sort((a, b) => a - b);
    const tight = tolerance || clamp(spread[Math.floor(spread.length * 0.75)] * 2 + 3, 6, 12);
    const flatAt = p => {
      const i = p * 4;
      const x = p % w;
      let worst = 0;
      const cmp = q => { const j = q * 4; worst = Math.max(worst, Math.abs(d[i] - d[j]), Math.abs(d[i + 1] - d[j + 1]), Math.abs(d[i + 2] - d[j + 2])); };
      if (x > 0) cmp(p - 1);
      if (x < w - 1) cmp(p + 1);
      if (p >= w) cmp(p - w);
      if (p < n - w) cmp(p + w);
      return worst <= edge;
    };
    const near = p => distOf(p) <= tight && flatAt(p);
    const label = new Int32Array(n); // 0 unvisited, -1 subject, >0 component id
    const queue = new Uint32Array(n);
    const flood = (start, id) => {
      let head = 0; let tail = 0; let count = 0;
      label[start] = id; queue[tail++] = start;
      while (head < tail) {
        const p = queue[head++]; count++;
        const x = p % w;
        const visit = q => { if (!label[q] && near(q)) { label[q] = id; queue[tail++] = q; } };
        if (x > 0) visit(p - 1);
        if (x < w - 1) visit(p + 1);
        if (p >= w) visit(p - w);
        if (p < n - w) visit(p + w);
      }
      return count;
    };
    // Component 1: everything connected to the top, left or right edge.
    const seeds = [];
    for (let x = 0; x < w; x++) seeds.push(x);
    for (let y = 0; y < h; y++) seeds.push(y * w, y * w + w - 1);
    for (const p of seeds) if (!label[p] && near(p)) flood(p, 1);
    let removed = 0;
    for (let p = 0; p < n; p++) if (label[p] === 1) removed++;
    // Enclosed grey holes.
    let id = 2;
    const minHole = Math.max(30, Math.round(n * 0.0012));
    const holes = [];
    for (let p = 0; p < n; p++) {
      if (label[p] || !near(p)) continue;
      const size = flood(p, id);
      if (size >= minHole) holes.push(id);
      id++;
    }
    const holeBg = new Set();
    if (holes.length && holeCheck) {
      for (const hid of holes) if (holeCheck(hid, label)) holeBg.add(hid);
    }
    const alpha = new Uint8ClampedArray(n);
    for (let p = 0; p < n; p++) {
      const l = label[p];
      alpha[p] = (l === 1 || holeBg.has(l)) ? 0 : 255;
    }
    // The anti-aliased edge: one ring of loose-tolerance pixels next to the
    // background goes too.
    const ring = [];
    for (let p = 0; p < n; p++) {
      if (!alpha[p] || distOf(p) > loose) continue;
      const x = p % w;
      if ((x > 0 && !alpha[p - 1]) || (x < w - 1 && !alpha[p + 1]) || (p >= w && !alpha[p - w]) || (p < n - w && !alpha[p + w])) ring.push(p);
    }
    for (const p of ring) alpha[p] = 0;
    // Detached specks (a sliver of kit piping left on the paper): keep only
    // subject pieces of at least 3% of the largest piece.
    const piece = new Int32Array(n);
    const sizes = [0];
    for (let p = 0; p < n; p++) {
      if (!alpha[p] || piece[p]) continue;
      const pid = sizes.length;
      let head = 0; let tail = 0;
      piece[p] = pid; queue[tail++] = p;
      while (head < tail) {
        const q = queue[head++];
        const x = q % w;
        const visit = r => { if (alpha[r] && !piece[r]) { piece[r] = pid; queue[tail++] = r; } };
        if (x > 0) visit(q - 1);
        if (x < w - 1) visit(q + 1);
        if (q >= w) visit(q - w);
        if (q < n - w) visit(q + w);
      }
      sizes.push(tail);
    }
    let largest = 0;
    for (const size of sizes) if (size > largest) largest = size;
    let specks = 0;
    for (let pid = 1; pid < sizes.length; pid++) if (sizes[pid] < largest * 0.03) specks++;
    if (specks) for (let p = 0; p < n; p++) if (piece[p] && sizes[piece[p]] < largest * 0.03) { alpha[p] = 0; }
    removed = 0;
    for (let p = 0; p < n; p++) if (!alpha[p]) removed++;
    return { alpha, bg, tolerance: tight, removedShare: removed / n, holes: holes.length, holesRemoved: holeBg.size, specks, label };
  }

  // Lines the AI image up with the photo: ai = c_ai + s * (src - c_src) + d
  // (both measured at the same analysis width). Normalised cross-correlation
  // of luminance over the AI's subject pixels; coarse search, then a fine one.
  // Returns { s, dx, dy, score } with dx/dy as shares of the width.
  function register(src, ai, aiAlpha) {
    const run = (W, sRange, sStep, dRange, dStep, start) => {
      const hs = Math.max(8, Math.round(W * src.height / src.width));
      const ha = Math.max(8, Math.round(W * ai.height / ai.width));
      const S = lumaArray(resize(src, W, hs));
      const A = lumaArray(resize(ai, W, ha));
      const M = new Uint8ClampedArray(W * ha);
      // Mask at analysis size (nearest).
      for (let y = 0; y < ha; y++) {
        for (let x = 0; x < W; x++) {
          const mx = Math.min(ai.width - 1, Math.floor((x + 0.5) * ai.width / W));
          const my = Math.min(ai.height - 1, Math.floor((y + 0.5) * ai.height / ha));
          M[y * W + x] = aiAlpha[my * ai.width + mx] > 128 ? 1 : 0;
        }
      }
      const cxS = W / 2; const cyS = hs / 2; const cxA = W / 2; const cyA = ha / 2;
      let best = { score: -2, s: 1, dx: 0, dy: 0 };
      const stride = W >= 200 ? 2 : 1;
      for (let s = start.s - sRange; s <= start.s + sRange + 1e-9; s += sStep) {
        for (let dy = start.dy * W - dRange; dy <= start.dy * W + dRange + 1e-9; dy += dStep) {
          for (let dx = start.dx * W - dRange; dx <= start.dx * W + dRange + 1e-9; dx += dStep) {
            let n = 0; let sa = 0; let sb = 0; let saa = 0; let sbb = 0; let sab = 0;
            for (let y = 0; y < hs; y += stride) {
              const ay = Math.round(cyA + s * (y - cyS) + dy);
              if (ay < 0 || ay >= ha) continue;
              for (let x = 0; x < W; x += stride) {
                const ax = Math.round(cxA + s * (x - cxS) + dx);
                if (ax < 0 || ax >= W) continue;
                const q = ay * W + ax;
                if (!M[q]) continue;
                const a = S[y * W + x];
                const b = A[q];
                n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
              }
            }
            if (n < 40) continue;
            const cov = sab - sa * sb / n;
            const va = saa - sa * sa / n;
            const vb = sbb - sb * sb / n;
            const score = cov / Math.sqrt(Math.max(1e-6, va * vb));
            if (score > best.score) best = { score, s, dx: dx / W, dy: dy / W };
          }
        }
      }
      return best;
    };
    const coarse = run(96, 0.2, 0.025, 14, 2, { s: 1, dx: 0, dy: 0 });
    const fine = run(240, 0.03, 0.006, 4, 1, coarse);
    return { ...fine, score: Math.max(-1, Math.min(1, fine.score)) };
  }

  // Map a photo pixel to AI pixel coordinates with a registration.
  function mapper(src, ai, reg) {
    const k = ai.width / src.width; // same analysis width => scale by widths
    const cxS = src.width / 2; const cyS = src.height / 2;
    const cxA = ai.width / 2; const cyA = ai.height / 2;
    const dx = reg.dx * ai.width; const dy = reg.dy * ai.width;
    return (x, y) => [cxA + reg.s * k * (x - cxS) + dx, cyA + reg.s * k * (y - cyS) + dy];
  }

  // Erode by r (min filter, square) then feather with a box blur.
  function shapeMask(alpha, w, h, { erode = 1, feather = 1 } = {}) {
    let m = alpha;
    if (erode > 0) {
      const tmp = new Uint8ClampedArray(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let v = 255;
        for (let k = -erode; k <= erode && v; k++) v = Math.min(v, m[y * w + clamp(x + k, 0, w - 1)]);
        tmp[y * w + x] = v;
      }
      const out = new Uint8ClampedArray(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let v = 255;
        for (let k = -erode; k <= erode && v; k++) v = Math.min(v, tmp[clamp(y + k, 0, h - 1) * w + x]);
        out[y * w + x] = v;
      }
      m = out;
    }
    if (feather > 0) {
      const blurred = boxBlur(Float32Array.from(m), w, h, feather);
      const out = new Uint8ClampedArray(w * h);
      for (let p = 0; p < out.length; p++) out[p] = Math.round(blurred[p]);
      return out;
    }
    return m;
  }

  // Where the AI kept colour (chroma above thr), in photo coordinates, 0-255.
  function keepFromAi(src, ai, reg, { threshold = 28 } = {}) {
    const map = mapper(src, ai, reg);
    const w = src.width; const h = src.height;
    const keep = new Uint8ClampedArray(w * h);
    const px = new Float32Array(4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [ax, ay] = map(x, y);
        if (ax < 0 || ay < 0 || ax > ai.width - 1 || ay > ai.height - 1) continue;
        sampleInto(ai, ax, ay, px, 0);
        const c = chromaOf(px[0], px[1], px[2]);
        keep[y * w + x] = clamp(Math.round((c - threshold) * 255 / 24), 0, 255);
      }
    }
    return shapeMask(keep, w, h, { erode: 0, feather: 2 });
  }

  // Free fallback (no AI): keep strong colours outside the skin hue band
  // (5-45 degrees). Known limit: orange / red / gold kits sit in that band,
  // so they turn grey; the page says "Check colours" and offers an eyedropper
  // (keepHues: extra hue centres in degrees, +-14 each).
  function hueKeepFallback(img, { minSat = 0.45, skin = [5, 45], keepHues = [] } = {}) {
    const n = img.width * img.height;
    const d = img.data;
    const keep = new Uint8ClampedArray(n);
    for (let p = 0; p < n; p++) {
      const r = d[p * 4] / 255; const g = d[p * 4 + 1] / 255; const b = d[p * 4 + 2] / 255;
      const max = Math.max(r, g, b); const min = Math.min(r, g, b);
      const sat = max ? (max - min) / max : 0;
      if (sat < minSat || max < 0.15) continue;
      let hue = 0;
      const c = max - min;
      if (max === r) hue = 60 * (((g - b) / c) % 6);
      else if (max === g) hue = 60 * ((b - r) / c + 2);
      else hue = 60 * ((r - g) / c + 4);
      if (hue < 0) hue += 360;
      const picked = keepHues.some(k => Math.min(Math.abs(hue - k), 360 - Math.abs(hue - k)) <= 14);
      if (picked || hue < skin[0] || hue > skin[1]) keep[p] = 255;
    }
    return shapeMask(keep, img.width, img.height, { erode: 0, feather: 1 });
  }

  // Original pixels, graded: grey where keep is 0, the photo's own colour
  // (saturation x preset, brightness following the grade) where keep is 255.
  function gradeWithKeep(src, keep, alpha, preset = 'es') {
    const g = GRADES[preset] || GRADES.es;
    const graded = gradeLuma(src, preset);
    const out = makeImage(src.width, src.height);
    const d = src.data;
    const o = out.data;
    for (let p = 0; p < graded.length; p++) {
      const i = p * 4;
      const Lg = graded[p];
      const k = keep ? keep[p] / 255 : 0;
      let r = Lg; let gg = Lg; let b = Lg;
      if (k > 0) {
        const L = lumOf(d[i], d[i + 1], d[i + 2]);
        const shift = (Lg - L) * 0.7;
        const cr = clamp(L + (d[i] - L) * g.sat + shift, 0, 255);
        const cg = clamp(L + (d[i + 1] - L) * g.sat + shift, 0, 255);
        const cb = clamp(L + (d[i + 2] - L) * g.sat + shift, 0, 255);
        r = Lg + (cr - Lg) * k; gg = Lg + (cg - Lg) * k; b = Lg + (cb - Lg) * k;
      }
      o[i] = r; o[i + 1] = gg; o[i + 2] = b;
      o[i + 3] = alpha ? Math.min(d[i + 3], alpha[p]) : d[i + 3];
    }
    return out;
  }

  function applyMask(img, alpha) {
    const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
    for (let p = 0; p < alpha.length; p++) out.data[p * 4 + 3] = Math.min(out.data[p * 4 + 3], alpha[p]);
    return out;
  }

  // Score of a registration: below this the line-up is not trusted.
  const ALIGN_MIN = 0.6;
  function alignScore(src, ai) {
    const sil = aiSilhouette(ai);
    return register(src, ai, sil.alpha).score;
  }

  // One person, ready to place. mode: 'original' (default) | 'ai'.
  // mask (optional, photo coords): a cut-out from the remove-bg model.
  // Returns { img, mode, aligned, score, keepShare, fallback, notes }.
  function renderSubject({ src, ai = null, mask = null, mode = 'original', preset = 'es', keepHues = [], prepared = null } = {}) {
    const notes = [];
    const prep = prepared || prepareSubject({ src, ai, mask });
    if (ai && mode === 'ai' && prep.aiAlpha) {
      // AI retouch: the AI's own pixels and cut-out (disclosed in the UI).
      const img = applyMask(ai, shapeMask(prep.aiAlpha, ai.width, ai.height, { erode: 0, feather: 1 }));
      return { img, mode: 'ai', aligned: prep.aligned, score: prep.score, keepShare: prep.keepShare, fallback: false, notes };
    }
    let keep = prep.keep;
    let fallback = false;
    if (!keep) {
      keep = hueKeepFallback(src, { keepHues });
      fallback = true;
      notes.push(ai ? 'The AI guide did not line up with this photo, so colours were picked by rule. Check colours.' : 'Colours were picked by rule (no AI). Check colours.');
    } else if (keepHues.length) {
      const extra = hueKeepFallback(src, { keepHues, minSat: 0.3, skin: [0, 0] });
      for (let p = 0; p < keep.length; p++) if (extra[p] > keep[p] && prep.alpha[p]) keep[p] = extra[p];
    }
    const alpha = prep.alpha;
    const img = gradeWithKeep(src, keep, alpha, preset);
    return { img, mode: 'original', aligned: prep.aligned, score: prep.score, keepShare: prep.keepShare, fallback, notes };
  }

  // The expensive part of a subject (line-up, cut-out, keep mask), done once
  // and reused for every grade and variant.
  function prepareSubject({ src, ai = null, mask = null }) {
    const w = src.width; const h = src.height;
    const out = { aligned: false, score: null, keep: null, alpha: null, aiAlpha: null, keepShare: 0, reg: null, cutout: mask ? 'model' : 'none' };
    if (ai) {
      const srcL = lumaArray(src);
      let reg = null;
      const holeCheck = (id, label) => {
        if (!reg) return true;
        // An enclosed grey hole is background when the photo there is not
        // the same flat light tone (crowd, field): mean |diff| in luminance.
        const back = mapper(ai, src, { s: 1 / reg.s, dx: -reg.dx / reg.s, dy: -reg.dy / reg.s });
        let sum = 0; let n = 0;
        for (let p = 0; p < label.length; p += 3) {
          if (label[p] !== id) continue;
          const [sx, sy] = back(p % ai.width, Math.floor(p / ai.width));
          if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
          sum += Math.abs(srcL[Math.floor(sy) * w + Math.floor(sx)] - lumOf(ai.data[p * 4], ai.data[p * 4 + 1], ai.data[p * 4 + 2]));
          n++;
        }
        return !n || sum / n > 24;
      };
      const first = aiSilhouette(ai);
      reg = register(src, ai, first.alpha);
      const sil = first.holes ? aiSilhouette(ai, { holeCheck }) : first;
      out.aiAlpha = sil.alpha;
      out.reg = reg;
      out.score = Math.round(reg.score * 1000) / 1000;
      const sane = sil.removedShare > 0.05 && sil.removedShare < 0.97;
      out.aligned = sane && reg.score >= ALIGN_MIN;
      if (out.aligned) {
        const keep = keepFromAi(src, ai, reg);
        // Silhouette in photo coordinates (used when no model cut-out).
        const map = mapper(src, ai, reg);
        const warped = new Uint8ClampedArray(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const [ax, ay] = map(x, y);
          if (ax < 0 || ay < 0 || ax > ai.width - 1 || ay > ai.height - 1) continue;
          warped[y * w + x] = Math.round(sampleMask(sil.alpha, ai.width, ai.height, ax, ay));
        }
        out.alpha = mask || shapeMask(warped, w, h, { erode: 2, feather: 2 });
        if (!mask) out.cutout = 'ai';
        let kept = 0; let inside = 0;
        for (let p = 0; p < keep.length; p++) {
          if (out.alpha[p] < 128) { keep[p] = 0; continue; }
          inside++;
          if (keep[p] > 128) kept++;
        }
        out.keepShare = inside ? kept / inside : 0;
        out.keep = keep;
      }
    }
    if (!out.alpha) out.alpha = mask || null;
    if (!out.alpha) out.cutout = 'none';
    return out;
  }

  // ─── Layout ─────────────────────────────────────────────────────────────
  function maskBox(img, threshold = 128) {
    const { width: w, height: h, data: d } = img;
    let minX = w; let minY = h; let maxX = -1; let maxY = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] <= threshold) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  // Head estimate from the cut-out: top row, a head width found by a short
  // fixed-point loop (head height ~1.3 x width; widths measured in the upper
  // part of that head), and the head's centre line.
  function headInfo(img) {
    const box = maskBox(img);
    if (!box) return null;
    const { width: w, data: d } = img;
    const rowStats = y => {
      let n = 0; let sx = 0; let first = -1; let last = -1;
      for (let x = box.x; x < box.x + box.w; x++) {
        if (d[(y * w + x) * 4 + 3] > 128) { n++; sx += x; if (first < 0) first = x; last = x; }
      }
      return { n, cx: n ? sx / n : 0, span: first < 0 ? 0 : last - first + 1 };
    };
    const minRow = Math.max(3, Math.round(box.w * 0.01));
    let top = box.y;
    while (top < box.y + box.h - 1 && rowStats(top).n < minRow) top++;
    const widthsIn = (a, b) => {
      const values = [];
      for (let y = Math.round(a); y <= Math.round(b) && y < box.y + box.h; y++) values.push(rowStats(y).n);
      values.sort((p, q) => p - q);
      return values[Math.floor(values.length / 2)] || 0;
    };
    let hw = widthsIn(top, top + box.h * 0.08) || box.w * 0.3;
    for (let i = 0; i < 4; i++) {
      const hh = 1.3 * hw;
      const next = widthsIn(top + hh * 0.3, top + hh * 0.65);
      if (!next) break;
      hw = clamp(next, box.w * 0.08, box.w);
    }
    const hh = 1.3 * hw;
    let sx = 0; let n = 0;
    for (let y = Math.round(top + hh * 0.2); y < top + hh * 0.8 && y < box.y + box.h; y++) { const r = rowStats(y); if (r.n) { sx += r.cx; n++; } }
    return { box, top, width: hw, height: hh, cx: n ? sx / n : box.x + box.w / 2 };
  }

  // Head targets per canvas kind: width as a share of canvas height (D, N) or
  // width (M); top as a share of height. Measured on the Braden pair.
  const LAYOUTS = {
    d: { one: { head: 0.32, top: 0.11 }, lead: { head: 0.25, top: 0.12 }, side: { head: 0.225, top: 0.145 }, minTop: 0.08, ref: 'h' },
    n: { one: { head: 0.30, top: 0.12 }, lead: { head: 0.25, top: 0.12 }, side: { head: 0.225, top: 0.14 }, minTop: 0.05, ref: 'h' },
    m: { one: { head: 0.34, top: 0.17 }, lead: { head: 0.27, top: 0.17 }, side: { head: 0.25, top: 0.075 }, minTop: 0.05, ref: 'w' },
  };
  // Past ~2.4x a photo is too soft to use; past 1.6x the page warns.
  const MAX_SCALE = 2.4;
  function slotsFor(n, kind, layout) {
    if (kind === 'm') {
      const sides = [0.17, 0.83, 0.03, 0.97];
      return Array.from({ length: n }, (_, i) => (i === 0 ? (layout === 'left' ? 0.42 : 0.5) : sides[i - 1]));
    }
    if (layout === 'left') {
      if (n === 1) return [0.36];
      const rest = Array.from({ length: n - 1 }, (_, i) => 0.6 + (0.3 * (i + 0.5)) / (n - 1));
      return [0.3, ...rest];
    }
    const even = {
      1: [0.5], 2: [0.37, 0.63], 3: [0.22, 0.5, 0.78], 4: [0.14, 0.38, 0.62, 0.86],
    }[n];
    // Lead goes to the most central slot; the rest fill outward, left first.
    const order = even.map((x, i) => ({ x, i })).sort((a, b) => Math.abs(a.x - 0.5) - Math.abs(b.x - 0.5) || a.x - b.x);
    return order.map(item => item.x);
  }

  // subjects: [{ img, head? , lead? }] -> boxes [{ index, x, y, w, h, scale, upscale, front }]
  // in draw order (back to front). target: TARGETS entry. variant: VARIANTS entry.
  function layout(subjects, target, variant = VARIANTS[0]) {
    const kind = target.kind || 'd';
    const spec = LAYOUTS[kind];
    const W = target.width; const H = target.height;
    const n = Math.min(4, subjects.length);
    const leadIndex = Math.max(0, subjects.findIndex(s => s.lead));
    const ordered = [leadIndex, ...subjects.map((_, i) => i).filter(i => i !== leadIndex)].slice(0, n);
    const xs = slotsFor(n, kind, variant.layout);
    const boxes = [];
    // One shrink for everyone when any photo would pass MAX_SCALE, so the
    // lead stays the largest and the sizes stay in proportion.
    const heads = ordered.map(index => subjects[index].head || headInfo(subjects[index].img));
    const want = ordered.map((index, rank) => {
      if (!heads[rank]) return 0;
      const role = n === 1 ? spec.one : rank === 0 ? spec.lead : spec.side;
      const zoom = rank === 0 ? variant.zoom || 1 : 1;
      return (role.head * (spec.ref === 'w' ? W : H) * zoom) / Math.max(1, heads[rank].width);
    });
    const shrink = Math.min(1, ...want.filter(Boolean).map(v => MAX_SCALE / v));
    let leadHead = null; // { top, width } of the lead once placed (rank 0 first)
    ordered.forEach((index, rank) => {
      const s = subjects[index];
      const head = heads[rank];
      if (!head) return;
      const role = n === 1 ? spec.one : rank === 0 ? spec.lead : spec.side;
      const zoom = rank === 0 ? variant.zoom || 1 : 1;
      let scale = want[rank] * shrink;
      const topShare = role.top + (zoom > 1 ? 0.02 : 0);
      const cx = xs[rank] * W;
      // Bodies must run past the fade (D/M) or the bottom edge (N).
      const needBottom = (kind === 'n' ? 1.0 : kind === 'm' ? 0.74 : 0.9) * H;
      const below = head.box.y + head.box.h - head.top; // head top -> photo bottom, photo px
      if (below > 0 && topShare * H + below * scale < needBottom) {
        // A tight photo: first enlarge it (head line kept) so the body reaches
        // the fade. Within MAX_SCALE, at most 1.35x the planned size, and a
        // side person's head never grows past the lead's.
        let grow = (needBottom - topShare * H) / (below * scale);
        grow = Math.min(grow, 1.35, MAX_SCALE / scale);
        if (rank > 0 && leadHead) grow = Math.min(grow, Math.max(1, (leadHead.width * 0.98) / (head.width * scale)));
        if (grow > 1) scale *= grow;
      }
      const x = cx - head.cx * scale;
      let y = topShare * H - head.top * scale;
      const bottom = y + (head.box.y + head.box.h) * scale;
      let short = false;
      if (bottom < needBottom) {
        // Still short: move it down a little, but a side head never drops
        // below the lead's head line (the ES heroes keep side heads level or
        // higher), then flag it.
        let lift = Math.min(needBottom - bottom, (kind === 'n' ? 0.25 : 0.12) * H);
        if (rank > 0 && leadHead) lift = Math.max(0, Math.min(lift, leadHead.top - (y + head.top * scale)));
        y += lift;
        short = bottom + lift < needBottom - 1;
      }
      // Heads never above minTop (the desktop cover crop trims ~2.3% each side).
      const headTop = y + head.top * scale;
      if (headTop < spec.minTop * H) y += spec.minTop * H - headTop;
      if (rank === 0) leadHead = { top: y + head.top * scale, width: head.width * scale };
      boxes.push({
        index, rank, lead: rank === 0, x, y, w: s.img.width * scale, h: s.img.height * scale, scale,
        headTop: y + head.top * scale, headCx: x + head.cx * scale, headW: head.width * scale,
        upscale: scale > 1.6, short,
      });
    });
    // Back to front: the farthest from the lead first, the lead last.
    return boxes.sort((a, b) => b.rank - a.rank);
  }

  // ─── Compose ────────────────────────────────────────────────────────────
  // Draws one RGBA image scaled into dst (bilinear, source-over).
  function drawScaled(dst, img, box) {
    const feather = box.short ? img.height * 0.08 : 0;
    const x0 = Math.max(0, Math.floor(box.x)); const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(dst.width, Math.ceil(box.x + box.w)); const y1 = Math.min(dst.height, Math.ceil(box.y + box.h));
    const inv = 1 / box.scale;
    const px = new Float32Array(4);
    const d = dst.data;
    for (let y = y0; y < y1; y++) {
      const fy = (y + 0.5 - box.y) * inv - 0.5;
      if (fy < -0.5 || fy > img.height - 0.5) continue;
      for (let x = x0; x < x1; x++) {
        const fx = (x + 0.5 - box.x) * inv - 0.5;
        if (fx < -0.5 || fx > img.width - 0.5) continue;
        sampleInto(img, fx, fy, px, 0);
        let a = px[3] / 255;
        // A photo that ends above the bottom fades out over its last rows
        // instead of a hard cut.
        if (feather && fy > img.height - feather) a *= Math.max(0, (img.height - fy) / feather);
        if (a <= 0) continue;
        const i = (y * dst.width + x) * 4;
        d[i] = d[i] + (px[0] - d[i]) * a;
        d[i + 1] = d[i + 1] + (px[1] - d[i + 1]) * a;
        d[i + 2] = d[i + 2] + (px[2] - d[i + 2]) * a;
      }
    }
  }

  // The finished FI: paper + grain, people (laid out), a faint grain over
  // everything, then the black fade. No text or logo is ever baked in.
  // subjects: [{ img (rendered cut-out), head?, lead? }]
  function composeFI(subjects, target, variant = VARIANTS[0], { seed = 0x2545F491 } = {}) {
    const kind = target.kind || 'd';
    const W = target.width; const H = target.height;
    const cell = Math.max(1, Math.round(Math.max(W, H) / 1400));
    const paper = grain(W, H, { seed, tone: PAPER[kind], amount: 17, cell });
    const out = makeImage(W, H);
    for (let p = 0; p < paper.length; p++) { const i = p * 4; out.data[i] = out.data[i + 1] = out.data[i + 2] = paper[p]; out.data[i + 3] = 255; }
    const boxes = layout(subjects, target, variant);
    for (const box of boxes) drawScaled(out, subjects[box.index].img, box);
    // Faint grain over the people so they sit in the paper.
    const random = rng(seed ^ 0x51ED270B);
    const rows = fade(target);
    const d = out.data;
    for (let y = 0; y < H; y++) {
      const keep = 1 - rows[y];
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const g = (random() - 0.5) * 6;
        d[i] = (d[i] + g) * keep; d[i + 1] = (d[i + 1] + g) * keep; d[i + 2] = (d[i + 2] + g) * keep;
      }
    }
    const warnings = [];
    if (boxes.some(b => b.upscale)) warnings.push('upscale');
    if (boxes.some(b => b.short)) warnings.push('short');
    return { image: out, boxes, warnings };
  }

  // "<Names> <expression> D.jpg", the WordPress naming the team uses.
  function fileName(subjects, suffix) {
    const parts = subjects.slice(0, 4).map(s => [s.name, s.expression].filter(Boolean).join(' ')).filter(Boolean);
    const base = (parts.join(' ') || 'Hero FI').replace(/[^\p{L}\p{N} '-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return `${base} ${suffix}.jpg`;
  }

  // What a run will cost, shown before the click (list price per restyle).
  function estimateUsd(count, perSubject = 0.042) {
    return Math.round(Math.max(0, count) * perSubject * 100) / 100;
  }

  return Object.freeze({
    TARGETS, PAPER, FADES, GRADES, VARIANTS, LAYOUTS, ALIGN_MIN,
    makeImage, rng, resize, lumaArray, boxBlur, grain, fadeAt, fade, curve, gradeLuma,
    aiSilhouette, register, mapper, shapeMask, keepFromAi, hueKeepFallback, gradeWithKeep, applyMask,
    alignScore, prepareSubject, renderSubject, maskBox, headInfo, slotsFor, layout, drawScaled, composeFI,
    fileName, estimateUsd,
  });
});
