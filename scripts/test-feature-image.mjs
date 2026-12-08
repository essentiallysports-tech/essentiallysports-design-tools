// Hero FI (fi-render.js + netlify/functions/fi-restyle.js), offline.
// Part A: the pixel pipeline on small licensed ES fixtures (scripts/fixtures/fi,
// a photo and its cached Gemini restyle, 200 px wide). Part B: the endpoint
// with global fetch stubbed (Supabase auth, admin RPC, caps, ES CDN, Gateway).
// No network, never calls the Gateway.
// Run: perl -e 'alarm 300; exec @ARGV' node scripts/test-feature-image.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import crypto from 'node:crypto';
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
const fx = { manningSrc: fixture('manning-src'), manningAi: fixture('manning-ai'), burrowSrc: fixture('burrow-src'), burrowAi: fixture('burrow-ai'), dakSrc: fixture('dak-src'), dakAi: fixture('dak-ai') };
const solid = (w, h, rgb) => F.makeImage(w, h, [...rgb, 255]);

await check('grain is seeded, mean ~236, sd 4-6', () => {
  const a = F.grain(300, 200, { seed: 7 });
  const b = F.grain(300, 200, { seed: 7 });
  const c = F.grain(300, 200, { seed: 8 });
  const hash = x => crypto.createHash('sha1').update(x).digest('hex');
  assert.equal(hash(a), hash(b), 'same seed, same grain');
  assert.notEqual(hash(a), hash(c), 'other seed, other grain');
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);
  assert.ok(Math.abs(mean - 236) < 1.5, `mean ${mean}`);
  assert.ok(sd >= 4 && sd <= 6.5, `sd ${sd}`);
});

await check('fade matches the Figma frames (D linear 45-88% on the left, tilted 15% to the right; M black by ~74%)', () => {
  // Measured on Figma Section 3 (Belichick D, left / right edge; NASCAR M), paper 236.
  const lum = (share, kind, x = 0) => 236 * (1 - F.fadeAt(share, kind, x));
  const left = [[0.45, 236], [0.5, 229], [0.55, 204], [0.6, 180], [0.65, 143], [0.7, 108], [0.75, 77], [0.8, 41], [0.85, 9]];
  for (const [share, want] of left) assert.ok(Math.abs(lum(share, 'd') - want) <= 4, `D left ${share}: ${lum(share, 'd')} vs ${want}`);
  const right = [[0.6, 235], [0.65, 224], [0.7, 204], [0.75, 172], [0.8, 140], [0.85, 105], [0.9, 71], [0.95, 39], [0.99, 12]];
  for (const [share, want] of right) assert.ok(Math.abs(lum(share, 'd', 1) - want) <= 9, `D right ${share}: ${lum(share, 'd', 1)} vs ${want}`);
  assert.equal(lum(0.88, 'd'), 0, 'D left black from 88%');
  assert.ok(lum(0.999, 'd', 1) > 5, 'D bottom-right corner never fully black (tilt)');
  // Linear in luminance: no shelf (each 5% step drops 20-40).
  for (let i = 2; i < left.length; i++) { const drop = lum(left[i - 1][0], 'd') - lum(left[i][0], 'd'); assert.ok(drop >= 20 && drop <= 40, `no shelf at ${left[i][0]} (${drop})`); }
  assert.ok(lum(0.27, 'm') > 230 && lum(0.55, 'm') > 230, 'M light where the people are');
  assert.ok(Math.abs(lum(0.64, 'm') - 153) <= 8 && Math.abs(lum(0.7, 'm') - 40) <= 8, 'M ramp (NASCAR M)');
  assert.equal(lum(0.745, 'm'), 0);
  assert.equal(F.fadeAt(0.9, 'm', 1), 1, 'M has no tilt');
  assert.equal(F.fadeAt(0.95, 'n'), 0, 'newsletter has no fade');
});

await check('paper and team colours (Figma): cool D paper, lavender M, overlay tint, coloured D fade, edge washes', () => {
  const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  assert.ok(near(F.paperAt('d', 0, 0), [234, 235, 253], 1) && near(F.paperAt('d', 1, 0), [237, 236, 230], 1), 'D lavender left, warm grey right');
  assert.ok(near(F.paperAt('m', 0.5, 0), [231, 236, 253], 1), 'M lavender top');
  // Figma Kelce: #E9302A overlay at 50% on paper 236 gives (244, 230, 230).
  assert.ok(near([236, 236, 236].map((v, i) => F.overlay(v, [0xE9, 0x30, 0x2A][i], 0.5)), [244, 230, 230], 2), 'overlay blend');
  const dark = F.fadeColour([255, 220, 40]);
  assert.ok(0.299 * dark[0] + 0.587 * dark[1] + 0.114 * dark[2] <= 126, 'a light team colour is darkened under the headline');
  assert.deepEqual(F.fadeColour([221, 25, 25]).map(Math.round), [221, 25, 25], 'Chiefs red kept as is');
  const person = { img: F.makeImage(10, 10) };
  const box = (index, headCx, lead = false) => ({ index, headCx, lead });
  const one = F.teamPlan([{ ...person, kit: [200, 30, 40] }], [box(0, 500, true)], 'd');
  assert.ok(one.tint && one.fade && one.paper === 'neutral' && !one.left, 'one person: tint + coloured D fade');
  assert.equal(F.teamPlan([{ ...person, kit: [200, 30, 40] }], [box(0, 500, true)], 'm').fade, null, 'M always fades to black');
  const two = F.teamPlan([{ ...person, kit: [10, 80, 90] }, { ...person, kit: [230, 200, 130] }], [box(0, 800, true), box(1, 200)], 'd');
  assert.deepEqual([two.left, two.right, two.fade], [F.teamColour({ kit: [230, 200, 130] }), F.teamColour({ kit: [10, 80, 90] }), null], 'two: each edge in its own person\'s colour, black fade');
  assert.ok(F.rgbHsl(two.left)[1] >= 0.74 && F.rgbHsl(two.right)[1] >= 0.74, 'no team palette: the kit colour, saturated (not a dull kit mean)');
  // With the team known, washes come from the team palette, never the kit
  // mean; a wash avoids the person's own kit colour (Figma: Jaguars gold
  // behind teal-kit Trevor; Jets green behind a plain-T-shirt Breece).
  const jags = ['#006778', '#D7A22A']; const jets = ['#125740', '#FFFFFF'];
  const pair = F.teamPlan([{ ...person, kit: [67, 97, 113], palette: jags }, { ...person, kit: null, palette: jets }], [box(0, 300, true), box(1, 800)], 'd');
  assert.deepEqual([pair.left, pair.right], [[0xD7, 0xA2, 0x2A], [0x12, 0x57, 0x40]], `palette washes ${JSON.stringify([pair.left, pair.right])}`);
  const none = F.teamPlan([person, person], [box(0, 300, true), box(1, 700)], 'd');
  assert.ok(!none.tint && !none.left && !none.right, 'no kit colour: plain');
  // Composed: Kelce-like team D ends in red at the bottom-left, pink paper on top; M stays black.
  const block = F.makeImage(40, 40);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) if (Math.hypot(x - 20, y - 10) < 7 || (y > 16 && Math.abs(x - 20) < 16)) block.data.set([120, 120, 120, 255], (y * 40 + x) * 4);
  // White away kit (no kit colour) + the Chiefs palette: a red fade (Figma Kelce).
  const subjects = [{ img: block, lead: true, kit: null, palette: ['#DD1919', '#FFB81C'] }];
  const team = F.VARIANTS.find(v => v.id === 'team');
  const small = t => ({ ...t, width: Math.round(t.width / 10), height: Math.round(t.height / 10) });
  const d = F.composeFI(subjects, small(F.TARGETS.d), team).image;
  const at = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
  const bottom = at(d, 1, d.height - 1);
  assert.ok(bottom[0] > 180 && bottom[1] < 60, `red fade at the bottom ${bottom}`);
  const top = at(d, 10, 2);
  assert.ok(top[0] > top[1] + 6, `pink tinted paper ${top}`);
  const m = F.composeFI(subjects, small(F.TARGETS.m), team).image;
  assert.ok(at(m, 1, m.height - 1).every(v => v < 3), 'M bottom black');
  // A kit that would merge into its fade (red kit on red, a navy suit on
  // Cowboys navy) gets a much darker fade (Lab L* < 15, like Figma Jerry's
  // #07103D); a contrasting kit keeps the colour as given.
  const redOnRed = F.teamPlan([{ ...person, kit: [190, 44, 48], palette: ['#E31837', '#FFB81C'] }], [box(0, 500, true)], 'd');
  assert.ok(F.rgbLab(redOnRed.fade)[0] < 15 && redOnRed.fade[0] > redOnRed.fade[1] + 20, `red kit: dark red fade ${redOnRed.fade}`);
  const navy = F.teamPlan([{ ...person, kit: [35, 49, 91], palette: ['#003594', '#869397'] }], [box(0, 500, true)], 'd');
  assert.ok(F.rgbLab(navy.fade)[0] < 15 && navy.fade[2] > navy.fade[0] + 20, `navy suit: near-black navy fade ${navy.fade}`);
  const hsl = F.rgbHsl(navy.fade); assert.ok(hsl[1] > 0.8, `darkened in lightness, saturation kept (${hsl[1]})`);
  const whiteKit = F.teamPlan([{ ...person, kit: null, palette: ['#DD1919'] }], [box(0, 500, true)], 'd');
  assert.deepEqual(whiteKit.fade, [221, 25, 25], '#DD1919 accepted as is under a white headline');
});

await check('Team colours: a headless lead (no box) does not crash, the placed person is used', () => {
  const empty = F.makeImage(80, 100); // alpha 0 everywhere: no head, no box
  const body = F.makeImage(80, 100);
  for (let y = 10; y < 100; y++) for (let x = 20; x < 60; x++) body.data.set([120, 120, 120, 255], (y * 80 + x) * 4);
  const team = F.VARIANTS.find(v => v.id === 'team');
  const out = F.composeFI([{ img: empty, lead: true }, { img: body, kit: [200, 20, 20] }], { ...F.TARGETS.d, width: 640, height: 310 }, team);
  assert.equal(out.boxes.length, 1);
  assert.ok(out.plan.tint && out.plan.fade, 'the one placed person drives the team look');
  assert.deepEqual(F.teamPlan([{ img: empty, lead: true }], [], 'd').tint, null, 'nobody placed: plain');
});

await check('grain is baked into the paper only (people stay clean) and matches Figma strength', () => {
  const W = 512; const H = 248;
  const flat = F.makeImage(W, H);
  for (let p = 0; p < W * H; p++) flat.data.set([128, 128, 128, 255], p * 4);
  const { image } = F.composeFI([{ img: flat, lead: true, head: { box: { x: 0, y: 0, w: W, h: H }, top: 0, width: W * 0.3, cx: W / 2 } }], { ...F.TARGETS.d, width: W, height: H }, F.VARIANTS[0]);
  // Sample a row inside the person above the fade: all one value.
  const row = [];
  for (let x = W * 0.4; x < W * 0.6; x++) row.push(image.data[(Math.round(H * 0.3) * W + Math.round(x)) * 4]);
  assert.ok(Math.max(...row) - Math.min(...row) <= 1, `no grain over the person (${Math.min(...row)}-${Math.max(...row)})`);
});

await check('grade gives neutral grey (zero chroma) on skin', () => {
  const skin = solid(40, 40, [205, 150, 120]);
  const out = F.gradeWithKeep(skin, null, null, 'es');
  for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] === out.data[i + 1] && out.data[i + 1] === out.data[i + 2]);
  const curveEs = F.curve('es');
  assert.ok(curveEs[40] < 40 && curveEs[215] > 215, 'contrast: darks darker, lights lighter');
});

await check('Manning: the AI guide lines up (score >= 0.6), keeps the orange jersey, greys the face', () => {
  const prep = F.prepareSubject({ src: fx.manningSrc, ai: fx.manningAi });
  assert.ok(prep.aligned, `aligned (score ${prep.score})`);
  assert.ok(prep.score >= F.ALIGN_MIN, `score ${prep.score}`);
  assert.equal(prep.cutout, 'ai');
  assert.ok(prep.keepShare > 0.1 && prep.keepShare < 0.7, `keep share ${prep.keepShare}`);
  const r = F.renderSubject({ src: fx.manningSrc, ai: fx.manningAi, prepared: prep });
  const { width: w, data: d } = r.img;
  const at = (fxs, fys) => { const i = (Math.round(fys * r.img.height) * w + Math.round(fxs * w)) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const jersey = at(0.33, 0.55); // left chest, burnt orange
  assert.ok(jersey[0] - jersey[2] > 40 && jersey[3] > 200, `jersey kept orange ${jersey}`);
  const face = at(0.47, 0.37); // cheek
  assert.ok(Math.max(face[0], face[1], face[2]) - Math.min(face[0], face[1], face[2]) <= 6 && face[3] > 200, `face is grey ${face}`);
  const crowd = at(0.04, 0.1); // top-left crowd
  assert.ok(crowd[3] < 40, `background cut out (alpha ${crowd[3]})`);
});

await check('Burrow: enclosed background (hands on hips) is cut out, not shown', () => {
  const prep = F.prepareSubject({ src: fx.burrowSrc, ai: fx.burrowAi });
  assert.ok(prep.aligned, `aligned (score ${prep.score})`);
  const sil = F.aiSilhouette(fx.burrowAi);
  assert.ok(sil.removedShare > 0.4, `most of the frame is background (${sil.removedShare})`);
});

await check('a mismatched pair scores far below a real one (< 0.5) and falls back to the rule', () => {
  const score = F.alignScore(fx.manningSrc, fx.burrowAi);
  assert.ok(score < 0.5, `mismatch score ${score}`);
  const flat = solid(120, 80, [236, 236, 236]);
  const prep = F.prepareSubject({ src: fx.manningSrc, ai: flat });
  assert.equal(prep.aligned, false, 'a blank AI image is never trusted');
  const r = F.renderSubject({ src: fx.manningSrc, ai: flat, prepared: prep });
  assert.equal(r.fallback, true);
  assert.ok(r.notes.join(' ').includes('Check colours'));
});

await check('rule fallback keeps blue and green, drops skin (known limit: orange)', () => {
  const blue = F.hueKeepFallback(solid(10, 10, [20, 60, 200]));
  const green = F.hueKeepFallback(solid(10, 10, [20, 140, 60]));
  const skin = F.hueKeepFallback(solid(10, 10, [205, 150, 120]));
  const orange = F.hueKeepFallback(solid(10, 10, [191, 87, 0]));
  assert.equal(blue[55], 255);
  assert.equal(green[55], 255);
  assert.equal(skin[55], 0);
  assert.equal(orange[55], 0, 'documented limit: burnt orange sits in the skin band');
  const picked = F.hueKeepFallback(solid(10, 10, [191, 87, 0]), { keepHues: [27] });
  assert.equal(picked[55], 255, 'the eyedropper hue brings it back');
});

// Synthetic cut-out: a "person" (head disc + shoulders) on transparent.
function person(w = 400, h = 500) {
  const img = F.makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const head = (x - w / 2) ** 2 + (y - 90) ** 2 < 60 ** 2;
    const body = y > 150 && Math.abs(x - w / 2) < 60 + (y - 150) * 0.6;
    if (head || body) { const i = (y * w + x) * 4; img.data[i] = 120; img.data[i + 1] = 120; img.data[i + 2] = 120; img.data[i + 3] = 255; }
  }
  return img;
}

await check('Dak: white shoulder panels next to the grey background survive the cut-out; specks dropped', () => {
  const at = (mask, img, x, y) => mask[Math.round(y * img.height) * img.width + Math.round(x * img.width)];
  const sil = F.aiSilhouette(fx.dakAi);
  for (const [x, y] of [[0.24, 0.5], [0.22, 0.52]]) assert.equal(at(sil.alpha, fx.dakAi, x, y), 255, `white shoulder kept at ${x},${y}`);
  assert.equal(at(sil.alpha, fx.dakAi, 0.05, 0.1), 0, 'background removed');
  // The old single loose tolerance (26, no flatness test) ate the panel.
  const old = F.aiSilhouette(fx.dakAi, { tolerance: 26, edge: 255 });
  assert.equal(at(old.alpha, fx.dakAi, 0.24, 0.5), 0, 'regression guard: the old rule removed it');
  const prep = F.prepareSubject({ src: fx.dakSrc, ai: fx.dakAi });
  assert.ok(prep.aligned, `aligned ${prep.score}`);
  assert.ok(at(prep.alpha, fx.dakSrc, 0.24, 0.5) > 200, 'shoulder in the photo-space cut-out');
  // A detached speck far from the person is dropped.
  const speck = { width: 120, height: 80, data: new Uint8ClampedArray(120 * 80 * 4) };
  for (let p = 0; p < 120 * 80; p++) { speck.data.set([232, 232, 230, 255], p * 4); }
  const paint = (x0, y0, x1, y1, rgb) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) speck.data.set([...rgb, 255], (y * 120 + x) * 4); };
  paint(40, 20, 80, 80, [40, 40, 90]); // the person, to the bottom edge
  paint(10, 50, 12, 52, [250, 250, 250]); // a 2x2 sliver
  const cut = F.aiSilhouette(speck);
  assert.equal(cut.alpha[51 * 120 + 11], 0, 'speck dropped');
  assert.equal(cut.alpha[50 * 120 + 60], 255, 'person kept');
});

await check('a tight photo is enlarged to reach the fade, never pushed below the lead head line', () => {
  // A chest-up photo: the body ends just under the shoulders.
  const tight = (k = 1, tall = 260) => {
    const w = 300 * k; const h = tall * k;
    const img = F.makeImage(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const head = (x - w / 2) ** 2 + (y - 90 * k) ** 2 < (60 * k) ** 2;
      const body = y > 150 * k && Math.abs(x - w / 2) < 100 * k;
      if (head || body) img.data.set([120, 120, 120, 255], (y * w + x) * 4);
    }
    return img;
  };
  for (const target of [F.TARGETS.d, F.TARGETS.m]) {
    const boxes = F.layout([{ img: person(), lead: true }, { img: tight() }, { img: tight() }], target, F.VARIANTS[0]);
    const lead = boxes.find(b => b.lead);
    for (const b of boxes.filter(item => !item.lead)) {
      const planned = F.placementsFor(3, target.kind)[b.rank].top * target.height;
      const line = Math.max(lead.headTop, planned);
      assert.ok(b.headTop <= line + 1, `side head ${b.headTop} not pushed below its line ${line} (${target.id})`);
      assert.ok(b.headTop <= planned + 0.04 * target.height + 1, `side head stays within 4% of its planned line (${target.id})`);
      assert.ok(b.headW <= lead.headW + 1, 'side never larger than the lead');
    }
  }
  const big = tight(2, 280);
  const one = F.layout([{ img: big, lead: true }], F.TARGETS.d, F.VARIANTS[0])[0];
  const plain = F.placementsFor(1, 'd')[0].head * F.TARGETS.d.height / F.headInfo(big).width;
  assert.ok(one.scale > plain * 1.05, `enlarged (${one.scale} vs ${plain})`);
  assert.ok(Math.abs(one.headTop - F.placementsFor(1, 'd')[0].top * F.TARGETS.d.height) < 2, 'head line kept, not moved down');
});

await check('layout for 1-4 people follows the Figma placements (D and M), lead in front and the largest', () => {
  for (let n = 1; n <= 4; n++) {
    const subjects = Array.from({ length: n }, (_, i) => ({ img: person(), lead: i === 0 }));
    for (const target of [F.TARGETS.d, F.TARGETS.m]) {
      const boxes = F.layout(subjects, target, F.VARIANTS[0]);
      const places = F.placementsFor(n, target.kind);
      assert.equal(boxes.length, n);
      const lead = boxes.find(b => b.lead);
      assert.equal(boxes[boxes.length - 1], lead, 'lead drawn last (in front)');
      const byX = [...boxes].sort((a, b) => a.headCx - b.headCx);
      for (const b of boxes) {
        const place = places[b.rank];
        const dx = b.headCx / target.width - place.x;
        // D 2+: the outermost people may slide out toward their edge (bleed,
        // at most 14% W); everyone else sits on the Figma placement.
        const edge = target.kind !== 'm' && n >= 2 && (b === byX[0] ? -1 : b === byX[byX.length - 1] ? 1 : 0);
        if (edge) assert.ok(dx * edge > -0.02 && Math.abs(dx) <= 0.145, `edge person slides out only (${dx}, ${target.id}, n=${n})`);
        else assert.ok(Math.abs(dx) < 0.02, `head centre ${b.headCx / target.width} vs ${place.x} (${target.id}, n=${n})`);
        assert.ok(b.headTop >= target.height * F.LAYOUTS[target.kind].minTop - 1, `head top ${b.headTop} (${target.id}, n=${n})`);
        assert.ok(b.headTop <= (place.top + (b.lead ? 0.12 : 0.04)) * target.height + 1, `head near its planned top (${target.id}, n=${n})`);
        if (!b.lead) assert.ok(b.headW <= lead.headW + 1, 'lead is the largest');
      }
    }
  }
  const at = (n, kind) => F.placementsFor(n, kind);
  // D: centred one; a pair at 31/72 with the left lead in front; a trio with the lead centre and highest; a four with the lead lower.
  assert.equal(at(1, 'd')[0].x, 0.5);
  assert.deepEqual(at(2, 'd').map(p => p.x), [0.31, 0.72]);
  assert.ok(at(3, 'd')[0].x === 0.5 && at(3, 'd')[0].top < at(3, 'd')[1].top, 'D trio: lead centre, highest');
  assert.ok(at(4, 'd').slice(1).every(p => p.top < at(4, 'd')[0].top), 'D four: lead lower than the rest');
  // M: one head half the width; a V for three; 2x2 for four.
  assert.ok(at(1, 'm')[0].head >= 0.45 && at(1, 'm')[0].top < 0.1, 'M one: head ~50% W at ~8.5%');
  assert.ok(at(3, 'm').slice(1).every(p => p.top < 0.1) && at(3, 'm')[0].top > 0.2, 'M trio is a V');
  const rows = at(4, 'm').map(p => p.top).sort((a, b) => a - b);
  assert.ok(rows[1] < 0.1 && rows[2] > 0.25, 'M four: two rows');
  // M bodies bleed off both edges with 3+ people.
  const m3 = F.layout(Array.from({ length: 3 }, (_, i) => ({ img: person(), lead: i === 0 })), F.TARGETS.m, F.VARIANTS[0]);
  assert.ok(m3.some(b => b.x < 0) && m3.some(b => b.x + b.w > F.TARGETS.m.width), 'M sides partly off the edges');
  const left = F.layout([{ img: person(), lead: true }, { img: person() }], F.TARGETS.d, F.VARIANTS.find(v => v.id === 'left'));
  assert.ok(left.find(b => b.lead).headCx < F.TARGETS.d.width * 0.4, 'lead-left variant');
});

await check('composeFI: exact export sizes, grey paper top, solid black bottom (D, M), no fade (newsletter)', () => {
  const subjects = [{ img: person(), lead: true }];
  for (const id of ['d', 'm', 'newsletter']) {
    const t = F.TARGETS[id];
    const small = { ...t, width: Math.round(t.width / 8), height: Math.round(t.height / 8) };
    const { image } = F.composeFI(subjects, small, F.VARIANTS[0]);
    assert.equal(image.width, small.width);
    assert.equal(image.height, small.height);
    const px = (x, y) => image.data[(y * image.width + x) * 4];
    assert.ok(Math.abs(px(2, 2) - F.PAPER[t.kind]) < 20, `paper at top-left (${id}) ${px(2, 2)}`);
    if (t.kind !== 'n') assert.equal(px(2, image.height - 2), 0, `black at the bottom (${id})`);
    else assert.ok(px(2, image.height - 2) > 200, 'newsletter bottom stays paper');
  }
  assert.deepEqual([F.TARGETS.d.width, F.TARGETS.d.height, F.TARGETS.m.width, F.TARGETS.m.height, F.TARGETS.newsletter.width, F.TARGETS.newsletter.height], [2560, 1240, 1478, 2560, 1347, 654]);
});

// A person photographed on a light background: the matte is a little too
// big (as the AI guide's edge band is), so the photo's light background
// sits inside it.
function onLightBackground(w = 240, h = 300) {
  const src = F.makeImage(w, h);
  const alpha = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inside = (dx, r) => (x - w / 2) ** 2 + (y - 70) ** 2 < r ** 2 || (y > 120 && Math.abs(x - w / 2) < dx + (y - 120) * 0.35);
    src.data.set(inside(50, 40) ? [60, 60, 60, 255] : [252, 252, 252, 255], i);
    if (inside(54, 44)) alpha[y * w + x] = 255; // 4 px of background inside the matte
  }
  return { src, alpha };
}

await check('cut-out edges: no pale rim (a ring just outside the matte is never brighter than the paper by > 6 L)', () => {
  const { src, alpha } = onLightBackground();
  const w = src.width; const h = src.height;
  const shaped = F.shapeMask(alpha, w, h, { erode: 3, feather: 1 });
  const prepared = { alpha: shaped, keep: new Uint8ClampedArray(w * h), aligned: true, score: 1, keepShare: 0 };
  const r = F.renderSubject({ src, prepared });
  const target = { ...F.TARGETS.d, width: 1280, height: 620 };
  const plain = F.composeFI([], target, F.VARIANTS[0]).image; // paper + grain, same seed
  const out = F.composeFI([{ img: r.img, lead: true }], target, F.VARIANTS[0]);
  const box = out.boxes[0];
  const lum = (img, p) => 0.299 * img.data[p * 4] + 0.587 * img.data[p * 4 + 1] + 0.114 * img.data[p * 4 + 2];
  let n = 0; let diff = 0; let worst = -Infinity;
  for (let y = 0; y < target.height * 0.42; y++) for (let x = 0; x < target.width; x++) {
    const fx = (x + 0.5 - box.x) / box.scale - 0.5; const fy = (y + 0.5 - box.y) / box.scale - 0.5;
    if (fx < 1 || fy < 1 || fx > w - 2 || fy > h - 2) continue;
    const a = r.img.data[(Math.round(fy) * w + Math.round(fx)) * 4 + 3];
    // The ring: just outside the 50% edge (where the old feather showed the photo's white).
    if (a > 0 && a < 128) {
      const p = y * target.width + x;
      const d = lum(out.image, p) - lum(plain, p);
      diff += d; n++; worst = Math.max(worst, d);
    }
  }
  assert.ok(n > 50, `ring sampled (${n})`);
  assert.ok(diff / n <= 6, `ring is not brighter than the paper (mean +${(diff / n).toFixed(1)} L)`);
  // Edge colour comes from inside: a partly transparent pixel is never the background white.
  let pale = 0;
  for (let p = 0; p < w * h; p++) { const a = r.img.data[p * 4 + 3]; if (a > 0 && a < 250 && r.img.data[p * 4] > 150) pale++; }
  assert.equal(pale, 0, 'no light background colour left in the edge band');
});

await check('a short photo is never faded out: it stays opaque and runs under the fade in the fade colour', () => {
  const dst = F.makeImage(60, 100, [236, 236, 236, 255]);
  const img = F.makeImage(20, 50, [120, 120, 120, 255]);
  const box = { x: 20, y: 0, w: 20, h: 50, scale: 1, extend: true };
  F.drawScaled(dst, img, box, [0, 0, 0]);
  const at = y => dst.data[(y * 60 + 30) * 4];
  assert.equal(at(49), 120, 'the last photo row is fully opaque (no alpha fade)');
  for (let y = 50; y < 100; y++) assert.ok(at(y) <= 120 && at(y) <= at(y - 1) + 0.5, `below the photo: opaque, darkening toward the fade (${y}: ${at(y)})`);
  assert.ok(at(99) < 5, `reaches the fade colour (${at(99)})`);
  assert.equal(dst.data[(70 * 60 + 5) * 4], 236, 'paper beside the person untouched');
  // In a real compose, every box that ends inside the canvas is extended.
  const short = F.makeImage(300, 260);
  for (let y = 0; y < 260; y++) for (let x = 0; x < 300; x++) if ((x - 150) ** 2 + (y - 90) ** 2 < 3600 || (y > 150 && Math.abs(x - 150) < 100)) short.data.set([120, 120, 120, 255], (y * 300 + x) * 4);
  const out = F.composeFI([{ img: short, lead: true }, { img: short }], { ...F.TARGETS.d, width: 1280, height: 620 }, F.VARIANTS[0]);
  for (const b of out.boxes) if (b.y + b.h < 619) assert.ok(b.extend, 'short box extended');
});

await check('sizes: D one person ~18% W head, a small lead never shrinks a big partner, upscale cap flags instead of shrinking', () => {
  // A person photo of any size (head ~30% of the width).
  const sized = w => { const h = Math.round(w * 1.25); const img = F.makeImage(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if ((x - w / 2) ** 2 + (y - h * 0.18) ** 2 < (w * 0.15) ** 2 || (y > h * 0.3 && Math.abs(x - w / 2) < w * 0.3 + (y - h * 0.3) * 0.3)) img.data.set([120, 120, 120, 255], (y * w + x) * 4); } return img; };
  const d = F.TARGETS.d;
  const one = F.layout([{ img: sized(1000), lead: true }], d, F.VARIANTS[0])[0];
  assert.ok(one.headW / d.width >= 0.17 && one.headW / d.width <= 0.23, `D single head ${(one.headW / d.width).toFixed(3)} W`);
  // 200 px lead + 1000 px partner: the partner keeps (near) its planned head.
  const boxes = F.layout([{ img: sized(200), lead: true }, { img: sized(1000) }], d, F.VARIANTS[0]);
  const partner = boxes.find(b => !b.lead); const lead = boxes.find(b => b.lead);
  const planned = F.placementsFor(2, 'd')[1].head * d.height;
  assert.ok(partner.headW >= planned * 0.9, `partner head ${partner.headW.toFixed(0)} vs planned ${planned.toFixed(0)}`);
  assert.ok(partner.scale >= 1, `partner not shrunk below 1x (${partner.scale.toFixed(2)})`);
  assert.ok(lead.soft && lead.scale <= F.HARD_SCALE + 1e-6, 'the tiny lead is flagged soft, capped only at HARD_SCALE');
  const out = F.composeFI([{ img: sized(50), lead: true }, { img: sized(250) }], { ...d, width: 640, height: 310 }, F.VARIANTS[0]);
  assert.ok(out.warnings.includes('soft'), 'soft warning raised');
});

await check('edges: a D pair starts within 6% W, trio flanks bleed past both edges; M 2x2 back row high, front faces inside', () => {
  const d = F.TARGETS.d;
  const pair = F.layout([{ img: person(), lead: true }, { img: person() }], d, F.VARIANTS[0]);
  assert.ok(Math.min(...pair.map(b => b.bodyL)) <= 0.06 * d.width + 1, `pair left edge ${Math.min(...pair.map(b => b.bodyL)) / d.width}`);
  assert.ok(Math.max(...pair.map(b => b.bodyR)) >= 0.94 * d.width - 1, 'pair right edge');
  const trio = F.layout(Array.from({ length: 3 }, (_, i) => ({ img: person(), lead: !i })), d, F.VARIANTS[0]);
  assert.ok(Math.min(...trio.map(b => b.bodyL)) < 0 && Math.max(...trio.map(b => b.bodyR)) > d.width, 'trio flanks bleed past 0 and 100%');
  const m = F.TARGETS.m;
  const four = F.layout(Array.from({ length: 4 }, (_, i) => ({ img: person(), lead: !i })), m, F.VARIANTS[0]);
  const rows = [...four].sort((a, b) => a.headTop - b.headTop);
  for (const b of rows.slice(0, 2)) assert.ok(b.headTop <= 0.085 * m.height + 1, `back row head top ${(b.headTop / m.height).toFixed(3)}`);
  for (const b of rows.slice(2)) assert.ok(b.headCx - b.headW / 2 >= 0.02 * m.width - 1 && b.headCx + b.headW / 2 <= 0.98 * m.width + 1, 'front face inside 2-98% W');
});

await check('residue: kit-coloured in the AI but grey and textured in the photo is cut away (and flagged)', () => {
  const w = 200; const h = 200;
  const src = F.makeImage(w, h);
  const random = F.rng(5);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const g = 60 + random() * 140;
    src.data.set(x < 120 ? [30 + random() * 6, 60, 170] : [g, g, g * 0.97], (y * w + x) * 4);
    src.data[(y * w + x) * 4 + 3] = 255;
  }
  const keep = new Uint8ClampedArray(w * h).fill(255); // the AI drew a blue sleeve everywhere
  const alpha = new Uint8ClampedArray(w * h).fill(255);
  const res = F.residueMask(src, keep, alpha);
  assert.ok(res.share > 0.3 && res.share < 0.5, `residue share ${res.share}`);
  assert.equal(res.mask[100 * w + 170], 1, 'grey textured patch flagged');
  assert.equal(res.mask[100 * w + 40], 0, 'the real blue jacket kept');
  // A flat white kit panel (low detail) is not residue.
  const flat = F.makeImage(w, h, [235, 235, 235, 255]);
  assert.equal(F.residueMask(flat, keep, alpha).share, 0, 'flat panel kept');
  // The real fixtures have none.
  for (const [s, a] of [[fx.manningSrc, fx.manningAi], [fx.dakSrc, fx.dakAi]]) assert.ok((F.prepareSubject({ src: s, ai: a }).residueShare || 0) < 0.002, 'no residue on clean line-ups');
});

await check('grade: softer clarity, a shadow toe (no crushed blacks), dark kit not over-saturated; M grain mono and not clumped', () => {
  const c = F.curve('es');
  assert.ok(c[0] >= 10 && c[0] <= 16, `black point ${c[0]}`);
  assert.ok(c[30] - c[10] >= 9, `shadow separation ${c[10]}..${c[30]}`);
  assert.ok(F.GRADES.es.clarity <= 0.2, 'clarity cut ~40%');
  // A royal-blue suit pixel keeps (or loses) saturation, never gains it.
  const suit = solid(20, 20, [35, 55, 140]);
  const keep = new Uint8ClampedArray(400).fill(255);
  const out = F.gradeWithKeep(suit, keep, null, 'es');
  const chroma = px => Math.max(...px) - Math.min(...px);
  assert.ok(chroma([...out.data.slice(0, 3)]) <= chroma([35, 55, 140]), `dark kit chroma ${chroma([...out.data.slice(0, 3)])}`);
  // M grain: each cell its own speck (neighbour cells uncorrelated).
  const g = F.grain(400, 400, { seed: 3, tone: 128, amount: 16, cell: 2, corr: false });
  let cov = 0; let v = 0;
  for (let y = 0; y < 400; y += 2) for (let x = 0; x < 396; x += 2) { const a = g[y * 400 + x] - 128; const b = g[y * 400 + x + 2] - 128; cov += a * b; v += a * a; }
  assert.ok(Math.abs(cov / v) < 0.08, `neighbour cells uncorrelated (${(cov / v).toFixed(3)})`);
  const mImg = F.composeFI([], { ...F.TARGETS.m, width: 296, height: 512 }, F.VARIANTS[0]).image;
  for (let p = 0; p < 2000; p += 37) { const i = p * 4; const base = F.paperAt('m', 0.5, Math.floor(p / 296) / 512); assert.ok(Math.abs((mImg.data[i] - base[0]) - (mImg.data[i + 1] - base[1])) <= 2, 'mono grain (no chroma noise)'); }
});

await check('optional ghost backdrop (owner-gated): soft-light at 50%, centred, off by default', () => {
  const t = { ...F.TARGETS.d, width: 400, height: 194 };
  const logo = F.makeImage(100, 100, [255, 255, 255, 255]);
  const off = F.composeFI([], t, F.VARIANTS[0]).image;
  const on = F.composeFI([], t, F.VARIANTS[0], { backdrop: logo }).image;
  const at = (img, x, y) => img.data[(y * 400 + x) * 4];
  assert.ok(at(on, 200, 60) > at(off, 200, 60), 'soft-light lightens the middle');
  assert.equal(at(on, 5, 60), at(off, 5, 60), 'outside the centred box untouched');
});

await check('kit colour for Team colours: Manning keeps burnt orange, a grey-only person has none', () => {
  const prep = F.prepareSubject({ src: fx.manningSrc, ai: fx.manningAi });
  const kit = F.kitColour(fx.manningSrc, prep);
  assert.ok(kit, 'a kit colour was found');
  assert.ok(kit[0] > kit[1] + 40 && kit[1] >= kit[2], `orange-ish ${kit}`);
  const grey = { ...prep, keep: new Uint8ClampedArray(prep.keep.length) };
  assert.equal(F.kitColour(fx.manningSrc, grey), null, 'no kept colour, no kit colour');
});

await check('file names follow the WordPress convention; cost estimate', () => {
  assert.equal(F.fileName([{ name: 'Shedeur Sanders', expression: 'celebrating' }, { name: 'Joe Burrow', expression: 'angry' }], 'D'), 'Shedeur Sanders celebrating Joe Burrow angry D.jpg');
  assert.equal(F.fileName([], 'M'), 'Hero FI M.jpg');
  assert.equal(F.estimateUsd(3, 0.042), 0.13);
  assert.deepEqual(Object.keys(F.TARGETS), ['d', 'm', 'newsletter'], 'only the sizes the page ships');
  assert.deepEqual(F.VARIANTS.map(v => v.id), ['centre', 'left', 'team']);
});

// ─── Part B: /api/fi-restyle ────────────────────────────────────────────
process.env.SUPABASE_URL = 'https://db.example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'pk-test';
const KEY_SENTINEL = 'gw-SECRET-sentinel-123';
process.env.AI_GATEWAY_API_KEY = KEY_SENTINEL;
for (const name of ['GENERATE_AI', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'SUPABASE_SERVICE_ROLE_KEY', 'FRAMEUP_AI_SHARED_CACHE', 'AI_FAIL_CLOSED', 'AI_ECONOMY', 'AI_ROUTING', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'VERCEL', 'NETLIFY', 'AWS_LAMBDA_FUNCTION_NAME', 'FRAMEUP_FI', 'AI_FI_RESTYLE_MODEL', 'AI_FI_RESTYLE_FALLBACK_MODEL']) delete process.env[name];

const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, 0x4A, 0x46, 0x49, 0x46, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const PNG_DATA_URL = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3]).toString('base64')}`;
let weeklyUsd = 0;
let gatewayCalls = [];
let gatewayReply = () => ({ status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }], usage: { cost: 0.0422 } } });
let usageRows = [];
let cdnCalls = 0;
let gatewayHang = () => false;
let articlePages = {};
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
    if (gatewayHang(body)) {
      return new Promise((_, reject) => {
        const signal = options.signal;
        const fail = () => reject(signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) fail(); else signal?.addEventListener('abort', fail, { once: true });
      });
    }
    if (href.endsWith('/chat/completions') && !body.modalities) return jsonReply(200, { choices: [{ message: { content: '[{"name":"Joe Burrow","expression":"angry","team":"Bengals"},{"name":"Made Up Person","expression":"smiling"}]' } }], usage: { prompt_tokens: 50, completion_tokens: 30 } });
    const reply = gatewayReply(body);
    return jsonReply(reply.status, reply.body);
  }
  if (articlePages[href]) { const page = articlePages[href]; return new Response(page.body || '', { status: page.status || 200, headers: page.headers || { 'content-type': 'text/html' } }); }
  throw new Error(`unexpected fetch ${href}`);
};
const logs = [];
for (const level of ['log', 'warn', 'error']) {
  const original = console[level];
  console[level] = (...args) => { logs.push(args.map(String).join(' ')); if (level === 'log') original(...args); };
}
const FI = require(path.join(root, 'netlify/functions/fi-restyle.js'));
const T = FI._test;

await check('moods (Figma names: smirk, laugh, sad) pick the photo only, never the AI prompt', () => {
  assert.equal(T.guessSubjects('Alyssa Thomas laughs off the rumours')[0]?.expression, 'laughing');
  assert.equal(T.guessSubjects('Caitlin Clark smirks at Angel Reese')[0]?.expression, 'smirking');
  assert.equal(T.cleanSubjects([{ name: 'Caitlin Clark', expression: 'smirking' }], 'Caitlin Clark smirks')[0].expression, 'smirking');
  assert.ok(!/smil|laugh|smirk|express|mood/i.test(T.restylePrompt('Dallas Cowboys').replace(/the face, hair and features unchanged/, '')), 'no mood in the restyle prompt');
  const page = readFileSync(path.join(root, 'fi-studio.js'), 'utf8');
  const bodies = page.match(/\{ op: 'restyle'[^}]*\}/g) || [];
  assert.equal(bodies.length, 2, 'two restyle bodies (ES pick, upload)');
  for (const body of bodies) assert.ok(!/expression|mood/.test(body), `the restyle body carries no mood: ${body}`);
  assert.ok(/es-image-search\?query=\$\{encodeURIComponent\(query\)\}/.test(page) && /person\.expression === 'neutral' \? '' : person\.expression/.test(page), 'the mood goes into the photo search');
  assert.ok(/smirk: 'smirking'/.test(page) && /laugh: 'laughing'/.test(page), 'the page reads "(smirk)" / "(laugh)" after a name');
});
const bodies = [];
async function call({ method = 'POST', token = 'admin-tok', body = null } = {}) {
  const res = await FI.handler({ httpMethod: method, headers: token ? { authorization: `Bearer ${token}` } : {}, queryStringParameters: {}, body: body == null ? null : JSON.stringify(body) });
  bodies.push(res.body || '');
  return { ...res, json: res.body ? JSON.parse(res.body) : null };
}
function fresh() { gatewayCalls = []; usageRows = []; cdnCalls = 0; weeklyUsd = 0; T.cache.clear(); T.recent.clear(); gatewayHang = () => false; articlePages = {}; gatewayReply = () => ({ status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }], usage: { cost: 0.0422 } } }); }
const ES_PHOTO = 'https://image-cdn.essentiallysports.com/wp-content/uploads/test-photo.jpg';

await check('401 without a session, 403 for non-ES and for non-admins while FI_ACCESS is admins', async () => {
  fresh();
  assert.equal((await call({ token: '' , body: { op: 'restyle', imageUrl: ES_PHOTO } })).statusCode, 401);
  const outside = await call({ token: 'outside-tok', body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.ok([401, 403].includes(outside.statusCode));
  assert.equal(T.FI_ACCESS, 'admins');
  const user = await call({ token: 'user-tok', body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(user.statusCode, 403);
  assert.equal(user.json.reason, 'admins');
  assert.equal(gatewayCalls.length, 0);
});

await check('GET reports config to admins (no key), off switch answers 404', async () => {
  fresh();
  const res = await call({ method: 'GET' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.configured, true);
  assert.equal(res.json.model, 'google/gemini-nano-banana-2.1');
  assert.ok(res.json.perSubjectUsd > 0);
  process.env.FRAMEUP_FI = 'off';
  assert.equal((await call({ method: 'GET' })).statusCode, 404);
  delete process.env.FRAMEUP_FI;
});

await check('400 for a non-ES photo link and for uploads without rights or credit; 413 for oversized uploads', async () => {
  fresh();
  for (const imageUrl of ['https://example.com/a.jpg', 'http://image-cdn.essentiallysports.com/a.jpg', 'https://image-cdn.essentiallysports.com.evil.com/a.jpg']) {
    const res = await call({ body: { op: 'restyle', imageUrl } });
    assert.equal(res.statusCode, 400, imageUrl);
  }
  const upload = `data:image/jpeg;base64,${JPEG.toString('base64')}`;
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: upload, credit: 'Imago' } })).statusCode, 400, 'no rights');
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: upload, rightsConfirmed: true } })).statusCode, 400, 'no credit');
  const big = `data:image/jpeg;base64,${Buffer.alloc(T.MAX_UPLOAD_BYTES + 1024, 0xFF).toString('base64')}`;
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: big, credit: 'Imago', rightsConfirmed: true } })).statusCode, 413);
  const notImage = `data:image/png;base64,${Buffer.from('hello world').toString('base64')}`;
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: notImage, credit: 'Imago', rightsConfirmed: true } })).statusCode, 400, 'bytes must be an image');
  assert.equal(gatewayCalls.length, 0);
});

await check('restyle: server fetches the ES photo, one Gemini edit with the photo, logs fi-restyle at usage.cost', async () => {
  fresh();
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO, team: 'Bengals' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.image, PNG_DATA_URL);
  assert.equal(res.json.model, 'google/gemini-nano-banana-2.1');
  assert.equal(res.json.costUsd, 0.0422);
  assert.equal(res.json.cached, false);
  assert.match(res.json.disclosure, /AI-restyled/);
  assert.equal(cdnCalls, 1);
  assert.equal(gatewayCalls.length, 1);
  const sent = gatewayCalls[0].body;
  assert.deepEqual(sent.modalities, ['text', 'image']);
  const parts = sent.messages[0].content;
  assert.equal(parts[0].type, 'text');
  assert.match(parts[0].text, /Keep the same person/);
  assert.match(parts[0].text, /Team colours to keep: Bengals\./);
  assert.equal(parts[1].type, 'image_url');
  assert.match(parts[1].image_url.url, /^data:image\/jpeg;base64,/);
  const row = usageRows.find(r => r.feature === 'fi-restyle' && r.ok);
  assert.ok(row, 'usage row');
  assert.equal(row.cost_usd, 0.0422);
  assert.equal(row.images, 1);
});

await check('list price when the Gateway gives no cost; cache hit costs 0 and makes no Gateway call', async () => {
  fresh();
  gatewayReply = () => ({ status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }] } });
  const first = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(first.json.costUsd, 0.0336);
  const second = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(second.json.cached, true);
  assert.equal(second.json.costUsd, 0);
  assert.equal(gatewayCalls.length, 1);
});

await check('fallback model on a primary failure', async () => {
  fresh();
  gatewayReply = body => (body.model === 'google/gemini-nano-banana-2.1'
    ? { status: 500, body: { error: { message: 'upstream error' } } }
    : { status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }], usage: { cost: 0.067 } } });
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.model, 'google/gemini-3.1-flash-image');
  assert.deepEqual(gatewayCalls.map(c => c.body.model), ['google/gemini-nano-banana-2.1', 'google/gemini-3.1-flash-image']);
  assert.ok(usageRows.some(r => r.ok === false && r.model === 'google/gemini-nano-banana-2.1'), 'the failed try is logged');
});

await check('both models fail: calm 502, no image', async () => {
  fresh();
  gatewayReply = () => ({ status: 500, body: { error: { message: 'down' } } });
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 502);
  assert.ok(!res.json.image);
});

await check('over the weekly cap: free mode skips the restyle (no Gateway call); subjects still answer by rule', async () => {
  fresh();
  weeklyUsd = 999;
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.mode, 'free');
  assert.equal(res.json.skipped, true);
  const subjects = await call({ body: { op: 'subjects', text: 'Joe Burrow loses it at Bengals sideline' } });
  assert.equal(subjects.statusCode, 200);
  assert.equal(subjects.json.subjects[0].name, 'Joe Burrow');
  assert.equal(subjects.json.source, 'rules');
  assert.equal(gatewayCalls.length, 0);
});

await check('per-person hourly restyle limit', async () => {
  fresh();
  for (let i = 0; i < 40; i++) T.recent.set('admin@essentiallysports.com', [...(T.recent.get('admin@essentiallysports.com') || []), Date.now()]);
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 429);
});

await check('subjects: names only from the headline (an invented name is dropped), headline returned verbatim', async () => {
  fresh();
  const text = 'NFL Sunday: Joe Burrow LOSES it at Bengals sideline — more';
  const res = await call({ body: { op: 'subjects', text } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.headline, text);
  assert.deepEqual(res.json.subjects.map(s => s.name), ['Joe Burrow']);
  assert.equal(res.json.subjects[0].expression, 'angry');
  assert.ok(usageRows.some(r => r.feature === 'fi-subjects'));
  const offsite = await call({ body: { op: 'subjects', text: 'https://example.com/story' } });
  assert.equal(offsite.statusCode, 400, 'only ES article links are read');
  assert.deepEqual(T.guessSubjects('Shedeur Sanders celebrates as Caitlin Clark smiles').map(s => s.name), ['Shedeur Sanders', 'Caitlin Clark']);
});

await check('a hanging primary: one shared deadline, no fallback started late, calm JSON 502, cost logged at list price', async () => {
  fresh();
  const saved = { ...T.TIMING };
  Object.assign(T.TIMING, { budgetMs: 1500, primaryMs: 600, fallbackMinMs: 1200, minStartMs: 300, marginMs: 50 });
  gatewayHang = body => body.model === 'google/gemini-nano-banana-2.1';
  const started = Date.now();
  const keepAlive = setInterval(() => {}, 50); // AbortSignal.timeout timers do not hold the event loop
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  clearInterval(keepAlive);
  Object.assign(T.TIMING, saved);
  assert.ok(Date.now() - started < 1500, `answered inside the budget (${Date.now() - started} ms)`);
  assert.equal(res.statusCode, 502);
  assert.ok(res.json.error, 'JSON error body');
  assert.deepEqual(gatewayCalls.map(c => c.body.model), ['google/gemini-nano-banana-2.1'], 'no fallback after a timeout');
  const row = usageRows.find(r => r.feature === 'fi-restyle' && r.ok === false);
  assert.ok(row, 'the timed-out call is logged');
  assert.equal(row.cost_usd, 0.0336, 'timeout counts the list price for the caps');
  assert.match(row.error, /estimated/);
});

await check('fallback only on fast failures: not on 429; the backup model price is reported', async () => {
  fresh();
  gatewayReply = () => ({ status: 429, body: { error: { message: 'rate limited' } } });
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 502);
  assert.equal(gatewayCalls.length, 1, 'a 429 does not try the dearer backup');
  assert.ok(usageRows.every(r => r.cost_usd === 0 || r.ok), 'an HTTP error costs 0');
  const config = await call({ method: 'GET' });
  assert.equal(config.json.fallbackUsd, 0.067);
  assert.equal(config.json.promptVersion, T.PROMPT_VERSION);
});

await check('the per-person limit counts paid calls only (bad input and cache hits are free)', async () => {
  fresh();
  await call({ body: { op: 'restyle', imageUrl: 'https://example.com/a.jpg' } });
  assert.equal((T.recent.get('admin@essentiallysports.com') || []).length, 0, 'bad input not counted');
  await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(T.recent.get('admin@essentiallysports.com').length, 1, 'cache hit not counted');
});

await check('article links: apostrophes kept in og:title, ES-only redirects followed', async () => {
  fresh();
  assert.equal(T.headlineFromHtml(`<meta property="og:title" content="Mahomes' wife reacts to the win - EssentiallySports">`), "Mahomes' wife reacts to the win");
  assert.equal(T.headlineFromHtml(`<meta content='He said "no" again' property='og:title'>`), 'He said "no" again');
  assert.equal(T.headlineFromHtml('<title>Joe Burrow&#8217;s night | EssentiallySports</title>'), 'Joe Burrow’s night');
  articlePages = {
    'https://essentiallysports.com/nfl-story': { status: 301, headers: { location: 'https://www.essentiallysports.com/nfl-story/' } },
    'https://www.essentiallysports.com/nfl-story/': { body: `<meta property="og:title" content="Mahomes' wife reacts to Joe Burrow">` },
    'https://www.essentiallysports.com/away': { status: 302, headers: { location: 'https://evil.example.com/x' } },
  };
  const res = await call({ body: { op: 'subjects', text: 'https://essentiallysports.com/nfl-story' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json.headline, "Mahomes' wife reacts to Joe Burrow");
  const away = await call({ body: { op: 'subjects', text: 'https://www.essentiallysports.com/away' } });
  assert.equal(away.statusCode, 502, 'a redirect off ES is not followed');
});

await check('page: no stale results, honest statuses, credits match the picture, cache key from the server', async () => {
  const page = readFileSync(path.join(root, 'fi-studio.js'), 'utf8');
  assert.ok(page.includes(`promptVersion: '${T.PROMPT_VERSION}'`), 'the page default prompt version equals PROMPT_VERSION');
  assert.match(page, /status\.data\?\.promptVersion/, 'the page takes the version from GET');
  assert.match(page, /crypto\.subtle\.digest\('SHA-256'/, 'uploads keyed on a hash of the whole photo');
  assert.match(page, /CACHE_KEEP = 30/, 'browser cache is pruned');
  assert.match(page, /person\.photo\?\.upload/, 'an upload survives a new search');
  assert.match(page, /const stale = \(\) =>/, 'late replies are dropped');
  assert.doesNotMatch(page, /Ready \(no AI/, 'a person left out is never shown as Ready');
  assert.match(page, /person\.src && person\.prep\?\.alpha\)\.sort/, 'credits / file names use the rendered people');
  assert.match(page, /AI-retouched/, 'AI retouch travels with the copied credits');
  assert.doesNotMatch(page + readFileSync(path.join(root, 'netlify/functions/fi-restyle.js'), 'utf8'), /Plain B&W still works|colours are picked by rule\./, 'no promise of a non-AI fallback');
});

await check('adapter, vercel.json, routing and price table', async () => {
  const adapter = readFileSync(path.join(root, 'api/fi-restyle.js'), 'utf8');
  assert.match(adapter, /require\('\.\.\/netlify\/functions\/fi-restyle\.js'\)/);
  const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.equal(vercel.functions['api/fi-restyle.js'].maxDuration, 60);
  const gw = require(path.join(root, 'netlify/functions/_ai-gateway.js'));
  assert.equal(gw.routeFor({ feature: 'fi-restyle' }).tier, 'image');
  assert.ok(gw.matchRoute('fi-subjects'));
  assert.equal(gw.IMAGE_PRICES['google/gemini-nano-banana-2.1'], 0.0336);
  assert.equal(typeof gw.aiImageEdit, 'function');
  const shell = readFileSync(path.join(root, 'app-shell.js'), 'utf8');
  assert.match(shell, /webFi: 'admins'/);
  assert.match(shell, /id: 'hero-fi'[^\n]*adminOnly: true/);
  assert.match(shell, /'fi-studio\.html': 'hero-fi'/);
});

await check('no secret in any reply or log line', async () => {
  const all = [...bodies, ...logs].join('\n');
  assert.ok(!all.includes(KEY_SENTINEL), 'gateway key leaked');
});

console.log(`test-feature-image: ${passed} checks passed`);
