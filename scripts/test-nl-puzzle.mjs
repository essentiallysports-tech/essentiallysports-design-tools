// NL Puzzle render helpers (nl-puzzle-render.js) and page wiring, in Node.
// Run: node scripts/test-nl-puzzle.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const R = require(path.join(ROOT, 'nl-puzzle-render.js'));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (error) { failed++; console.log(`  FAIL ${name}\n       ${error.message}`); }
}

await test('planTiles: "?" in the centre, 8 pieces shown once, the hidden one left out', () => {
  for (let seed = 1; seed < 400; seed++) {
    for (const hidden of [0, 4, 8]) {
      const slots = R.planTiles(seed, hidden);
      assert.equal(slots.length, 9);
      assert.equal(slots[R.Q_SLOT], -1);
      const shown = slots.filter(p => p >= 0).sort((a, b) => a - b);
      assert.deepEqual(shown, [0, 1, 2, 3, 4, 5, 6, 7, 8].filter(p => p !== hidden));
    }
  }
});

await test('planTiles: no piece stays in its own place', () => {
  for (let seed = 1; seed < 2000; seed++) {
    const slots = R.planTiles(seed, seed % 9);
    slots.forEach((piece, slot) => assert.notEqual(piece, slot, `seed ${seed} slot ${slot}`));
  }
});

await test('planTiles: same seed, same order; a new seed usually differs', () => {
  assert.deepEqual(R.planTiles(42), R.planTiles(42));
  const distinct = new Set(Array.from({ length: 50 }, (_, i) => R.planTiles(i + 1).join(',')));
  assert.ok(distinct.size > 40, `only ${distinct.size} distinct orders`);
});

await test('planTiles: a bad hidden index falls back to the centre piece', () => {
  for (const bad of [-1, 9, 2.5, undefined, null, 'x']) assert.ok(!R.planTiles(7, bad).includes(4));
});

await test('the zoom slider goes as far as the renderer allows', () => {
  assert.match(read('nl-puzzle.html'), new RegExp(`id="np-zoom"[^>]*max="${R.MAX_ZOOM}"`));
});
await test('clampCrop: square, inside the photo, zoom 1..5', () => {
  const a = R.clampCrop(1600, 900, {});
  assert.equal(a.side, 900); assert.equal(a.y, 0); assert.equal(a.x, 350);
  const b = R.clampCrop(1600, 900, { zoom: 9, cx: 0, cy: 1 });
  assert.equal(b.zoom, 5); assert.equal(b.side, 180); assert.equal(b.x, 0); assert.equal(b.y, 720);
  const c = R.clampCrop(800, 1200, { zoom: 0.2, cx: 2, cy: -1 });
  assert.equal(c.zoom, 1); assert.equal(c.x, 0); assert.equal(c.y, 0); assert.equal(c.side, 800);
});

await test('pieceAt: maps a point in the crop to its 3x3 piece', () => {
  const crop = { x: 100, y: 50, side: 300 };
  assert.equal(R.pieceAt(crop, 101, 51), 0);
  assert.equal(R.pieceAt(crop, 250, 200), 4);
  assert.equal(R.pieceAt(crop, 399, 349), 8);
  assert.equal(R.pieceAt(crop, 99, 200), -1);
  assert.equal(R.pieceAt(null, 1, 1), -1);
});

await test('layout: the grid fits the left square, the text column stays inside the image', () => {
  const last = R.tileRect(8);
  assert.equal(R.tileRect(0).x, R.PAD);
  assert.ok(last.x + last.w <= R.HEIGHT, 'grid wider than the image height');
  assert.ok(last.y + last.h <= R.HEIGHT - R.PAD + 1);
  assert.ok(R.TEXT_X > last.x + last.w + 24, 'text column too close to the grid');
});

// Rough measure: bold Roboto is ~0.56 em per character.
const measureAt = (size, text) => String(text).length * size * 0.56;
await test('layoutText: 3 and 4 answers fit the height, pills do not overlap', () => {
  const q = "Which Golfer Recently Said Global Schedule Doesn't Work for Americans?";
  for (const opts of [['Bryson DeChambeau', 'Brooks Koepka', 'David Frost'], ['A', 'B', 'C', 'D']]) {
    const lay = R.layoutText(measureAt, q, opts);
    assert.equal(lay.pills.length, opts.length);
    assert.ok(lay.headline.top >= 24, 'headline starts too high');
    assert.ok(lay.headline.lines.length >= 1 && lay.headline.lines.length <= 4);
    const lastPill = lay.pills[lay.pills.length - 1];
    assert.ok(lastPill.y + lastPill.h <= R.HEIGHT - 24, 'pills run off the bottom');
    for (let i = 1; i < lay.pills.length; i++) assert.ok(lay.pills[i].y >= lay.pills[i - 1].y + lay.pills[i - 1].h);
    assert.ok(lay.pills[0].y >= lay.headline.top + lay.headline.lines.length * lay.headline.lineH);
  }
});

await test('layoutText: a very long question shrinks instead of overflowing', () => {
  const long = 'Which veteran golfer, who won twice on tour this season and once again topped the senior money list, said the schedule fails Americans?';
  const lay = R.layoutText(measureAt, long, ['One', 'Two', 'Three', 'Four']);
  assert.ok(lay.headline.size < 60);
  const width = R.WIDTH - 8 - R.TEXT_X;
  lay.headline.lines.forEach(line => assert.ok(measureAt(lay.headline.size, line) <= width + 1, line));
});

await test('cleanOptions: always 3 to 4 answers', () => {
  assert.equal(R.cleanOptions([]).length, 3);
  assert.equal(R.cleanOptions(['a']).length, 3);
  assert.equal(R.cleanOptions(['a', 'b', 'c', 'd', 'e']).length, 4);
});

await test('wrapText keeps every word, in order', () => {
  const text = 'one two three four five six seven eight nine ten';
  const lines = R.wrapText(t => t.length * 10, text, 100);
  assert.equal(lines.join(' '), text);
  lines.forEach(line => assert.ok(line.length * 10 <= 100 || !line.includes(' ')));
});

await test('fileName: short, safe slug', () => {
  assert.equal(R.fileName("Which golfer said it doesn't work?"), 'nl-puzzle-which-golfer-said-it-doesn-t-work');
  assert.equal(R.fileName(''), 'nl-puzzle');
  assert.ok(R.fileName('x'.repeat(200)).length <= 'nl-puzzle-'.length + 48);
});

// The array literal `const NAME = [ ... ];` from index.html, evaluated.
// `from` starts the evaluated code earlier, for constants the array uses.
function indexArray(name, from) {
  const html = read('index.html');
  const start = html.indexOf(`const ${name} = [`);
  assert.ok(start >= 0, `${name} in index.html`);
  const end = html.indexOf('\n];', start);
  const head = from ? html.indexOf(from) : start;
  assert.ok(head >= 0 && head <= start, `${from} before ${name}`);
  return new Function(`${html.slice(head, end + 3)}\nreturn ${name};`)();
}

// A theme limited to the Section Header options (e.g. Tennis Special Theme) is not a publication.
const headerOnly = b => Array.isArray(b.assets) && b.assets.length > 0 && b.assets.every(a => /^section-header/.test(a));
await test('publications: same colours as the Newsletter editor (index.html NEWSLETTER_BRANDS)', () => {
  const brands = indexArray('NEWSLETTER_BRANDS');
  const ours = R.PUBLICATIONS.map(p => p.id);
  for (const b of brands) {
    if (b.tagStyle === 'outline') { assert.ok(!ours.includes(b.id), `${b.id} (Tag FI only) is left out`); continue; }
    if (headerOnly(b)) { assert.ok(!ours.includes(b.id), `${b.id} (Section Header only) is left out`); continue; }
    const p = R.PUBLICATIONS.find(x => x.id === b.id);
    assert.ok(p, `${b.label} (${b.id}) is in the NL Puzzle list`);
    assert.equal(p.label, b.label, `${b.id} label`);
    assert.equal(p.background, b.background, `${b.id} background`);
    assert.equal(p.foreground, b.foreground, `${b.id} foreground`);
    for (const k of ['primary', 'onPrimary', 'secondary', 'onSecondary']) assert.equal(p.fi?.[k], b.fi?.[k], `${b.id} fi.${k}`);
  }
  assert.equal(R.PUBLICATIONS.length, brands.filter(b => b.tagStyle !== 'outline' && !headerOnly(b)).length, 'no extra publications');
});

await test('publications: paper and border from the Trivia widget where it has one', () => {
  for (const t of indexArray('TRIVIA_BRANDS', 'const GOLF_TRIVIA_DEFAULTS = {')) {
    const ours = R.TRIVIA_PAPER[t.id];
    assert.ok(ours, `${t.id} trivia paper`);
    assert.equal(ours.paper, t.background, `${t.id} paper`);
    assert.equal(ours.line, t.border, `${t.id} border`);
  }
});

await test('palettes: the "?" tile stands out on the paper and its "?" reads on it, for every newsletter', () => {
  for (const p of R.PUBLICATIONS) {
    const c = R.paletteFor(p.id);
    assert.ok(R.contrast(c.markFill, c.paper) >= 3, `${p.id}: tile ${c.markFill} on paper ${c.paper} = ${R.contrast(c.markFill, c.paper).toFixed(2)}`);
    assert.ok(R.contrast(c.mark, c.markFill) >= 3, `${p.id}: "?" ${c.mark} on ${c.markFill} = ${R.contrast(c.mark, c.markFill).toFixed(2)}`);
    assert.ok(R.contrast(c.ink, c.paper) >= 7, `${p.id}: text on paper`);
    for (const k of ['paper', 'tileEmpty', 'markFill', 'mark', 'pillLine']) assert.match(c[k], /^#[0-9A-F]{6}$/i, `${p.id}.${k}`);
  }
});

await test('palettes: Essentially Golf keeps the approved look; unknown ids fall back to it', () => {
  const golf = R.paletteFor('essentially-golf');
  for (const k of Object.keys(R.COLORS)) assert.equal(golf[k], R.COLORS[k], k);
  assert.equal(R.paletteFor('nope').id, 'essentially-golf');
  assert.equal(R.paletteFor(undefined).id, R.DEFAULT_PUBLICATION);
  assert.equal(R.paletteFor('steelers-huddle').markFill, '#000000');
  assert.equal(R.paletteFor('steelers-huddle').mark, '#F0AE00');
  assert.equal(R.paletteFor('essentially-cfb').markFill, '#6D2020');
  assert.equal(R.paletteFor('chiefs-huddle').markFill, '#E31836');
});

await test('fileName: carries the newsletter id', () => {
  assert.equal(R.fileName('Who is it?', 'essentially-dunk'), 'nl-puzzle-essentially-dunk-who-is-it');
  assert.equal(R.fileName('Who is it?', 'made-up'), 'nl-puzzle-who-is-it');
});

await test('page: nav entry under Newsletter, page id, scripts loaded, no innerHTML', () => {
  const shell = read('app-shell.js');
  assert.match(shell, /id: 'newsletter'[^\n]*\n\s*\{ id: 'nl-puzzle', label: 'NL Puzzle'[^}]*href: 'nl-puzzle\.html'/);
  assert.match(shell, /'nl-puzzle\.html': 'nl-puzzle'/);
  assert.match(shell, /\bpuzzle: icon\(/);
  const html = read('nl-puzzle.html');
  assert.match(html, /<script src="nl-puzzle-render\.js\?v=[^"]+"><\/script>\s*<script src="nl-puzzle\.js\?v=[^"]+"><\/script>/);
  assert.match(html, /requireAuth\(`nl-puzzle\.html/);
  assert.equal((html.match(/es-btn--primary/g) || []).length, 1, 'one primary button');
  assert.doesNotMatch(read('nl-puzzle.js'), /innerHTML|insertAdjacentHTML|document\.write/);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nnl puzzle: all passed');
