// NL Ad Mockups render helpers (nl-ad-render.js) and page wiring, in Node.
// Run: node scripts/test-nl-ad.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const A = require(path.join(ROOT, 'nl-ad-render.js'));
const P = require(path.join(ROOT, 'nl-puzzle-render.js'));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (error) { failed++; console.log(`  FAIL ${name}\n       ${error.message}`); }
}

await test('parseRich: one paragraph per line, **bold** runs, blank lines ignored', () => {
  const paras = A.parseRich('First line with **bold words** here.\n\n  Second **one**\r\nThird');
  assert.equal(paras.length, 3);
  assert.deepEqual(paras[0], [{ text: 'First line with ', bold: false }, { text: 'bold words', bold: true }, { text: ' here.', bold: false }]);
  assert.deepEqual(paras[1], [{ text: 'Second ', bold: false }, { text: 'one', bold: true }]);
  assert.deepEqual(A.parseRich('an **open bold'), [[{ text: 'an **open bold', bold: false }]], 'an unmatched ** stays as typed');
  assert.deepEqual(A.parseRich(''), []);
});

await test('toggleBold: wraps the selection, trims spaces, unwraps bold text', () => {
  const t = 'Discover the new machines today';
  const a = A.toggleBold(t, 13, 25); // "new machines"
  assert.equal(a.text, 'Discover the **new machines** today');
  assert.equal(a.text.slice(a.start, a.end), 'new machines');
  const b = A.toggleBold(a.text, a.start, a.end);
  assert.equal(b.text, t, 'pressing Bold again removes it');
  const c = A.toggleBold(t, 12, 17); // " new " -> spaces trimmed
  assert.equal(c.text, 'Discover the **new** machines today');
  const d = A.toggleBold(c.text, 13, 20); // "**new**" selected with stars
  assert.equal(d.text, t);
  assert.equal(A.toggleBold(t, 5, 5).text, t, 'no selection, no change');
});

// Rough measure: ~0.5 em per character; bold a bit wider.
const SIZES = { label: 30, title: 20, body: 20, bodyBold: 20, cta: 19 };
const measure = (text, font) => String(text).length * SIZES[font] * (font === 'body' ? 0.5 : 0.56);

await test('wrapRuns: lines fit, words stay in order, bold stays bold', () => {
  const runs = A.parseRich('A new generation of **cryptocurrency mining hardware** has entered the market and keeps on going.')[0];
  const lines = A.wrapRuns((t, bold) => measure(t, bold ? 'bodyBold' : 'body'), runs, A.INNER);
  assert.ok(lines.length >= 2);
  const words = lines.flat();
  assert.equal(words.map(w => w.text).join(' '), 'A new generation of cryptocurrency mining hardware has entered the market and keeps on going.');
  assert.deepEqual(words.filter(w => w.bold).map(w => w.text), ['cryptocurrency', 'mining', 'hardware']);
  lines.forEach(line => { const last = line[line.length - 1]; assert.ok(last.x + last.w <= A.INNER + 0.5, 'line overflows'); });
  lines.forEach(line => { for (let i = 1; i < line.length; i++) assert.ok(line[i].x > line[i - 1].x + line[i - 1].w - 0.01, 'words overlap'); });
});

await test('layoutAd: the order of the master design, height grows with the copy and the image shape', () => {
  const base = { label: 'Pairings', title: 'Most Powerful Crypto Miners Just Released!', body: 'One.\nTwo.', cta: 'Check Out The New Way To Mine', imageRatio: 600 / 298 };
  const lay = A.layoutAd(measure, base);
  assert.equal(lay.width, 640);
  assert.equal(lay.label.text, 'PAIRINGS', 'label in caps');
  assert.ok(lay.label.y < lay.title.top && lay.title.top < lay.image.y);
  assert.ok(lay.image.y + lay.image.h < lay.paragraphs[0].top);
  assert.ok(lay.paragraphs[1].top > lay.paragraphs[0].top);
  assert.ok(lay.cta.y > lay.paragraphs[1].top);
  assert.ok(lay.height > lay.cta.y + 20);
  assert.equal(lay.image.w, 600); assert.equal(lay.image.h, 298);
  const longer = A.layoutAd(measure, { ...base, body: 'One.\nTwo.\nThree.\nFour.' });
  assert.ok(longer.height > lay.height, 'more copy, taller card');
  const square = A.layoutAd(measure, { ...base, imageRatio: 1 });
  assert.equal(square.image.h, 600, 'the image keeps its own shape');
  assert.ok(lay.cta.w > lay.cta.textW, 'the underline runs under the arrow too');
});

await test('colours: Essentially Golf matches the master design', () => {
  const c = A.adColors('essentially-golf');
  assert.equal(c.labelFill, '#008F00'); assert.equal(c.labelText, '#FFFFFF');
  assert.equal(c.link, '#0B3316'); assert.equal(c.accent, '#008F00');
  assert.equal(A.adColors('nope').id, 'essentially-golf', 'unknown ids fall back to Golf');
});

await test('colours: every newsletter has a readable label, link and accent', () => {
  for (const p of A.PUBLICATIONS) {
    const c = A.adColors(p.id);
    assert.ok(P.contrast(c.labelText, c.labelFill) >= 3, `${p.id}: label ${c.labelText} on ${c.labelFill}`);
    assert.ok(P.contrast(c.link, '#FFFFFF') >= 4.5, `${p.id}: link ${c.link}`);
    assert.ok(P.contrast(c.accent, '#FFFFFF') >= 3, `${p.id}: accent ${c.accent}`);
  }
  assert.equal(A.PUBLICATIONS, P.PUBLICATIONS, 'one newsletter list, shared with NL Puzzle');
});

await test('section label: the same spec as the Newsletter Section Header in index.html', () => {
  const html = read('index.html');
  const fn = html.slice(html.indexOf('function drawNewsletterSectionHeader('), html.indexOf('function drawNewsletterSectionHeaderOption2('));
  const num = re => Number((fn.match(re) || [])[1]);
  assert.equal(A.LABEL.h, num(/const blockH = (\d+) \* scale/), 'block height');
  assert.equal(A.LABEL.padX, num(/const padLeft = (\d+) \* scale/), 'padding');
  assert.equal(A.LABEL.size, num(/const fontSize = (\d+) \* scale/), 'font size');
  assert.equal(A.LABEL.baseline, num(/const baselineY = blockY \+ (\d+) \* scale/), 'baseline');
  assert.equal(A.LABEL.minW, num(/const figmaBlockW = (\d+) \* scale/), 'minimum width');
  assert.match(fn, /ctx\.font = `700 \$\{fontSize\}px "\$\{POST_FONT_FAMILY\}"/);
  assert.match(html, /const POST_FONT_FAMILY = 'Acumin Post';/);
  assert.match(A.FONTS.label, /^700 37px "Acumin Post"/);
  assert.match(read('nl-ad.css'), /@font-face \{ font-family: 'Acumin Post'; src: url\('fonts\/acumin-post-legacy\.otf'\)/);
});

await test('fileName: newsletter + title', () => {
  assert.equal(A.fileName('Most Powerful Crypto Miners!', 'essentially-golf'), 'nl-ad-essentially-golf-most-powerful-crypto-miners');
  assert.equal(A.fileName('', 'x'), 'nl-ad');
});

await test('page: nav entry under NL Puzzle, page id, scripts in order, no innerHTML, one primary button', () => {
  const shell = read('app-shell.js');
  assert.match(shell, /id: 'nl-puzzle'[^\n]*\n\s*\{ id: 'nl-ad', label: 'NL Ad Mockups'[^}]*href: 'nl-ad\.html'/);
  assert.match(shell, /'nl-ad\.html': 'nl-ad'/);
  assert.match(shell, /\bmegaphone: icon\(/);
  const html = read('nl-ad.html');
  assert.match(html, /<script src="nl-puzzle-render\.js\?v=[^"]+"><\/script>\s*<script src="nl-ad-render\.js\?v=[^"]+"><\/script>\s*<script src="nl-ad\.js\?v=[^"]+"><\/script>/);
  assert.match(html, /requireAuth\(`nl-ad\.html/);
  assert.equal((html.match(/es-btn--primary/g) || []).length, 1);
  assert.doesNotMatch(read('nl-ad.js'), /innerHTML|insertAdjacentHTML|document\.write/);
  const puzzleKey = read('nl-puzzle.html').match(/nl-puzzle-render\.js\?v=([^"]+)/)[1];
  assert.equal(html.match(/nl-puzzle-render\.js\?v=([^"]+)/)[1], puzzleKey, 'same nl-puzzle-render.js key as NL Puzzle');
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nnl ad: all passed');
