// Layout QA unit tests (no network, no browser): the post-layout QA and
// auto-repair pass (frameup-layout-ai-core polish) and the rules behind it,
// each on a synthetic spec that reproduces a defect the owner saw on the
// live AI layouts (2026-12-05):
//   1. a brief line dropped (the quote), a design ending on a colon line;
//   2. timeline markers off their items, a dot AND a number, a rule past the last item;
//   3. an empty lower band, the content bunched up top;
//   4. uneven gaps between repeated items;
//   5. long sentences in ALL CAPS;
//   6. a mist ending in a hard seam, a covered face, a name the brief never typed,
//      a ranking without its values, the wrong team's colours.
// Run: node scripts/test-layout-qa.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const L = require('../frameup-layout-ai-core.js');
const AI = require('../netlify/functions/_layout-ai.js');
const CORE = require('../frameup-brief-core.js');
const PLAN = require('../netlify/functions/_brief-plan.js');
const COMPOSER = require('../netlify/functions/_composer.js');

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const clone = x => JSON.parse(JSON.stringify(x));

const HART = [
  'SLIDE 2 – WHAT HAPPENED?',
  'During the latest episode of The Roommates Show, Josh Hart and Jalen Brunson were asked who would struggle more if they swapped lives for a week.',
  'Brunson argued that Hart had more responsibilities on and off the court.',
  'But Hart had a different take:',
  '"But you have to deal with a Black wife. That\'s the hardest thing."',
].join('\n');
const QUOTE = '"But you have to deal with a Black wife. That\'s the hardest thing."';
const LINES = HART.split('\n').slice(1);
const photo = { url: 'https://img.test/hart.jpg', title: 'Josh Hart', verified: true };
const palette = { colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
// The model's plan, with the quote handled three wrong ways.
function planWith(variant) {
  const copy = [{ id: 'c1', slide: 1, role: 'headline', text: 'WHAT HAPPENED?' }, ...LINES.slice(0, 3).map((t, i) => ({ id: `c${i + 2}`, slide: 1, role: 'bullet', text: t }))];
  const instructions = [{ text: 'SLIDE 2 - WHAT HAPPENED?', kind: 'label' }];
  if (variant === 'speaker') copy.push({ id: 'c5', slide: 1, role: 'speaker', text: QUOTE });
  if (variant === 'instruction') instructions.push({ text: QUOTE, kind: 'note' });
  return PLAN.normalisePlan({ structure: 'story', posts: 1, post: 1, subject: 'Josh Hart', copy, instructions, photos: [{ slide: 1, slot: 'main', who: 'Josh Hart' }], sides: [], research: [], slides: [{ n: 1, fit: 'good', designs: [] }], notes: [] }, HART);
}
const hartData = (extra = {}) => {
  const plan = planWith('drop');
  const input = PLAN.layoutInput(plan, 1);
  return L.dataFrom({ brief: PLAN.slideText(plan, 1), ask: { ...CORE.readAsk(''), ...input.ask }, subject: 'Josh Hart', photos: [photo], lines: PLAN.slideOwnLines(plan, 1), ...extra });
};
const scene = (spec, data, opts = {}) => L.compile(spec, data, { palette, ...opts }).scene;
const textOf = sc => sc.layers.filter(l => l.text).map(l => L.norm(l.text));
const est = l => L.estimateFit(l);
const inkTop = l => { const m = est(l); return l.valign === 'bottom' ? l.y + l.h - m.height : l.valign === 'middle' ? l.y + (l.h - m.height) / 2 : l.y; };
const inkBottom = l => inkTop(l) + est(l).height;

// ── 1. Every line, in reading order ──────────────────────────────────────
test('a quote the plan left out (dropped, filed as an instruction, or as the speaker) comes back as copy', () => {
  for (const variant of ['drop', 'instruction', 'speaker']) {
    const plan = planWith(variant);
    const q = plan.copy.find(c => L.norm(c.text) === L.norm(QUOTE));
    assert.ok(q && q.role === 'quote', `${variant}: the quote is copy, role quote`);
    assert.ok(!plan.instructions.some(i => L.norm(i.text) === L.norm(QUOTE)), `${variant}: never an instruction`);
    const input = PLAN.layoutInput(plan, 1);
    const d = L.dataFrom({ brief: HART, ask: { ...CORE.readAsk(''), ...input.ask }, photos: [photo] });
    assert.deepEqual(d.bullets.map(b => L.norm(b.text)), LINES.map(L.norm), `${variant}: the layout gets all four lines in the brief's order`);
    assert.equal(d.quotes.length, 0, `${variant}: the quote is not a second, separate block`);
    assert.ok(d.bullets[3].quote, `${variant}: the quote line is marked as the quote`);
    // (A quote story is not a sequence: a list, never a dotted timeline.)
    assert.deepEqual(L.structuresFor(d, 2).sort(), ['bullet-list', 'photo-split'].sort());
  }
});
test('the code read (readAsk) never puts the quote in both lists', () => {
  const d = L.dataFrom({ brief: HART, ask: CORE.readAsk(HART), photos: [photo] });
  const need = L.requiredSlots(d).filter(n => /^bullets|^quotes/.test(n.slot));
  assert.equal(need.filter(n => L.norm(n.text) === L.norm(QUOTE)).length, 1, 'the quote is required exactly once');
  assert.ok(d.bullets.at(-1).quote && L.norm(d.bullets.at(-1).text) === L.norm(QUOTE));
});
test('a separate quote joins the list right after its lead-in', () => {
  const d = L.dataFrom({ brief: HART, ask: { headline: 'WHAT HAPPENED?', bullets: LINES.slice(0, 3), quotes: [{ text: QUOTE, name: 'Mikal Bridges' }] }, photos: [photo] });
  assert.deepEqual(d.bullets.map(b => b.text.slice(0, 12)), LINES.map(t => t.slice(0, 12)));
  assert.ok(!d.bullets[3].by, 'a speaker the brief never typed is not printed');
});
test('a layout missing a brief line is rejected on every lane (data.lines)', () => {
  const d = hartData();
  assert.equal(d.lines.length, 4);
  const good = scene(L.fallbackSpec('photo-split', d), d);
  assert.ok(L.validate(clone(good), d).ok, L.validate(clone(good), d).errors.map(e => e.msg).join(' | '));
  // The upstream loss: the layout's data has three lines, the brief has four.
  const lossy = { ...d, bullets: d.bullets.slice(0, 3) };
  const sc = scene(L.fallbackSpec('photo-split', lossy), lossy);
  const v = L.validate(clone(sc), lossy);
  assert.ok(v.errors.some(e => e.rule === 'user-text' && /hardest thing/.test(e.msg)), 'the quote missing is an error');
});
test('lines out of order (the quote above its lead-in) are an error', () => {
  const d = hartData();
  const sc = scene(L.fallbackSpec('vertical-timeline', d), d);
  const a = sc.layers.find(l => l.slot === 'bullets.2.text'); const b = sc.layers.find(l => l.slot === 'bullets.3.text');
  const y = a.y; a.y = b.y; b.y = y;
  assert.ok(L.validate(clone(sc), d).errors.some(e => e.rule === 'reading-order'));
});
test('one-slide briefs: a template that drops a line is caught (designProblems)', () => {
  const plan = planWith('drop');
  const design = { template: 'asap-template-1', uses: ['c1', 'c2', 'c3', 'c4'], fields: { title: 'WHAT HAPPENED?', rows: LINES.slice(0, 3) } };
  const probs = PLAN.designProblems(design, plan, 1);
  assert.ok(probs.some(p => p.code === 'dropped' && /hardest thing/.test(p.msg)), JSON.stringify(probs));
});

// ── 2. Markers bound to their items ──────────────────────────────────────
const timelineSpec = (extra = {}) => ({
  structure: 'vertical-timeline', name: 'Story timeline', tone: 'dark',
  layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
    { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 230, w: 980, h: 150, font: 'pill', size: 100, minSize: 60, maxLines: 2, color: '$boxInk', box: { color: '$box' }, valign: 'top' },
    // The rule runs on past the last item; markers sit at fixed offsets.
    { type: 'shape', shape: 'rect', x: 103, y: 420, w: 6, h: 860, color: '$accent' },
    { type: 'repeat', over: 'bullets', x: 0, y: 440, dy: 190, layers: [
      { type: 'shape', shape: 'circle', x: 84, y: 60, w: 44, h: 44, color: '$accent' },
      { type: 'text', role: 'number', bind: 'item.n', x: 140, y: 0, w: 60, h: 60, font: 'display', size: 50, maxLines: 1, color: '$accent' },
      { type: 'text', role: 'body', bind: 'item.text', x: 210, y: 0, w: 820, h: 180, font: 'display', size: 40, minSize: 34, maxLines: 4, color: '$ink', valign: 'top', case: 'upper' },
    ] },
    ...(extra.layers || []),
  ],
});
test('markers: one system per item, each on its item\'s first line; the rule ends at the last item', () => {
  const d = hartData({ photos: [] });
  const sc = scene(timelineSpec(), d);
  const p = L.polish(sc, d);
  const L2 = p.scene.layers;
  assert.ok(!L2.some(l => l.ordinal), 'a dot on a rule: the numbers go (never both)');
  const dots = L2.filter(l => l.type === 'shape' && l.shape === 'circle');
  const texts = L2.filter(l => /^bullets\.\d+\.text$/.test(l.slot || ''));
  assert.equal(dots.length, 4); assert.equal(texts.length, 4);
  dots.forEach((dot, i) => {
    const mid = texts[i].y + est(texts[i]).firstMid;
    assert.ok(Math.abs(dot.y + dot.h / 2 - mid) <= 2, `dot ${i} at ${dot.y + dot.h / 2}, first line at ${mid}`);
  });
  const rule = L2.find(l => l.type === 'shape' && l.shape === 'rect' && l.w === 6);
  assert.ok(Math.abs(rule.y - (dots[0].y + 22)) <= 1 && Math.abs(rule.y + rule.h - (dots[3].y + 22)) <= 1, 'the rule runs dot to dot');
  assert.ok(L.validate(clone(p.scene), d).ok, L.validate(clone(p.scene), d).errors.map(e => e.msg).join(' | '));
});
test('markers placed in their own repeat (another dy) still land on their items', () => {
  const d = hartData();
  const spec = timelineSpec();
  const rep = spec.layers.find(l => l.type === 'repeat');
  rep.layers = rep.layers.filter(l => l.type === 'text' && l.bind === 'item.text');
  spec.layers.push({ type: 'repeat', over: 'bullets', x: 0, y: 470, dy: 230, layers: [{ type: 'shape', shape: 'circle', x: 84, y: 0, w: 44, h: 44, color: '$accent' }] });
  const p = L.polish(scene(spec, d), d);
  const dots = p.scene.layers.filter(l => l.shape === 'circle');
  const texts = p.scene.layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || ''));
  dots.forEach((dot, i) => assert.ok(Math.abs(dot.y + 22 - (texts[i].y + est(texts[i]).firstMid)) <= 2, `dot ${i}`));
});
test('numbered list without a rule keeps the numbers, not stray squares', () => {
  const d = hartData();
  const spec = timelineSpec();
  spec.layers = spec.layers.filter(l => !(l.type === 'shape' && l.shape === 'rect' && l.w === 6));
  spec.layers.find(l => l.type === 'repeat').layers[0] = { type: 'shape', shape: 'rect', x: 84, y: 60, w: 20, h: 20, color: '$accent' };
  const p = L.polish(scene(spec, d), d);
  assert.equal(p.scene.layers.filter(l => l.ordinal).length, 4);
  assert.equal(p.scene.layers.filter(l => l.type === 'shape' && l.w === 20).length, 0);
});

// ── 3 + 4. Fill and rhythm ───────────────────────────────────────────────
test('fill: a list bunched up top grows and spreads down to the foot; equal gaps', () => {
  const d = L.dataFrom({ brief: 'x', ask: { headline: 'HOW THE CHIEFS GET IN', bullets: ['Beat the Raiders', 'Broncos lose to the Chargers on Sunday night in Denver', 'Bills lose one of two'] } });
  const spec = { structure: 'photo-split', tone: 'dark', layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
    { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 230, w: 980, h: 120, font: 'pill', size: 90, minSize: 60, maxLines: 1, color: '$boxInk', box: { color: '$box' }, valign: 'top' },
    { type: 'repeat', over: 'bullets', x: 50, y: 400, dy: 120, layers: [
      { type: 'shape', shape: 'rect', x: 0, y: 12, w: 18, h: 18, color: '$accent' },
      { type: 'text', role: 'body', bind: 'item.text', x: 40, y: 0, w: 940, h: 110, font: 'display', size: 40, minSize: 34, maxLines: 3, color: '$ink', valign: 'top' },
    ] },
  ] };
  const before = scene(spec, d);
  assert.ok(L.polish(before, d, { checkOnly: true }).problems.some(p => p.rule === 'balance'), 'the empty lower band is a fault');
  const p = L.polish(before, d);
  assert.deepEqual(p.problems, []);
  const texts = p.scene.layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || ''));
  assert.ok(inkBottom(texts[2]) >= 1100, `the list ends at ${Math.round(inkBottom(texts[2]))}`);
  assert.ok(texts.every(t => t.size > 40 && t.size <= 104), `type grew within limits: ${texts.map(t => t.size)}`);
  assert.equal(new Set(texts.map(t => t.size)).size, 1, 'one size for every item');
  const gaps = [inkTop(texts[1]) - inkBottom(texts[0]), inkTop(texts[2]) - inkBottom(texts[1])];
  assert.ok(Math.abs(gaps[0] - gaps[1]) <= 2, `equal gaps: ${gaps.map(Math.round)}`);
  // Markers follow (the squares on each item's first line).
  const sq = p.scene.layers.filter(l => l.type === 'shape' && l.w === 18);
  sq.forEach((s, i) => assert.ok(Math.abs(s.y + 9 - (texts[i].y + est(texts[i]).firstMid)) <= 2));
  assert.ok(L.validate(clone(p.scene), d).ok);
});
test('rhythm: items of different lengths at a fixed step get equal gaps', () => {
  const d = hartData();
  const sc = scene(timelineSpec(), d);
  const p = L.polish(sc, d);
  const t = p.scene.layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || ''));
  const gaps = t.slice(1).map((x, i) => inkTop(x) - inkBottom(t[i]));
  assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 2, `gaps ${gaps.map(Math.round)}`);
});
test('fill: the last block (a quote, a headline) grows into its box, then sits at its foot', () => {
  const d = L.dataFrom({ brief: 'x', ask: { headline: 'CHIEFS BEAT BILLS IN OT' } });
  const spec = { structure: 'editorial-cover', tone: 'dark', layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
    { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 700, w: 980, h: 500, font: 'pill', size: 90, minSize: 60, maxLines: 3, color: '$boxInk', box: { color: '$box' }, valign: 'top' },
  ] };
  const p = L.polish(scene(spec, d), d);
  const h = p.scene.layers.find(l => l.slot === 'headline');
  assert.ok(h.size > 90 && h.size <= 150);
  assert.deepEqual(p.problems, []);
});
test('balance: a design that ends high with nothing below is a problem (the layout is dropped)', () => {
  const d = L.dataFrom({ brief: 'x', ask: { headline: 'SHORT' } });
  const spec = { structure: 'editorial-cover', tone: 'dark', layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
    { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 230, w: 980, h: 140, font: 'pill', size: 120, minSize: 60, maxLines: 1, color: '$boxInk', box: { color: '$box' }, valign: 'top' },
  ] };
  assert.ok(L.polish(scene(spec, d), d).problems.some(p => p.rule === 'balance'));
  // A visible photo filling the band is not dead space.
  const withPhoto = clone(spec); withPhoto.layers.splice(1, 0, { type: 'photo', photo: 'subject', x: 0, y: 0, w: 1080, h: 1350, mask: 'rect' });
  const dp = L.dataFrom({ brief: 'x', ask: { headline: 'SHORT' }, photos: [photo] });
  assert.ok(!L.polish(scene(withPhoto, dp), dp).problems.some(p => p.rule === 'balance'));
});

// ── 5. Readable type ─────────────────────────────────────────────────────
test('long sentences keep their typed case; headlines and short lines stay caps; minimum sizes', () => {
  const d = hartData();
  const sc = scene(timelineSpec(), d);
  assert.ok(sc.layers.filter(l => /^bullets\.[012]\.text$/.test(l.slot || '')).every(l => l.text === l.text.toUpperCase()), 'the spec asked for caps');
  assert.equal(sc.layers.find(l => l.slot === 'bullets.3.text').text, QUOTE, 'a quote item is always as typed');
  const small = clone(sc); small.layers.find(l => l.slot === 'bullets.1.text').size = 26;
  const p = L.polish(small, d);
  const b = p.scene.layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || ''));
  assert.equal(b[0].text, LINES[0], 'a sentence as typed');
  assert.equal(b[3].text, QUOTE, 'the quote as typed');
  assert.equal(b[2].text, LINES[2], 'a short line in a list of sentences follows the list (no mixed case)');
  assert.equal(p.scene.layers.find(l => l.slot === 'headline').text, 'WHAT HAPPENED?');
  assert.ok(b.every(l => l.size >= L.MIN_BODY), b.map(l => l.size).join(','));
  const short = L.dataFrom({ brief: 'x', ask: { headline: 'X Y Z', bullets: ['Beat the Raiders', 'Win out'] } });
  const s2 = L.polish(scene(L.fallbackSpec('numbered-cards', short), short), short).scene;
  assert.ok(s2.layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || '')).every(l => l.text === l.text.toUpperCase()), 'short lines may stay caps');
});
test('the code-built list layouts set sentences as typed', () => {
  const d = hartData();
  for (const st of ['vertical-timeline', 'photo-split', 'numbered-cards']) {
    const sc = scene(L.fallbackSpec(st, d), d);
    const b = sc.layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || ''));
    assert.equal(b[1].text, LINES[1], st);
  }
});

// ── 6. Seams, faces, names, values, team colours, the prompt ─────────────
test('a mist that ends on a panel takes the panel\'s colour (no hard seam)', () => {
  const d = hartData();
  const spec = { structure: 'photo-split', tone: 'paper', layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
    { type: 'photo', photo: 'subject', x: 0, y: 0, w: 1080, h: 700, mask: 'rect' },
    { type: 'shape', shape: 'gradient', mist: true, x: 0, y: 540, w: 1080, h: 160, color: '$deep', dir: 'down', stops: [[0, 0], [0.35, 0.72], [0.6, 0.9], [1, 0.9]] },
    { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 720, w: 980, h: 110, font: 'pill', size: 90, maxLines: 1, color: '$boxInk', box: { color: '$box' } },
    { type: 'repeat', over: 'bullets', x: 50, y: 860, dy: 90, layers: [{ type: 'text', role: 'body', bind: 'item.text', x: 0, y: 0, w: 980, h: 84, font: 'body', size: 34, maxLines: 3, color: '$ink' }] },
  ] };
  const sc = scene(spec, d);
  const p = L.polish(sc, d);
  const mist = p.scene.layers.find(l => l.shape === 'gradient');
  assert.equal(mist.color, sc.layers.find(l => l.type === 'background').fill.colors[0]);
  assert.ok(p.fixes.includes('seamless-mist'));
});
test('a headline over the checked face (subject box) is an error; a guessed zone a warning', () => {
  const boxed = { ...photo, focus: { x: 0.3, y: 0.05, w: 0.4, h: 0.9 } };
  const d = L.dataFrom({ brief: 'WHAT HAPPENED?', ask: { headline: 'WHAT HAPPENED?' }, photos: [boxed] });
  const spec = { structure: 'editorial-cover', tone: 'dark', layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
    { type: 'photo', photo: 'subject', x: 0, y: 0, w: 1080, h: 1350, mask: 'rect' },
    { type: 'text', role: 'headline', bind: 'headline', x: 230, y: 220, w: 620, h: 150, font: 'pill', size: 100, maxLines: 1, color: '$boxInk', box: { color: '$box' } },
  ] };
  assert.ok(L.validate(scene(spec, d), d).errors.some(e => e.rule === 'es-face'));
  const guessed = L.dataFrom({ brief: 'WHAT HAPPENED?', ask: { headline: 'WHAT HAPPENED?' }, photos: [photo] });
  const v = L.validate(scene(spec, guessed), guessed);
  assert.ok(!v.errors.some(e => e.rule === 'es-face') && v.warnings.some(e => e.rule === 'es-face'));
});
test('the subject prints only when the brief typed that name', () => {
  const d = L.dataFrom({ brief: 'OHTANI\'S 50-50 SEASON\n54 HR\n59 SB', ask: { headline: 'OHTANI\'S 50-50 SEASON', stats: [{ value: '54', label: 'HR' }, { value: '59', label: 'SB' }] }, subject: 'Shohei Ohtani' });
  const spec = L.fallbackSpec('stat-bars', d);
  spec.layers.push({ type: 'pill', role: 'name', bind: 'subject', x: 50, y: 1180, h: 50, maxW: 400, color: '$boxInk', bg: '$box' });
  assert.ok(!textOf(scene(spec, d)).includes('shohei ohtani'));
  const typed = L.dataFrom({ brief: 'Shohei Ohtani: 54 HR, 59 SB', ask: { headline: '', stats: [{ value: '54', label: 'HR' }, { value: '59', label: 'SB' }] }, subject: 'Shohei Ohtani' });
  assert.ok(textOf(scene(spec, typed)).includes('shohei ohtani'));
});
test('a ranking shows every row\'s value (a layout without them fails)', () => {
  const rows = ['Joe Burrow 43', 'Jared Goff 37', 'Baker Mayfield 41', 'Sam Darnold 35'];
  const d = L.dataFrom({ brief: rows.join('\n'), ask: { headline: 'MOST PASSING TDS', table: { rows: rows.map((r, i) => ({ rank: String(i + 1), cells: [r] })) } } });
  assert.ok(L.requiredSlots(d).some(n => n.slot === 'rows.0.value'));
  const sc = scene(L.fallbackSpec('podium', d), d);
  assert.ok(L.validate(clone(sc), d).ok, L.validate(clone(sc), d).errors.map(e => e.msg).join(' | '));
  const noValues = clone(sc); noValues.layers = noValues.layers.filter(l => !/\.value$/.test(l.slot || ''));
  assert.ok(L.validate(noValues, d).errors.some(e => e.rule === 'user-text' && /rows\.\d\.value/.test(e.msg)));
});
test('"a Black wife" is not the Blackhawks: the Knicks story keeps Knicks colours', () => {
  const brief = `${HART}\nThe Knicks guard laughed.`;
  const teams = COMPOSER.readCreative(brief, {}).teams.map(t => t.id);
  assert.ok(!teams.includes('nhl-chi'), teams.join(','));
  assert.ok(!AI.paletteFor(brief).colors.map(c => String(c).toUpperCase()).includes('#E31937'));
  assert.ok(COMPOSER.readCreative('The Chicago Blackhawks beat the Bruins', {}).teams.some(t => t.id === 'nhl-chi'), 'the team itself is still read');
});
test('the designer prompt carries the new principles and stays lean', () => {
  const p = AI.systemPrompt();
  assert.ok(/ONE system per item/.test(p) && /lead-in/.test(p) && /typed case/.test(p));
  assert.ok(p.length < 17800, `prompt is ${p.length} chars`);
});
test('the server check runs the QA pass: a polished scene, its fixes, no problems', () => {
  const d = hartData({ photos: [] });
  const r = AI.check(timelineSpec(), d, { palette, swipe: false, structure: 'vertical-timeline' });
  assert.ok(r.ok, r.errors.map(e => e.msg).join(' | '));
  assert.ok(r.polished.includes('list-rhythm') && r.polished.includes('one-marker'));
  assert.ok(!r.scene.layers.some(l => l.ordinal));
});


// ── Review round (2026-12-05): synthetic briefs of other sports and shapes ──
const S = require('../netlify/functions/_brief-structure.js');
const planOf = (brief, copy, instructions = []) => PLAN.normalisePlan({ structure: 'single', posts: 1, post: 1, copy: copy.map((c, i) => ({ id: `c${i + 1}`, slide: 1, ...c })), instructions, photos: [], sides: [], research: [], slides: [{ n: 1, fit: 'good', designs: [] }], notes: [] }, brief);
const dataOfPlan = (plan, extra = {}) => { const input = PLAN.layoutInput(plan, 1); return L.dataFrom({ brief: PLAN.slideText(plan, 1), ask: { ...CORE.readAsk(''), ...input.ask }, lines: input.versus ? null : PLAN.slideOwnLines(plan, 1), ...extra }); };
const RINK = ['THE REMATCH IS SET', 'Mia Okafor and Lena Brandt meet again in March in Oslo.', 'Okafor told reporters:', '"Last time was luck. This time I take the title."', 'Brandt only laughed.'].join('\n');
const RINK_LINES = RINK.split('\n');
test('a ":" lead-in before a quote always prints (dropped, an instruction, or swallowed by a speaker), in its place', () => {
  const base = [{ role: 'headline', text: RINK_LINES[0] }, { role: 'subhead', text: RINK_LINES[1] }, { role: 'quote', text: RINK_LINES[3] }, { role: 'text', text: RINK_LINES[4] }];
  const variants = {
    speaker: [planOf(RINK, [...base.slice(0, 3), { role: 'speaker', text: 'Okafor' }, base[3]])],
    instruction: [planOf(RINK, base, [{ text: 'Okafor told reporters:', kind: 'note' }])],
    wholeSpeaker: [planOf(RINK, [...base.slice(0, 3), { role: 'speaker', text: 'Okafor told reporters' }, base[3]])],
  };
  for (const [name, [plan]] of Object.entries(variants)) {
    assert.ok(PLAN.slideOwnLines(plan, 1).includes('Okafor told reporters:'), `${name}: the lead-in is one of the slide's lines`);
    const d = dataOfPlan(plan);
    assert.deepEqual(d.bullets.map(b => L.norm(b.text)), RINK_LINES.slice(1).map(L.norm), `${name}: every line in the brief's order`);
    assert.ok(d.bullets[2].quote && !d.bullets[2].by, `${name}: the quote follows its lead-in, no second speaker tag`);
  }
});
test('a restored middle line sits in its place in the plan\'s copy (never pushed to the end)', () => {
  const brief = 'THE COMEBACK\nThey trailed by 24 at halftime.\nThe bench outscored the starters 40-12.\nThey won by 3.';
  const plan = planOf(brief, [{ role: 'headline', text: 'THE COMEBACK' }, { role: 'bullet', text: 'They trailed by 24 at halftime.' }, { role: 'bullet', text: 'They won by 3.' }]);
  assert.deepEqual(plan.copy.map(c => c.text), brief.split('\n'));
});
test('a ranking with thousands separators keeps each name and value whole; a split row fails validate', () => {
  const brief = 'MOST PASSING YARDS IN 2023\n1. Tua Tagovailoa 4,624\n2. Jared Goff 4,575\n3. Dak Prescott 4,516\n4. Josh Allen 4,306';
  const table = S.readSkeleton(brief).slides[0].table;
  assert.deepEqual(table.rows.map(r => [r.rank, ...r.cells]), [['1', 'Tua Tagovailoa', '4,624'], ['2', 'Jared Goff', '4,575'], ['3', 'Dak Prescott', '4,516'], ['4', 'Josh Allen', '4,306']]);
  const plan = planOf(brief, [{ role: 'title', text: 'MOST PASSING YARDS IN 2023' }, ...brief.split('\n').slice(1).map(text => ({ role: 'text', text }))]);
  const d = dataOfPlan(plan);
  assert.deepEqual(d.rows.map(r => [r.name, r.value]), [['Tua Tagovailoa', '4,624'], ['Jared Goff', '4,575'], ['Dak Prescott', '4,516'], ['Josh Allen', '4,306']]);
  assert.equal(d.lines.length, 5, 'the rows are lines too');
  const good = scene(L.fallbackSpec('ranked-photo-list', d), d);
  assert.ok(L.validate(clone(good), d).ok, L.validate(clone(good), d).errors.map(e => e.msg).join(' | '));
  const bad = clone(good);
  bad.layers.filter(l => /^rows\.\d+\.value$/.test(l.slot || '')).forEach(l => { l.text = l.text.split(',')[1]; });
  bad.layers.filter(l => /^rows\.\d+\.name$/.test(l.slot || '')).forEach(l => { l.text = `${l.text} 4`; });
  assert.ok(L.validate(bad, d).errors.some(e => /brief's line/.test(e.msg)), 'a name / value split at the comma is caught');
});
test('stats: never read from the headline, never joined into a body, bars only for numbers of one kind', () => {
  const brief = "KORDA'S 2024 IN NUMBERS\n7 LPGA wins\n$4.4M in earnings\n1 major\n3 top-10s";
  const d = L.dataFrom({ brief, ask: { headline: "KORDA'S 2024 IN NUMBERS", bullets: [], quotes: [], stats: [{ value: '7', label: 'LPGA wins' }, { value: '$4.4M', label: 'in earnings' }, { value: '1', label: 'major' }, { value: '3', label: 'top-10s' }] }, lines: brief.split('\n') });
  assert.ok(!d.stats.some(st => st.value === '2024'), 'no stat from the headline');
  assert.equal(d.body, '', 'the stat lines are not printed again as a body');
  assert.ok(!L.structuresFor(d, 3).includes('stat-bars'), 'wins, dollars and majors are not one scale');
  assert.ok(L.STRUCTURE_BY_ID['stat-bars'].fits({ stats: [{ value: '41', label: 'HR' }, { value: '120', label: 'RBI' }, { value: '99', label: 'R' }] }), 'a stat line in caps abbreviations still charts');
  for (const st of L.structuresFor(d, 2)) { const sc = scene(L.fallbackSpec(st, d), d); assert.ok(L.validate(clone(sc), d).ok, `${st}: ${L.validate(clone(sc), d).errors.map(e => e.msg).join(' | ')}`); }
  const sc = scene(L.fallbackSpec('hero-stat', d), d);
  sc.layers.push({ type: 'text', role: 'body', text: '7 LPGA wins $4.4M in earnings 1 major 3 top-10s', x: 50, y: 900, w: 900, h: 100, font: 'body', size: 40, free: true });
  assert.ok(L.validate(sc, d).errors.some(e => e.rule === 'repeat'), 'a layer that repeats other layers\' lines fails');
});
test('quotes keep visible quotation marks and typed case on every structure; a caps quote pill comes off', () => {
  const brief = ['WHAT DID SHE SAY?', 'After the final, the coach was asked about the penalty miss.', 'She took a long pause.', 'Then she answered:', '"We win together and we lose together. Nobody walks alone."'].join('\n');
  const lines = brief.split('\n');
  const d = L.dataFrom({ brief, ask: { headline: lines[0], bullets: lines.slice(1, 4), quotes: [{ text: 'We win together and we lose together. Nobody walks alone.' }] }, lines });
  const spec = L.fallbackSpec('photo-split', { ...d, photos: [photo] });
  const dp = { ...d, photos: [photo] };
  const sc = scene(spec, dp);
  // The model's version: the quote in a white caps pill on the navy panel, no marks.
  const q = sc.layers.find(l => l.slot === 'bullets.3.text');
  Object.assign(q, { font: 'pill', box: { color: '#FFFFFF' }, color: '#000000', text: L.norm(q.text).toUpperCase() });
  sc.layers = sc.layers.filter(l => !(l.marker && /“/.test(l.text || '')));
  const p = L.polish(sc, dp);
  const q2 = p.scene.layers.find(l => l.slot === 'bullets.3.text');
  assert.ok(!q2.box && q2.font !== 'pill', 'no caps pill for a two-sentence quote');
  assert.ok(/^“We win together/.test(q2.text) && /alone\.”$/.test(q2.text), q2.text);
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const bg = p.scene.layers.find(l => l.type === 'background').fill.colors.at(-1);
  assert.equal(q2.color, lum(bg) > 0.5 ? '#000000' : '#FFFFFF', `the words take the colour that reads on the panel (${bg})`);
  assert.ok(L.validate(clone(p.scene), dp).ok, L.validate(clone(p.scene), dp).errors.map(e => e.msg).join(' | '));
});
test('a dotted timeline only for a sequence; facts and quote stories get a list', () => {
  const facts = L.dataFrom({ brief: 'WHY THE PACERS ARE DIFFERENT\nThey play the fastest pace in the league.\nTyrese Haliburton leads the East in assists.\nTheir bench scores 45 a night.', ask: { headline: 'WHY THE PACERS ARE DIFFERENT', bullets: ['They play the fastest pace in the league.', 'Tyrese Haliburton leads the East in assists.', 'Their bench scores 45 a night.'] } });
  assert.ok(!L.structuresFor(facts, 4).includes('vertical-timeline'));
  assert.ok(L.structuresFor(facts, 2).includes('bullet-list'));
  const story = L.dataFrom({ brief: 'HOW IT UNFOLDED\nIn the first round, she lost the opening set.\nThen she broke serve twice.\nFinally she closed it out on her third match point.', ask: { headline: 'HOW IT UNFOLDED', bullets: ['In the first round, she lost the opening set.', 'Then she broke serve twice.', 'Finally she closed it out on her third match point.'] } });
  assert.equal(L.structuresFor(story, 1)[0], 'vertical-timeline');
});
test('dated steps plus a quote keep their timeline (the quote is an undated step)', () => {
  const lines = ['2016: Drafted by the Bucks', '2019: First MVP', '2021: Won the title', '"I never forgot where I came from."'];
  const d = L.dataFrom({ brief: `THE RISE\n${lines.join('\n')}`, ask: { headline: 'THE RISE', bullets: lines.slice(0, 3), quotes: [{ text: 'I never forgot where I came from.' }] } });
  assert.equal(d.timeline.length, 4);
  assert.deepEqual(d.timeline.map(t => t.date), ['2016', '2019', '2021', '']);
  const { scene: sc, issues } = L.compile(L.fallbackSpec('vertical-timeline', d), d, { palette });
  assert.deepEqual(issues, []);
  assert.ok(L.validate(clone(sc), d).ok, L.validate(clone(sc), d).errors.map(e => e.msg).join(' | '));
});
test('hierarchy: a stat line is a hero number, a kicker that repeats the headline goes, typed "Mc" and "MVPs" survive caps', () => {
  const brief = 'CALE MAKAR\n90 points from a defenceman\nOnly the third blueliner in NHL history to do it';
  const plan = planOf(brief, [{ role: 'headline', text: 'CALE MAKAR' }, { role: 'stat', text: '90 points from a defenceman' }, { role: 'subhead', text: 'Only the third blueliner in NHL history to do it' }]);
  const d = dataOfPlan(plan, { photos: [photo] });
  assert.deepEqual(d.stats.map(st => [st.value, st.label]), [['90', 'points from a defenceman']]);
  assert.equal(L.structuresFor(d, 1)[0], 'hero-stat');
  const sc = scene(L.fallbackSpec('hero-stat', d), d);
  assert.ok(L.validate(clone(sc), d).ok, L.validate(clone(sc), d).errors.map(e => e.msg).join(' | '));
  const k = L.dataFrom({ brief: 'NIKOLA JOKIC JUST POSTED HIS 30TH TRIPLE-DOUBLE OF THE SEASON', ask: { headline: '' }, subject: 'Nikola Jokic', photos: [photo] });
  const ks = scene(L.fallbackSpec('photo-split', k), k);
  ks.layers.push({ type: 'pill', role: 'kicker', bind: 'subject', slot: 'subject', text: 'NIKOLA JOKIC', x: 50, y: 300, h: 60, maxW: 500, color: '#FFFFFF', bg: '#033162' });
  assert.ok(!L.polish(ks, k).scene.layers.some(l => l.role === 'kicker'), 'the kicker only repeated the headline');
  const caps = L.compile({ layers: [{ type: 'background', fill: { colors: ['$bg'] } }, { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 300, w: 980, h: 200, font: 'display', size: 90 }] }, L.dataFrom({ brief: 'CONNOR McDAVID HAS 3 MVPs', ask: { headline: 'CONNOR McDAVID HAS 3 MVPs' } })).scene;
  assert.equal(caps.layers.find(l => l.role === 'headline').text, 'CONNOR McDAVID HAS 3 MVPs');
});
test('an asked-for copy edit on a layout built with the brief\'s lines is accepted (the lines follow the edit)', () => {
  const d = hartData({ photos: [] });
  const sc = L.validate(scene(timelineSpec(), d), d).scene;
  const before = L.validate(clone(sc), d).errors.length;
  const next = clone(sc); const nd = clone(d);
  const layer = next.layers.find(l => l.slot === 'bullets.1.text');
  layer.text = 'Brunson argued that Hart had more responsibilities at home.';
  L.setSlot(nd, 'bullets.1.text', layer.text);
  assert.ok(L.validate(clone(next), nd).errors.length <= before, L.validate(clone(next), nd).errors.map(e => e.msg).join(' | '));
  assert.ok(nd.lines.includes('Brunson argued that Hart had more responsibilities at home.'));
});
test('a saved team layout takes a plain item as its repeat prototype (never the quote)', () => {
  const lines = ['"We are not done yet."', 'The captain said it after the semi-final.', 'They play the final on Sunday.'];
  const d = L.dataFrom({ brief: `NOT DONE\n${lines.join('\n')}`, ask: { headline: 'NOT DONE', bullets: lines.slice(1), quotes: [{ text: 'We are not done yet.' }] }, photos: [photo] });
  assert.ok(d.bullets[0].quote);
  const t = L.slotify(scene(L.fallbackSpec('photo-split', d), d), { name: 'x' });
  const rep = t.spec.layers.find(l => l.type === 'repeat' && l.over === 'bullets');
  assert.ok(rep && !rep.layers.some(l => l.role === 'quote') && !rep.layers.some(l => /“/.test(l.text || '')), JSON.stringify(rep && rep.layers.map(l => [l.role, l.text])));
});

for (const t of tests) {
  try { await t.fn(); passed += 1; } catch (error) { console.error(`FAIL ${t.name}\n  ${String(error.message).split('\n').slice(0, 6).join('\n  ')}`); }
}
console.log(`test-layout-qa: ${passed}/${tests.length} passed`);
if (passed !== tests.length) process.exit(1);
