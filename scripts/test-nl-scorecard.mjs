// NFL Scorecard "Cut out + ES black & white", offline.
// Part A: fi-render.js with a see-through GPT image guide (a small licensed ES
// fixture: Patrick Queen, Steelers, and its real GPT Image 2.6 Sunburst cut-out,
// 240 px wide) and placeCutout's layouts on synthetic cut-outs.
// Part B: /api/fi-restyle op 'cutout' with global fetch stubbed (Supabase auth,
// caps, ES CDN, Gateway). Never calls the Gateway.
// Part C: wiring (template flag, page script, cache keys, nl-cutout.js links).
// Run: perl -e 'alarm 300; exec @ARGV' node scripts/test-nl-scorecard.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok   ${name}`);
}

// ─── Part A: fi-render.js ───────────────────────────────────────────────
const F = require(path.join(root, 'fi-render.js'));
function fixture(name) {
  const buf = zlib.gunzipSync(readFileSync(path.join(root, 'scripts/fixtures/fi', `${name}.rgba.gz`)));
  const width = buf.readUInt32LE(0);
  const height = buf.readUInt32LE(4);
  return { width, height, data: new Uint8ClampedArray(buf.buffer.slice(buf.byteOffset + 8, buf.byteOffset + 8 + width * height * 4)) };
}
const queenSrc = fixture('queen-src');
const queenGpt = fixture('queen-gpt');

// A see-through cut-out: an opaque rectangle (x0..x1, y0..y1) in a clear image.
function cutout(w, h, [x0, y0, x1, y1], rgb = [200, 40, 40]) {
  const img = F.makeImage(w, h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * w + x) * 4;
    img.data[i] = rgb[0]; img.data[i + 1] = rgb[1] + (y % 7); img.data[i + 2] = rgb[2]; img.data[i + 3] = 255;
  }
  return img;
}
const alphaAt = (img, x, y) => img.data[(y * img.width + x) * 4 + 3];

await check('a see-through GPT guide is its own silhouette (no grey flood fill)', () => {
  assert.equal(F.hasTransparency(queenGpt), true);
  assert.equal(F.hasTransparency(queenSrc), false, 'an opaque photo has no cut-out of its own');
  const sil = F.alphaSilhouette(queenGpt);
  assert.ok(sil.removedShare > 0.3 && sil.removedShare < 0.9, `background share ${sil.removedShare}`);
  assert.ok([...sil.alpha].every(v => v === 0 || v === 255), 'hard alpha');
});

await check('real fixture: the GPT guide lines up with the photo (s = 1, no shift), kit kept, people only', () => {
  const prep = F.prepareSubject({ src: queenSrc, ai: queenGpt });
  assert.equal(prep.guide, 'alpha');
  assert.equal(prep.aligned, true, `aligned (score ${prep.score})`);
  assert.ok(prep.score >= 0.85, `line-up score ${prep.score}`);
  assert.ok(Math.abs(prep.reg.s - 1) < 0.02 && Math.abs(prep.reg.dx) < 0.01 && Math.abs(prep.reg.dy) < 0.01, `no reframe ${JSON.stringify(prep.reg)}`);
  assert.ok(prep.keepShare > 0.02 && prep.keepShare < 0.4, `gold kit kept, black kit and skin grey (${prep.keepShare})`);
  let inside = 0;
  for (let p = 0; p < prep.alpha.length; p++) if (prep.alpha[p] > 128) inside++;
  const share = inside / prep.alpha.length;
  assert.ok(share > 0.1 && share < 0.7, `cut-out share ${share}`);
});

await check('original mode: every visible pixel is the graded photo, never the AI image (faces never redrawn)', () => {
  const prep = F.prepareSubject({ src: queenSrc, ai: queenGpt });
  const r = F.renderSubject({ src: queenSrc, ai: queenGpt, prepared: prep, mode: 'original', preset: 'es' });
  assert.equal(r.mode, 'original');
  const expected = F.gradeWithKeep(queenSrc, prep.keep, prep.alpha, 'es');
  let compared = 0; let same = 0;
  for (let p = 0; p < prep.alpha.length; p++) {
    if (r.img.data[p * 4 + 3] < 250) continue; // the edge ring is defringed from inside pixels
    compared++;
    const i = p * 4;
    if (Math.abs(r.img.data[i] - expected.data[i]) <= 1 && Math.abs(r.img.data[i + 1] - expected.data[i + 1]) <= 1 && Math.abs(r.img.data[i + 2] - expected.data[i + 2]) <= 1) same++;
  }
  assert.ok(compared > 1000 && same === compared, `${same} / ${compared} inside pixels are the graded photo`);
});

await check('placeCutout: an upper-body shot fills the height with heads near the top; a short one runs its last row to the bottom edge', () => {
  // Bodies run off the photo's bottom edge (open), centred, clear of the sides.
  const tall = F.placeCutout(cutout(800, 600, [300, 80, 500, 600]), { width: 1425, height: 663 });
  assert.equal(tall.cut.bottom, true);
  assert.ok(Math.abs(tall.box.y - 0.03 * 663) < 1, `heads near the top (${tall.box.y})`);
  assert.ok(tall.box.y + tall.box.h >= 662, 'fills the height');
  assert.equal(tall.extended, false);
  assert.ok(Math.abs(tall.box.x + tall.box.w / 2 - 712.5) < 1, 'centred');
  // A wide group stops short of the bottom: the last row continues, opaque.
  const wide = F.placeCutout(cutout(600, 200, [40, 100, 560, 200]), { width: 1425, height: 663 });
  assert.equal(wide.extended, true);
  const endY = Math.ceil(wide.box.y + wide.box.h);
  assert.ok(endY < 600, `bodies end at ${endY}`);
  const x = Math.round(wide.box.x + wide.box.w / 2);
  assert.equal(alphaAt(wide.image, x, 662), 255, 'extension reaches the bottom edge');
  assert.equal(alphaAt(wide.image, x, endY + 20), 255, 'opaque below the bodies');
  const left = Math.floor(wide.box.x) - 3;
  assert.equal(alphaAt(wide.image, left, 662), 0, 'nothing outside the bodies');
  const a = (wide.image.width * 640 + x) * 4; const b = (wide.image.width * 662 + x) * 4;
  assert.deepEqual([...wide.image.data.slice(a, a + 3)], [...wide.image.data.slice(b, b + 3)], 'one repeated row');
});

await check('placeCutout: a whole person stands on the bottom edge; side and top cuts run off that edge of the slot', () => {
  const whole = F.placeCutout(cutout(800, 800, [300, 80, 500, 720]), { width: 1425, height: 663 });
  assert.equal(whole.cut.bottom, false);
  assert.equal(whole.extended, false);
  assert.ok(Math.abs(whole.box.y + whole.box.h - 663) < 1, 'feet on the bottom edge');
  // A wide group cut by one side runs off that edge (it stays near the centre).
  const right = F.placeCutout(cutout(1000, 600, [50, 100, 1000, 600]), { width: 1425, height: 663 });
  assert.equal(right.cut.right, true);
  assert.equal(right.fade, '');
  assert.ok(Math.abs(right.box.x + right.box.w - 1425) < 1, 'runs off the right edge');
  const leftCut = F.placeCutout(cutout(1000, 600, [0, 100, 950, 600]), { width: 1425, height: 663 });
  assert.ok(Math.abs(leftCut.box.x) < 1 && leftCut.fade === '', 'runs off the left edge');
  // A narrow one would end up far off the card: centred, the cut side fades out.
  const narrow = F.placeCutout(cutout(400, 300, [200, 40, 400, 300]), { width: 1425, height: 663 });
  assert.equal(narrow.fade, 'right');
  assert.ok(Math.abs(narrow.box.x + narrow.box.w / 2 - 712.5) < 1, `centred (${JSON.stringify(narrow.box)})`);
  const edgeX = Math.floor(narrow.box.x + narrow.box.w) - 2; const midX = Math.round(narrow.box.x + narrow.box.w / 2);
  assert.ok(alphaAt(narrow.image, edgeX, 400) < 40 && alphaAt(narrow.image, midX, 400) === 255, 'the cut edge fades, the middle stays solid');
  const both = F.placeCutout(cutout(800, 600, [0, 0, 800, 600]), { width: 1425, height: 663 });
  assert.equal(both.cut.left && both.cut.right && both.cut.top, true);
  assert.ok(both.box.w >= 1424 && Math.abs(both.box.x) < 1 && Math.abs(both.box.y) < 1, `fills the width from the top (${JSON.stringify(both.box)})`);
  assert.equal(alphaAt(both.image, 2, 2), 255, 'no gap at the top-left corner');
  assert.equal(F.placeCutout(F.makeImage(50, 50), { width: 100, height: 50 }), null, 'empty cut-out');
});

await check('placeCutout: enlargement is capped at 2x and flagged soft past 1.6x', () => {
  const small = F.placeCutout(cutout(100, 60, [40, 10, 60, 60]), { width: 1425, height: 663 });
  assert.ok(small.scale <= 2 + 1e-9, `scale ${small.scale}`);
  assert.equal(small.upscale, true);
  assert.equal(small.extended, true, 'capped short of the bottom: the row runs on');
});

// A photo plane with a sharp (checker) or flat (smooth) texture.
function photo(w, h, sharpBox) {
  const img = F.makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inSharp = sharpBox && x >= sharpBox[0] && x < sharpBox[2] && y >= sharpBox[1] && y < sharpBox[3];
    const v = inSharp ? (((x >> 1) + (y >> 1)) % 2 ? 230 : 30) : 120 + Math.round(10 * Math.sin(x / 40));
    img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  return img;
}
function paint(img, [x0, y0, x1, y1], a = 255) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data[(y * img.width + x) * 4 + 3] = a;
}
const countOn = img => { let n = 0; for (let p = 3; p < img.data.length; p += 4) if (img.data[p] >= 128) n++; return n; };

await check('tidyCutout: a big blurred body cut by the photo edge is dropped; the sharp group stays', () => {
  const W = 400; const H = 300;
  const src = photo(W, H, [160, 40, 360, 300]);
  const cut = { width: W, height: H, data: new Uint8ClampedArray(src.data) };
  for (let p = 3; p < cut.data.length; p += 4) cut.data[p] = 0;
  paint(cut, [160, 40, 360, 300]); // sharp group
  paint(cut, [0, 0, 100, 300]); // flat (out of focus), cut by the left and top edges
  paint(cut, [100, 150, 160, 170]); // the soft arm that joins them
  const t = F.tidyCutout(cut, { src });
  assert.ok(t.soft > 0.2, `soft share ${t.soft}`);
  assert.equal(alphaAt(t.img, 40, 150), 0, 'blurred body gone');
  assert.equal(alphaAt(t.img, 260, 150), 255, 'sharp group kept');
  const box = F.maskBox(t.img);
  assert.ok(box.x >= 150, `cut-out now starts at the group (${box.x})`);
  // No src: nothing is judged soft.
  assert.equal(F.tidyCutout(cut).soft, 0);
});

await check('tidyCutout: specks dropped, thin gaps closed, small holes filled (no background showing through)', () => {
  const W = 400; const H = 300;
  const img = F.makeImage(W, H, [90, 90, 90, 0]);
  paint(img, [100, 50, 300, 300]); // body
  paint(img, [150, 120, 154, 124], 0); // a 4x4 hole inside
  paint(img, [300, 100, 340, 104]); paint(img, [342, 100, 380, 104]); // a bar with a 2 px break
  paint(img, [20, 20, 23, 23]); paint(img, [60, 30, 62, 33]); // specks
  const t = F.tidyCutout(img);
  assert.equal(alphaAt(t.img, 21, 21), 0, 'speck dropped');
  assert.equal(alphaAt(t.img, 61, 31), 0, 'speck dropped');
  assert.ok(t.specks >= 2, `specks ${t.specks}`);
  assert.equal(alphaAt(t.img, 151, 121), 255, 'small hole filled');
  assert.ok(t.holes >= 1);
  assert.equal(alphaAt(t.img, 341, 101), 255, 'the bar bridges its break');
  const P = F.pieces(Uint8Array.from({ length: W * H }, (_, p) => (t.img.data[p * 4 + 3] >= 128 ? 1 : 0)), W, H);
  assert.equal(P.sizes.length - 1, 1, 'one piece, no islands');
});

await check('placeCutout with the card: a second person mostly behind it is dropped, the main one centred on the card', () => {
  const card = { x: 152, y: 435, w: 1121, h: 177 };
  const img = F.makeImage(1200, 800);
  paint(img, [700, 60, 900, 800]); // main player, bodies off the bottom
  paint(img, [300, 560, 420, 800]); // a second one, low in the frame
  const placed = F.placeCutout(img, { width: 1425, height: 663, cover: card });
  assert.equal(placed.dropped, 1);
  assert.ok(Math.abs(placed.box.x + placed.box.w / 2 - (card.x + card.w / 2)) < 1, `centred on the card (${JSON.stringify(placed.box)})`);
  // Without the card both stay.
  assert.equal(F.placeCutout(img, { width: 1425, height: 663 }).dropped, 0);
  // Two people both well above the card: both kept.
  const two = F.makeImage(1200, 800);
  paint(two, [300, 60, 500, 800]); paint(two, [700, 80, 900, 800]);
  assert.equal(F.placeCutout(two, { width: 1425, height: 663, cover: card }).dropped, 0);
  // A group as wide as the slot is flagged (a tighter photo looks better).
  const wide = F.placeCutout(cutout(1600, 500, [10, 40, 1590, 500]), { width: 1425, height: 663 });
  assert.equal(wide.wide, true);
  assert.equal(F.placeCutout(cutout(800, 600, [300, 80, 500, 600]), { width: 1425, height: 663 }).wide, false);
});

await check('newsletter extras on the real fixture: thin parts kept, decal colour firmed, Hero FI defaults unchanged', () => {
  const base = F.prepareSubject({ src: queenSrc, ai: queenGpt });
  const thin = F.prepareSubject({ src: queenSrc, ai: queenGpt, thin: true });
  let a = 0; let b = 0; let lost = 0;
  for (let p = 0; p < base.alpha.length; p++) { if (base.alpha[p] >= 128) a++; if (thin.alpha[p] >= 128) b++; if (base.alpha[p] >= 128 && thin.alpha[p] < 128) lost++; }
  assert.ok(b >= a && lost === 0, `thin only adds (${a} -> ${b})`);
  // firmKeep: a strong red ring with a grey-kept gap gets filled; skin does not.
  const W = 60; const H = 40;
  const src = F.makeImage(W, H, [210, 40, 50, 255]);
  for (let y = 0; y < H; y++) for (let x = 40; x < W; x++) { const i = (y * W + x) * 4; src.data[i] = 200; src.data[i + 1] = 150; src.data[i + 2] = 120; }
  const keep = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) keep[y * W + x] = (x < 14 || (x > 16 && x < 30)) ? 255 : 0;
  F.firmKeep(src, keep, null);
  assert.equal(keep[20 * W + 15], 255, 'the gap in the red decal is kept');
  assert.equal(keep[20 * W + 50], 0, 'skin-toned pixels stay grey');
});

await check('Hero FI (grey Gemini guide) path is unchanged: a fixture still lines up with the flood fill', () => {
  const src = fixture('manning-src');
  const ai = fixture('manning-ai');
  assert.equal(F.hasTransparency(ai), false);
  const prep = F.prepareSubject({ src, ai });
  assert.equal(prep.guide, 'grey');
  assert.equal(prep.aligned, true);
});

// Photo shapes (2026-12-24 production report: "The AI cut-out did not line
// up with this photo"). Real GPT Image 2.6 Sunburst outputs of licensed ES
// photos, 240 px wide. A GPT image edit draws the photo into the size it is
// asked for; a photo of another shape came back recomposed.
const NL = { thin: true, wide: true, minScore: 0.75, mono: true };

await check('shape: a 2.4:1 photo asked at 1536x1024 came back recomposed (no line-up, even with the wide search); asked at its own shape (1920x800) it lines up 1:1', () => {
  const src = fixture('wide-src');
  const wrong = F.prepareSubject({ src, ai: fixture('wide-gpt-1536x1024'), ...NL });
  assert.equal(wrong.aligned, false, `recomposed guide is refused (score ${wrong.score})`);
  assert.equal(wrong.alpha, null, 'no cut-out from a guide that does not fit the photo');
  assert.ok(wrong.score < 0.6, `${wrong.score}`);
  const right = F.prepareSubject({ src, ai: fixture('wide-gpt'), ...NL });
  assert.equal(right.aligned, true);
  assert.ok(right.score >= 0.85, `${right.score}`);
  assert.ok(Math.abs(right.reg.s - 1) < 0.02 && Math.abs(right.reg.dx) < 0.01 && Math.abs(right.reg.dy) < 0.01, JSON.stringify(right.reg));
});

await check('shape: a small portrait upload sent enlarged lines up; sent at its own small size the model redrew the pose and the newsletter refuses it (Hero FI threshold would not)', () => {
  const src = fixture('portrait-src');
  const good = F.prepareSubject({ src, ai: fixture('portrait-gpt'), ...NL });
  assert.equal(good.aligned, true, `${good.score}`);
  assert.ok(good.score >= 0.8 && Math.abs(good.reg.s - 1) < 0.03, JSON.stringify(good.reg));
  const redrawn = fixture('portrait-gpt-small-input');
  const strict = F.prepareSubject({ src, ai: redrawn, ...NL });
  assert.equal(strict.aligned, false, `redrawn pose refused (score ${strict.score})`);
  assert.ok(strict.score > 0.6 && strict.score < 0.75, `${strict.score}`);
  assert.equal(F.prepareSubject({ src, ai: redrawn }).aligned, true, 'Hero FI defaults (min 0.6) are unchanged');
});

await check('shape: a sepia photo (square) is cut out whole and stays black and white; the AI-invented colour does not punch holes', () => {
  const src = fixture('sepia-src');
  const ai = fixture('sepia-gpt');
  const nl = F.prepareSubject({ src, ai, ...NL });
  assert.equal(nl.aligned, true);
  assert.equal(nl.mono, true);
  assert.equal(nl.residueShare, 0);
  assert.equal(nl.keepShare, 0, 'no kept colour');
  const hero = F.prepareSubject({ src, ai });
  assert.ok(hero.residueShare > 0.01, `Hero FI defaults unchanged (residue ${hero.residueShare})`);
  assert.ok(!hero.mono);
  let nlIn = 0; let heroIn = 0;
  for (let p = 0; p < nl.alpha.length; p++) { if (nl.alpha[p] > 128) nlIn++; if (hero.alpha[p] > 128) heroIn++; }
  assert.ok(nlIn > heroIn * 1.04, `the players stay whole (${nlIn} vs ${heroIn})`);
  for (const name of ['queen', 'wide', 'portrait']) {
    const p = F.prepareSubject({ src: fixture(`${name}-src`), ai: fixture(`${name}-gpt`), ...NL });
    assert.ok(!p.mono, `${name}: a colour photo keeps its kit colour`);
  }
});

await check('shape: the wide search finds a guide the model zoomed 1.4x and shifted (saved before sizes followed the photo); Hero FI does not search wide', () => {
  // The real Queen guide, zoomed 1.4x about a point left of centre, same size.
  const g = queenGpt;
  const zoomed = F.makeImage(g.width, g.height);
  zoomed.data.fill(0);
  const k = 1.4; const cx = g.width * 0.42; const cy = g.height * 0.5;
  for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) {
    const sx = Math.round(cx + (x - cx) / k); const sy = Math.round(cy + (y - cy) / k);
    if (sx < 0 || sy < 0 || sx >= g.width || sy >= g.height) continue;
    zoomed.data.set(g.data.subarray((sy * g.width + sx) * 4, (sy * g.width + sx) * 4 + 4), (y * g.width + x) * 4);
  }
  const hero = F.prepareSubject({ src: queenSrc, ai: zoomed });
  assert.equal(hero.aligned, false, `usual search misses it (${hero.score})`);
  const nl = F.prepareSubject({ src: queenSrc, ai: zoomed, ...NL });
  assert.equal(nl.aligned, true, `wide search finds it (${nl.score})`);
  assert.equal(nl.wide, true);
  assert.ok(Math.abs(nl.reg.s - k) < 0.05, JSON.stringify(nl.reg));
});

await check('shape: a guide zoomed 1.3x (usual search 0.6-0.75, below the newsletter minScore) still gets the wide search and lines up', () => {
  // The usual search scores this ~0.6: above ALIGN_MIN, below 0.75. The wide
  // search must run against the newsletter's own minScore, not ALIGN_MIN.
  const g = queenGpt;
  const zoomed = F.makeImage(g.width, g.height);
  zoomed.data.fill(0);
  const k = 1.3; const cx = g.width / 2; const cy = g.height / 2;
  for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) {
    const sx = Math.round(cx + (x - cx) / k); const sy = Math.round(cy + (y - cy) / k);
    if (sx < 0 || sy < 0 || sx >= g.width || sy >= g.height) continue;
    zoomed.data.set(g.data.subarray((sy * g.width + sx) * 4, (sy * g.width + sx) * 4 + 4), (y * g.width + x) * 4);
  }
  const usual = F.prepareSubject({ src: queenSrc, ai: zoomed, ...NL, wide: false });
  assert.ok(usual.score >= F.ALIGN_MIN && usual.score < 0.75, `usual search lands between ALIGN_MIN and 0.75 (${usual.score})`);
  assert.equal(usual.aligned, false);
  const nl = F.prepareSubject({ src: queenSrc, ai: zoomed, ...NL });
  assert.equal(nl.aligned, true, `wide search finds it (${nl.score})`);
  assert.equal(nl.wide, true);
  assert.ok(Math.abs(nl.reg.s - k) < 0.05, JSON.stringify(nl.reg));
  // Hero FI (default minScore = ALIGN_MIN, wide off) is unchanged.
  const hero = F.prepareSubject({ src: queenSrc, ai: zoomed });
  assert.equal(hero.wide, undefined);
});

// ─── Part B: /api/fi-restyle op 'cutout' ────────────────────────────────
process.env.SUPABASE_URL = 'https://db.example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'pk-test';
const KEY_SENTINEL = 'gw-SECRET-sentinel-456';
process.env.AI_GATEWAY_API_KEY = KEY_SENTINEL;
for (const name of ['GENERATE_AI', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'SUPABASE_SERVICE_ROLE_KEY', 'FRAMEUP_AI_SHARED_CACHE', 'AI_FAIL_CLOSED', 'AI_ECONOMY', 'AI_ROUTING', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'VERCEL', 'NETLIFY', 'AWS_LAMBDA_FUNCTION_NAME', 'FRAMEUP_FI', 'FRAMEUP_NL_CUTOUT', 'AI_NL_CUTOUT_MODEL']) delete process.env[name];

const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, 0x4A, 0x46, 0x49, 0x46, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3]).toString('base64');
let weeklyUsd = 0;
let gatewayCalls = [];
let usageRows = [];
let cdnCalls = 0;
let gatewayReply;
let gatewayHang = false;
const okReply = () => ({ status: 200, body: { created: 1, data: [{ b64_json: PNG_B64 }], usage: { input_tokens: 1249, output_tokens: 1132 }, providerMetadata: { gateway: { cost: '0.043445' } } } });
const jsonReply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  const auth = String(options.headers?.Authorization || options.headers?.authorization || '');
  if (href === 'https://db.example.supabase.co/auth/v1/user') {
    if (auth === 'Bearer admin-tok') return jsonReply(200, { id: 'a', email: 'admin@essentiallysports.com' });
    if (auth === 'Bearer user-tok') return jsonReply(200, { id: 'u', email: 'designer@essentiallysports.com' });
    if (auth === 'Bearer outside-tok') return jsonReply(200, { id: 'o', email: 'someone@gmail.com' });
    return jsonReply(401, { error: 'bad token' });
  }
  if (href.endsWith('/rest/v1/rpc/is_es_designer_admin')) return jsonReply(200, auth === 'Bearer admin-tok');
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_calls_last_hour')) return jsonReply(200, 0);
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_spend')) return jsonReply(200, [{ total_usd: weeklyUsd }]);
  if (href.endsWith('/rest/v1/rpc/frameup_team_ai_spend')) return jsonReply(200, [{ total_usd: 0 }]);
  if (href.includes('/rest/v1/frameup_ai_usage')) { usageRows.push(JSON.parse(options.body)); return new Response('', { status: 201 }); }
  if (href.startsWith('https://image-cdn.essentiallysports.com/')) { cdnCalls++; return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } }); }
  if (href.startsWith('https://ai-gateway.vercel.sh/')) {
    const body = JSON.parse(options.body);
    gatewayCalls.push({ href, body });
    if (gatewayHang) {
      return new Promise((_, reject) => {
        const signal = options.signal;
        const fail = () => reject(signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) fail(); else signal?.addEventListener('abort', fail, { once: true });
      });
    }
    const reply = gatewayReply(body);
    return jsonReply(reply.status, reply.body);
  }
  throw new Error(`unexpected fetch ${href}`);
};
const logs = [];
for (const level of ['log', 'warn', 'error']) {
  const original = console[level];
  console[level] = (...args) => { logs.push(args.map(String).join(' ')); if (level === 'log') original(...args); };
}
const FI = require(path.join(root, 'netlify/functions/fi-restyle.js'));
const T = FI._test;
const bodies = [];
async function call({ method = 'POST', token = 'user-tok', body = null } = {}) {
  const res = await FI.handler({ httpMethod: method, headers: token ? { authorization: `Bearer ${token}` } : {}, queryStringParameters: {}, body: body == null ? null : JSON.stringify(body) });
  bodies.push(res.body || '');
  return { ...res, json: res.body ? JSON.parse(res.body) : null };
}
function fresh() { gatewayCalls = []; usageRows = []; cdnCalls = 0; weeklyUsd = 0; T.cache.clear(); T.recent.clear(); gatewayHang = false; gatewayReply = okReply; }
const ES_PHOTO = 'https://image-cdn.essentiallysports.com/wp-content/uploads/test-scorecard.jpg';

await check('cut-out: any ES person (not admin-only like Hero FI); 401 without a session, non-ES refused', async () => {
  fresh();
  assert.equal((await call({ token: '', body: { op: 'cutout', imageUrl: ES_PHOTO } })).statusCode, 401);
  const outside = await call({ token: 'outside-tok', body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.ok([401, 403].includes(outside.statusCode));
  const user = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(user.statusCode, 200, user.body);
  const hero = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(hero.statusCode, 403, 'Hero FI restyle stays admin-only');
  assert.equal(T.FI_ACCESS, 'admins');
  assert.equal(T.CUTOUT.access, true);
});

await check('cut-out: one GPT image edit, see-through PNG, high input fidelity, size from the photo shape', async () => {
  fresh();
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json.image, `data:image/png;base64,${PNG_B64}`);
  assert.equal(res.json.model, 'openai/gpt-image-2.6-sunburst');
  assert.equal(res.json.cached, false);
  assert.match(res.json.disclosure, /every pixel shown is from the photo/);
  assert.equal(cdnCalls, 1, 'the server fetches the ES photo itself');
  assert.equal(gatewayCalls.length, 1);
  const { href, body } = gatewayCalls[0];
  assert.match(href, /\/images\/edits$/);
  assert.equal(body.model, 'openai/gpt-image-2.6-sunburst');
  assert.equal(body.background, 'transparent');
  assert.equal(body.output_format, 'png');
  assert.equal(body.input_fidelity, 'high');
  assert.equal(body.quality, 'medium');
  assert.equal(body.size, '1536x1024');
  assert.match(body.images[0].image_url, /^data:image\/jpeg;base64,/);
  assert.match(body.prompt, /Keep the same people, poses, framing/);
  assert.match(body.prompt, /fully transparent/);
  assert.match(body.prompt, /helmet shells/);
  assert.match(body.prompt, /blurred or out of focus/, 'v2: blurred people are left out');
  assert.equal(T.CUTOUT.promptVersion, 'nl-cutout-2');
  assert.equal(T.cutoutSize(0.667), '1024x1536');
  assert.equal(T.cutoutSize(1), '1024x1024');
  assert.equal(T.cutoutSize(1.5), '1536x1024');
  assert.equal(T.cutoutSize('x'), '1536x1024');
});

await check('cut-out size: the photo\'s own shape (sides in steps of 16, about 1536 x 1024 pixels, within 3:1)', async () => {
  assert.equal(T.cutoutSize(2.4), '1920x800', 'the size that kept a 2.4:1 photo 1:1');
  assert.equal(T.cutoutSize(1.333), '1472x1104');
  assert.equal(T.cutoutSize(0.619), '992x1600');
  for (const a of [0.4, 0.5625, 0.619, 0.75, 0.9, 1.1, 1.25, 1.333, 1.676, 1.778, 2, 2.15, 2.4, 2.9]) {
    const [w, h] = T.cutoutSize(a).split('x').map(Number);
    assert.ok(w % 16 === 0 && h % 16 === 0 && w <= 3840 && h <= 3840, `${a}: ${w}x${h}`);
    assert.ok(Math.abs(Math.log(w / h / a)) < 0.006, `${a}: shape ${w / h}`);
    assert.ok(w * h >= 0.85 * T.CUTOUT_AREA && w * h <= 1.05 * T.CUTOUT_AREA, `${a}: area ${w * h}`);
  }
  assert.equal(T.cutoutSize(5), '2160x720', 'wider than 3:1 is held at 3:1');
  assert.equal(T.cutoutSize(0.1), '720x2160');
  fresh();
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 2.4 } });
  assert.equal(gatewayCalls[0].body.size, '1920x800', 'the Gateway is asked for the photo\'s shape');
  assert.equal(res.json.size, '1920x800');
  const again = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 2.4 } });
  assert.equal(again.json.cached, true);
  assert.equal(again.json.size, '1920x800');
  assert.equal(gatewayCalls.length, 1, 'paid once');
});

await check('cut-out cost: the Gateway cost from providerMetadata, logged as fi-cutout (counts in the weekly caps)', async () => {
  fresh();
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(res.json.costUsd, 0.043445);
  const row = usageRows.find(r => r.feature === 'fi-cutout' && r.ok);
  assert.ok(row, 'usage row');
  assert.equal(row.cost_usd, 0.043445);
  assert.equal(row.images, 1);
  assert.equal(row.user_email, 'designer@essentiallysports.com');
  gatewayReply = () => ({ status: 200, body: { data: [{ b64_json: PNG_B64 }] } });
  T.cache.clear();
  const listed = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(listed.json.costUsd, 0.044, 'list price when the Gateway gives no cost');
});

await check('cut-out cache: the same photo and shape is free the second time (no Gateway call, not counted)', async () => {
  fresh();
  await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  const again = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(again.json.cached, true);
  assert.equal(again.json.costUsd, 0);
  assert.equal(gatewayCalls.length, 1);
  assert.equal(T.recent.get('designer@essentiallysports.com').length, 1);
  await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 0.6 } });
  assert.equal(gatewayCalls.length, 2, 'another output shape is another edit');
});

await check('cut-out rights: ES photos only by link; uploads need credit and the rights confirmation', async () => {
  fresh();
  for (const imageUrl of ['https://example.com/a.jpg', 'https://image-cdn.essentiallysports.com.evil.com/a.jpg']) {
    assert.equal((await call({ body: { op: 'cutout', imageUrl } })).statusCode, 400, imageUrl);
  }
  const upload = `data:image/jpeg;base64,${JPEG.toString('base64')}`;
  assert.equal((await call({ body: { op: 'cutout', imageDataUrl: upload, credit: 'Imago' } })).statusCode, 400, 'no rights');
  assert.equal((await call({ body: { op: 'cutout', imageDataUrl: upload, rightsConfirmed: true } })).statusCode, 400, 'no credit');
  assert.equal(gatewayCalls.length, 0);
  const ok = await call({ body: { op: 'cutout', imageDataUrl: upload, credit: 'Imago', rightsConfirmed: true } });
  assert.equal(ok.statusCode, 200);
});

await check('cut-out off switch, free mode and budget: no Gateway call, the page keeps the plain photo', async () => {
  fresh();
  process.env.FRAMEUP_NL_CUTOUT = 'off';
  const off = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  delete process.env.FRAMEUP_NL_CUTOUT;
  assert.equal(off.statusCode, 404);
  assert.equal(off.json.reason, 'off');
  weeklyUsd = 999;
  const free = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(free.statusCode, 200);
  assert.equal(free.json.skipped, true);
  assert.ok(!free.json.image);
  assert.equal(gatewayCalls.length, 0);
  weeklyUsd = 0;
  gatewayReply = () => ({ status: 402, body: { error: { message: 'Your spending limit has been reached' } } });
  const budget = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.ok([200, 503].includes(budget.statusCode), `budget reply ${budget.statusCode}`);
  if (budget.statusCode === 503) assert.match(budget.json.error, /plain photo is kept/);
});

await check('cut-out failures: calm JSON, "the plain photo is kept"; a hang ends inside the budget and is logged at list price', async () => {
  fresh();
  gatewayReply = () => ({ status: 500, body: { error: { message: 'upstream' } } });
  const down = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(down.statusCode, 502);
  assert.match(down.json.error, /plain photo is kept/);
  fresh();
  const saved = { ...T.TIMING };
  const savedCut = T.CUTOUT.timeoutMs;
  Object.assign(T.TIMING, { budgetMs: 1500, minStartMs: 300, marginMs: 50 });
  gatewayHang = true;
  const keepAlive = setInterval(() => {}, 50);
  const started = Date.now();
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  clearInterval(keepAlive);
  Object.assign(T.TIMING, saved);
  assert.equal(T.CUTOUT.timeoutMs, savedCut);
  assert.ok(Date.now() - started < 2000, `answered inside the budget (${Date.now() - started} ms)`);
  assert.equal(res.statusCode, 504);
  assert.match(res.json.error, /took too long/);
  const row = usageRows.find(r => r.feature === 'fi-cutout' && r.ok === false);
  assert.ok(row && row.cost_usd === 0.044 && /estimated/.test(row.error), 'timeout logged at list price');
  assert.equal(gatewayCalls.length, 1, 'no second model');
});

// A worst-case RGBA PNG: noisy colour everywhere, clear pixels carrying colour too (GPT
// sends colour under clear pixels), a round opaque subject in the middle.
function testPng(w, h) {
  const rows = Buffer.alloc((w * 4 + 1) * h);
  let seed = 0x2545F491;
  const next = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * (w * 4 + 1) + 1 + x * 4;
    const r = next();
    const inside = (x - w / 2) ** 2 + (y - h / 2) ** 2 < (h / 3) ** 2;
    rows[i] = r & 0xFF; rows[i + 1] = (r >>> 8) & 0xFF; rows[i + 2] = (r >>> 16) & 0xFF; rows[i + 3] = inside ? 255 : 0;
  }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return { png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]), rows };
}
function decodePng(buf) {
  let at = 8; const idat = []; let w = 0; let h = 0;
  while (at < buf.length) {
    const len = buf.readUInt32BE(at); const type = buf.toString('latin1', at + 4, at + 8); const data = buf.subarray(at + 8, at + 8 + len);
    assert.equal(zlib.crc32(buf.subarray(at + 4, at + 8 + len)) >>> 0, buf.readUInt32BE(at + 8 + len), `${type} CRC`);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)); const stride = w * 4; const px = Buffer.alloc(h * stride);
  const paeth = (a, b, c) => { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? px[y * stride + i - 4] : 0; const b = y ? px[(y - 1) * stride + i] : 0; const c = y && i >= 4 ? px[(y - 1) * stride + i - 4] : 0;
      px[y * stride + i] = (raw[y * (stride + 1) + 1 + i] + [0, a, b, (a + b) >> 1, paeth(a, b, c)][f]) & 0xFF;
    }
  }
  return { w, h, px };
}

await check('shrinkPng: a smaller valid PNG, alpha exact, colour within 3 levels, clear pixels zeroed', () => {
  const { png, rows } = testPng(240, 160);
  const small = T.shrinkPng(png);
  assert.ok(small && small.length < png.length * 0.5, `${png.length} -> ${small?.length}`);
  const out = decodePng(small);
  assert.deepEqual([out.w, out.h], [240, 160]);
  let worst = 0;
  for (let y = 0; y < 160; y++) for (let x = 0; x < 240; x++) {
    const i = y * (240 * 4 + 1) + 1 + x * 4; const o = (y * 240 + x) * 4;
    assert.equal(out.px[o + 3], rows[i + 3]);
    if (rows[i + 3]) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(out.px[o + k] - rows[i + k]));
    else assert.equal(out.px[o] + out.px[o + 1] + out.px[o + 2], 0);
  }
  assert.ok(worst <= 3, `colour change ${worst}`);
  assert.equal(T.shrinkPng(Buffer.from('not a png')), null);
  assert.equal(T.shrinkPng(JPEG), null);
});

await check('cut-out too big to send: shrunk when it can be; else cached and answered "too-large" (Try again never pays again)', async () => {
  fresh();
  const { png } = testPng(240, 160);
  const small = png.toString('base64');
  gatewayReply = () => ({ status: 200, body: { data: [{ b64_json: small }], providerMetadata: { gateway: { cost: '0.0436' } } } });
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(res.statusCode, 200, 'a normal-size reply passes as it is');
  assert.equal(res.json.image, `data:image/png;base64,${small}`, 'under the shrink threshold (3 MB) the guide is untouched');
  assert.equal(T.SHRINK_FROM_BASE64, 3 * 1024 * 1024);
  // Over 3 MB as base64: the server sends (and caches) the shrunk PNG.
  fresh();
  const large = testPng(1536, 1024).png.toString('base64');
  assert.ok(large.length > T.SHRINK_FROM_BASE64, `test PNG is ${large.length} as base64`);
  gatewayReply = () => ({ status: 200, body: { data: [{ b64_json: large }], providerMetadata: { gateway: { cost: '0.0436' } } } });
  const shrunk = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(shrunk.statusCode, 200);
  assert.ok(shrunk.json.image.length < large.length * 0.8 && /^data:image\/png;base64,/.test(shrunk.json.image), 'shrunk PNG sent');
  assert.equal((await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } })).json.image, shrunk.json.image, 'the shrunk copy is the cached one');
  // Over the reply limit: cached, final answer, no second Gateway call.
  fresh();
  const huge = Buffer.alloc(Math.ceil(T.MAX_RESULT_BASE64 * 0.76), 1).toString('base64');
  gatewayReply = () => ({ status: 200, body: { data: [{ b64_json: huge }], providerMetadata: { gateway: { cost: '0.0436' } } } });
  const first = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(first.statusCode, 502);
  assert.equal(first.json.reason, 'too-large');
  assert.match(first.json.error, /plain photo is kept/);
  const again = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(again.json.reason, 'too-large');
  assert.equal(gatewayCalls.length, 1, 'paid once only');
  assert.equal(usageRows.filter(r => r.feature === 'fi-cutout' && r.ok).length, 1, 'the paid call is logged once');
});

await check('routing, price table and feature label for fi-cutout', () => {
  const gw = require(path.join(root, 'netlify/functions/_ai-gateway.js'));
  assert.equal(gw.routeFor({ feature: 'fi-cutout' }).tier, 'image');
  assert.equal(gw.IMAGE_PRICES['openai/gpt-image-2.6-sunburst'], 0.044);
  assert.match(gw.featureOffMessage('fi-cutout'), /cut-out/i);
});

await check('no secret in any reply or log line', () => {
  const all = [...bodies, ...logs].join('\n');
  assert.ok(!all.includes(KEY_SENTINEL), 'gateway key leaked');
});

// ─── Part C: wiring ─────────────────────────────────────────────────────
await check('template: the Scorecard photo slot offers the cut-out (on by default), listed under Scorecards', () => {
  const sandbox = { window: {}, console };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(root, 'infographic-templates.js'), 'utf8'), sandbox);
  const list = sandbox.window.ES_INFOGRAPHIC_TEMPLATES || sandbox.ES_INFOGRAPHIC_TEMPLATES;
  const template = (Array.isArray(list) ? list : Object.values(list || {})).find(t => t.id === 'nfl-scorecard');
  assert.ok(template, 'nfl-scorecard template');
  assert.equal(template.menu, 'scorecards');
  const photo = template.layers.find(l => l.type === 'photo');
  assert.equal(photo.aiCutout, true);
  assert.equal(photo.fit, 'auto');
  assert.equal(photo.takesUpload, true);
  assert.deepEqual([photo.w, photo.h], [1425, 663]);
  assert.deepEqual({ ...photo.cutoutCover }, { x: 152, y: 435, w: 1121, h: 177, r: 28 }, 'the card the cut-out is centred on');
});

await check('page: nl-cutout.js loaded with a fresh key; Hero FI page takes the new fi-render.js key', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /<script src="nl-cutout\.js\?v=20261224-nlcut4"><\/script>/);
  assert.match(html, /infographic-templates\.js\?v=20261224-nlcut2/);
  assert.match(html, /studio-inspector\.css\?v=20261224-nlask1/);
  const fi = readFileSync(path.join(root, 'fi-studio.html'), 'utf8');
  assert.match(fi, /fi-render\.js\?v=20261224-nlcut4/);
  const tool = readFileSync(path.join(root, 'nl-cutout.js'), 'utf8');
  assert.match(tool, /fi-render\.js\?v=20261224-nlcut4/, 'the lazy fi-render load uses the same key');
  assert.match(tool, /mode: 'original'/, 'original pixels only');
  assert.match(tool, /op: 'cutout'/);
  assert.match(tool, /thin: true/);
  assert.match(tool, /F\.tidyCutout\(/);
  assert.match(tool, /cover: slot\.cover/);
  assert.match(html, /cover: layer\.cutoutCover/);
  assert.match(html, /cut\.reason !== 'too-large'/, 'no Try again for a too-large cut-out');
  assert.match(html, /cut\.reason !== 'align'/, 'no Try again when the guide does not fit (the same saved guide would come back)');
  // Photo shapes: newsletter line-up options, enlarged small uploads, a
  // per-shape guide key that still finds guides saved before.
  assert.match(tool, /wide: true, minScore: MIN_SCORE, mono: true/);
  assert.match(tool, /const MIN_SCORE = 0\.75;/);
  assert.match(tool, /imageDataUrl: sendUrl/, 'uploads go enlarged when small');
  assert.match(tool, /enlarge\(photo\.canvas, SEND_SIDE\)/);
  assert.match(tool, /\|a\$\{aspect\.toFixed\(3\)\}`/, 'saved guide per photo shape');
  assert.match(tool, /const oldKey = /, 'guides saved before are still tried (no second charge when they fit)');
  assert.doesNotMatch(tool, /did not line up with this photo/, 'the old message is gone');
  assert.match(tool, /could not trace the players in this photo cleanly/);
  assert.match(html, /function newInfographicCutoutPhoto[\s\S]{0,400}credit: '', rights: false/, 'a new photo clears the credit and rights');
  assert.doesNotMatch(tool, /mode: 'ai'/);
  // The panel: switch, rights for uploads, a status line, retry; plain photo kept.
  for (const text of ['Cut out + ES black & white', 'ES holds the rights to this photo', "setAttribute('aria-live', 'polite')", 'Try again', 'startInfographicCutout(template, layer)']) assert.ok(html.includes(text), text);
  assert.match(html, /getInfographicPhoto\(template, layer\) !== entry \|\| !cut\.on/, 'late results for a replaced photo are dropped');
});

await check('nl-cutout.js: ES Image Pool picks are sent by link, uploads are not', () => {
  const sandbox = { window: {}, location: { href: 'https://frameup.essentiallysports.com/index.html', origin: 'https://frameup.essentiallysports.com' }, URL, console };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(root, 'nl-cutout.js'), 'utf8'), sandbox);
  const { esSourceUrl } = sandbox.window.FrameUpNlCutout;
  const es = 'https://image-cdn.essentiallysports.com/wp-content/uploads/a.jpg';
  assert.equal(esSourceUrl(`/api/es-image-search?image=${encodeURIComponent(es)}`), es, 'the proxy link gives the ES photo');
  assert.equal(esSourceUrl(es), es);
  assert.equal(esSourceUrl('data:image/png;base64,AAAA'), '');
  assert.equal(esSourceUrl('blob:https://frameup.essentiallysports.com/123'), '');
  assert.equal(esSourceUrl('https://example.com/a.jpg'), '');
  assert.equal(esSourceUrl(`/api/es-image-search?image=${encodeURIComponent('https://example.com/a.jpg')}`), '');
});

console.log(`test-nl-scorecard: ${passed} checks passed`);
