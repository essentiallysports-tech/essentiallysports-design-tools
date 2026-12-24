// Newsletter "Quote of the Day" text block (infographic-templates.js, owner
// reference project-docs/refs/quote-of-the-day-ref.png): the template's fields,
// the header colour options (= every ES brand colour, text by contrast), the
// layout (verbatim text, quote autofit 1-3 lines, never clipped, inside the
// 32px safe margin) and the editor wiring. No browser: the layout runs with a
// deterministic measure; scripts/check-nl-quote.mjs checks the real fonts.
// Run: node scripts/test-nl-quote.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const html = read('index.html');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

// ── Template data ─────────────────────────────────────────────────────────
const sandbox = { window: {} };
vm.runInNewContext(read('infographic-templates.js'), sandbox);
const template = sandbox.window.ES_INFOGRAPHIC_TEMPLATES.find(t => t.id === 'quote-of-the-day');
const { quoteOfTheDay: layout, quoteOfTheDaySpec: SPEC } = sandbox.window.ES_INFOGRAPHIC_LAYOUTS;
ok(template, 'template registered in ES_INFOGRAPHIC_TEMPLATES');
eq([template.width, template.height], [960, 350], '960 x 350');
eq(template.label, 'Quote of the Day', 'label');
eq(template.menu, 'blocks', 'listed under Text blocks');
eq(template.brandPicker, false, 'own colour choice: no Newsletter Brand picker');
ok(!template.layers.some(l => l.type === 'photo'), 'no photo slot (imageless asset)');
ok(!template.draft, 'not a draft');

const fields = Object.fromEntries(template.layers.filter(l => l.id).map(l => [l.id, JSON.parse(JSON.stringify(l))]));
eq(Object.keys(fields), ['header', 'headerColor', 'quote', 'attribution'], 'editable fields, in panel order');
eq(fields.header.default, 'QUOTE OF THE DAY', 'header default');
eq(fields.quote.default, '"To be number one, you have to train like you\'re number two."', 'quote default (straight quotes, as in the reference)');
eq(fields.attribution.default, '– Maurice Greene', 'attribution default');
for (const id of ['header', 'quote', 'attribution']) {
  ok(fields[id].type === 'text' && fields[id].panelOnly, `${id}: a panel text field drawn by the custom layer`);
  ok(!fields[id].uppercase, `${id}: never re-cased`);
  ok(fields[id].maxLength > 0, `${id}: input length limit`);
}
ok(fields.quote.maxLines > 1, 'quote field is a textarea');
eq(fields.headerColor.type, 'swatches', 'header colour is a swatch field');
eq(fields.headerColor.options, 'es-brand', 'header colour offers the ES brand colours');
eq(fields.headerColor.default, 'ES Blue', 'header colour default ES Blue');
ok(template.layers.some(l => l.type === 'custom' && typeof l.draw === 'function'), 'custom layer draws the block');
const rule = template.layers.find(l => l.type === 'rect' && l.fill);
eq([rule.x, rule.w, rule.h], [SPEC.margin, 960 - 2 * SPEC.margin, 2], 'rule spans the safe area, 2px');

// Spacing on the 4/8 grid, 32px safe margin.
for (const key of ['margin', 'pillTop', 'pillH', 'pillPadX', 'ruleY', 'textTop']) ok(SPEC[key] % 4 === 0, `${key} on the 4px grid (${SPEC[key]})`);
eq(SPEC.textBottom, 350 - SPEC.margin, 'text area stops at the bottom safe margin');
eq(SPEC.ruleY - (SPEC.pillTop + SPEC.pillH), 24, '24px pill to rule');
eq(SPEC.textTop - SPEC.ruleY, 24, '24px from the rule to the text area');

// ── Header colour options = the ES brand palette ──────────────────────────
function extract(name) {
  const start = html.indexOf(name);
  assert.ok(start >= 0, `${name} in index.html`);
  let i = html.indexOf('{', start);
  if (name.startsWith('const ')) i = html.indexOf('[', start);
  const open = html[i];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  for (; i < html.length; i++) {
    if (html[i] === open) depth++;
    else if (html[i] === close && --depth === 0) break;
  }
  return html.slice(start, html[i + 1] === ';' ? i + 2 : i + 1);
}
const require = createRequire(import.meta.url);
const ESGuidelines = require(path.join(ROOT, 'es-guidelines.js'));
const ctx = { window: { ESGuidelines } };
vm.runInNewContext([
  extract('function hexToRgb('), extract('function channelToLinear('), extract('function luminance('), extract('function contrastRatio('),
  extract('const NEWSLETTER_BRANDS = '), extract('function getEsBrandSwatchOptions('),
  'this.out = { options: getEsBrandSwatchOptions(), brands: NEWSLETTER_BRANDS, contrastRatio };',
].join('\n'), ctx);
const { contrastRatio } = ctx.out;
// Plain copies: objects made in the vm have another realm's prototypes.
const { options, brands } = JSON.parse(JSON.stringify({ options: ctx.out.options, brands: ctx.out.brands }));
const C = ESGuidelines.COLORS;
const palette = [['ES Blue', C.esBlue.hex], ['ES Navy', C.esNavy.hex], ['Black', C.black.hex], ...brands.map(b => [b.label, b.background])];
const expected = [];
for (const [key, hex] of palette) {
  const fill = hex.toUpperCase();
  if (expected.some(e => e.fill === fill) || contrastRatio(fill, '#FFFFFF') < 1.05) continue;
  expected.push({ key, fill });
}
eq(options.map(o => ({ key: o.key, fill: o.fill })), expected, 'options = ES core colours + every Newsletter brand colour (deduped, white left out)');
ok(options.length >= 20, `all brand colours offered (${options.length})`);
eq(options[0], { key: 'ES Blue', fill: '#0A7DFA', text: '#FFFFFF', outline: false }, 'ES Blue first, white text');
ok(new Set(options.map(o => o.key)).size === options.length, 'swatch names are unique');
for (const brand of brands) {
  const hex = brand.background.toUpperCase();
  if (hex === '#FFFFFF') continue;
  ok(options.some(o => o.fill === hex), `${brand.label} colour offered`);
}
for (const o of options) {
  ok(contrastRatio(o.fill, o.text) >= 3, `${o.key}: text reads on the pill (${contrastRatio(o.fill, o.text).toFixed(2)}:1)`);
  ok(o.text === (contrastRatio(o.fill, '#FFFFFF') >= 3 ? '#FFFFFF' : '#000000'), `${o.key}: white on dark, black on light`);
}
const byKey = Object.fromEntries(options.map(o => [o.key, o]));
eq(byKey['Break Point'].text, '#000000', 'light lime gets black text');
eq(byKey['Essentially Golf'].text, '#FFFFFF', 'golf green gets white text');
eq(byKey['ES Navy'].text, '#FFFFFF', 'navy gets white text');
ok(byKey['Cowboys Huddle'].outline, 'near-white colour gets an outline on the white panel');

// ── Layout: deterministic measure (condensed bold ~0.42 em a character) ───
const width = (spec, size, text) => [...String(text)].length * size * (spec.family === 'Acumin Post' ? 0.46 : 0.42);
const m = {
  width,
  ascent: (spec, size) => size * 0.72,
  descent: (spec, size, text) => (/[gjpqy,]/.test(text) ? size * 0.2 : 0),
};
const run = values => layout({ header: fields.header.default, quote: fields.quote.default, attribution: fields.attribution.default, ...values }, m);
const W = 960, H = 350, M = SPEC.margin;
function inside(box, label) {
  ok(box.left >= M - 0.01 && box.right <= W - M + 0.01, `${label}: inside the side margins (${box.left.toFixed(1)}-${box.right.toFixed(1)})`);
  ok(box.top >= M - 0.01 && box.bottom <= H - M + 0.01, `${label}: inside the top/bottom margins (${box.top.toFixed(1)}-${box.bottom.toFixed(1)})`);
}
function noOverflow(out, label) {
  if (out.pill) inside({ left: out.pill.x, right: out.pill.x + out.pill.w, top: out.pill.y, bottom: out.pill.y + out.pill.h }, `${label} pill`);
  if (out.quote) {
    ok(!out.quote.overflow, `${label}: quote fits`);
    out.quote.lines.forEach((line, i) => {
      inside(line, `${label} quote line ${i + 1}`);
      ok(line.top >= SPEC.textTop - 0.01, `${label} quote line ${i + 1} below the rule area`);
    });
  }
  if (out.attribution) {
    inside(out.attribution, `${label} attribution`);
    const last = out.quote?.lines.at(-1);
    if (last) ok(out.attribution.top > last.bottom, `${label}: attribution under the quote, no overlap`);
  }
  if (out.pill && out.quote) ok(out.pill.y + out.pill.h < out.rule.y && out.rule.y + out.rule.h < out.quote.lines[0].top, `${label}: pill, rule, quote in order`);
  const allWords = out.quote ? out.quote.lines.join(' ') : '';
  return allWords;
}

// Default: the reference's 2 lines.
const def = run({});
eq(def.quote.lines.length, 2, 'default quote on 2 lines');
eq(def.quote.lines.map(l => l.text).join(' '), fields.quote.default, 'default quote verbatim');
ok(def.quote.size <= SPEC.quoteMax && def.quote.size >= SPEC.quoteMin, `default size in range (${def.quote.size})`);
eq(def.pill.text, 'QUOTE OF THE DAY', 'pill text');
eq(def.attribution.text, '– Maurice Greene', 'attribution text');
noOverflow(def, 'default');
ok(Math.abs((def.pill.x + def.pill.w / 2) - W / 2) < 0.01, 'pill centred');
def.quote.lines.forEach(l => ok(Math.abs((l.left + l.right) / 2 - W / 2) < 0.01, 'quote lines centred'));

// Verbatim: case, quote marks, punctuation and line breaks as typed.
const typed = [
  { quote: '“curly quotes” stay curly, lower case stays lower', attribution: '— lebron james, 2016' },
  { quote: "'single' and \"double\" marks ... and ALL CAPS?!", attribution: '- someone' },
  { quote: 'No marks at all', attribution: '' },
  { quote: 'First line\nSecond line', attribution: 'X' },
];
for (const values of typed) {
  const out = run(values);
  eq(out.quote.lines.map(l => l.text).join(values.quote.includes('\n') ? '\n' : ' '), values.quote, `quote verbatim: ${values.quote}`);
  if (values.attribution) eq(out.attribution.text, values.attribution, `attribution verbatim: ${values.attribution}`);
  else eq(out.attribution, null, 'empty attribution draws nothing');
  noOverflow(out, values.quote.slice(0, 20));
}
eq(run({ header: 'Words of the week' }).pill.text, 'Words of the week', 'header verbatim (not upper-cased)');
eq(run({ header: '   ' }).pill, null, 'empty header: no empty pill');

// Autofit: a short quote is big, a long one fills 3 lines smaller; never clipped.
const short = run({ quote: '"Win."' });
eq(short.quote.lines.length, 1, 'short quote: 1 line');
eq(short.quote.size, SPEC.quoteMax, 'short quote at the largest size');
noOverflow(short, 'short');
const long = run({ quote: '"Excellence is not a singular act but a habit. You are what you repeatedly do, and the greatest champions are the ones who keep showing up when no one is watching."' });
eq(long.quote.lines.length, 3, 'long quote: 3 lines');
ok(long.quote.size < def.quote.size && long.quote.size >= SPEC.quoteMin, `long quote smaller, still >= ${SPEC.quoteMin} (${long.quote.size})`);
const LONG = '"Excellence is not a singular act but a habit. You are what you repeatedly do, and the greatest champions are the ones who keep showing up when no one is watching."';
eq(long.quote.lines.map(l => l.text).join(' '), LONG, 'long quote kept whole, verbatim');
noOverflow(long, 'long');
const max = run({ quote: 'x'.repeat(10) + ' ' + 'word '.repeat(42).trim(), attribution: '– A very long attribution line, with a title, a team and a date' });
ok(max.quote.size >= SPEC.floor, 'longest allowed quote: size never under the floor');
noOverflow(max, 'max length');
eq(max.quote.lines.map(l => l.text).join(' '), 'x'.repeat(10) + ' ' + 'word '.repeat(42).trim(), 'longest quote: every word drawn');
const oneWord = run({ quote: 'Supercalifragilisticexpialidociousandthensome'.repeat(2) });
noOverflow(oneWord, 'one huge word');
const sizes = ['"A"', '"Short and sweet."', fields.quote.default, long.quote.lines.map(l => l.text).join(' ')].map(q => run({ quote: q }).quote.size);
ok(sizes.every((s, i) => i === 0 || s <= sizes[i - 1]), `size steps down as the quote grows (${sizes.join(' > ')})`);
const longHeader = run({ header: 'A very long header that someone typed into the field' });
noOverflow(longHeader, 'long header');

// ── Editor wiring ─────────────────────────────────────────────────────────
ok(/<optgroup label="Text blocks" id="newsletter-blocks-group"><\/optgroup>/.test(html), 'Text blocks group in the Newsletter asset dropdown');
ok(html.includes("template.menu === 'blocks' ? 'newsletter-blocks-group'"), 'registration puts blocks in their group');
ok(html.includes("if (layer.options === 'es-brand') return getEsBrandSwatchOptions();"), 'swatch source es-brand');
ok(html.includes('if (layer.panelOnly) return;'), 'panel-only text not drawn twice');
ok(html.includes("layer.type === 'custom' && typeof layer.draw === 'function'"), 'custom layers drawn');
ok(html.includes('[data-infographic-brand="off"] #newsletter-brand-card'), 'brand picker hidden for the block');
// (20261204-nlyt1: the Defending Champion name pill width, template audit.)
ok(/infographic-templates\.js\?v=(?:20261201-qotd1|20261204-nlyt1|20261219-nlcol1|20261219-nlcol2|20261220-nlcol3|20261224-nflsc1|20261224-nlcut1|20261224-nlcut2)/.test(html), 'cache key bumped');
ok(fs.existsSync(path.join(ROOT, 'assets/template-thumbs/newsletter-ig-quote-of-the-day.webp')), 'template picker thumbnail');
const updates = JSON.parse(read('tours/updates.json'));
ok(updates.entries.some(e => (e.templates || []).some(([ws, v]) => ws === 'newsletter' && v === 'ig-quote-of-the-day')), "What's new tags it New");

console.log(`test-nl-quote: ${passed} checks passed`);
