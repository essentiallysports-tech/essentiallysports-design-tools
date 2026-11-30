// Layout AI unit tests (no network, no browser): the data model, compile,
// the validator (schema, ES fonts / colours, logo and swipe zones, safe area,
// overlaps, word-for-word user text, numbers from the sources, empty slots,
// placeholders, balance, legibility), the designer with stubbed AI replies
// (repair turn, code fallback, free mode), the critic call, the improvement
// ops, edit patches, save / load of team templates, ranking.
// Run: node scripts/test-layout-ai.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const L = require('../frameup-layout-ai-core.js');
const AI = require('../netlify/functions/_layout-ai.js');
const CORE = require('../frameup-brief-core.js');
const GW = require('../netlify/functions/_ai-gateway.js');
const { cases } = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/layout-eval/cases.json'), 'utf8'));
const byId = id => cases.find(c => c.id === id);

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const clone = x => JSON.parse(JSON.stringify(x));
const dataOf = (c, extra = {}) => L.dataFrom({ brief: c.brief, ask: CORE.readAsk(c.brief), research: c.research || null, subject: c.subject || '', photos: (c.photos || []).map((t, i) => ({ url: `https://img.test/${c.id}-${i}.jpg`, title: t })), ...extra });
const build = (structure, d, opts = {}) => L.compile(L.fallbackSpec(structure, d), d, opts);
const rules = v => v.errors.map(e => e.rule);
const H_ = 1350;
const AZZI = byId('azzi-slide1');
const azzi = dataOf(AZZI);

// ── Data model ────────────────────────────────────────────────────────────
test('the Azzi brief: headline and four bullets exactly as written', () => {
  assert.equal(azzi.headline, 'AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS');
  assert.equal(azzi.bullets.length, 4);
  assert.equal(azzi.bullets[0].text, 'When Azzi was a toddler, she was adopted by Tim Fudd, who was married to Katie Smrcka-Duffy.');
  assert.equal(azzi.bullets[3].text, 'Tim and Katie eventually brought the boys, then aged 7 and 5, into their family through the foster care system.');
  assert.equal(L.shapeOf(azzi), 'bullets');
});
test('top 7 NFL: the researched rows in order, numbers allowed from the research', () => {
  const d = dataOf(byId('nfl-top7'));
  assert.equal(d.rows.length, 7);
  assert.deepEqual(d.rows.map(r => r.name).slice(0, 3), ['Josh Allen', 'Lamar Jackson', 'Patrick Mahomes']);
  assert.ok(d.facts.some(f => f.source === 'research' && /1,710/.test(f.text)));
  assert.equal(L.shapeOf(d), 'ranked');
  assert.equal(d.stats.length, 0, 'no stray stat from "top 7 NFL"');
});
test('shapes: comparison, schedule, timeline from dated bullets, before/after, stat pairs', () => {
  assert.equal(L.shapeOf(dataOf(byId('mahomes-allen'))), 'comparison');
  assert.deepEqual(dataOf(byId('mahomes-allen')).compare.metrics.map(m => m.label), ['YARDS', 'TD', 'INT']);
  assert.equal(dataOf(byId('chiefs-schedule')).schedule.length, 3);
  const six = dataOf(byId('clark-rookie-six'));
  assert.equal(six.timeline.length, 6);
  assert.equal(six.schedule.length, 0, 'a dated step is not a schedule');
  assert.deepEqual(dataOf(byId('barkley-before-after')).sides.map(s => s.text), ['Giants castoff', 'Eagles MVP candidate']);
  assert.deepEqual(dataOf(byId('ohtani-season')).stats.map(s => s.label), ['HR', 'RBI', 'SB', 'R']);
});
test('two different structures per shape', () => {
  for (const c of cases) {
    const d = dataOf(c, c.rowPhotos ? { rows: c.research.items.map((it, i) => ({ ...it, photo: `https://img.test/r${i}.jpg` })) } : {});
    const picks = L.structuresFor(d);
    assert.equal(picks.length, 2, `${c.id}: ${picks}`);
    assert.notEqual(picks[0], picks[1]);
    picks.forEach(p => assert.ok(c.expect.structures.includes(p), `${c.id}: ${p} not in ${c.expect.structures}`));
  }
});

// ── Compile ───────────────────────────────────────────────────────────────
test('compile binds the person\'s words; display caps, body as written', () => {
  const { scene, issues } = build('vertical-timeline', azzi, { palette: { colors: ['#033162', '#0A7DFA'] } });
  assert.deepEqual(issues, []);
  const head = scene.layers.find(l => l.slot === 'headline');
  assert.equal(head.text, azzi.headline.toUpperCase());
  azzi.bullets.forEach((b, i) => assert.equal(scene.layers.find(l => l.slot === `bullets.${i}.text`).text, b.text));
  assert.ok(scene.layers.every(l => l.id && /^L\d+$/.test(l.id)));
  assert.ok(scene.layers.every(l => !String(l.color || '').startsWith('$')), 'tokens resolved');
});
test('compile: repeat over rows, bars sized from the real numbers, empty slots reported', () => {
  const d = dataOf(byId('ohtani-season'));
  const { scene } = L.compile({ structure: 'stat-bars', tone: 'light', layers: [{ type: 'background', fill: { kind: 'solid', colors: ['$bg'] } }, { type: 'bars', over: 'stats', x: 50, y: 400, w: 980, h: 700 }] }, d);
  const bars = scene.layers.filter(l => l.bar);
  assert.equal(bars.length, 4);
  const w = Object.fromEntries(bars.map(b => [b.bar.value, b.w]));
  assert.ok(w[146] > w[130] && w[130] > w[55] && w[55] > w[20], 'bar lengths follow the numbers');
  const empty = L.compile({ layers: [{ type: 'background', fill: { colors: ['$bg'] } }, { type: 'photo', photo: 'subject', x: 0, y: 0, w: 500, h: 500 }, { type: 'text', bind: 'quotes.0.text', x: 60, y: 300, w: 900, h: 100, font: 'display' }] }, dataOf(byId('mahomes-allen')));
  assert.equal(empty.issues.filter(i => i.rule === 'empty-slot').length, 2, 'no photo and no quote: two empty slots');
});
test('compile rejects logo and cut-out layers and unknown colour tokens', () => {
  const { issues } = L.compile({ layers: [{ type: 'background', fill: { colors: ['$bg'] } }, { type: 'logo', kind: 'es', x: 0, y: 0, w: 10, h: 10 }, { type: 'shape', shape: 'rect', x: 60, y: 600, w: 100, h: 100, color: '$purple' }] }, azzi);
  assert.ok(issues.some(i => i.rule === 'logo-placement'));
  assert.ok(issues.some(i => i.rule === 'es-colours'));
});

// ── Validate ──────────────────────────────────────────────────────────────
test('every code-built layout for every eval case passes the ES checks', () => {
  for (const c of cases) {
    const d = dataOf(c, c.rowPhotos ? { rows: c.research.items.map((it, i) => ({ ...it, photo: `https://img.test/r${i}.jpg` })) } : {});
    for (const s of L.structuresFor(d)) {
      const { scene, issues } = build(s, d);
      const v = L.validate(scene, d);
      assert.deepEqual([...issues, ...v.errors], [], `${c.id}/${s}`);
    }
  }
});
const base = () => build('vertical-timeline', azzi).scene;
const mutate = fn => { const sc = clone(base()); fn(sc); return L.validate(sc, azzi); };
test('validator: fonts, colours, safe area, logo corners, swipe zone', () => {
  assert.ok(rules(mutate(sc => { sc.layers.find(l => l.slot === 'headline').font = 'Comic Sans'; })).includes('es-fonts'));
  assert.ok(rules(mutate(sc => { sc.layers.find(l => l.slot === 'bullets.0.text').color = '#7B2FBE'; })).includes('es-colours'));
  assert.ok(rules(mutate(sc => { sc.layers.find(l => l.slot === 'bullets.0.text').x = 10; })).includes('safe-area'));
  assert.ok(rules(mutate(sc => { const h = sc.layers.find(l => l.slot === 'headline'); h.y = 60; h.h = 120; })).includes('logo-zone'), 'words under the ES mark corner');
  assert.ok(rules(mutate(sc => { const t = sc.layers.find(l => l.slot === 'bullets.3.text'); t.y = 1240; t.h = 50; })).includes('swipe-zone'));
});
test('validator: the person\'s words word for word, none dropped, never reworded', () => {
  assert.ok(rules(mutate(sc => { sc.layers.find(l => l.slot === 'bullets.1.text').text = 'Georgia Hecker fostered kids near Atlanta.'; })).includes('user-text'), 'a changed bullet');
  assert.ok(rules(mutate(sc => { sc.layers = sc.layers.filter(l => l.slot !== 'bullets.2.text'); })).some(r => r === 'user-text'), 'a dropped bullet');
  const reworded = mutate(sc => { sc.layers.push({ id: 'L99', type: 'text', role: 'kicker', free: true, text: 'TIM FUDD ADOPTED AZZI AS A TODDLER', x: 300, y: 1100, w: 400, h: 60, font: 'condensed', size: 30, color: '#FFFFFF' }); });
  assert.ok(reworded.errors.some(e => /rewords/.test(e.msg)), 'a paraphrase of a bullet');
  const ownWords = mutate(sc => { sc.layers.push({ id: 'L98', type: 'text', role: 'label', free: true, text: 'Jon and Jose', x: 250, y: 1100, w: 400, h: 60, font: 'condensed', size: 30, color: '#FFFFFF' }); });
  assert.ok(!ownWords.errors.some(e => e.msg.startsWith('L98') && e.rule === 'user-text'), 'the brief\'s own words, exact, are fine');
  assert.ok(rules(mutate(sc => { sc.layers.push({ id: 'L97', type: 'text', role: 'headline', free: true, text: 'A FAMILY GROWS', x: 250, y: 1100, w: 400, h: 60, font: 'display', size: 40, color: '#FFFFFF' }); })).includes('user-text'), 'a new headline when the brief has one');
});
test('validator: numbers only from the brief or the research; ordinals are fine', () => {
  const v = mutate(sc => { sc.layers.push({ id: 'L96', type: 'text', role: 'label', free: true, text: '3 BROTHERS', x: 250, y: 1100, w: 300, h: 60, font: 'display', size: 40, color: '#FFFFFF' }); });
  assert.ok(v.errors.some(e => e.rule === 'numbers' || e.rule === 'real-facts'), 'an invented 3');
  const d = dataOf(byId('nfl-top7'));
  const r = build('ranked-photo-list', d);
  assert.ok(L.validate(r.scene, d).ok, 'ranks 1-7 and the researched values pass');
});
test('validator: placeholders, overlaps, balance, legibility, layer count', () => {
  assert.ok(rules(mutate(sc => { sc.layers.push({ id: 'L95', type: 'text', role: 'label', free: true, text: 'Your headline here', x: 250, y: 1100, w: 300, h: 60, font: 'display', size: 40, color: '#FFFFFF' }); })).includes('placeholder'));
  assert.ok(rules(mutate(sc => { const a = sc.layers.find(l => l.slot === 'bullets.0.text'); const b = sc.layers.find(l => l.slot === 'bullets.1.text'); b.y = a.y; })).includes('overlap'));
  assert.ok(rules(mutate(sc => { sc.layers = sc.layers.filter(l => (!l.group || !/bullets-[23]/.test(l.group)) && l.type !== 'photo' && l.shape !== 'gradient'); sc.layers.forEach(l => { if (l.y > 800 && l.type !== 'background') l.y -= 400; }); })).includes('balance'), 'an empty lower third');
  assert.ok(rules(mutate(sc => { sc.layers.find(l => l.slot === 'bullets.0.text').size = 24; })).includes('legibility'), 'sentences under 34px');
  assert.ok(rules(mutate(sc => { for (let i = 0; i < 40; i += 1) sc.layers.push({ type: 'shape', shape: 'rect', x: 60, y: 300, w: 10, h: 10, color: sc.palette.bg }); })).includes('schema'), 'too many layers');
});

// ── The ES look (owner: "it still didn't come in ES style") ──────────────
{
  const vs = { a: { name: 'Keaton Wagler', facts: ['Pick No. 5, Clippers', 'Age 19', 'Cost them Ivica Zubac'] }, b: { name: 'Yaxel Lendeborg', facts: ['Pick No. 11, Warriors', 'Age 23', 'Oldest first-rounder in the draft'] } };
  const two = [{ url: 'https://img.test/wagler.jpg', title: 'Keaton Wagler', person: 'Keaton Wagler' }, { url: 'https://img.test/lendeborg.jpg', title: 'Yaxel Lendeborg', person: 'Yaxel Lendeborg' }];
  const wd = L.dataFrom({ brief: 'Headline: June 2026\nLeft: Pick No. 5, Clippers. Age 19. Right: Pick No. 11, Warriors. Age 23.', ask: { headline: 'June 2026' }, versus: vs, photos: two });
  const esRules = v => v.errors.filter(e => /^es-/.test(e.rule)).map(e => e.rule);
  test('ES look: both code-built two-person layouts are photo-led, one photo per person on their side', () => {
    for (const st of ['split-facts', 'versus-cards']) {
      const { scene } = L.compile(L.fallbackSpec(st, wd), wd);
      const v = L.validate(clone(scene), wd);
      assert.deepEqual(esRules(v), [], `${st}: ${v.errors.map(e => e.msg)}`);
      assert.ok(L.photoShare(scene.layers) >= L.MIN_PHOTO_SHARE, `${st}: photo share`);
      assert.ok(scene.layers.some(l => l.slot === 'headline' && l.box), `${st}: pill headline`);
      assert.ok(['a', 'b'].every(k => scene.layers.some(l => l.slot === `versus.${k}.name` && l.type === 'pill')), `${st}: name pills`);
    }
  });
  test('ES look: the live "dashboard card" (no photos, tiles, thin bars, plain headline) is refused', () => {
    const dash = { structure: 'split-facts', tone: 'dark', layers: [
      { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
      { type: 'pill', role: 'kicker', bind: 'headline', x: 300, y: 214, h: 50, maxW: 400, color: '$tagInk', bg: '$tag' },
      { type: 'text', role: 'name', bind: 'versus.a.name', x: 60, y: 320, w: 440, h: 70, font: 'display', size: 50, color: '$ink' },
      { type: 'text', role: 'name', bind: 'versus.b.name', x: 580, y: 320, w: 440, h: 70, font: 'display', size: 50, color: '$ink' },
      { type: 'repeat', over: 'factsA', x: 60, y: 420, dy: 200, layers: [{ type: 'shape', shape: 'rect', x: 0, y: 0, w: 440, h: 170, color: '$bg2', radius: 12 }, { type: 'shape', shape: 'rect', x: 0, y: 0, w: 8, h: 170, color: '$accent' }, { type: 'text', role: 'body', bind: 'item.text', x: 30, y: 20, w: 390, h: 130, font: 'display', size: 44, color: '$ink' }] },
      { type: 'repeat', over: 'factsB', x: 580, y: 420, dy: 200, layers: [{ type: 'shape', shape: 'rect', x: 0, y: 0, w: 440, h: 170, color: '$bg2', radius: 12 }, { type: 'shape', shape: 'rect', x: 0, y: 0, w: 8, h: 170, color: '$accent' }, { type: 'text', role: 'body', bind: 'item.text', x: 30, y: 20, w: 390, h: 130, font: 'display', size: 44, color: '$ink' }] },
    ] };
    const { scene } = L.compile(dash, wd);
    const v = L.validate(clone(scene), wd);
    const r = esRules(v);
    assert.ok(r.includes('es-photo'), 'photos available but not placed');
    assert.ok(r.includes('es-look'), 'tiles / thin bars');
    assert.ok(r.includes('es-pill'), 'name tags not pills');
  });
  test('ES look: ghost photo, same photo on both sides, plain headline, narrow headline column, off-palette field', () => {
    const base = () => clone(L.compile(L.fallbackSpec('split-facts', wd), wd).scene);
    const check = fn => { const sc = base(); fn(sc); return esRules(L.validate(sc, wd)).concat(L.validate(sc, wd).errors.filter(e => e.rule === 'es-colours').map(() => 'es-colours')); };
    assert.ok(check(sc => { const p = sc.layers.find(l => l.photoSlot === 'subject'); sc.layers.splice(2, 0, { ...p, id: 'L90', y: 400, fx: { opacity: 0.5 } }); }).includes('es-photo'), 'a second, half-faded copy of the same photo');
    assert.ok(check(sc => { const a = sc.layers.find(l => l.photoSlot === 'subject'); sc.layers.find(l => l.photoSlot === 'subject.1').src = a.src; }).includes('es-photo'), 'the same photo on both sides');
    assert.ok(check(sc => { const h = sc.layers.find(l => l.slot === 'headline'); delete h.box; h.font = 'display'; }).includes('es-pill'), 'a plain-text headline');
    const longD = L.dataFrom({ brief: 'x', ask: { headline: 'Did the Clippers draft the wrong rookie in this year\'s draft?' }, versus: vs, photos: two });
    const narrow = clone(L.compile(L.fallbackSpec('split-facts', longD), longD).scene);
    const h = narrow.layers.find(l => l.slot === 'headline'); h.w = 300; h.x = 590;
    assert.ok(L.validate(narrow, longD).errors.some(e => e.rule === 'es-headline'), 'a long headline in a 300px column');
    assert.ok(check(sc => { sc.layers[0].fill.colors = ['#7B2FBE']; }).includes('es-colours'), 'a purple field');
  });
  test('ES look: every code-built layout for every eval case is photo-led when photos exist', () => {
    for (const c of cases) {
      const d = dataOf(c, c.rowPhotos ? { rows: c.research.items.map((it, i) => ({ ...it, photo: `https://img.test/r${i}.jpg` })) } : {});
      if (!d.photos.length || d.rows.length) continue;
      for (const st of L.structuresFor(d)) {
        const { scene } = L.compile(L.fallbackSpec(st, d), d);
        assert.ok(L.photoShare(scene.layers) >= L.MIN_PHOTO_SHARE, `${c.id}/${st}: ${Math.round(L.photoShare(scene.layers) * 100)}%`);
      }
    }
  });
  // Owner, 2026-11-30 (a live side-by-side comparison): the headline pill sat on
  // the seam over both faces, and the second option was too dark.
  const longWd = L.dataFrom({ brief: 'x', ask: { headline: 'Did the Clippers draft the wrong rookie in this year\'s draft?' }, versus: vs, photos: two });
  test('FACE_RULE: in both two-photo splits no words cover a face (short and long headlines)', () => {
    for (const d of [wd, longWd]) for (const st of ['split-facts', 'versus-cards']) {
      const { scene } = L.compile(L.fallbackSpec(st, d), d);
      const v = L.validate(clone(scene), d);
      assert.deepEqual(v.errors.filter(e => /es-face|es-overlay/.test(e.rule)).map(e => e.msg), [], st);
      const ph = scene.layers.filter(l => l.type === 'photo');
      assert.equal(ph.length, 2, `${st}: two photos`);
      ph.forEach(p => { const z = L.faceZone(p, d); assert.ok(z, `${st}: a face zone`); });
    }
  });
  test('FACE_RULE: a headline pill straddling the seam over the faces is refused (the live flaw)', () => {
    const { scene } = L.compile(L.fallbackSpec('split-facts', longWd), longWd);
    const sc = clone(scene);
    const h = sc.layers.find(l => l.slot === 'headline');
    Object.assign(h, { y: 214, h: 240, valign: 'top' });
    const v = L.validate(sc, longWd);
    assert.ok(v.errors.some(e => e.rule === 'es-face' && /headline covers Keaton Wagler's face/.test(e.msg)), v.errors.map(e => e.msg).join(' | '));
    assert.ok(v.errors.some(e => e.rule === 'es-face' && /Yaxel Lendeborg's face/.test(e.msg)), 'both faces');
    // A name pill on a face is refused too.
    const sc2 = clone(scene);
    Object.assign(sc2.layers.find(l => l.slot === 'versus.a.name'), { y: 260 });
    assert.ok(L.validate(sc2, longWd).errors.some(e => e.rule === 'es-face' && /name/.test(e.msg)), 'a name pill on a face');
  });
  test('FACE_RULE: a checked subject box is used when the photo has one (else the upper-middle third)', () => {
    const boxed = two.map((p, i) => ({ ...p, focus: { x: 0.3, y: 0.5, w: 0.4, h: 0.4 }, ...(i ? { width: 1080, height: 1350 } : {}) }));
    const d = L.dataFrom({ brief: 'x', ask: { headline: 'June 2026' }, versus: vs, photos: boxed });
    const { scene } = L.compile(L.fallbackSpec('split-facts', d), d);
    const [pa, pb] = scene.layers.filter(l => l.type === 'photo');
    assert.deepEqual(pa.focus, boxed[0].focus, 'the checked box beats the spec\'s guessed point');
    const za = L.faceZone(pa, d); const zb = L.faceZone(pb, d);
    assert.equal(za.from, 'box'); assert.equal(zb.from, 'box');
    assert.ok(za.y >= 600 && za.y < 760, `box zone (no size known) is mapped onto the layer: ${Math.round(za.y)}`);
    assert.ok(zb.y > 0 && zb.y + zb.h <= H_, `box zone (size known, cover crop): ${Math.round(zb.y)}`);
    // A face lower down: the headline band in the middle now covers it.
    assert.ok(L.validate(clone(scene), d).errors.some(e => e.rule === 'es-face'), 'a face at mid-height under the headline band is caught');
    const plain = L.faceZone({ ...pa, focus: { x: 0.5, y: 0.28 } }, wd);
    assert.deepEqual([plain.from, Math.round(plain.x), Math.round(plain.y), Math.round(plain.w), Math.round(plain.h)], ['third', 180, 0, 180, 450]);
  });
  test('OVERLAY_RULE: a heavy dark overlay, a faded photo or a dark mist over the faces is refused', () => {
    const { scene } = L.compile(L.fallbackSpec('versus-cards', wd), wd);
    const over = (fn) => { const sc = clone(scene); fn(sc); return L.validate(sc, wd).errors.filter(e => e.rule === 'es-overlay'); };
    const at = sc => sc.layers.findIndex(l => l.type === 'photo' && l.photoSlot === 'subject.1') + 1;
    assert.ok(over(sc => sc.layers.splice(at(sc), 0, { id: 'X1', type: 'shape', shape: 'rect', x: 0, y: 0, w: 1080, h: 1350, color: sc.palette.bg, opacity: 0.7 })).length >= 2, 'a 70% full-canvas overlay');
    assert.ok(over(sc => { sc.layers.filter(l => l.type === 'photo').forEach(l => { l.fx = { opacity: 0.35 }; }); }).length >= 2, 'faded photos on a dark field');
    assert.ok(over(sc => sc.layers.splice(at(sc), 0, { id: 'X2', type: 'shape', shape: 'gradient', mist: true, x: 0, y: 0, w: 1080, h: 1350, color: sc.palette.mist, dir: 'down', stops: [[0, 0.8], [1, 0.9]] })).length >= 2, 'a 80-90% mist over everything');
    // A mist on the text side only is fine; so is a 50% scrim.
    assert.deepEqual(over(sc => sc.layers.splice(at(sc), 0, { id: 'X3', type: 'shape', shape: 'gradient', x: 0, y: 1100, w: 1080, h: 250, color: sc.palette.mist, dir: 'down', stops: [[0, 0], [1, 0.9]] })), [], 'a bottom mist');
    assert.deepEqual(over(sc => sc.layers.splice(at(sc), 0, { id: 'X4', type: 'shape', shape: 'rect', x: 0, y: 0, w: 1080, h: 1350, color: sc.palette.bg, opacity: 0.4 })), [], 'a 40% scrim');
  });
  test('OVERLAY_RULE: the critic\'s darker fixes are skipped when they would hide a face', () => {
    const { scene } = L.compile(L.fallbackSpec('split-facts', wd), wd);
    const r = L.applyOps(scene, [{ op: 'fix', name: 'darker-mist' }, { op: 'fix', name: 'darker-mist' }, { op: 'fix', name: 'darker-mist' }], { data: wd });
    assert.deepEqual(L.validate(clone(r.scene), wd).errors.filter(e => /es-overlay|es-face/.test(e.rule)), [], 'no darker fix lands on the faces');
  });
}

// ── The designer (stubbed AI replies) ─────────────────────────────────────
const stubFrom = d => async ({ messages }) => ({ text: JSON.stringify(L.fallbackSpec((([].concat(messages[0].content || '').map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n')).match(/## Your structure: ([a-z-]+)/) || [])[1], d)), cost: 0.05 });
test('design prompt: the face and overlay rules are in the ES section, with each photo\'s face zone', async () => {
  const vs = { a: { name: 'Keaton Wagler', facts: ['Pick No. 5, Clippers', 'Age 19'] }, b: { name: 'Yaxel Lendeborg', facts: ['Pick No. 11, Warriors', 'Age 23'] } };
  const photos = [{ url: 'https://img.test/w.jpg', title: 'Keaton Wagler', person: 'Keaton Wagler', focus: { x: 0.3, y: 0.1, w: 0.4, h: 0.6 } }, { url: 'https://img.test/l.jpg', title: 'Yaxel Lendeborg', person: 'Yaxel Lendeborg' }];
  const seen = [];
  const d = L.dataFrom({ brief: 'x', ask: { headline: 'June 2026' }, versus: vs, photos });
  await AI.design({ brief: 'Wagler vs Lendeborg', ask: { headline: 'June 2026' }, versus: vs, photos, deps: { aiCall: async args => { seen.push(args); return stubFrom(d)(args); } } });
  const sys = seen[0].system;
  const es = sys.slice(sys.indexOf('## The ES visual language'), sys.indexOf('## ES guidelines'));
  assert.ok(/es-face/.test(es) && /seam/.test(es) && /upper-middle third/.test(es), 'face rule in the ES section');
  assert.ok(/es-overlay/.test(es) && /55%/.test(es) && /text side/.test(es) && /composition/.test(es), 'overlay rule in the ES section');
  const ex = sys.slice(sys.indexOf('## Example'));
  assert.ok(/"role":"headline","x":50,"y":470/.test(ex), 'the example split keeps the headline under the faces');
  const block = [].concat(seen[0].messages[0].content).map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n');
  assert.ok(/subject: Keaton Wagler.*face box in the photo: x 30-70%, y 10-37%/.test(block), 'the checked face box is listed');
  assert.ok(/subject\.1: Yaxel Lendeborg.*upper-middle third/.test(block), 'no box: the upper-middle third');
});
test('design: two layouts from two parallel calls, prompt carries the data, rules and structure', async () => {
  const photos = [{ url: 'https://img.test/a.jpg', title: 'Azzi Fudd', verified: true }];
  const d = dataOf(AZZI, { photos });
  const seen = [];
  const out = await AI.design({ brief: AZZI.brief, photos, subject: 'Azzi Fudd', deps: { aiCall: async args => { seen.push(args); return stubFrom(d)(args); } } });
  assert.equal(out.layouts.length, 2);
  assert.deepEqual(out.structures, ['vertical-timeline', 'photo-split']);
  assert.equal(seen.length, 2);
  assert.ok(seen.every(a => a.feature === 'brief-design-layout' && a.json && a.workspace === 'instagram'));
  const sys = seen[0].system;
  assert.ok(/WORD FOR WORD/.test(sys) && /swipe/i.test(sys) && /lower third/.test(sys) && /Ranked List/.test(sys), 'rules, zones, balance and template references in the prompt');
  assert.ok(([].concat(seen[0].messages[0].content || '').map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n')).includes('bullets.3: text="Tim and Katie eventually brought'), 'the data slots');
  assert.ok(out.layouts.every(l => l.source === 'ai' && l.ok));
  assert.ok(out.dataModel && out.dataModel.bullets.length === 4);
  assert.ok(Math.abs(out.costUsd - 0.1) < 1e-6, 'cost adds up');
});
test('design: a broken reply gets ONE repair turn with the exact errors', async () => {
  const d = dataOf(AZZI, { photos: [] });
  let n = 0;
  const calls = [];
  const out = await AI.design({ brief: AZZI.brief, subject: 'Azzi Fudd', structures: ['vertical-timeline'], deps: { aiCall: async args => {
    calls.push(args);
    n += 1;
    const spec = L.fallbackSpec('vertical-timeline', d);
    if (n === 1) { spec.layers.push({ type: 'text', role: 'label', text: 'FAMILY OF 9', x: 50, y: 60, w: 300, h: 60, font: 'Papyrus', size: 40, color: '#FF00FF' }); }
    return { text: `Here you go:\n${JSON.stringify(spec)}`, cost: 0.04 };
  } } });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].feature, 'brief-design-layout-repair');
  const fixMsg = calls[1].messages[calls[1].messages.length - 1].content;
  assert.ok(/es-fonts/.test(fixMsg) && /logo-zone/.test(fixMsg) && /numbers|real-facts/.test(fixMsg), fixMsg);
  assert.equal(out.layouts.length, 1);
  assert.ok(out.layouts[0].repaired && out.layouts[0].source === 'ai');
});
test('design: garbage from the model -> FrameUp\'s own version with a note; free mode -> code, no AI', async () => {
  const out = await AI.design({ brief: AZZI.brief, subject: 'Azzi Fudd', deps: { aiCall: async () => ({ text: 'sorry, no json', cost: 0.01 }) } });
  assert.equal(out.layouts.length, 2);
  assert.ok(out.layouts.every(l => l.source === 'code-fallback'));
  let called = 0;
  const free = await AI.design({ brief: AZZI.brief, free: true, deps: { aiCall: async () => { called += 1; return { text: '{}' }; } } });
  assert.equal(called, 0);
  assert.ok(free.layouts.length === 2 && free.layouts.every(l => l.source === 'code'));
});
test('design: the subject photo search runs only for photo shapes, and the found photos fill the slots', async () => {
  let searched = '';
  const out = await AI.design({ brief: AZZI.brief, deps: { readIntent: () => ({ subject: 'Azzi' }), resolveSubject: async () => 'Azzi Fudd', subjectPhotos: async who => { searched = who; return { photos: [{ url: 'https://img.test/az.jpg', title: 'Azzi Fudd', verified: true }], cost: 0.02 }; } }, free: true });
  assert.equal(searched, 'Azzi Fudd');
  assert.ok(out.layouts.some(l => l.scene.layers.some(x => x.type === 'photo' && x.src === 'https://img.test/az.jpg')));
  searched = '';
  await AI.design({ brief: byId('mahomes-allen').brief, deps: { subjectPhotos: async who => { searched = who; return null; } }, free: true });
  assert.equal(searched, '', 'no photo search for a comparison');
});
test('critic: images to the vision route, verdicts and whitelisted ops back', async () => {
  let got = null;
  const scene = base();
  const res = await AI.critic({ brief: AZZI.brief, layouts: [{ id: 'a', name: 'T', image: 'data:image/jpeg;base64,AAAA', scene, measured: ['body text is cut off'] }], deps: { aiCall: async args => { got = args; return { text: JSON.stringify({ layouts: [{ id: 'a', score: 8.4, scores: { hierarchy: 9, balance: 8, brand: 8, data: 9, clean: 8 }, issues: ['tight bottom'], ops: [{ op: 'size', id: 'L3', size: 80 }, { op: 'rm -rf' }] }] }), cost: 0.03 }; } } });
  assert.equal(got.feature, 'brief-design-layout-critic');
  assert.ok(got.messages[0].content.some(p => p.type === 'image'));
  assert.ok(/lower third/.test(got.messages[0].content[0].text) && /body text is cut off/.test(got.messages[0].content[0].text));
  assert.equal(res.verdicts[0].score, 8.4);
  assert.deepEqual(res.verdicts[0].ops, [{ op: 'size', id: 'L3', size: 80 }]);
});

test('designer and critic get our own posts as visual references; the critic scores the ES look', async () => {
  let designArgs = null;
  const d = dataOf(AZZI, { photos: [{ url: 'https://img.test/a.jpg' }] });
  await AI.design({ brief: AZZI.brief, photos: [{ url: 'https://img.test/a.jpg', title: 'Azzi Fudd', verified: true }], subject: 'Azzi Fudd', count: 1, deps: { aiCall: async args => { designArgs = args; return stubFrom(d)(args); } } });
  const parts = designArgs.messages[0].content;
  assert.ok(Array.isArray(parts) && parts.filter(p => p.type === 'image').length >= 3, 'reference images in the designer call');
  assert.ok(parts.some(p => p.type === 'text' && /Match this visual language/.test(p.text)));
  assert.ok(/ES visual language/.test(designArgs.system) && /full-bleed/.test(designArgs.system));
  let got = null;
  const res = await AI.critic({ brief: AZZI.brief, shape: 'versus', layouts: [{ id: 'a', name: 'T', image: 'data:image/jpeg;base64,AAAA', scene: base() }], deps: { aiCall: async args => { got = args; return { text: JSON.stringify({ layouts: [{ id: 'a', score: 6, scores: { hierarchy: 7, balance: 7, brand: 6, eslook: 3, data: 9, clean: 8 }, issues: ['dashboard card'], ops: [] }] }), cost: 0.03 }; } } });
  assert.ok(/eslook/.test(got.messages[0].content[0].text));
  assert.ok(got.messages[0].content.filter(p => p.type === 'image').length >= 3, 'references plus the layout');
  assert.equal(res.verdicts[0].esFail, true, 'an ES-look score under 6 is flagged (repaired or dropped in the page)');
});
test('layout edit (server): copy rule, an asked-for headline edit, a described photo', async () => {
  const sc = build('vertical-timeline', azzi).scene;
  const head = sc.layers.find(l => l.slot === 'headline');
  const textReply = { text: JSON.stringify({ reply: 'Shortened it.', ops: [{ op: 'text', id: head.id, text: 'Azzi gained two brothers' }] }) };
  const refused = await AI.edit({ instruction: 'make it darker and shorter words', copyMode: 'none', scene: sc, data: azzi, deps: { aiCall: async () => textReply } });
  assert.ok(!refused.body.scene, 'no text op without an ask to change the words');
  const asked = await AI.edit({ instruction: 'Shorten the headline', copyMode: 'edit', scene: sc, data: azzi, deps: { aiCall: async () => textReply } });
  assert.equal(asked.body.scene.layers.find(l => l.slot === 'headline').text, 'AZZI GAINED TWO BROTHERS');
  assert.equal(asked.body.data.headline, 'Azzi gained two brothers', 'the data follows the asked-for words');
  const photo = await AI.edit({ instruction: 'use a celebration photo', scene: sc, data: { ...azzi, subject: 'Azzi Fudd' }, deps: { findPhotos: async args => ({ photos: [{ url: 'https://img.test/celebrate.jpg', verified: true, title: 'Azzi Fudd celebrates' }], cost: 0 }) } });
  assert.ok(photo.body.scene.layers.some(l => l.type === 'photo' && l.src === 'https://img.test/celebrate.jpg'), 'a described photo from the pool');
  const free = await AI.edit({ instruction: 'a different arrangement', scene: sc, data: azzi, free: true, deps: {} });
  assert.equal(free.status, 503);
});

// ── The improvement round and edits ───────────────────────────────────────
test('applyOps: good ops apply, rule-breaking or word-changing ops are skipped', () => {
  const sc = base();
  const head = sc.layers.find(l => l.slot === 'headline');
  const deco = sc.layers.find(l => l.type === 'shape' && l.shape === 'rect');
  const r = L.applyOps(sc, [{ op: 'size', id: head.id, size: 90 }, { op: 'move', id: head.id, y: 40 }, { op: 'remove', id: head.id }, { op: 'remove', id: deco.id }, { op: 'tone', tone: 'paper' }], { data: azzi });
  assert.deepEqual(r.applied.map(o => o.op), ['size', 'remove', 'tone']);
  assert.equal(r.scene.layers.find(l => l.slot === 'headline').size, 90);
  assert.equal(r.scene.tone, 'paper');
  assert.ok(L.validate(clone(r.scene), azzi).ok, 'still passes after the round');
});
test('applyEditPatch: text, photo, remove a block, add a block, tone; unknown op skipped', () => {
  const sc = build('photo-split', dataOf(AZZI, { photos: [{ url: 'https://img.test/a.jpg' }] })).scene;
  const b0 = sc.layers.find(l => l.slot === 'bullets.0.text');
  let r = L.applyEditPatch(sc, { op: 'text', id: b0.id, text: 'New words' });
  assert.equal(r.scene.layers.find(l => l.id === b0.id).text, 'New words');
  r = L.applyEditPatch(r.scene, { op: 'photo', slot: 'subject', url: 'https://img.test/b.jpg' });
  assert.equal(r.scene.layers.find(l => l.type === 'photo').src, 'https://img.test/b.jpg');
  const groups = new Set(r.scene.layers.map(l => l.group).filter(Boolean));
  r = L.applyEditPatch(r.scene, { op: 'remove', group: 'bullets-3' });
  assert.equal(new Set(r.scene.layers.map(l => l.group).filter(Boolean)).size, groups.size - 1);
  r = L.applyEditPatch(r.scene, { op: 'add', layer: { type: 'pill', role: 'kicker', text: 'Family', x: 600, y: 1150, h: 46, maxW: 200, color: '$tagInk', bg: '$tag' } });
  assert.equal(r.applied.length, 1);
  r = L.applyEditPatch(r.scene, { ops: [{ op: 'tone', tone: 'dark' }, { op: 'explode' }] });
  assert.equal(r.applied.length, 1);
  assert.equal(r.skipped.length, 1);
  const bad = L.applyEditPatch(r.scene, { op: 'add', layer: { type: 'text', text: 'Corner', x: 900, y: 60, w: 120, h: 50, font: 'display', size: 40, color: '$ink' } });
  assert.equal(bad.applied.length, 0, 'a block in the logo corner is refused');
});

// ── Team templates: save and load ─────────────────────────────────────────
test('slotify keeps the structure and slots, never the person\'s words', () => {
  const sc = build('vertical-timeline', azzi).scene;
  const tpl = L.slotify(sc, { name: 'Story timeline', by: 'qa@essentiallysports.com' });
  const raw = JSON.stringify(tpl);
  assert.ok(!/Georgia|Smrcka|AZZI WENT/i.test(raw), 'no user words');
  assert.equal(tpl.needs.bullets, 4);
  assert.ok(tpl.needs.headline);
  const rep = tpl.spec.layers.find(l => l.type === 'repeat');
  assert.equal(rep.over, 'bullets');
  assert.ok(rep.dy > 0 && rep.layers.some(l => l.bind === 'item.text'));
});
test('fillTemplate: the same data round-trips; new data with other counts still fits', () => {
  const sc = build('vertical-timeline', azzi).scene;
  const tpl = L.slotify(sc, { name: 'T' });
  const again = L.fillTemplate(tpl, azzi);
  assert.deepEqual(again.issues, []);
  assert.ok(L.validate(clone(again.scene), azzi).ok);
  assert.deepEqual(again.scene.layers.filter(l => l.slot).map(l => l.text), sc.layers.filter(l => l.slot).map(l => l.text));
  const wk = dataOf(byId('week13-bullets'));
  const other = L.fillTemplate(tpl, wk);
  assert.equal(other.scene.layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || '')).length, 3, 'three bullets fill a four-bullet layout');
  const blank = L.fillTemplate(tpl, L.dataFrom({ brief: '' }), { samples: true });
  assert.ok(blank.scene.layers.some(l => /BULLET 1|Bullet 1/.test(l.text || '')), 'a blank team layout opens with slot names to edit');
});
test('fillTemplate keeps a saved grid (cols) and a saved team layout from the brief flow validates', () => {
  const d = dataOf(byId('clark-rookie-six'));
  const sc = build('numbered-cards', d).scene;
  const tpl = L.slotify(sc, { name: 'Cards' });
  const back = L.fillTemplate(tpl, d);
  assert.ok(L.validate(clone(back.scene), d).ok);
});

// ── Ranking among the template matches ────────────────────────────────────
test('rankOptions: a 9-point layout leads a timeline; a bullets brief keeps the bullet card first', () => {
  const opts = [{ template: 'asap-template-1', confidence: 'high' }, { template: 'cover', confidence: 'high' }];
  const tl = L.rankOptions([{ score: 9.1 }, { score: 7 }], opts, dataOf(byId('brady-timeline')));
  assert.equal(tl[0].kind, 'layout');
  const bl = L.rankOptions([{ score: 9.1 }, { score: 7 }], opts, azzi);
  assert.equal(bl[0].kind, 'option');
  assert.equal(bl[1].kind, 'layout');
  const low = L.rankOptions([{ score: 8.2 }], [{ template: 'listicle-type-2', confidence: 'low' }], dataOf(byId('nfl-top7')));
  assert.equal(low[0].kind, 'layout', 'a low-confidence template match gives way to a strong layout');
  const weak = L.rankOptions([{ score: 6 }], opts, dataOf(byId('brady-timeline')));
  assert.equal(weak[0].kind, 'option', 'a weak layout never leads');
});

// ── Routing ───────────────────────────────────────────────────────────────
test('routes: the designer on the reason tier, the critic on vision', () => {
  assert.equal(GW.routeFor({ feature: 'brief-design-layout' }, {}).tier, 'reason');
  assert.equal(GW.routeFor({ feature: 'brief-design-layout-repair' }, {}).tier, 'reason');
  assert.equal(GW.routeFor({ feature: 'brief-design-layout-critic' }, {}).tier, 'vision');
  assert.ok(GW.expectedMs('anthropic/claude-opus-5.5', AI.MAX_TOKENS.design) < AI.LIMITS.designMs, 'Opus fits the design call');
});

// QA-EDITOR lane: two sides with their own facts (the brief's AI plan read of
// a Left / Right brief), each side's photo and facts on its own side.
test('versus: two sides, names, their facts word for word, a photo each', () => {
  const brief = 'Headline: June 2026\nLeft:\n• Pick No. 5, Clippers\n• Age 19\n• Cost them Ivica Zubac\nRight:\n• Pick No. 11, Warriors\n• Age 23\n• Oldest first-rounder in the draft';
  const versus = { a: { name: 'Keaton Wagler', facts: ['Pick No. 5, Clippers', 'Age 19', 'Cost them Ivica Zubac'] }, b: { name: 'Yaxel Lendeborg', facts: ['Pick No. 11, Warriors', 'Age 23', 'Oldest first-rounder in the draft'] } };
  const photos = [{ url: 'https://img.test/wagler.jpg', title: 'Keaton Wagler' }, { url: 'https://img.test/lendeborg.jpg', title: 'Yaxel Lendeborg' }];
  const d = L.dataFrom({ brief, ask: { headline: 'June 2026' }, versus, photos });
  assert.equal(L.shapeOf(d), 'versus');
  assert.deepEqual(L.structuresFor(d, 2), ['split-facts', 'versus-cards']);
  assert.deepEqual(d.bullets, [], 'the sides are not a bullet list');
  for (const st of ['split-facts', 'versus-cards']) {
    const { scene, issues } = build(st, d);
    assert.deepEqual(issues, [], `${st}: compiles`);
    const v = L.validate(scene, d);
    assert.ok(v.ok, `${st}: ${v.errors.map(e => e.msg).join(' | ')}`);
    const texts = scene.layers.filter(l => l.text).map(l => l.text.toLowerCase());
    [...versus.a.facts, ...versus.b.facts, 'keaton wagler', 'yaxel lendeborg', 'june 2026'].forEach(t => assert.ok(texts.includes(t.toLowerCase()), `${st}: shows "${t}"`));
    const ph = scene.layers.filter(l => l.type === 'photo');
    assert.deepEqual(ph.map(l => l.src), photos.map(p => p.url), `${st}: Wagler's photo first (left / top), Lendeborg's second`);
  }
  // A missing fact is caught (none dropped).
  const { scene } = build('split-facts', d);
  scene.layers = scene.layers.filter(l => l.slot !== 'factsB.2.text' && l.slot !== 'factsB.2');
  assert.ok(L.validate(scene, d).errors.some(e => e.rule === 'user-text' && /Oldest/.test(e.msg)), 'a dropped side fact is an error');
  // The designer is told the sides.
  const block = AI.dataBlock(d, { structure: 'split-facts', other: '', photos: d.photos });
  assert.ok(/versus\.a\.name: "Keaton Wagler" \(left\)/.test(block) && /factsA\.0: text="Pick No\. 5, Clippers"/.test(block) && /subject\.1: Yaxel Lendeborg/.test(block));
});

for (const t of tests) {
  try { await t.fn(); passed += 1; } catch (error) { console.log(`FAIL ${t.name}\n  ${String(error.message || error).split('\n').slice(0, 6).join('\n  ')}`); process.exitCode = 1; }
}
console.log(`test-layout-ai: ${passed}/${tests.length} passed`);
