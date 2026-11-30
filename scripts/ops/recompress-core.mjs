// Shared core of the public-image recompress tool (scripts/ops/recompress-public-images.mjs).
// Pure JavaScript, no dependencies: runs in Node (tests, the service-role CLI) and is
// bundled into the browser snippet (the owner's signed-in FrameUp tab). The only
// environment-specific pieces (zlib deflate / inflate, storage I/O) are passed in.
//
// What it does to one image: decode the PNG, scale it to email width (default
// 1200 px = 2x a 600 px column, never upscaled), then try a 256-colour palette
// (median cut + k-means, Floyd-Steinberg dithering). The palette is used only when
// it is visually lossless (PSNR >= minPsnr against the scaled image); otherwise a
// truecolor PNG at email width. The result stays a PNG, so the URL, extension and
// content type of an already-sent newsletter image never change.
//
// NOTE: every top-level declaration here is bundled into the browser snippet by
// stripping the `export ` keyword, so keep them free of imports.

export const DEFAULTS = {
  minBytes: 600 * 1024, // only objects larger than this
  maxWidth: 1200, // email width (2x a 600 px column)
  minPsnr: 32, // palette only when visually lossless (dithered photos score 33-35)
  minSaving: 0.2, // skip when the new file isn't at least 20% smaller
  prefixes: [], // folders to scan; empty = the dated link folders (YYYY/MM/)
  exclude: ['backup/', 'gen-assets/'], // never touched: backups, editor AI assets / cut-outs
  backupPrefix: 'backup/',
  bucket: 'frameup-links',
};

// --- CRC / PNG chunks -------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function isPng(bytes) {
  return bytes && bytes.length > 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

function u32(bytes, at) {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// --- PNG decode (8-bit, non-interlaced: what browsers and our tools write) ---
export async function decodePng(bytes, inflate) {
  if (!isPng(bytes)) throw new Error('not a PNG');
  let at = 8;
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  while (at < bytes.length) {
    const len = u32(bytes, at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const data = bytes.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = u32(data, 0); height = u32(data, 4); depth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  if (depth !== 8 || interlace) throw new Error(`unsupported PNG (depth ${depth}, interlace ${interlace})`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported PNG colour type ${colorType}`);
  const raw = await inflate(concat(idat));
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    prev = cur;
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    if (colorType === 6) { rgba[j] = pixels[i * 4]; rgba[j + 1] = pixels[i * 4 + 1]; rgba[j + 2] = pixels[i * 4 + 2]; rgba[j + 3] = pixels[i * 4 + 3]; }
    else if (colorType === 2) { rgba[j] = pixels[i * 3]; rgba[j + 1] = pixels[i * 3 + 1]; rgba[j + 2] = pixels[i * 3 + 2]; rgba[j + 3] = 255; }
    else if (colorType === 3) { const k = pixels[i]; rgba[j] = palette[k * 3]; rgba[j + 1] = palette[k * 3 + 1]; rgba[j + 2] = palette[k * 3 + 2]; rgba[j + 3] = trns && k < trns.length ? trns[k] : 255; }
    else if (colorType === 0) { rgba[j] = rgba[j + 1] = rgba[j + 2] = pixels[i]; rgba[j + 3] = 255; }
    else { rgba[j] = rgba[j + 1] = rgba[j + 2] = pixels[i * 2]; rgba[j + 3] = pixels[i * 2 + 1]; }
  }
  return { width, height, rgba };
}

// --- PNG encode -------------------------------------------------------------
function ihdr(width, height, colorType) {
  const d = new Uint8Array(13);
  const v = new DataView(d.buffer);
  v.setUint32(0, width); v.setUint32(4, height);
  d[8] = 8; d[9] = colorType; d[10] = 0; d[11] = 0; d[12] = 0;
  return d;
}

// Adaptive filtering (the filter with the smallest sum of |bytes| per row).
function filterRows(pixels, stride, height, bpp) {
  const out = new Uint8Array((stride + 1) * height);
  const cand = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const cur = pixels.subarray(y * stride, (y + 1) * stride);
    const prev = y ? pixels.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride);
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const row = cand[f];
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
        let p = 0;
        if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        const v = (cur[x] - p) & 255;
        row[x] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    out[y * (stride + 1)] = best;
    out.set(cand[best], y * (stride + 1) + 1);
  }
  return out;
}

export async function encodePngTruecolor({ width, height, rgba }, deflate) {
  const opaque = !hasAlpha(rgba);
  const bpp = opaque ? 3 : 4;
  let pixels = rgba;
  if (opaque) {
    pixels = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { pixels[j] = rgba[i]; pixels[j + 1] = rgba[i + 1]; pixels[j + 2] = rgba[i + 2]; }
  }
  const data = await deflate(filterRows(pixels, width * bpp, height, bpp));
  return concat([Uint8Array.from(PNG_SIGNATURE), chunk('IHDR', ihdr(width, height, opaque ? 2 : 6)), chunk('IDAT', data), chunk('IEND', new Uint8Array(0))]);
}

export async function encodePngIndexed({ width, height, palette, indices }, deflate) {
  const n = palette.length / 4;
  const plte = new Uint8Array(n * 3);
  let lastAlpha = -1;
  for (let i = 0; i < n; i++) { plte[i * 3] = palette[i * 4]; plte[i * 3 + 1] = palette[i * 4 + 1]; plte[i * 3 + 2] = palette[i * 4 + 2]; if (palette[i * 4 + 3] < 255) lastAlpha = i; }
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const parts = [Uint8Array.from(PNG_SIGNATURE), chunk('IHDR', ihdr(width, height, 3)), chunk('PLTE', plte)];
  if (lastAlpha >= 0) parts.push(chunk('tRNS', palette.filter((_, i) => i % 4 === 3).subarray(0, lastAlpha + 1)));
  parts.push(chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0)));
  return concat(parts);
}

// --- pixels -----------------------------------------------------------------
export function hasAlpha(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 255) return true;
  return false;
}

// Only fully transparent / fully opaque pixels (a palette can hold that exactly).
export function alphaIsBinary(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 0 && rgba[i] !== 255) return false;
  return true;
}

export function targetSize(width, height, maxWidth) {
  if (width <= maxWidth) return { width, height };
  return { width: maxWidth, height: Math.max(1, Math.round(height * maxWidth / width)) };
}

// Area-average downscale (each output pixel = the mean of the source pixels it
// covers, alpha-weighted): sharp and alias-free for photos and text.
export function resizeRGBA({ width, height, rgba }, nw, nh) {
  if (nw === width && nh === height) return { width, height, rgba };
  const out = new Uint8Array(nw * nh * 4);
  const sx = width / nw, sy = height / nh;
  const acc = new Float64Array(nw * 5);
  for (let oy = 0; oy < nh; oy++) {
    acc.fill(0);
    const y0 = oy * sy, y1 = y0 + sy;
    for (let y = Math.floor(y0); y < Math.min(height, Math.ceil(y1)); y++) {
      const wy = Math.min(y + 1, y1) - Math.max(y, y0);
      if (wy <= 0) continue;
      for (let ox = 0; ox < nw; ox++) {
        const x0 = ox * sx, x1 = x0 + sx;
        for (let x = Math.floor(x0); x < Math.min(width, Math.ceil(x1)); x++) {
          const w = (Math.min(x + 1, x1) - Math.max(x, x0)) * wy;
          if (w <= 0) continue;
          const i = (y * width + x) * 4, a = rgba[i + 3] * w, k = ox * 5;
          acc[k] += rgba[i] * a; acc[k + 1] += rgba[i + 1] * a; acc[k + 2] += rgba[i + 2] * a; acc[k + 3] += a; acc[k + 4] += w;
        }
      }
    }
    for (let ox = 0; ox < nw; ox++) {
      const k = ox * 5, o = (oy * nw + ox) * 4, a = acc[k + 3];
      out[o] = a ? Math.round(acc[k] / a) : 0; out[o + 1] = a ? Math.round(acc[k + 1] / a) : 0; out[o + 2] = a ? Math.round(acc[k + 2] / a) : 0;
      out[o + 3] = Math.round(a / acc[k + 4]);
    }
  }
  return { width: nw, height: nh, rgba: out };
}

// PSNR (dB) over the colour channels, alpha-weighted, plus the alpha channel itself.
export function psnr(a, b) {
  let se = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) {
    const w = Math.max(a[i + 3], b[i + 3]) / 255;
    for (let c = 0; c < 3; c++) { const d = (a[i + c] - b[i + c]) * w; se += d * d; }
    const da = a[i + 3] - b[i + 3];
    se += da * da;
    n += 4;
  }
  if (!se) return Infinity;
  return 10 * Math.log10((255 * 255) / (se / n));
}

// 256-colour palette: median cut on a 5-bit histogram, refined by k-means, then
// Floyd-Steinberg dithering (serpentine). Binary alpha only: transparent pixels
// get one fully transparent palette entry.
export function quantize({ width, height, rgba }, { colors = 256, dither = true, iterations = 4 } = {}) {
  const transparent = hasAlpha(rgba);
  const maxColors = transparent ? colors - 1 : colors;
  const hist = new Uint32Array(32768);
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    hist[((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3)]++;
  }
  const bins = [];
  for (let k = 0; k < 32768; k++) if (hist[k]) bins.push(k);
  const comp = (k, c) => (c === 0 ? (k >> 10) : c === 1 ? (k >> 5) & 31 : k & 31);
  const boxStats = items => {
    let count = 0;
    const lo = [31, 31, 31], hi = [0, 0, 0], sum = [0, 0, 0], sq = [0, 0, 0];
    for (const k of items) {
      const n = hist[k];
      count += n;
      for (let c = 0; c < 3; c++) { const v = comp(k, c); if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; sum[c] += v * n; sq[c] += v * v * n; }
    }
    const variance = [0, 1, 2].map(c => sq[c] - (sum[c] * sum[c]) / Math.max(1, count));
    return { items, count, lo, hi, score: variance[0] + variance[1] + variance[2], axis: variance.indexOf(Math.max(...variance)) };
  };
  let boxes = bins.length ? [boxStats(bins)] : [];
  while (boxes.length < maxColors) {
    let pick = -1, best = 0;
    boxes.forEach((b, i) => { if (b.items.length > 1 && b.score > best) { best = b.score; pick = i; } });
    if (pick < 0) break;
    const box = boxes[pick];
    const axis = box.axis;
    const sorted = box.items.slice().sort((p, q) => comp(p, axis) - comp(q, axis));
    let half = box.count / 2, cut = 0, run = 0;
    for (; cut < sorted.length - 2; cut++) { run += hist[sorted[cut]]; if (run >= half) break; }
    boxes.splice(pick, 1, boxStats(sorted.slice(0, cut + 1)), boxStats(sorted.slice(cut + 1)));
  }
  // Exact colour means per box from the real pixels (not the 5-bit bins).
  const binBox = new Int16Array(32768).fill(-1);
  boxes.forEach((b, i) => b.items.forEach(k => { binBox[k] = i; }));
  let centers = boxes.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    const c = centers[binBox[((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3)]];
    c[0] += rgba[i]; c[1] += rgba[i + 1]; c[2] += rgba[i + 2]; c[3]++;
  }
  centers = centers.filter(c => c[3]).map(c => [c[0] / c[3], c[1] / c[3], c[2] / c[3]]);
  // k-means over a pixel sample (every 4th pixel at most ~250k samples).
  const step = Math.max(1, Math.floor(width * height / 250000)) * 4;
  for (let it = 0; it < iterations; it++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < rgba.length; i += step) {
      if (rgba[i + 3] === 0) continue;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      let bi = 0, bd = Infinity;
      for (let k = 0; k < centers.length; k++) { const c = centers[k]; const d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2; if (d < bd) { bd = d; bi = k; } }
      const s = sums[bi]; s[0] += r; s[1] += g; s[2] += b; s[3]++;
    }
    centers = centers.map((c, k) => (sums[k][3] ? [sums[k][0] / sums[k][3], sums[k][1] / sums[k][3], sums[k][2] / sums[k][3]] : c));
  }
  const n = centers.length + (transparent ? 1 : 0);
  const palette = new Uint8Array(n * 4);
  centers.forEach((c, k) => { palette[k * 4] = Math.round(c[0]); palette[k * 4 + 1] = Math.round(c[1]); palette[k * 4 + 2] = Math.round(c[2]); palette[k * 4 + 3] = 255; });
  const clearIndex = transparent ? n - 1 : -1;
  // Nearest colour, cached on 6 bits per channel.
  const cache = new Int16Array(262144).fill(-1);
  const nearest = (r, g, b) => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    if (cache[key] >= 0) return cache[key];
    let bi = 0, bd = Infinity;
    for (let k = 0; k < centers.length; k++) { const o = k * 4; const d = (r - palette[o]) ** 2 + (g - palette[o + 1]) ** 2 + (b - palette[o + 2]) ** 2; if (d < bd) { bd = d; bi = k; } }
    cache[key] = bi;
    return bi;
  };
  const indices = new Uint8Array(width * height);
  const err = dither ? [new Float32Array((width + 2) * 3), new Float32Array((width + 2) * 3)] : null;
  const clamp = v => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let y = 0; y < height; y++) {
    const ltr = y % 2 === 0;
    if (err) { const t = err[0]; err[0] = err[1]; err[1] = t; err[1].fill(0); }
    for (let s = 0; s < width; s++) {
      const x = ltr ? s : width - 1 - s;
      const p = y * width + x, i = p * 4;
      if (transparent && rgba[i + 3] === 0) { indices[p] = clearIndex; continue; }
      const e = (x + 1) * 3;
      const r = clamp(rgba[i] + (err ? err[0][e] : 0));
      const g = clamp(rgba[i + 1] + (err ? err[0][e + 1] : 0));
      const b = clamp(rgba[i + 2] + (err ? err[0][e + 2] : 0));
      const k = nearest(r | 0, g | 0, b | 0);
      indices[p] = k;
      if (err) {
        const dir = ltr ? 1 : -1;
        const dr = r - palette[k * 4], dg = g - palette[k * 4 + 1], db = b - palette[k * 4 + 2];
        const add = (row, xx, f) => { const q = (xx + 1) * 3; if (xx < 0 || xx >= width) return; row[q] += dr * f; row[q + 1] += dg * f; row[q + 2] += db * f; };
        add(err[0], x + dir, 7 / 16); add(err[1], x - dir, 3 / 16); add(err[1], x, 5 / 16); add(err[1], x + dir, 1 / 16);
      }
    }
  }
  return { width, height, palette, indices };
}

export function expandIndexed({ width, height, palette, indices }) {
  const rgba = new Uint8Array(width * height * 4);
  for (let p = 0; p < indices.length; p++) { const k = indices[p] * 4; rgba.set(palette.subarray(k, k + 4), p * 4); }
  return { width, height, rgba };
}

// One image in, the smallest visually-lossless PNG at email width out.
export async function reencode(decoded, { maxWidth = DEFAULTS.maxWidth, minPsnr = DEFAULTS.minPsnr } = {}, deflate) {
  const size = targetSize(decoded.width, decoded.height, maxWidth);
  const scaled = resizeRGBA(decoded, size.width, size.height);
  const truecolor = await encodePngTruecolor(scaled, deflate);
  let best = { bytes: truecolor, method: 'png-truecolor', psnr: size.width === decoded.width ? Infinity : null };
  if (alphaIsBinary(scaled.rgba)) {
    const q = quantize(scaled);
    const score = psnr(scaled.rgba, expandIndexed(q).rgba);
    if (score >= minPsnr) {
      const indexed = await encodePngIndexed(q, deflate);
      if (indexed.length < best.bytes.length) best = { bytes: indexed, method: 'png-palette', psnr: Math.round(score * 10) / 10 };
    } else {
      best.paletteRejected = Math.round(score * 10) / 10;
    }
  }
  return { ...best, width: size.width, height: size.height, from: { width: decoded.width, height: decoded.height } };
}

// --- the run ----------------------------------------------------------------
// io: {
//   list()                      -> [{ path, size?, type? }]   (candidates)
//   head(path, { fresh })       -> { size, type } | null       (public URL HEAD)
//   download(path)              -> Uint8Array                  (public URL GET)
//   upload(path, bytes, { contentType, upsert, cacheControl }) -> void (throws on error)
//   deflate(bytes), inflate(bytes) -> Uint8Array (zlib format)
// }
// mode: 'dry' (default: list + estimate, no writes) | 'apply' | 'restore'.
export function eligible(path, opts = DEFAULTS) {
  const p = String(path || '');
  if (!p || p.endsWith('/')) return false;
  if ((opts.exclude || []).some(prefix => p.startsWith(prefix))) return false;
  if (opts.prefixes && opts.prefixes.length) return opts.prefixes.some(prefix => p.startsWith(prefix));
  return /^\d{4}\/\d{2}\//.test(p);
}

export const backupPath = (path, opts = DEFAULTS) => `${opts.backupPrefix || 'backup/'}${path}`;

const kb = n => `${Math.round(n / 1024)} KB`;

export async function run(io, options = {}, log = () => {}) {
  const opts = { ...DEFAULTS, ...options };
  const mode = opts.mode || 'dry';
  const report = { mode, items: [], totals: { before: 0, after: 0, count: 0 }, errors: [] };
  const listed = await io.list(opts);
  const seen = new Set();
  const candidates = [];
  for (const item of listed) {
    if (!item || seen.has(item.path) || !eligible(item.path, opts)) continue;
    seen.add(item.path);
    let { size, type } = item;
    if (size == null || !type) {
      const h = await io.head(item.path, {});
      if (!h) { report.errors.push({ path: item.path, error: 'not found' }); continue; }
      size = h.size; type = h.type;
    }
    if (mode !== 'restore' && (!/png/i.test(type || '') || size < opts.minBytes)) continue;
    candidates.push({ path: item.path, size, type });
  }
  candidates.sort((a, b) => b.size - a.size);
  if (opts.limit) candidates.splice(opts.limit);
  log(`${candidates.length} object(s) to ${mode === 'restore' ? 'restore' : 'shrink'} in ${opts.bucket}`);

  if (mode === 'restore') {
    for (const c of candidates) {
      const item = { path: c.path, before: c.size };
      try {
        const b = await io.head(backupPath(c.path, opts), { fresh: true });
        if (!b) { item.status = 'no backup'; report.items.push(item); continue; }
        item.after = b.size;
        if (opts.apply) {
          const bytes = await io.download(backupPath(c.path, opts));
          await io.upload(c.path, bytes, { contentType: b.type, upsert: true, cacheControl: '31536000' });
          const v = await io.head(c.path, { fresh: true });
          item.status = v && v.size === bytes.length ? 'restored' : 'restored (verify failed)';
        } else item.status = 'would restore';
      } catch (error) { item.status = 'error'; item.error = String(error.message || error); report.errors.push({ path: c.path, error: item.error }); }
      report.items.push(item);
      log(`${item.status}: ${c.path}`);
    }
    return report;
  }

  for (const c of candidates) {
    const item = { path: c.path, type: c.type, before: c.size };
    report.items.push(item);
    try {
      const original = await io.download(c.path);
      if (!isPng(original)) { item.status = 'skipped: not PNG bytes'; continue; }
      const decoded = await decodePng(original, io.inflate);
      const out = await reencode(decoded, opts, io.deflate);
      Object.assign(item, { after: out.bytes.length, method: out.method, psnr: out.psnr, from: `${out.from.width}x${out.from.height}`, to: `${out.width}x${out.height}` });
      if (out.paletteRejected) item.paletteRejected = out.paletteRejected;
      if (out.bytes.length > original.length * (1 - opts.minSaving)) { item.status = 'skipped: saving too small'; continue; }
      report.totals.before += original.length;
      report.totals.after += out.bytes.length;
      report.totals.count++;
      if (mode !== 'apply') { item.status = 'would shrink'; log(`${c.path}: ${kb(original.length)} -> ${kb(out.bytes.length)} (${out.method}, ${item.to})`); continue; }
      // 1. Backup first (never overwritten: an existing backup is the real original).
      const bp = backupPath(c.path, opts);
      let backup = await io.head(bp, { fresh: true });
      if (!backup) {
        await io.upload(bp, original, { contentType: c.type, upsert: false, cacheControl: '31536000' });
        backup = await io.head(bp, { fresh: true });
      }
      if (!backup || backup.size < original.length) throw new Error('backup missing or smaller than expected: original NOT replaced');
      // Permission probe (once): overwrite the backup with its own bytes. A session
      // without the UPDATE policy fails here, before any original is touched.
      if (opts.probeOverwrite && !report.probed) {
        report.probed = true;
        await io.upload(bp, original, { contentType: c.type, upsert: true, cacheControl: '31536000' });
      }
      // 2. Replace in place: same path, same content type.
      await io.upload(c.path, out.bytes, { contentType: c.type, upsert: true, cacheControl: '31536000' });
      // 3. Verify (cache-busted HEAD): new size and the same content type.
      const v = await io.head(c.path, { fresh: true });
      if (!v || v.size !== out.bytes.length || String(v.type).split(';')[0] !== String(c.type).split(';')[0]) throw new Error(`verify failed (got ${v ? `${v.size} ${v.type}` : 'nothing'})`);
      item.status = 'shrunk';
      item.backup = bp;
      log(`shrunk ${c.path}: ${kb(original.length)} -> ${kb(out.bytes.length)} (backup ${bp})`);
    } catch (error) {
      item.status = 'error';
      item.error = String(error.message || error);
      report.errors.push({ path: c.path, error: item.error });
      log(`ERROR ${c.path}: ${item.error}`);
      if (mode === 'apply' && /row-level security|unauthori[sz]ed|403|policy/i.test(item.error)) { report.stoppedOnPermission = true; break; }
    }
  }
  const t = report.totals;
  report.summary = `${t.count} file(s): ${kb(t.before)} -> ${kb(t.after)}${t.before ? ` (${Math.round((1 - t.after / t.before) * 100)}% smaller)` : ''}`;
  log(report.summary);
  return report;
}
