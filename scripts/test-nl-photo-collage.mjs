// Newsletter "Photo Collage" image block (infographic-templates.js, Figma ES
// Design Team Files node 3298:6959): 600 x 186 strip of photos on the brand's
// dark colour, boxes that follow the number of photos added, and the editor
// wiring (Image blocks menu, relayout hook, lighten blend, theme.collage).
// No browser. Run: node scripts/test-nl-photo-collage.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const html = read('index.html');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
// JSON round trip: values from the vm sandbox are another realm's arrays.
const plain = value => JSON.parse(JSON.stringify(value));
const eq = (a, b, message) => { assert.deepEqual(plain(a), plain(b), message); passed += 1; };
const near = (a, b, message, tol = 0.01) => { assert.ok(Math.abs(a - b) <= tol, `${message}: ${a} vs ${b}`); passed += 1; };

// ── Template ─────────────────────────────────────────────────────────────────
const sandbox = { window: {} };
vm.runInNewContext(read('infographic-templates.js'), sandbox);
const template = sandbox.window.ES_INFOGRAPHIC_TEMPLATES.find(t => t.id === 'photo-collage');
const { photoCollage: layout, photoCollageSpec: SPEC } = sandbox.window.ES_INFOGRAPHIC_LAYOUTS;
ok(template, 'template registered');
eq([template.width, template.height], [600, 186], '600 x 186 (Figma frame)');
eq(template.exportScale, 2, 'exports at 2x (1200 x 372) for sharp email images');
eq(template.menu, 'images', 'listed under Image blocks');
eq(template.background, 'theme.collage', 'background follows the Newsletter Brand');
ok(!template.draft, 'not a draft');
const slots = template.layers.filter(l => l.type === 'photo');
eq(slots.length, 10, '10 photo slots');
ok(slots.every(s => s.blend === 'lighten' && s.id && !s.main), 'every slot: lighten blend, own id, not main');
ok(slots.every(s => s.blendStrength === 0.5), 'every slot: tint at half strength');
ok(/layer\.blendStrength < 1/.test(html) && /globalAlpha \*= 1 - layer\.blendStrength/.test(html), 'blendStrength softens the blend');
ok(slots.every(s => !s.fill), 'no slot fill (it would wash out under lighten)');
eq(typeof template.relayout, 'function', 'relayout hook');

// ── Layout by count ──────────────────────────────────────────────────────────
eq(layout(0), [], 'no boxes for 0');
const rowsOf = boxes => {
  const rows = new Map();
  boxes.forEach(b => rows.set(b.y.toFixed(3), (rows.get(b.y.toFixed(3)) || 0) + 1));
  return [...rows.values()];
};
const expected = { 1: [1], 2: [2], 3: [3], 4: [4], 5: [3, 2], 6: [3, 3], 7: [4, 3], 8: [4, 4], 9: [5, 4], 10: [5, 5] };
for (let n = 1; n <= 10; n++) {
  const boxes = layout(n);
  eq(boxes.length, n, `${n}: one box per photo`);
  eq(rowsOf(boxes), expected[n], `${n}: rows ${expected[n].join('+')}`);
  // Every row spans the full width with the design gap; rows fill the height.
  const byRow = new Map();
  boxes.forEach(b => { const k = b.y.toFixed(3); byRow.set(k, [...(byRow.get(k) || []), b]); });
  for (const row of byRow.values()) {
    near(row[0].x, 0, `${n}: row starts at the left edge`);
    near(row.at(-1).x + row.at(-1).w, SPEC.W, `${n}: row ends at the right edge`);
    for (let i = 1; i < row.length; i++) near(row[i].x - (row[i - 1].x + row[i - 1].w), SPEC.gap, `${n}: gap between boxes`);
  }
  const last = boxes.at(-1);
  near(last.y + last.h, SPEC.H, `${n}: last row reaches the bottom`);
  ok(boxes.every(b => b.w > 0 && b.h > 0), `${n}: boxes have size`);
}
eq(layout(12).length, 10, 'never more than 10 boxes');
// Figma: 10 photos = cells 115.862 wide.
near(layout(10)[0].w, 115.862, '10 photos: cell width matches Figma');

// ── Relayout follows the photos added ────────────────────────────────────────
template.relayout({ hasPhoto: () => false });
eq(slots.filter(s => !s.hidden).length, 10, 'no photos: all 10 sample slots shown');
const added = new Set(['photo2', 'photo5', 'photo9']);
template.relayout({ hasPhoto: s => added.has(s.id) });
const shown = slots.filter(s => !s.hidden);
eq(shown.map(s => s.id), ['photo2', 'photo5', 'photo9'], '3 photos: only the filled slots, in order');
eq(shown.map(s => [s.x, s.y, s.w, s.h]), layout(3).map(b => [b.x, b.y, b.w, b.h]), '3 photos: 3 boxes in one row');
template.relayout({ hasPhoto: () => false });

// ── Editor wiring ────────────────────────────────────────────────────────────
ok(html.includes('id="newsletter-images-group"'), 'Image blocks menu group');
ok(/template\.menu === 'images' \? 'newsletter-images-group'/.test(html), 'menu: images goes to Image blocks');
ok(/function relayoutInfographic\(template\)/.test(html), 'relayout hook in the engine');
ok(/if \(layer\.hidden\) return;/.test(html), 'hidden layers are not drawn');
ok(/getEditableInfographicPhotos\(template\)\.filter\(layer => !layer\.hidden\)/.test(html), 'hidden slots are not clickable');
ok(/if \(layer\.blend\) ctx\.globalCompositeOperation = layer\.blend;/.test(html), 'photo blend mode');
ok(/collage: infographicCollageColor\(ink, primary\)/.test(html), 'theme.collage token');
ok(/infographic-templates\.js\?v=(?:20261220-nlcol3|20261224-nflsc1|20261224-nlcut1|20261224-nlcut2)/.test(html), 'cache key bumped');
ok(/studio-inspector\.css\?v=(?:20261219-nlcol2|20261224-nflsc1|20261224-nlcut1|20261224-nlcut2|20261224-nlask1)/.test(html), 'panel stylesheet key bumped');

// ── Add photos (several at once) ─────────────────────────────────────────────
eq(template.multiPhoto, true, 'template asks for the Add photos button');
ok(/if \(template\.multiPhoto\) container\.appendChild\(buildInfographicMultiPhotoField\(template\)\)/.test(html), 'panel shows Add photos');
ok(/fileInput\.multiple = true;/.test(html), 'file picker takes several files');
ok(/\.ig-multi-photo-btn/.test(read('studio-inspector.css')), 'Add photos is styled');
// fillInfographicEmptySlots: empty slots in order, extra files left out.
{
  const photos = {};
  const adjust = {};
  const synced = [];
  const fake = {
    getEditableInfographicPhotos: () => slots,
    getInfographicPhoto: (_t, layer) => photos[layer.id] || null,
    getInfographicStore: () => ({ photos }),
    getInfographicAdjust: (_t, layer) => (adjust[layer.id] = adjust[layer.id] || { zoom: 2, dx: 5, dy: 5 }),
    infographicFieldSyncers: new Proxy({}, { get: (_o, key) => () => synced.push(key) }),
  };
  vm.runInNewContext(`${fnSrc('fillInfographicEmptySlots')}; this.fill = fillInfographicEmptySlots;`, fake);
  photos.photo2 = { img: 'x' };
  const files = Array.from({ length: 12 }, (_, i) => ({ img: `f${i}` }));
  eq(fake.fill(template, files.slice(0, 3)), 3, '3 files fill 3 slots');
  eq(['photo1', 'photo3', 'photo4'].map(id => photos[id].img), ['f0', 'f1', 'f2'], 'skips the filled Photo 2, keeps order');
  eq(adjust.photo1, { zoom: 1, dx: 0, dy: 0 }, 'new photo starts centred');
  ok(synced.includes('photo-collage:photo1'), 'slot thumbnail refreshed');
  eq(fake.fill(template, files), 6, 'only the 6 empty slots are filled');
  eq(fake.fill(template, files), 0, 'all full: nothing added');
}

// ── theme.collage for every brand ────────────────────────────────────────────
function fnSrc(name) {
  const start = html.indexOf(`function ${name}(`);
  let depth = 0;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    if (html[i] === '}' && --depth === 0) return html.slice(start, i + 1);
  }
  throw new Error(name);
}
const lum = html.match(/const INFOGRAPHIC_COLLAGE_LUMINANCE = ([\d.]+);/);
ok(lum, 'collage luminance constant');
const ctx = {};
vm.runInNewContext([
  `const INFOGRAPHIC_COLLAGE_LUMINANCE = ${lum[1]};`,
  fnSrc('hexToRgbTuple'), fnSrc('mixHex'), fnSrc('hexLuminance'), fnSrc('infographicCollageColor'),
  'this.collage = infographicCollageColor; this.lum = hexLuminance;',
].join('\n'), ctx);
// ES: navy ink lifted toward ES blue, about as bright as the Figma #213D5C.
const es = ctx.collage('#033162', '#0066FF');
ok(/^#[0-9A-F]{6}$/.test(es), 'ES collage colour is a hex');
near(ctx.lum(es), Number(lum[1]), 'ES collage colour matches the Figma brightness', 0.003);
eq(ctx.collage('#000000', '#000000'), '#000000', 'black brand stays black');
eq(ctx.collage('#3A5A80', '#0066FF'), '#3A5A80', 'an ink already bright enough is kept');

console.log(`test-nl-photo-collage: ${passed} passed`);
