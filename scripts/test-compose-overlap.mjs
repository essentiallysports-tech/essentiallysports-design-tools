// Text vs rules: no thin rule (a divider line, h or w <= 14 px) may cross the
// glyphs of a text layer, and no headline may be cut off, for long and
// punctuated headlines in every look (commas, Q, J, ellipses, question marks).
// Owner screenshot 2026-11-30: in the Typographic poster / Minimal Swiss grid
// looks a rule ran through "CLOSE," of "CLOSE, BUT NOT READY YET".
//
// 1. Node: the gate (checkScene) refuses a rule laid across a text box.
// 2. Chrome: every look x the punctuated headlines is built, gated (only what
//    the gate passes is checked, as Generate would show it) and rendered; the
//    text is then drawn ALONE in one marker colour (no background, no pills, no
//    effects) and the marker pixels inside each rule's rectangle are counted.
//    That measures the real glyphs (commas, Q tails), not the renderer's report.
// Run: node scripts/test-compose-overlap.mjs   (the Chrome half skips without Chrome)
//   QA_COMPOSE=<file>   render with another frameup-compose.js (before / after)
//   QA_OVERLAP_OUT=<dir> write contact sheets (the headline looks + every failure)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, findChrome, startServer, startChrome, sleep } from './_qa-chrome.mjs';
import { buildPlan, qaFile } from './_qa-generate-fixtures.mjs';

const require = createRequire(import.meta.url);
const C = require(process.env.QA_COMPOSE ? path.resolve(process.env.QA_COMPOSE) : path.join(ROOT, 'frameup-compose.js'));

export const HEADLINES = [
  'CLOSE, BUT NOT READY YET',
  'IT’S QUIET… TOO QUIET',
  'Q&A: JOKIC',
  'WHO’S NEXT?',
  'JOKIC, MURRAY AND THE NUGGETS QUIETLY BUILD THE WEST’S MOST DANGEROUS OFFENSE AGAIN',
];
const isRule = l => l && l.type === 'shape' && (l.shape === 'rect' || l.shape === 'line') && Math.min(l.w || 0, l.h || 0) <= 14 && Math.max(l.w || 0, l.h || 0) >= 60;

// ── 1. The gate: a rule across a text box is an error (Node, no canvas) ─────
let gateChecked = false;
{
  const scene = C.build('typographic', { headline: HEADLINES[0], kicker: 'NBA', size: 'portrait', colors: ['#0E2240', '#FEC524'] }, 0);
  assert.ok(scene, 'typographic builds');
  const head = scene.layers.find(l => l.role === 'headline');
  const crossing = { type: 'shape', shape: 'rect', x: head.x, y: head.y + Math.round(head.h * 0.5), w: head.w, h: 6, color: scene.palette?.ink || '#000000' };
  const bad = C.checkScene({ ...scene, layers: [...scene.layers, crossing] }, {});
  if (!process.env.QA_COMPOSE) {
    assert.equal(bad.ok, false, 'a rule laid across the headline box fails the gate');
    assert.ok(bad.errors.some(e => e.rule === 'text-over-rule'), `the failure names text-over-rule (${JSON.stringify(bad.errors)})`);
    const good = C.checkScene(JSON.parse(JSON.stringify(scene)), {});
    assert.ok(good.ok, `the look as built passes (${JSON.stringify(good.errors)})`);
    // Every look as built for the punctuated headlines: rules stay off the text boxes.
    gateChecked = true;
  }
}

// ── 2. Chrome: every look, every punctuated headline ────────────────────────
const CHROME = findChrome();
if (!CHROME || typeof WebSocket !== 'function') {
  console.log(`compose overlap: gate ok${gateChecked ? '' : ' (skipped)'}; render sweep skipped (no Chrome / WebSocket)`);
  process.exit(0);
}

// Inputs: a bare brief (no person: the type-only looks), and two fixture plans
// (a person with photos, cut-outs and a number; a quote).
const bare = { headline: '', kicker: 'NBA', size: 'portrait', colors: ['#0E2240', '#FEC524'], facts: [] };
const fixtureInputs = [];
for (const text of [
  'Nikola Jokic shoots 72% from the field in a triple-double: 31 points, 14 rebounds and 11 assists.\nSport: NBA',
  'Steve Kerr on the Warriors\' slow start: "We have to be better, and it starts with me."\nSport: NBA',
]) {
  const plan = await buildPlan(text);
  const inputs = plan.directions.map(d => d.input).filter(Boolean);
  inputs.sort((a, b) => (Boolean(b.cutout) - Boolean(a.cutout)) || ((b.numbers?.length || 0) - (a.numbers?.length || 0)));
  if (inputs[0]) fixtureInputs.push(inputs[0]);
  const plain = inputs.find(i => !i.cutout && i.photo?.src);
  if (plain) fixtureInputs.push(plain);
}
const jobs = [];
const seen = new Set();
HEADLINES.forEach((headline, hIdx) => {
  [bare, ...fixtureInputs].forEach((base, iIdx) => {
    for (const a of C.ARCHETYPES) {
      for (const [size, variants] of [['portrait', [0, 1, 2]], ['story', [0]], ['square', [0]]]) {
        for (const v of variants) {
          const input = { ...base, headline, highlight: [], size };
          let scene = null;
          try { if (C.fits(a.id, input) === false) continue; scene = C.build(a.id, input, v); } catch { scene = null; }
          if (!scene || !scene.layers.some(isRule)) continue;
          const checked = C.checkScene(scene, { facts: input.facts });
          if (!checked.ok) continue; // the gate drops it before anyone sees it
          const k = `${a.id}|${v}|${size}|${hIdx}|${scene.layers.filter(l => l.type === 'text').map(l => l.text).join('|').length}`;
          if (seen.has(k)) continue;
          seen.add(k);
          jobs.push({ id: `${a.id}-${size}-v${v}-h${hIdx}-i${iIdx}`, look: a.id, headline: hIdx, scene: checked.scene });
          // The art director's fixes move and grow the headline (generate-creative
          // applies them straight to the card): the rules must still clear it.
          if (size === 'portrait' && v === 0) {
            for (const op of ['move-headline-up', 'bigger-headline', 'shorter-headline']) {
              let fixed = null;
              try { fixed = C.applyFix(checked.scene, op); } catch { fixed = null; }
              if (fixed) jobs.push({ id: `${a.id}-${size}-v${v}-h${hIdx}-i${iIdx}+${op}`, look: a.id, headline: hIdx, scene: fixed });
            }
          }
        }
      }
    }
  });
});

const OVERRIDE = process.env.QA_COMPOSE ? fs.readFileSync(process.env.QA_COMPOSE, 'utf8') : '';
const { server, base } = await startServer({ extra: url => (OVERRIDE && url.pathname === '/frameup-compose.js' ? { type: 'text/javascript', body: OVERRIDE } : url.pathname === '/__qa-overlap.html' ? { type: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>overlap</title><body style="margin:0"><script src="/frameup-compose.js"></script>' } : qaFile(url)) });
const chrome = await startChrome(CHROME);
const { send, evaluate } = chrome;

const PROBE = `(async (jobs, scale, thumbs) => {
  const C = window.FrameUpCompose;
  const out = [];
  const MARK = '#FF00FF';
  const isRule = ${isRule.toString()};
  for (const job of jobs) {
    const scene = job.scene;
    const W = scene.size?.w || 1080, H = scene.size?.h || 1350;
    const problems = [];
    const canvas = document.createElement('canvas');
    let report;
    try { report = await C.render(scene, canvas, { scale }); } catch (e) { out.push({ problems: ['render failed: ' + e.message] }); continue; }
    (report.items || []).filter(i => i.overflow && i.role === 'headline').forEach(() => problems.push('cut off: headline'));
    // The text alone, in the marker colour: plain glyphs, no pills / effects / guards.
    const textOnly = {
      ...scene,
      // Cut-outs stay (the renderer's headroom pass moves text around a head the same way).
      layers: scene.layers.filter(l => l.type === 'cutout' || (l.type === 'text' && !l.box && String(l.text || '').trim())).map(l => (l.type === 'cutout' ? l : { ...l, color: MARK, highlight: null, fx: null, guard: false, knockout: null, scrim: null })),
    };
    const tc = document.createElement('canvas');
    await C.render(textOnly, tc, { scale, logo: false });
    const tg = tc.getContext('2d');
    const rules = scene.layers.filter(isRule);
    for (const r of rules) {
      const x0 = Math.max(0, Math.floor(r.x * scale)), y0 = Math.max(0, Math.floor(r.y * scale));
      const x1 = Math.min(tc.width, Math.ceil((r.x + r.w) * scale)), y1 = Math.min(tc.height, Math.ceil((r.y + r.h) * scale));
      if (x1 <= x0 || y1 <= y0) continue;
      const d = tg.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 140 && d[i] > 150 && d[i + 2] > 150 && d[i + 1] < 110) n++;
      if (n >= 3) problems.push('rule crosses text: ' + n + 'px at y ' + Math.round(r.y));
    }
    out.push({ problems, thumb: (thumbs || problems.length) ? canvas.toDataURL('image/jpeg', 0.72) : '' });
  }
  return out;
})`;

// Contact sheet: thumbnails in a grid with a caption each (drawn in the page).
const SHEET = `(async (tiles, cols) => {
  const tw = 270, th = 338, cap = 34;
  const imgs = await Promise.all(tiles.map(t => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = t.src; })));
  const rows = Math.ceil(tiles.length / cols);
  const c = document.createElement('canvas'); c.width = cols * (tw + 10) + 10; c.height = rows * (th + cap + 10) + 10;
  const g = c.getContext('2d'); g.fillStyle = '#E9E9E9'; g.fillRect(0, 0, c.width, c.height);
  tiles.forEach((t, k) => {
    const x = 10 + (k % cols) * (tw + 10), y = 10 + Math.floor(k / cols) * (th + cap + 10);
    const im = imgs[k];
    if (im) { const s = Math.min(tw / im.width, th / im.height); const w = im.width * s, h = im.height * s; g.drawImage(im, x + (tw - w) / 2, y + (th - h) / 2, w, h); }
    g.fillStyle = t.bad ? '#C8102E' : '#222'; g.font = '600 11px sans-serif';
    String(t.label).match(/.{1,46}/g).slice(0, 2).forEach((ln, i) => g.fillText(ln, x, y + th + 13 + i * 13));
  });
  return c.toDataURL('image/png');
})`;

let exit = 0;
try {
  await send('Page.enable');
  await send('Page.navigate', { url: `${base}/__qa-overlap.html` });
  for (let i = 0; i < 60 && !(await evaluate('Boolean(window.FrameUpCompose)').catch(() => false)); i++) await sleep(150);
  const OUT = process.env.QA_OVERLAP_OUT || '';
  const started = Date.now();
  const results = [];
  const BATCH = 30;
  for (let i = 0; i < jobs.length; i += BATCH) {
    const part = jobs.slice(i, i + BATCH);
    const r = await evaluate(`${PROBE}(${JSON.stringify(part.map(j => ({ scene: j.scene })))}, 0.5, ${OUT ? 'true' : 'false'})`);
    r.forEach((x, k) => results.push({ ...part[k], ...x }));
  }
  const bad = results.filter(r => r.problems?.length);
  bad.forEach(r => console.log(`FAIL ${r.id} "${HEADLINES[r.headline].slice(0, 40)}": ${[...new Set(r.problems)].join('; ')}`));
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true });
    const tag = process.env.QA_OVERLAP_TAG || (OVERRIDE ? 'before' : 'after');
    const pick = results.filter(r => new RegExp(process.env.QA_OVERLAP_PICK || '^(typographic|swiss-grid)-portrait-v0').test(r.id) && r.thumb);
    // The owner's case: the art director's "move the headline up" fix on the looks with rules.
    const moved = results.filter(r => /-v0-h[0-3]-i[01]\+move-headline-up$/.test(r.id) && r.thumb);
    const sheets = [['looks', pick], ['moved-headline', moved], ['failures', bad.filter(r => r.thumb)]];
    for (const [name, list] of sheets) {
      if (!list.length) continue;
      const png = await evaluate(`${SHEET}(${JSON.stringify(list.slice(0, 60).map(r => ({ src: r.thumb, label: `${r.id} ${r.problems.length ? '| ' + r.problems[0] : ''}`, bad: r.problems.length > 0 })))}, 6)`);
      const file = path.join(OUT, `${tag}-${name}.png`);
      fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
      console.log(`contact sheet: ${file}`);
    }
  }
  const byKind = {};
  bad.forEach(r => new Set(r.problems.map(p => p.split(':')[0])).forEach(k => { byKind[k] = (byKind[k] || 0) + 1; }));
  console.log(`compose overlap: ${results.length} designs (${new Set(results.map(r => r.look)).size} looks with rules, ${HEADLINES.length} headlines) in ${Math.round((Date.now() - started) / 1000)}s; ${bad.length} with problems ${JSON.stringify(byKind)}`);
  if (bad.length) exit = 1;
} catch (error) {
  console.error('compose overlap: error', error);
  exit = 1;
} finally {
  chrome.close();
  server.close();
}
process.exit(exit);
