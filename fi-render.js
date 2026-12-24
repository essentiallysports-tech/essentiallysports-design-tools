// FrameUp Hero FI: the pixel pipeline for the ES homepage "black and white"
// feature image (fi-studio.html). Pure functions on plain RGBA buffers
// ({ width, height, data: Uint8ClampedArray }), so the same code runs in the
// browser and in Node tests (scripts/test-fi-render.mjs). No network, no DOM.
//
// The look (Figma "ES Design Team Files", Section 3, 2770:7811: 83 D frames
// at 1536x745 and 83 M at 430x745, measured 2026-12-08):
//   - each person cut out with hard edges (no shadow, glow or outline),
//     faces/skin/hair in punchy B&W, team colours on the kit kept;
//   - paper with mono grain baked into the paper only (people stay clean):
//     D cool lavender on the left to warm grey on the right, M lavender;
//   - a fade at the bottom: D linear in luminance from ~45% to black at 88%
//     on the left, tilted so the right edge runs 15% of the height later
//     (the bottom-right corner never quite reaches black); M black by ~74%;
//   - optional "Team colours": one person tints the paper (overlay) and the
//     D fade ends in the team colour; 2+ people get a colour wash from each
//     edge in that side's team colour (M always fades to black);
//   - 1-4 people, big, bleeding off the sides: D pairs overlap, a trio has
//     the lead centre and highest, a four has the lead lower and in front;
//     M has its own recomposition (pair, V, 2x2).
//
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
  // Paper luminance per canvas kind (the grain's mean).
  const PAPER = { d: 236, m: 236, n: 245 };
  // Paper colours (Figma): D "xxa" cool paper, lavender on the left to warm
  // grey on the right (3 of 4 plain D frames); M "BG 2" lavender at the top;
  // the newsletter keeps its own light grey. Team tints sit on NEUTRAL (the
  // neutral 236 "xxa 2" paper is what Figma tints).
  const PAPERS = {
    d: [[0, [234, 235, 253]], [0.5, [237, 236, 239]], [1, [237, 236, 230]]],
    m: [[0, [231, 236, 253]], [0.55, [233, 236, 247]], [1, [237, 236, 232]]],
    n: [[0, [245, 245, 245]], [1, [245, 245, 245]]],
    neutral: [[0, [236, 236, 236]], [1, [236, 236, 236]]],
  };
  // Fade stops [height share, opacity], measured on the Figma frames' paper
  // (Belichick / NASCAR D left edge; NASCAR M). D is linear in luminance
  // from 45% to black at 88% on the LEFT edge; FADE_TILT moves the ramp down
  // by 15% of the height at the right edge (right: 224 at 65%, 105 at 85%,
  // ~12 at the bottom corner). M: no tilt, black from ~74%.
  const FADES = {
    d: [[0, 0], [0.45, 0], [0.5, 0.03], [0.55, 0.136], [0.6, 0.237], [0.65, 0.394], [0.7, 0.542], [0.75, 0.674], [0.8, 0.826], [0.85, 0.962], [0.88, 1], [1, 1]],
    m: [[0, 0], [0.58, 0], [0.6, 0.08], [0.62, 0.19], [0.64, 0.35], [0.66, 0.56], [0.68, 0.7], [0.7, 0.83], [0.72, 0.925], [0.745, 1], [1, 1]],
    n: null,
  };
  const FADE_TILT = { d: 0.15, m: 0, n: 0 };
  // Grade presets: sigmoid contrast and clarity (local contrast). Figma's
  // kit colour is a little stronger than ours was (torso mean S 0.80 vs
  // 0.71-0.76), and its blacks sit at ~14, not 3 (BLACK_POINT).
  // Clarity is ~40% lower than the first cut (faces read crunchy and
  // posterised next to Figma's smooth skin), and the curve has a soft toe
  // (TOE) instead of a hard black clamp, so shadows keep detail.
  const GRADES = {
    soft: { contrast: 4.5, clarity: 0.11, sat: 1.1 },
    es: { contrast: 5.5, clarity: 0.19, sat: 1.2 },
    punchy: { contrast: 7, clarity: 0.27, sat: 1.28 },
  };
  const BLACK_POINT = 12;
  // Shadow toe: below TOE.at the curve is blended back toward a gentle
  // linear ramp (TOE.mix at black), so eye-black and beards keep tone.
  const TOE = { at: 0.3, mix: 0.45 };
  // Paper grain strength per kind (grain() amount), tuned so the high-pass
  // sd at the Figma frame size matches (D ~5.5 at 1536, M ~5.5 at 430).
  const GRAIN_AMOUNT = { d: 23, m: 16, n: 20 };
  // Layout cards. "Team colours" is the lead-centre layout with the team
  // look (tint / washes / coloured D fade); the page shows it only when a
  // kit colour was found.
  const VARIANTS = Object.freeze([
    { id: 'centre', label: 'Lead centre', layout: 'centre', zoom: 1, look: 'plain' },
    { id: 'left', label: 'Lead left', layout: 'left', zoom: 1, look: 'plain' },
    { id: 'team', label: 'Team colours', layout: 'centre', zoom: 1, look: 'team' },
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
  // corr: false = each cell is its own speck (no neighbour mixing, no fine
  // jitter), the even mono grain of the Figma M paper; the D paper keeps
  // its slightly clumped speck.
  function grain(width, height, { seed = 0x2545F491, tone = 236, amount = 17, cell = 1, corr = true } = {}) {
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
        let g = noise[p];
        if (corr) {
          g = noise[p] * 0.6 + ((gx ? noise[p - 1] : noise[p]) + (gy ? noise[p - gw] : noise[p])) * 0.2;
          if (fine) g = g * 0.8 + (fine() - 0.5) * 0.35;
        }
        out[y * width + x] = Math.round(tone + g * amount);
      }
    }
    return out;
  }

  // xShare (0 left .. 1 right) applies the D tilt: the ramp runs later on
  // the right.
  function fadeAt(share, kind, xShare = 0) {
    const stops = FADES[kind];
    if (!stops) return 0;
    share -= (FADE_TILT[kind] || 0) * xShare;
    for (let i = 1; i < stops.length; i++) {
      if (share <= stops[i][0]) {
        const [s0, a0] = stops[i - 1];
        const [s1, a1] = stops[i];
        return a0 + (a1 - a0) * ((share - s0) / Math.max(1e-6, s1 - s0));
      }
    }
    return stops[stops.length - 1][1];
  }
  // One fade opacity per row at the left edge (x = 0).
  function fade(target) {
    const kind = target.kind || 'd';
    const out = new Float32Array(target.height);
    for (let y = 0; y < target.height; y++) out[y] = fadeAt((y + 0.5) / target.height, kind);
    return out;
  }

  // Colour along a stop list [[share, [r,g,b]], ...].
  function rampColour(stops, share) {
    if (share <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (share <= stops[i][0]) {
        const [s0, c0] = stops[i - 1];
        const [s1, c1] = stops[i];
        const t = (share - s0) / Math.max(1e-6, s1 - s0);
        return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
      }
    }
    return stops[stops.length - 1][1];
  }
  // Paper colour at (xShare, yShare): D runs left to right, M top to bottom.
  function paperAt(kind, xShare, yShare, paper = kind) {
    const stops = PAPERS[paper] || PAPERS[kind] || PAPERS.neutral;
    return rampColour(stops, kind === 'm' ? yShare : xShare);
  }
  // Figma "overlay" blend of colour c over base b (0-255), at opacity a.
  function overlay(b, c, a) {
    const bb = b / 255; const cc = c / 255;
    const o = bb < 0.5 ? 2 * bb * cc : 1 - 2 * (1 - bb) * (1 - cc);
    return b + (o * 255 - b) * a;
  }

  // ─── Grade ──────────────────────────────────────────────────────────────
  function curve(preset) {
    const a = (GRADES[preset] || GRADES.es).contrast;
    const sig = t => 1 / (1 + Math.exp(-a * (t - 0.5)));
    const lo = sig(0);
    const hi = sig(1);
    const table = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let v = (sig(t) - lo) / (hi - lo);
      if (t < TOE.at) {
        const w = TOE.mix * (1 - t / TOE.at);
        v = v * (1 - w) + t * 0.85 * w;
      }
      table[i] = Math.round(BLACK_POINT + (255 - BLACK_POINT) * v);
    }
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
      // A "hole" that runs along the outside background (only the thin
      // anti-aliased outline between them) is a flat, light patch of kit at
      // the edge (a white shirt's shoulder), not a gap the person encloses:
      // removing it bit notches out of the shoulder.
      const outer = new Float32Array(n);
      for (let p = 0; p < n; p++) if (label[p] === 1) outer[p] = 1;
      const nearOuter = boxBlur(outer, w, h, Math.max(3, Math.round(Math.max(w, h) * 0.007)));
      const touching = new Map();
      const sizeOf = new Map();
      for (let p = 0; p < n; p++) {
        const l = label[p];
        if (l < 2) continue;
        sizeOf.set(l, (sizeOf.get(l) || 0) + 1);
        if (nearOuter[p] > 0) touching.set(l, (touching.get(l) || 0) + 1);
      }
      for (const hid of holes) {
        if ((touching.get(hid) || 0) > 0.05 * (sizeOf.get(hid) || 1)) continue;
        if (holeCheck(hid, label)) holeBg.add(hid);
      }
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

  // Does the AI image carry its own cut-out (at least 3% clear pixels)?
  function hasTransparency(img) {
    const d = img.data;
    const n = img.width * img.height;
    const step = Math.max(1, Math.floor(n / 40000));
    let clear = 0; let seen = 0;
    for (let p = 0; p < n; p += step) { seen++; if (d[p * 4 + 3] < 32) clear++; }
    return seen > 0 && clear / seen >= 0.03;
  }

  // Silhouette of a see-through AI image: its alpha, made hard (>= 128),
  // with detached specks (< 3% of the largest piece) dropped. Same shape as
  // aiSilhouette's result.
  function alphaSilhouette(ai) {
    const n = ai.width * ai.height;
    const alpha = new Uint8ClampedArray(n);
    for (let p = 0; p < n; p++) alpha[p] = ai.data[p * 4 + 3] >= 128 ? 255 : 0;
    dropSpecks(alpha, ai.width, ai.height, 0.03);
    let removed = 0;
    for (let p = 0; p < n; p++) if (!alpha[p]) removed++;
    return { alpha, bg: null, tolerance: 0, removedShare: removed / n, holes: 0, holesRemoved: 0, specks: 0, label: null };
  }

  // Lines the AI image up with the photo: ai = c_ai + s * (src - c_src) + d
  // (both measured at the same analysis width). Normalised cross-correlation
  // of luminance over the AI's subject pixels; coarse search, then a fine one.
  // Returns { s, dx, dy, score } with dx/dy as shares of the width.
  // wide: true (newsletter cut-out) searches again over a much wider range
  // (s 0.55-2, shift +-35% of the width) when the usual search finds no
  // line-up, for a guide the model zoomed or shifted (a GPT image asked for
  // a size whose shape differs from the photo crops and zooms it). Hero FI
  // leaves it off, so its output does not change. The result then carries
  // wide: true. minScore (default ALIGN_MIN) is the score below which the
  // wider search runs: the newsletter passes its own 0.75, so a guide that
  // the usual search lines up at 0.6-0.75 still gets the wider search.
  function register(src, ai, aiAlpha, { wide = false, minScore = ALIGN_MIN } = {}) {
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
    if (wide && fine.score < minScore) {
      const far = run(64, 0.725, 0.05, 22, 2, { s: 1.275, dx: 0, dy: 0 });
      const mid = run(128, 0.06, 0.012, 6, 1, far);
      const best = run(240, 0.015, 0.004, 3, 1, mid);
      if (best.score > fine.score) return { ...best, score: Math.max(-1, Math.min(1, best.score)), wide: true };
    }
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
  // Threshold 22 (was 28): Figma keeps more of the kit (sleeves, trim).
  function keepFromAi(src, ai, reg, { threshold = 22 } = {}) {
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
        keep[y * w + x] = clamp(Math.round((c - threshold) * 255 / 20), 0, 255);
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
        // Dark kit and suits are not boosted (Jerry's navy suit went royal
        // blue at 1.2; Figma keeps it a muted navy): 0.7 at lum <= 50,
        // 1 at 100, the preset's boost from 140 up.
        const sat = L < 100 ? 0.7 + 0.3 * clamp((L - 50) / 50, 0, 1) : 1 + (g.sat - 1) * clamp((L - 100) / 40, 0, 1);
        const cr = clamp(L + (d[i] - L) * sat + shift, 0, 255);
        const cg = clamp(L + (d[i + 1] - L) * sat + shift, 0, 255);
        const cb = clamp(L + (d[i + 2] - L) * sat + shift, 0, 255);
        r = Lg + (cr - Lg) * k; gg = Lg + (cg - Lg) * k; b = Lg + (cb - Lg) * k;
      }
      o[i] = r; o[i + 1] = gg; o[i + 2] = b;
      o[i + 3] = alpha ? Math.min(d[i + 3], alpha[p]) : d[i + 3];
    }
    return out;
  }

  // Edge decontamination: where the cut-out is partly transparent (and a
  // ring just outside it, which bilinear upscaling samples), the colour is
  // replaced by the mean of nearby fully-inside pixels, so the photo's light
  // background never shows as a pale rim (Figma's cut-outs are hard, with no
  // glow). Works in place on a graded RGBA image.
  function defringe(img, { radius = 0 } = {}) {
    const w = img.width; const h = img.height; const n = w * h;
    const d = img.data;
    const r = radius || Math.max(3, Math.round(Math.max(w, h) * 0.006));
    const inner = new Float32Array(n);
    const pr = new Float32Array(n); const pg = new Float32Array(n); const pb = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      if (d[p * 4 + 3] < 250) continue;
      inner[p] = 1; pr[p] = d[p * 4]; pg[p] = d[p * 4 + 1]; pb[p] = d[p * 4 + 2];
    }
    const wI = boxBlur(inner, w, h, r);
    const sr = boxBlur(pr, w, h, r); const sg = boxBlur(pg, w, h, r); const sb = boxBlur(pb, w, h, r);
    for (let p = 0; p < n; p++) {
      if (inner[p] || wI[p] < 1e-3) continue;
      const i = p * 4;
      d[i] = sr[p] / wI[p]; d[i + 1] = sg[p] / wI[p]; d[i + 2] = sb[p] / wI[p];
    }
    return img;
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
    const img = defringe(gradeWithKeep(src, keep, alpha, preset));
    if (prep.residueShare > 0.002) notes.push('Part of this photo inside the cut-out did not match the person (someone in front, or the crowd), so it was cut away. Check the edges, or pick a cleaner photo.');
    return { img, mode: 'original', aligned: prep.aligned, score: prep.score, keepShare: prep.keepShare, fallback, notes };
  }

  // The expensive part of a subject (line-up, cut-out, keep mask), done once
  // and reused for every grade and variant.
  // thin: true (newsletter cut-out) keeps thin parts of the AI silhouette
  // (facemask bars, laces) that the 3 px erode would break into specks;
  // Hero FI leaves it off, so its output does not change.
  // Newsletter cut-out only (Hero FI leaves these off, so its output does
  // not change):
  //   wide: register() searches a wider range when the usual line-up fails.
  //   minScore: the line-up score to trust. The newsletter asks 0.75: in the
  //     2026-12-24 probe good GPT guides scored 0.77-0.96, and a guide whose
  //     pose the model had redrawn scored 0.72 and cut an arm in half.
  //   mono: on a black-and-white or sepia photo the AI's kit colours are
  //     invented, so nothing keeps colour and the residue cut (AI colour over
  //     a grey photo patch) is skipped; it would punch holes in the players.
  function prepareSubject({ src, ai = null, mask = null, thin = false, wide = false, minScore = ALIGN_MIN, mono = false }) {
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
      // A see-through AI image (GPT image, background: 'transparent') is its
      // own silhouette; a flat grey one (Gemini) is flood-filled.
      const seeThrough = hasTransparency(ai);
      const first = seeThrough ? alphaSilhouette(ai) : aiSilhouette(ai);
      reg = register(src, ai, first.alpha, { wide, minScore });
      const sil = !seeThrough && first.holes ? aiSilhouette(ai, { holeCheck }) : first;
      out.guide = seeThrough ? 'alpha' : 'grey';
      out.aiAlpha = sil.alpha;
      out.reg = reg;
      out.score = Math.round(reg.score * 1000) / 1000;
      const sane = sil.removedShare > 0.05 && sil.removedShare < 0.97;
      out.aligned = sane && reg.score >= minScore;
      if (reg.wide) out.wide = true;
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
        // Hard edges like Figma's Photoroom cut-outs: a slightly deeper erode
        // (the photo's background sits in the AI edge band) and a 1 px
        // feather (renderSubject also pulls edge colour from inside).
        out.alpha = mask || shapeMask(warped, w, h, { erode: 3, feather: 1 });
        if (thin && !mask) {
          // Thin parts: in the silhouette but gone after an opening of 3 px
          // (erode 3, grow 4). They get a 1 px erode instead.
          const hard = new Float32Array(w * h);
          for (let p = 0; p < hard.length; p++) hard[p] = warped[p] >= 128 ? 1 : 0;
          const opened = grow(shrink(hard, w, h, 3), w, h, 4);
          const light = shapeMask(warped, w, h, { erode: 1, feather: 1 });
          for (let p = 0; p < hard.length; p++) if (!opened[p] && light[p] > out.alpha[p]) out.alpha[p] = light[p];
        }
        if (!mask) out.cutout = 'ai';
        // Residue: where the AI drew kit colour but the photo has a grey,
        // textured patch (someone in front of the person, a crowd), the AI
        // invented that part of the person. It comes out of the cut-out.
        if (mono && !mask && monoPhoto(src, ai, out.alpha, sil.alpha)) {
          out.mono = true;
          keep.fill(0);
        }
        const residue = out.mono ? { share: 0, mask: null } : residueMask(src, keep, out.alpha);
        out.residueShare = residue.share;
        if (residue.share > 0) {
          // Closed and widened a little (bits of the patch the test missed
          // would float as islands), then detached pieces are dropped.
          if (mask) out.alpha = Uint8ClampedArray.from(out.alpha);
          const grow = boxBlur(Float32Array.from(residue.mask), w, h, Math.max(3, Math.round(Math.max(w, h) * 0.02)));
          for (let p = 0; p < grow.length; p++) if (grow[p] > 0.12) out.alpha[p] = 0;
          dropSpecks(out.alpha, w, h, 0.03);
        }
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

  // Is the photo black-and-white (or sepia) where the AI drew colour? Mean
  // chroma inside the cut-out: photo under 20 and the AI's at least 1.6x it
  // (2026-12-24: a sepia 49ers photo 14.9 vs AI 33.3; colour photos 27-110,
  // always above their AI guide).
  function monoPhoto(src, ai, alpha, aiAlpha) {
    const chroma = (img, mask) => {
      const d = img.data; let sum = 0; let n = 0;
      const step = Math.max(1, Math.floor(mask.length / 60000));
      for (let p = 0; p < mask.length; p += step) {
        if (mask[p] < 128) continue;
        sum += chromaOf(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]); n++;
      }
      return n ? sum / n : 0;
    };
    const photo = chroma(src, alpha);
    const guide = chroma(ai, aiAlpha);
    return photo < 20 && guide >= photo * 1.6;
  }

  // Zero every alpha piece (alpha >= 128, 4-connected) smaller than `share`
  // of the largest piece. In place.
  function dropSpecks(alpha, w, h, share) {
    const n = w * h;
    const piece = new Int32Array(n);
    const queue = new Uint32Array(n);
    const sizes = [0];
    for (let p = 0; p < n; p++) {
      if (alpha[p] < 128 || piece[p]) continue;
      const pid = sizes.length;
      let head = 0; let tail = 0;
      piece[p] = pid; queue[tail++] = p;
      while (head < tail) {
        const q = queue[head++];
        const x = q % w;
        const visit = r => { if (alpha[r] >= 128 && !piece[r]) { piece[r] = pid; queue[tail++] = r; } };
        if (x > 0) visit(q - 1);
        if (x < w - 1) visit(q + 1);
        if (q >= w) visit(q - w);
        if (q < n - w) visit(q + w);
      }
      sizes.push(tail);
    }
    const largest = Math.max(0, ...sizes);
    for (let p = 0; p < n; p++) if (piece[p] && sizes[piece[p]] < largest * share) alpha[p] = 0;
    return alpha;
  }

  // Kit-coloured in the AI guide but grey and textured in the photo, in
  // pieces of at least 0.4% of the person: { mask (photo coords, 1 =
  // residue), share (of the person) }.
  function residueMask(src, keep, alpha) {
    const w = src.width; const h = src.height; const n = w * h;
    const d = src.data;
    const L = lumaArray(src);
    const r = Math.max(2, Math.round(Math.max(w, h) * 0.006));
    const mean = boxBlur(L, w, h, r);
    const sq = new Float32Array(n);
    for (let p = 0; p < n; p++) sq[p] = (L[p] - mean[p]) * (L[p] - mean[p]);
    const detail = boxBlur(sq, w, h, r);
    const odd = new Float32Array(n);
    let inside = 0;
    for (let p = 0; p < n; p++) {
      if (alpha[p] < 128) continue;
      inside++;
      if (keep[p] < 160) continue;
      const i = p * 4;
      const max = Math.max(d[i], d[i + 1], d[i + 2]);
      const sat = max ? (max - Math.min(d[i], d[i + 1], d[i + 2])) / max : 0;
      if (sat < 0.22 && max > 30) odd[p] = 1;
    }
    // Pieces, not speckle: blur then threshold, then keep big components.
    const soft = boxBlur(odd, w, h, r);
    const mask = new Uint8Array(n);
    const seen = new Uint8Array(n);
    const queue = new Uint32Array(n);
    let removed = 0;
    const minSize = Math.max(50, inside * 0.004);
    for (let p0 = 0; p0 < n; p0++) {
      if (seen[p0] || soft[p0] < 0.5 || alpha[p0] < 128) continue;
      let head = 0; let tail = 0; let det = 0;
      seen[p0] = 1; queue[tail++] = p0;
      while (head < tail) {
        const q = queue[head++];
        det += detail[q];
        const x = q % w;
        const visit = t => { if (!seen[t] && soft[t] >= 0.5 && alpha[t] >= 128) { seen[t] = 1; queue[tail++] = t; } };
        if (x > 0) visit(q - 1);
        if (x < w - 1) visit(q + 1);
        if (q >= w) visit(q - w);
        if (q < n - w) visit(q + w);
      }
      // Textured (crowd, hair, a jacket's folds), not a flat grey panel.
      if (tail >= minSize && det / tail > 12) {
        for (let k = 0; k < tail; k++) mask[queue[k]] = 1;
        removed += tail;
      }
    }
    return { mask, share: inside ? removed / inside : 0 };
  }

  // The person's main kit colour from the kept-colour mask (for the "Team
  // colours" look): the strongest hue among kept, saturated pixels inside
  // the cut-out, averaged over its most saturated half. null when less than
  // 3% of the person keeps colour (a white or black kit).
  function kitColour(src, prep) {
    if (!src || !prep?.keep || !prep?.alpha) return null;
    const d = src.data;
    const bins = Array.from({ length: 24 }, () => []);
    let inside = 0;
    const step = Math.max(1, Math.floor(Math.sqrt((src.width * src.height) / 90000)));
    for (let y = 0; y < src.height; y += step) {
      for (let x = 0; x < src.width; x += step) {
        const p = y * src.width + x;
        if (prep.alpha[p] < 200) continue;
        inside++;
        if (prep.keep[p] < 160) continue;
        const r = d[p * 4]; const g = d[p * 4 + 1]; const b = d[p * 4 + 2];
        const max = Math.max(r, g, b); const min = Math.min(r, g, b);
        const sat = max ? (max - min) / max : 0;
        if (sat < 0.35 || max < 40) continue;
        const c = max - min;
        let hue = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
        hue = (hue * 60 + 360) % 360;
        bins[Math.floor(hue / 15) % 24].push([r, g, b, sat]);
      }
    }
    // Neighbouring bins count together (a hue on a bin edge).
    let best = -1; let bestCount = 0;
    for (let k = 0; k < 24; k++) {
      const count = bins[k].length + 0.5 * (bins[(k + 23) % 24].length + bins[(k + 1) % 24].length);
      if (count > bestCount) { bestCount = count; best = k; }
    }
    const kept = best < 0 ? [] : [...bins[(best + 23) % 24], ...bins[best], ...bins[(best + 1) % 24]];
    if (!inside || kept.length < inside * 0.03) return null;
    kept.sort((a, b) => b[3] - a[3]);
    const top = kept.slice(0, Math.max(1, Math.ceil(kept.length / 2)));
    const mean = k => Math.round(top.reduce((sum, px) => sum + px[k], 0) / top.length);
    return [mean(0), mean(1), mean(2)];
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

  // Placements per canvas kind, layout and head count, rank 0 = the lead:
  // x = head centre (share of width), top = head top (share of height),
  // head = head width (share of height for D / N, of width for M), z = draw
  // order (higher in front; default: lead in front, then by rank).
  // Measured on the Figma frames (alpha boxes + head-top scans):
  //   D 1: centred, head top 7-12%, head ~14% W. D 2: centres 33% / 73%,
  //   overlapping, heads at 8-9%, the left (lead) in front. D 3: lead centre
  //   and highest (7%), flanks at 15%, ~1.3x smaller. D 4: lead 3rd from the
  //   left, lower (19%) and larger, in front; bodies edge to edge.
  //   M 1: head 8-9%, ~50% W. M 2: the lead big on the left, the partner
  //   behind on the right, cut by the edge. M 3: a V (flanks high, the lead
  //   centre-front at ~23%). M 4: 2x2 (back heads ~8.5%, front ~28.5%).
  //   Second pass (2026-12-08, reviewer vs Figma): D singles are sized by
  //   head width at ~18% W (Figma Kelce 17%, Jerry 23%), pairs and trios are
  //   bigger and their edge people bleed off the sides (bleedEdges).
  //   back: a back-row person (M 2x2) sits behind the front row, so it does
  //   not have to reach the fade. face: the face stays inside 2-98% W (only
  //   the shoulders bleed).
  const PLACES = {
    d: {
      centre: {
        1: [{ x: 0.5, top: 0.07, head: 0.38 }],
        2: [{ x: 0.31, top: 0.08, head: 0.34 }, { x: 0.72, top: 0.09, head: 0.32 }],
        3: [{ x: 0.5, top: 0.07, head: 0.33 }, { x: 0.18, top: 0.14, head: 0.28 }, { x: 0.82, top: 0.14, head: 0.28 }],
        4: [{ x: 0.62, top: 0.19, head: 0.27 }, { x: 0.37, top: 0.12, head: 0.24 }, { x: 0.11, top: 0.14, head: 0.24 }, { x: 0.89, top: 0.12, head: 0.24 }],
      },
      left: {
        1: [{ x: 0.36, top: 0.07, head: 0.38 }],
        2: [{ x: 0.3, top: 0.08, head: 0.35 }, { x: 0.72, top: 0.13, head: 0.29 }],
        3: [{ x: 0.3, top: 0.08, head: 0.33 }, { x: 0.63, top: 0.12, head: 0.27 }, { x: 0.87, top: 0.14, head: 0.25 }],
        4: [{ x: 0.27, top: 0.1, head: 0.28 }, { x: 0.52, top: 0.12, head: 0.23 }, { x: 0.73, top: 0.13, head: 0.22 }, { x: 0.91, top: 0.14, head: 0.21 }],
      },
    },
    m: {
      centre: {
        1: [{ x: 0.5, top: 0.085, head: 0.5 }],
        2: [{ x: 0.37, top: 0.11, head: 0.44 }, { x: 0.83, top: 0.1, head: 0.34 }],
        3: [{ x: 0.5, top: 0.235, head: 0.42 }, { x: 0.2, top: 0.07, head: 0.33 }, { x: 0.8, top: 0.08, head: 0.33 }],
        4: [
          { x: 0.7, top: 0.285, head: 0.33, face: true }, { x: 0.27, top: 0.285, head: 0.31, face: true },
          { x: 0.3, top: 0.08, head: 0.27, back: true }, { x: 0.71, top: 0.08, head: 0.27, back: true },
        ],
      },
    },
  };
  PLACES.m.left = PLACES.m.centre; // Figma M has one composition per count
  PLACES.n = PLACES.d; // the newsletter FI is the D shape (2.06:1)
  // Per kind: how high a head may sit, where the fade is fully opaque (a
  // body must reach that line or it is extended under the fade), and what
  // head sizes are measured against. D: full at 0.88 on the left edge, plus
  // FADE_TILT x the share across (so a person on the right must run to the
  // bottom edge); M: full at 0.745; N: no fade, the bottom edge.
  const LAYOUTS = {
    d: { minTop: 0.06, fullAt: 0.88, ref: 'h', bleed: true },
    n: { minTop: 0.05, fullAt: 1.0, ref: 'h', bleed: true },
    m: { minTop: 0.05, fullAt: 0.75, ref: 'w', bleed: false },
  };
  // Past MAX_SCALE_KIND a photo is flagged "soft" (a bigger ES photo is
  // needed) but the layout keeps its size; past 1.6x the page warns. Only
  // HARD_SCALE is a real limit (a thumbnail never fills the frame).
  const MAX_SCALE = 2.4;
  const MAX_SCALE_KIND = { d: 2.4, n: 2.4, m: 2.8 };
  const HARD_SCALE = 3.2;
  function placementsFor(n, kind, layoutId = 'centre') {
    const table = PLACES[kind] || PLACES.d;
    const set = (table[layoutId] || table.centre)[Math.max(1, Math.min(4, n))];
    return set.map((place, rank) => ({ z: place.z ?? (rank === 0 ? 10 : 10 - rank), ...place }));
  }
  // Head-centre x shares per rank (kept for callers and tests).
  function slotsFor(n, kind, layoutId) {
    return placementsFor(n, kind, layoutId).map(place => place.x);
  }

  // subjects: [{ img, head? , lead? }] -> boxes [{ index, x, y, w, h, scale, upscale, soft, short, extend }]
  // in draw order (back to front). target: TARGETS entry. variant: VARIANTS entry.
  function layout(subjects, target, variant = VARIANTS[0]) {
    const kind = target.kind || 'd';
    const spec = LAYOUTS[kind];
    const W = target.width; const H = target.height;
    const n = Math.min(4, subjects.length);
    const leadIndex = Math.max(0, subjects.findIndex(s => s.lead));
    const ordered = [leadIndex, ...subjects.map((_, i) => i).filter(i => i !== leadIndex)].slice(0, n);
    const places = placementsFor(n, kind, variant.layout);
    const boxes = [];
    const softAt = MAX_SCALE_KIND[kind] || MAX_SCALE;
    const heads = ordered.map(index => subjects[index].head || headInfo(subjects[index].img));
    // Planned head widths (px). Each person gets its planned size (up to
    // HARD_SCALE; past softAt it is flagged, never shrunk). A side person
    // never passes the lead: its head is capped at 98% of the larger of
    // the lead's head and its own planned head, so a small lead photo does
    // not shrink the others.
    const planned = ordered.map((_, rank) => places[rank].head * (spec.ref === 'w' ? W : H) * (rank === 0 ? variant.zoom || 1 : 1));
    const want = ordered.map((_, rank) => (heads[rank] ? Math.min(HARD_SCALE, planned[rank] / Math.max(1, heads[rank].width)) : 0));
    const leadW = heads[0] ? heads[0].width * want[0] : 0;
    const capW = want.map((_, rank) => (rank && leadW ? Math.max(leadW, planned[rank]) * 0.98 : Infinity));
    for (let rank = 1; rank < want.length; rank++) {
      if (heads[rank]) want[rank] = Math.min(want[rank], capW[rank] / heads[rank].width);
    }
    let leadHead = null; // { top, width } of the lead once placed (rank 0 first)
    ordered.forEach((index, rank) => {
      const s = subjects[index];
      const head = heads[rank];
      if (!head) return;
      const place = places[rank];
      const zoom = rank === 0 ? variant.zoom || 1 : 1;
      let scale = want[rank];
      const topShare = place.top + (zoom > 1 ? 0.02 : 0);
      const cx = place.x * W;
      // Where the fade is fully opaque under this person (the tilted D fade
      // is later on the right, so take the person's right edge).
      const rightShare = clamp((cx + (head.box.x + head.box.w - head.cx) * scale) / W, 0, 1);
      const needBottom = Math.min(H, (spec.fullAt + (FADE_TILT[kind] || 0) * rightShare) * H);
      const below = head.box.y + head.box.h - head.top; // head top -> photo bottom, photo px
      if (!place.back && below > 0 && topShare * H + below * scale < needBottom) {
        // A tight photo: first enlarge it (head line kept) so the body reaches
        // the fade: at most 1.6x the planned size and HARD_SCALE, and a side
        // person's head never grows past its cap.
        let grow = (needBottom - topShare * H) / (below * scale);
        grow = Math.min(grow, 1.6, HARD_SCALE / scale);
        if (rank > 0) grow = Math.min(grow, Math.max(1, Math.min(leadHead ? leadHead.width * 0.98 : Infinity, capW[rank]) / (head.width * scale)));
        if (grow > 1) scale *= grow;
      }
      let x = cx - head.cx * scale;
      let y = topShare * H - head.top * scale;
      const bottom = y + (head.box.y + head.box.h) * scale;
      let short = false;
      if (!place.back && bottom < needBottom) {
        // Still short: move it down a little, but a side head never drops
        // below the lead's head line, nor more than 4% below its own planned
        // line (the M "V" keeps its flanks high). What is left is extended
        // under the fade (drawScaled), never faded out.
        let lift = Math.min(needBottom - bottom, (kind === 'n' ? 0.25 : 0.12) * H);
        if (rank > 0 && leadHead) lift = Math.max(0, Math.min(lift, Math.max(leadHead.top, topShare * H) - (y + head.top * scale), (topShare + 0.04) * H - (y + head.top * scale)));
        y += lift;
        short = bottom + lift < needBottom - 1;
      }
      // Heads never above minTop (the desktop cover crop trims ~2.3% each side).
      const headTop = y + head.top * scale;
      if (headTop < spec.minTop * H) y += spec.minTop * H - headTop;
      // Faces stay inside 2-98% of the width where the place asks for it.
      if (place.face) {
        const half = (head.width * scale) / 2;
        const fc = x + head.cx * scale;
        if (fc - half < 0.02 * W) x += 0.02 * W - (fc - half);
        else if (fc + half > 0.98 * W) x -= fc + half - 0.98 * W;
      }
      if (rank === 0) leadHead = { top: y + head.top * scale, width: head.width * scale };
      boxes.push({
        index, rank, lead: rank === 0, z: place.z, x, y, w: s.img.width * scale, h: s.img.height * scale, scale,
        headTop: y + head.top * scale, headCx: x + head.cx * scale, headW: head.width * scale,
        bodyL: x + head.box.x * scale, bodyR: x + (head.box.x + head.box.w) * scale,
        upscale: scale > 1.6, soft: scale > softAt + 1e-6, short,
      });
    });
    if (spec.bleed && boxes.length >= 2) bleedEdges(boxes, W);
    for (const box of boxes) box.extend = box.y + box.h < H - 0.5;
    // Back to front.
    return boxes.sort((a, b) => a.z - b.z);
  }
  // D / N with 2+ people run edge to edge (Figma D2 6-99.5%, D3/D4 past
  // both edges): the outermost people slide out to the edge when their body
  // stops short of it (pair: within 6% W; trio and four: past the edge).
  // A head centre never goes closer than 8% W to the edge, and no one moves
  // more than 14% W.
  function bleedEdges(boxes, W) {
    const byX = [...boxes].sort((a, b) => a.headCx - b.headCx);
    const reach = boxes.length === 2 ? 0.06 * W : -0.01 * W;
    const move = (box, dx) => { box.x += dx; box.headCx += dx; box.bodyL += dx; box.bodyR += dx; };
    const left = byX[0];
    if (left.bodyL > reach) move(left, -Math.min(left.bodyL - reach, 0.14 * W, Math.max(0, left.headCx - 0.08 * W)));
    const right = byX[byX.length - 1];
    if (right.bodyR < W - reach) move(right, Math.min(W - reach - right.bodyR, 0.14 * W, Math.max(0, 0.92 * W - right.headCx)));
  }

  // ─── Compose ────────────────────────────────────────────────────────────
  // Draws one RGBA image scaled into dst (bilinear, source-over). A photo
  // that ends inside the canvas (box.extend) is never faded out (that left
  // milky, ghosted bodies): its last row runs on down to the bottom edge,
  // opaque, turning into the fade colour `fadeRgb` over ~6% of the height,
  // so the body runs under the fade as in Figma.
  function drawScaled(dst, img, box, fadeRgb = [0, 0, 0]) {
    const x0 = Math.max(0, Math.floor(box.x)); const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(dst.width, Math.ceil(box.x + box.w));
    const y1 = box.extend ? dst.height : Math.min(dst.height, Math.ceil(box.y + box.h));
    const inv = 1 / box.scale;
    const px = new Float32Array(4);
    const d = dst.data;
    const endY = box.y + box.h;
    const run = Math.max(1, dst.height * 0.06);
    for (let y = y0; y < y1; y++) {
      let fy = (y + 0.5 - box.y) * inv - 0.5;
      if (fy < -0.5) continue;
      let toFade = 0;
      if (fy > img.height - 0.5) {
        if (!box.extend) continue;
        toFade = clamp((y + 0.5 - endY) / run, 0, 1);
        fy = img.height - 1;
      }
      for (let x = x0; x < x1; x++) {
        const fx = (x + 0.5 - box.x) * inv - 0.5;
        if (fx < -0.5 || fx > img.width - 0.5) continue;
        sampleInto(img, fx, fy, px, 0);
        // Keep the edge hard when the photo is enlarged (a 1 px feather at
        // 3x would read as a soft glow): ~1 canvas px of anti-aliasing.
        let a = px[3] / 255;
        if (box.scale > 1 && a > 0 && a < 1) a = clamp((a - 0.5) * box.scale + 0.5, 0, 1);
        if (a <= 0) continue;
        if (toFade && fadeRgb) for (let k = 0; k < 3; k++) px[k] += (fadeRgb[k] - px[k]) * toFade;
        const i = (y * dst.width + x) * 4;
        d[i] = d[i] + (px[0] - d[i]) * a;
        d[i + 1] = d[i + 1] + (px[1] - d[i + 1]) * a;
        d[i + 2] = d[i + 2] + (px[2] - d[i + 2]) * a;
      }
    }
  }

  // ─── Newsletter slot cut-out (NFL Scorecard) ────────────────────────────
  // Square morphology on a 0/1 plane (any / every pixel within r).
  function grow(plane, w, h, r) {
    const b = boxBlur(plane, w, h, r);
    const out = new Uint8Array(w * h);
    for (let p = 0; p < out.length; p++) out[p] = b[p] > 1e-4 ? 1 : 0;
    return out;
  }
  function shrink(plane, w, h, r) {
    const b = boxBlur(plane, w, h, r);
    const out = new Uint8Array(w * h);
    for (let p = 0; p < out.length; p++) out[p] = b[p] > 1 - 1e-4 ? 1 : 0;
    return out;
  }

  // 4-connected pieces of a 0/1 plane: { label (0 = off), sizes, boxes }
  // (index 0 unused).
  function pieces(on, w, h) {
    const n = w * h;
    const label = new Int32Array(n);
    const queue = new Uint32Array(n);
    const sizes = [0]; const boxes = [null];
    for (let p = 0; p < n; p++) {
      if (!on[p] || label[p]) continue;
      const id = sizes.length;
      const box = { x0: w, y0: h, x1: -1, y1: -1 };
      let head = 0; let tail = 0;
      label[p] = id; queue[tail++] = p;
      while (head < tail) {
        const q = queue[head++];
        const x = q % w; const y = (q - x) / w;
        if (x < box.x0) box.x0 = x; if (x > box.x1) box.x1 = x;
        if (y < box.y0) box.y0 = y; if (y > box.y1) box.y1 = y;
        const visit = r => { if (on[r] && !label[r]) { label[r] = id; queue[tail++] = r; } };
        if (x > 0) visit(q - 1);
        if (x < w - 1) visit(q + 1);
        if (y > 0) visit(q - w);
        if (y < h - 1) visit(q + w);
      }
      sizes.push(tail); boxes.push(box);
    }
    return { label, sizes, boxes };
  }

  // Kit colour made solid: small gaps inside kept colour (a helmet decal the
  // AI only half kept) are filled where the photo there is strongly coloured
  // and not skin. In place on keep (photo coords, 0-255).
  function firmKeep(src, keep, alpha) {
    const w = src.width; const h = src.height; const n = w * h;
    const d = src.data;
    const on = new Uint8Array(n);
    for (let p = 0; p < n; p++) on[p] = keep[p] > 128 ? 1 : 0;
    const r = Math.max(2, Math.round(Math.max(w, h) * 0.008));
    const closed = shrink(grow(on, w, h, r), w, h, r);
    let filled = 0;
    for (let p = 0; p < n; p++) {
      if (!closed[p] || keep[p] > 200 || (alpha && alpha[p] < 128)) continue;
      const i = p * 4;
      const max = Math.max(d[i], d[i + 1], d[i + 2]); const c = chromaOf(d[i], d[i + 1], d[i + 2]);
      if (c < 60) continue;
      const [hue, sat] = rgbHsl([d[i], d[i + 1], d[i + 2]]);
      const skinLike = hue >= 10 && hue <= 45 && c / max < 0.65;
      if (skinLike || sat < 0.35) continue;
      keep[p] = 255; filled++;
    }
    return filled;
  }

  // Zero the alpha of everything not within 2 px of a kept pixel (the
  // feather ring of a dropped piece would float). In place.
  function clearOutside(img, kept) {
    const w = img.width; const h = img.height;
    const near = grow(kept, w, h, 2);
    for (let p = 0; p < near.length; p++) if (!near[p]) img.data[p * 4 + 3] = 0;
  }

  // Tidies a rendered cut-out (renderSubject's img, photo coords) for a slot:
  //   - soft: a big out-of-focus body cut by the photo's side or top edge
  //     (a defocused player in the foreground) is background: dropped, with
  //     what is left of it; sharpness = local Laplacian of the photo (src),
  //     a piece counts when its mean is under 0.4x the cut-out's median and
  //     it holds at least 3% of the cut-out (never more than 45% removed);
  //   - thin gaps (up to ~5 px at 1600 px) are closed, so facemask bars and
  //     fingers stay whole;
  //   - specks: detached pieces under 2% of the largest are dropped;
  //   - holes: small enclosed gaps (under 0.15% of the cut-out) are filled
  //     with the photo, so the slot's background never shows through as a
  //     speck between bodies.
  // Returns { img, soft (share removed), specks, holes }.
  function tidyCutout(img, { src = null } = {}) {
    const w = img.width; const h = img.height; const n = w * h;
    const out = { width: w, height: h, data: new Uint8ClampedArray(img.data) };
    const o = out.data;
    let on = new Uint8Array(n);
    let total = 0;
    for (let p = 0; p < n; p++) if (o[p * 4 + 3] >= 128) { on[p] = 1; total++; }
    const result = { img: out, soft: 0, specks: 0, holes: 0 };
    if (!total) return result;

    let removed = null;
    if (src && src.width === w && src.height === h) {
      const L = lumaArray(src);
      const lap = new Float32Array(n); const m = new Float32Array(n);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        if (on[p]) lap[p] = Math.abs(4 * L[p] - L[p - 1] - L[p + 1] - L[p - w] - L[p + w]);
      }
      for (let p = 0; p < n; p++) m[p] = on[p];
      const r = Math.max(4, Math.round(Math.max(w, h) * 0.05));
      const a = boxBlur(lap, w, h, r); const b = boxBlur(m, w, h, r);
      const S = new Float32Array(n);
      const sample = [];
      const step = Math.max(1, Math.floor(total / 20000));
      for (let p = 0, k = 0; p < n; p++) {
        if (!on[p]) continue;
        S[p] = b[p] > 0.05 ? a[p] / b[p] : 0;
        if (k++ % step === 0) sample.push(S[p]);
      }
      sample.sort((u, v) => u - v);
      const med = sample[sample.length >> 1] || 0;
      const blur = new Uint8Array(n);
      for (let p = 0; p < n; p++) blur[p] = on[p] && S[p] < 0.45 * med ? 1 : 0;
      const P = pieces(blur, w, h);
      const ex = Math.max(2, Math.round(w * 0.02)); const ey = Math.max(2, Math.round(h * 0.02));
      const upper = h * 0.7;
      const sum = new Float64Array(P.sizes.length); const edge = new Uint8Array(P.sizes.length);
      for (let p = 0; p < n; p++) {
        const id = P.label[p];
        if (!id) continue;
        sum[id] += S[p];
        const x = p % w; const y = (p - x) / w;
        if (y <= ey || (y < upper && (x <= ex || x >= w - 1 - ex))) edge[id] = 1;
      }
      const drop = new Uint8Array(P.sizes.length);
      let dropped = 0;
      for (let id = 1; id < P.sizes.length; id++) {
        if (!edge[id] || P.sizes[id] < total * 0.03 || sum[id] / P.sizes[id] >= 0.4 * med) continue;
        drop[id] = 1; dropped += P.sizes[id];
      }
      if (dropped && dropped <= total * 0.45) {
        removed = new Uint8Array(n);
        for (let p = 0; p < n; p++) if (drop[P.label[p]]) removed[p] = 1;
        // Its soft rim too (still blurry, next to what was dropped).
        const rim = grow(removed, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.01)));
        for (let p = 0; p < n; p++) if (rim[p] && on[p] && S[p] < 0.6 * med) removed[p] = 1;
        for (let p = 0; p < n; p++) if (removed[p] && on[p]) { on[p] = 0; result.soft++; }
        result.soft /= total;
      }
    }

    // Thin gaps closed first (a facemask bar broken in two joins up again
    // instead of its loose end being dropped as a speck).
    const rc = Math.max(1, Math.round(Math.max(w, h) * 0.0016));
    const closed = shrink(grow(on, w, h, rc), w, h, rc);
    for (let p = 0; p < n; p++) if (closed[p] && !removed?.[p]) on[p] = 1;

    // Detached pieces: specks, and what is left of a dropped soft body.
    {
      const P = pieces(on, w, h);
      let largest = 0;
      for (let id = 1; id < P.sizes.length; id++) if (P.sizes[id] > P.sizes[largest] || !largest) largest = id;
      const nearRemoved = removed ? grow(removed, w, h, 3) : null;
      const touches = new Uint8Array(P.sizes.length);
      if (nearRemoved) for (let p = 0; p < n; p++) if (P.label[p] && nearRemoved[p]) touches[P.label[p]] = 1;
      const drop = new Uint8Array(P.sizes.length);
      for (let id = 1; id < P.sizes.length; id++) {
        if (id === largest) continue;
        const size = P.sizes[id]; const big = P.sizes[largest];
        if (size < big * 0.02 || (touches[id] && size < big * 0.25)) { drop[id] = 1; result.specks++; }
      }
      for (let p = 0; p < n; p++) if (drop[P.label[p]]) on[p] = 0;
    }

    // Small holes filled.
    const kept = Uint8Array.from(on);
    const gaps = new Uint8Array(n);
    for (let p = 0; p < n; p++) gaps[p] = kept[p] ? 0 : 1;
    const G = pieces(gaps, w, h);
    const fill = new Uint8Array(G.sizes.length);
    for (let id = 1; id < G.sizes.length; id++) {
      const b = G.boxes[id];
      if (b.x0 > 0 && b.y0 > 0 && b.x1 < w - 1 && b.y1 < h - 1 && G.sizes[id] < total * 0.0015) { fill[id] = 1; result.holes++; }
    }
    for (let p = 0; p < n; p++) {
      if (fill[G.label[p]]) kept[p] = 1;
      if (kept[p] && o[p * 4 + 3] < 128) o[p * 4 + 3] = 255;
      else if (!kept[p] && o[p * 4 + 3] >= 128) o[p * 4 + 3] = 0;
    }
    clearOutside(out, kept);
    return result;
  }

  // The rendered cut-out (tidied), cropped to its people and placed on a
  // see-through image of the slot's size (the template's fit: 'auto' then
  // draws it 1:1). Two cases:
  //   - bodies run off the photo's bottom edge (an upper-body shot): the
  //     heads sit `top` below the top edge and the bodies fill the height;
  //     when the width (or maxScale) stops them short of the bottom edge,
  //     their last rows run on down to it, opaque, as in the scorecard's
  //     sample, so no body floats;
  //   - a whole person (feet inside the photo): stands on the bottom edge.
  // The people are centred on the card (cover: the slot's card rect, else
  // the slot's centre). Bodies cut by the photo's left or right edge run off
  // that side of the slot, unless that pulls them far off the card's centre:
  // then they stay centred and the cut side fades out. With cover, a second
  // person mostly hidden by the card (under 40% of them above or beside it)
  // is dropped.
  // side: clear margin at each uncut side (share of the width).
  // Returns { image, box, extended, scale, upscale, wide, cut, fade, dropped }
  // or null when the cut-out is empty.
  function placeCutout(img, opts = {}) {
    let cur = img;
    let dropped = 0;
    for (let round = 0; round < 3; round++) {
      const placed = placeOnce(cur, opts);
      if (!placed || !opts.cover) return placed && { ...placed, dropped };
      const hidden = hiddenPieces(cur, placed, opts.cover, opts);
      if (!hidden) return { ...placed, dropped };
      cur = hidden.img;
      dropped += hidden.count;
    }
    const placed = placeOnce(cur, opts);
    return placed && { ...placed, dropped };
  }

  // Pieces other than the largest of which under 40% shows above or beside
  // the card (the rest sits behind or under it, or off the slot): { img
  // without them, count } or null.
  function hiddenPieces(img, placed, cover, { width, height }) {
    const w = img.width; const h = img.height; const n = w * h;
    const on = new Uint8Array(n);
    for (let p = 0; p < n; p++) on[p] = img.data[p * 4 + 3] >= 128 ? 1 : 0;
    const P = pieces(on, w, h);
    if (P.sizes.length <= 2) return null;
    let largest = 1;
    for (let id = 2; id < P.sizes.length; id++) if (P.sizes[id] > P.sizes[largest]) largest = id;
    const shown = new Float64Array(P.sizes.length);
    const { src: b, scale: s, box } = placed;
    for (let p = 0; p < n; p++) {
      const id = P.label[p];
      if (!id || id === largest) continue;
      const x = p % w; const y = (p - x) / w;
      const sx = box.x + (x + 0.5 - b.x) * s; const sy = box.y + (y + 0.5 - b.y) * s;
      // Shown: above the card or beside it (a sliver under the card reads as
      // a stray fragment, not as the person).
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
      if (sx >= cover.x && sx < cover.x + cover.w && sy >= cover.y) continue;
      shown[id]++;
    }
    const kept = Uint8Array.from(on);
    let count = 0;
    for (let id = 1; id < P.sizes.length; id++) {
      if (id === largest || shown[id] >= P.sizes[id] * 0.4) continue;
      count++;
    }
    if (!count) return null;
    for (let p = 0; p < n; p++) {
      const id = P.label[p];
      if (id && id !== largest && shown[id] < P.sizes[id] * 0.4) kept[p] = 0;
    }
    const out = { width: w, height: h, data: new Uint8ClampedArray(img.data) };
    clearOutside(out, kept);
    for (let p = 0; p < n; p++) if (on[p] && !kept[p]) out.data[p * 4 + 3] = 0;
    return { img: out, count };
  }

  function placeOnce(img, { width, height, top = 0.03, side = 0.05, maxScale = 2, cover = null } = {}) {
    const box = maskBox(img);
    if (!box || !width || !height) return null;
    const edge = n => Math.max(2, Math.round(n * 0.02));
    const open = box.y + box.h >= img.height - edge(img.height);
    const cutL = box.x <= edge(img.width);
    const cutR = box.x + box.w >= img.width - edge(img.width);
    // A head cut by the photo's top edge runs off the slot's top edge too.
    const cutT = box.y <= edge(img.height);
    const availW = width * (1 - (cutL ? 0 : side) - (cutR ? 0 : side));
    const availH = Math.max(1, height * (1 - (cutT ? 0 : top)));
    // Cut on both sides: the people span the slot's whole width, and what
    // does not fit runs off the bottom edge (heads keep their place).
    const both = cutL && cutR;
    const scale = Math.min(maxScale, both ? width / box.w : Math.min(availW / box.w, availH / box.h));
    // Shrinking by more than half: halve first (bilinear alone would alias).
    let src = img; let k = 1;
    while (scale * k <= 0.5 && src.width > 2 && src.height > 2) { src = half(src); k *= 2; }
    const s = scale * k; // source (possibly halved) px -> slot px
    const bx = box.x / k; const by = box.y / k; const bw = box.w / k; const bh = box.h / k;
    const dw = bw * s; const dh = bh * s;
    const cx = cover ? cover.x + cover.w / 2 : width / 2;
    const centred = clamp(cx - dw / 2, 0, Math.max(0, width - dw));
    let x0 = both ? (width - dw) / 2 : cutL ? 0 : cutR ? width - dw : centred;
    // One side cut, and running it off that edge pulls the people far off
    // the card's centre: keep them centred, fade the cut side out instead.
    let fade = '';
    if (!both && (cutL || cutR) && Math.abs(x0 + dw / 2 - cx) > width * 0.12) {
      x0 = centred;
      fade = cutL ? 'left' : 'right';
    }
    const fadeW = Math.max(1, dw * 0.16);
    const y0 = cutT ? 0 : open || both ? top * height : height - dh;
    const out = makeImage(width, height);
    const o = out.data;
    const px = new Float32Array(4);
    const hard = a => (s > 1 && a > 0 && a < 255 ? clamp((a / 255 - 0.5) * s + 0.5, 0, 1) * 255 : a);
    // The row the extension repeats: a couple of source rows above the cut,
    // clear of the edge's feather.
    const extRow = by + bh - 1 - Math.max(1, Math.round(2 / k));
    const endY = Math.ceil(y0 + dh);
    for (let y = Math.max(0, Math.floor(y0)); y < height; y++) {
      const below = y >= endY;
      if (below && !open) break;
      const fy = below ? extRow : by + (y + 0.5 - y0) / s - 0.5;
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x0 + dw)); x++) {
        const fx = bx + (x + 0.5 - x0) / s - 0.5;
        if (fx < bx - 0.5 || fx > bx + bw - 0.5) continue;
        sampleInto(src, fx, fy, px, 0);
        let a = hard(px[3]);
        if (below) a = a >= 128 ? 255 : 0;
        if (fade) {
          const t = clamp((fade === 'left' ? x + 0.5 - x0 : x0 + dw - x - 0.5) / fadeW, 0, 1);
          a *= t * t * (3 - 2 * t);
        }
        if (a <= 0) continue;
        const i = (y * width + x) * 4;
        o[i] = px[0]; o[i + 1] = px[1]; o[i + 2] = px[2]; o[i + 3] = a;
      }
    }
    return {
      image: out,
      box: { x: x0, y: y0, w: dw, h: dh },
      src: box,
      extended: open && endY < height,
      cut: { left: cutL, right: cutR, top: cutT, bottom: open },
      fade,
      scale,
      // Enlarged past 1.6x the photo's pixels: may look soft.
      upscale: scale > 1.6,
      // Spans more than 85% of the slot: a tighter photo would look better.
      wide: Math.min(dw, width - Math.max(0, x0)) / width > 0.85,
    };
  }

  // ─── Team colours ───────────────────────────────────────────────────────
  const hexRgb = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim()); return m ? [0, 2, 4].map(k => parseInt(m[1].slice(k, k + 2), 16)) : null; };
  function rgbHsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const c = max - min;
    const s = c / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    return [h * 60, s, l];
  }
  function hslRgb([h, s, l]) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255].map(v => clamp(Math.round(v), 0, 255));
  }
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  function rgbLab([r, g, b]) {
    const R = lin(r); const G = lin(g); const B = lin(b);
    const f = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
    const X = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
    const Y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
    const Z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
    return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
  }
  const deltaE = (a, b) => { const p = rgbLab(a); const q = rgbLab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

  // One person's team colour: from the team palette when the team is known
  // (subject.palette: hex list, primary first; the palette colour nearest
  // the kit's hue, else the primary; white / silver / black entries are
  // skipped), else the kit colour with its saturation raised to at least
  // 0.75 (the mean of kit pixels reads dull and greyish). null when neither.
  // avoidKit (the edge washes): the first palette colour that does not merge
  // with the kit, so the person stands out against it (Figma: Jaguars gold
  // behind a teal-and-white Trevor).
  function teamColour(subject, { avoidKit = false } = {}) {
    const kit = subject?.kit || null;
    const palette = (subject?.palette || []).map(hexRgb).filter(Boolean).filter(rgb => { const [, s, l] = rgbHsl(rgb); return s >= 0.3 && l > 0.08 && l < 0.92; });
    if (palette.length) {
      if (!kit) return palette[0];
      if (avoidKit) { const apart = palette.find(rgb => !kitMerges(kit, rgb)); if (apart) return apart; }
      const kh = rgbHsl(kit)[0];
      const near = [...palette].sort((a, b) => hueGap(rgbHsl(a)[0], kh) - hueGap(rgbHsl(b)[0], kh))[0];
      return hueGap(rgbHsl(near)[0], kh) <= 40 ? near : palette[0];
    }
    if (!kit) return null;
    const [h, s, l] = rgbHsl(kit);
    return hslRgb([h, Math.max(s, 0.75), l]);
  }
  // Kit and fade are too alike to keep a silhouette: within 25 deltaE, or
  // the same hue family (within 35 degrees, both clearly coloured).
  function kitMerges(kit, colour) {
    if (!kit || !colour) return false;
    if (deltaE(kit, colour) < 25) return true;
    const a = rgbHsl(kit); const b = rgbHsl(colour);
    return a[1] > 0.2 && b[1] > 0.2 && hueGap(a[0], b[0]) < 35;
  }
  // The D fade colour for a team colour: the colour as given (Figma ships
  // white headlines on #DD1919), only darkened, in HSL lightness with the
  // saturation kept, when it is lighter than lum 125. When the person's kit
  // would merge into it (red kit on a red fade, a navy suit on navy) it goes
  // much darker (Lab L* < 15, like Figma Jerry's #07103D).
  function fadeColour(rgb, kit = null) {
    let [h, s, l] = rgbHsl(rgb);
    let out = rgb.map(Math.round);
    while (lumOf(...out) > 125 && l > 0.02) { l -= 0.01; out = hslRgb([h, s, l]); }
    if (kitMerges(kit, rgb)) while (rgbLab(out)[0] >= 15 && l > 0.02) { l -= 0.01; out = hslRgb([h, s, l]); }
    return out;
  }

  // The team look (Figma): one person -> the paper tinted with their team
  // colour ("overlay" at TEAM.tint) and the D fade ends in it; 2+ people ->
  // a wash of each edge person's team colour from that edge (TEAM.wash
  // opacity at the edge, 0 at TEAM.washWidth of the width). M always fades
  // to black.
  const TEAM = { tint: 0.65, wash: 0.5, washWidth: 0.47 };
  // The overlay tint needs a bright colour to show on light paper (Figma
  // tints Jerry Jones with #2B3DAC, not the suit's navy): the colour is
  // scaled up until its strongest channel is at least 172.
  function tintColour(rgb) {
    const max = Math.max(rgb[0], rgb[1], rgb[2], 1);
    const k = max < 172 ? 172 / max : 1;
    return [Math.min(255, rgb[0] * k), Math.min(255, rgb[1] * k), Math.min(255, rgb[2] * k)];
  }
  function teamPlan(subjects, boxes, kind) {
    const placed = boxes.map(box => ({ box, kit: subjects[box.index].kit || null, colour: teamColour(subjects[box.index], { avoidKit: boxes.length > 1 }) })).sort((a, b) => a.box.headCx - b.box.headCx);
    const plan = { paper: kind, tint: null, left: null, right: null, fade: null };
    if (!placed.some(item => item.colour)) return plan;
    if (placed.length === 1) {
      // The one person placed (the lead, or whoever got a box).
      const solo = placed.find(item => item.box.lead) || placed[0];
      if (!solo.colour) return plan;
      plan.paper = kind === 'n' ? 'n' : 'neutral';
      plan.tint = tintColour(solo.colour);
      if (kind === 'd') plan.fade = fadeColour(solo.colour, solo.kit);
      return plan;
    }
    plan.left = placed[0].colour;
    plan.right = placed[placed.length - 1].colour;
    return plan;
  }

  // Optional ghost layer behind the people (Figma: a team logo or venue,
  // soft-light at 50%, centred, ~67% W x 82% H). OWNER-GATED: only for
  // licensed / cleared marks; the page does not offer it yet.
  function softLight(b, c) {
    const bb = b / 255; const cc = c / 255;
    const o = cc <= 0.5 ? bb - (1 - 2 * cc) * bb * (1 - bb) : bb + (2 * cc - 1) * ((bb <= 0.25 ? ((16 * bb - 12) * bb + 4) * bb : Math.sqrt(bb)) - bb);
    return o * 255;
  }
  function drawBackdrop(dst, img, { opacity = 0.5, boxW = 0.67, boxH = 0.82 } = {}) {
    const W = dst.width; const H = dst.height;
    const k = Math.min((boxW * W) / img.width, (boxH * H) / img.height);
    const w = img.width * k; const h = img.height * k;
    const x0 = (W - w) / 2; const y0 = (H - h) / 2;
    const px = new Float32Array(4);
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y0 + h)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x0 + w)); x++) {
        sampleInto(img, (x + 0.5 - x0) / k - 0.5, (y + 0.5 - y0) / k - 0.5, px, 0);
        const a = (px[3] / 255) * opacity;
        if (a <= 0) continue;
        const i = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) dst.data[i + c] += (softLight(dst.data[i + c], px[c]) - dst.data[i + c]) * a;
      }
    }
  }

  // The finished FI: paper (+ grain, tint, washes), the people (laid out,
  // clean: no grain, shadow or glow over them), then the fade. No text or
  // logo is ever baked in.
  // subjects: [{ img (rendered cut-out), head?, lead?, kit? ([r,g,b]), palette? (team hex list) }]
  // options.backdrop: an optional cleared ghost logo / venue (RGBA), owner-gated.
  function composeFI(subjects, target, variant = VARIANTS[0], { seed = 0x2545F491, backdrop = null } = {}) {
    const kind = target.kind || 'd';
    const W = target.width; const H = target.height;
    const boxes = layout(subjects, target, variant);
    const plan = variant.look === 'team' ? teamPlan(subjects, boxes, kind) : { paper: kind, tint: null, left: null, right: null, fade: null };
    // Grain: Figma's paper is a 1024-1256 px texture stretched to 1536, so a
    // speck is ~1.3 px at 1536, ~2 px at 2560 (cell). Strength measured as
    // high-pass sd ~5.3 at 1536.
    // M: each cell is its own speck (no neighbour mixing: that clumped into
    // a dirty 3-5 px mottle), cell 2 at 1478 (cell 3 read as square blocks
    // at full size), mono, high-pass sd ~5.3 at 430 like Figma.
    const cell = kind === 'm' ? Math.max(1, Math.round(W / 740)) : Math.max(1, Math.round(Math.max(W, H) / 1280));
    const noise = grain(W, H, { seed, tone: 128, amount: GRAIN_AMOUNT[kind] || 23, cell, corr: kind !== 'm' });
    const out = makeImage(W, H);
    const d = out.data;
    const washW = TEAM.washWidth * W;
    for (let y = 0; y < H; y++) {
      const ys = (y + 0.5) / H;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        let [r, g, b] = paperAt(kind, (x + 0.5) / W, ys, plan.paper);
        if (plan.tint) { r = overlay(r, plan.tint[0], TEAM.tint); g = overlay(g, plan.tint[1], TEAM.tint); b = overlay(b, plan.tint[2], TEAM.tint); }
        if (plan.left && x < washW) {
          const a = TEAM.wash * (1 - x / washW);
          r += (plan.left[0] - r) * a; g += (plan.left[1] - g) * a; b += (plan.left[2] - b) * a;
        }
        if (plan.right && x > W - washW) {
          const a = TEAM.wash * (1 - (W - x) / washW);
          r += (plan.right[0] - r) * a; g += (plan.right[1] - g) * a; b += (plan.right[2] - b) * a;
        }
        const gr = noise[y * W + x] - 128;
        d[i] = r + gr; d[i + 1] = g + gr; d[i + 2] = b + gr; d[i + 3] = 255;
      }
    }
    if (backdrop) drawBackdrop(out, backdrop);
    const fadeRgb = FADES[kind] ? plan.fade || [0, 0, 0] : null;
    for (const box of boxes) drawScaled(out, subjects[box.index].img, box, fadeRgb);
    // The fade, per pixel (tilted on D) via a lookup of 2048 steps.
    if (FADES[kind]) {
      const steps = 2048;
      const lut = new Float32Array(steps + 1);
      for (let k = 0; k <= steps; k++) lut[k] = fadeAt(-0.2 + 1.2 * (k / steps), kind);
      const tilt = FADE_TILT[kind] || 0;
      const fc = plan.fade || [0, 0, 0];
      for (let y = 0; y < H; y++) {
        const ys = (y + 0.5) / H;
        for (let x = 0; x < W; x++) {
          const s = ys - tilt * ((x + 0.5) / W);
          const a = lut[Math.round(clamp((s + 0.2) / 1.2, 0, 1) * steps)];
          if (a <= 0) continue;
          const i = (y * W + x) * 4;
          d[i] += (fc[0] - d[i]) * a; d[i + 1] += (fc[1] - d[i + 1]) * a; d[i + 2] += (fc[2] - d[i + 2]) * a;
        }
      }
    }
    const warnings = [];
    if (boxes.some(b => b.upscale)) warnings.push('upscale');
    if (boxes.some(b => b.soft)) warnings.push('soft');
    if (boxes.some(b => b.short)) warnings.push('short');
    return { image: out, boxes, warnings, plan };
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
    aiSilhouette, register, mapper, shapeMask, keepFromAi, residueMask, defringe, hueKeepFallback, gradeWithKeep, applyMask,
    alignScore, prepareSubject, renderSubject, monoPhoto, kitColour, hasTransparency, alphaSilhouette, placeCutout, tidyCutout, firmKeep, pieces, maskBox, headInfo, PLACES, placementsFor, slotsFor, layout, drawScaled,
    fadeColour, teamColour, kitMerges, deltaE, rgbLab, rgbHsl, hslRgb, hexRgb, drawBackdrop, HARD_SCALE, MAX_SCALE_KIND, bleedEdges, teamPlan, TEAM, PAPERS, FADE_TILT, BLACK_POINT, paperAt, overlay, composeFI,
    fileName, estimateUsd,
  });
});
