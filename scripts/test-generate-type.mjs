// Generate type and headlines (LANE 1, owner 2026-12-01: "we only use acumin
// black"; card 2 read "... IS 'NOTHING' COMPARED TO WHAT").
//   1. Headlines end at a sentence or clause break: the Serena / Sabalenka
//      brief never yields a headline ending "COMPARED TO WHAT" (or any other
//      cut before a name), on the code planner, the shorter readings and the
//      director path; no fixed word-count slices.
//   2. The font gate: every role is Acumin Pro Condensed Black; any other font
//      is a checkScene error, never a quiet reset.
//   3. Overflow blocks the design: fitText keeps every line and marks it;
//      scoreReport and checkScene make it a hard error.
//   4. In headless Chrome: every layout renders with only Acumin Pro Condensed
//      Black (every canvas font set during a render is checked), and a face that
//      fails to load makes render() throw (no Roboto artwork).
// Run: node scripts/test-generate-type.mjs
//   GEN_TYPE_OUT=<dir>  also writes the Serena brief through every layout as PNGs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, findChrome, startServer, startChrome, sleep } from './_qa-chrome.mjs';
import { BRIEFS, buildPlan, qaFile } from './_qa-generate-fixtures.mjs';

const require = createRequire(import.meta.url);
const C = require(path.join(ROOT, 'frameup-compose.js'));
const P = require(path.join(ROOT, 'netlify/functions/_composer.js'));
const GUIDE = require(path.join(ROOT, 'es-guidelines.js'));

// The owner's brief (2026-12-01) as pasted, and as the article goes on.
const SERENA = [
  "Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared to what Aryna Sabalenka...\nSport: Tennis",
  "Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared to what Aryna Sabalenka",
  "Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared to what Aryna Sabalenka said after her semifinal loss.\nSport: Tennis",
  "Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared to what Aryna Sabalenka did in Melbourne.\nSport: Tennis",
];
const MID = /\b(?:compared(?: to)?|what|how|why|when|where|whom|whose|than|to|of|the|a|is)$/i;
let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks += 1; };

// ── 1. Headlines never end mid-clause ─────────────────────────────────────
{
  for (const brief of SERENA) {
    for (const want of [4, 6]) {
      const plan = await buildPlan(brief, { want });
      ok(plan.directions.length >= 1, `${want}: a set for "${brief.slice(0, 40)}"`);
      plan.directions.forEach(d => {
        const h = String(d.headline || '');
        ok(!/compared to what$/i.test(h), `${d.archetype}: "${h}" ends COMPARED TO WHAT`);
        ok(!MID.test(h.replace(/['".,!?]+$/, '')), `${d.archetype}: "${h}" ends on a joining word`);
        ok(!/her semifinal loss/i.test(h) || /sabalenka/i.test(h), `${d.archetype}: "${h}" gives Sabalenka's loss to Serena`);
        d.candidates.forEach(sc => sc.layers.filter(l => l.role === 'headline').forEach(l => ok(!/COMPARED TO WHAT\s*$/i.test(String(l.text)), `${sc.archetype}: layer "${l.text}"`)));
      });
    }
    const read = P.readCreative(brief, {});
    const st = read.stories[0];
    for (const long of [false, true]) {
      const all = P.codeHeadline(st.text, st, read, { all: true, long });
      all.forEach(h => ok(!/compared to what$/i.test(h) && !MID.test(h), `reading "${h}" (long ${long}) ends mid-clause`));
      const one = P.codeHeadline(st.text, st, read, { long, fallback: '' });
      ok(!/compared to what$/i.test(one), `codeHeadline "${one}"`);
    }
  }
  // The cut checks themselves.
  const read = P.readCreative(SERENA[2], {});
  const st = read.stories[0];
  ok(P.weakHeadline("Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared to what", read, st), 'a cut before "Aryna Sabalenka" is mid-clause');
  ok(P.weakHeadline("Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared", read, st), 'a cut on "compared" is mid-clause');
  ok(P.weakHeadline("Serena Williams' infamous NSFW outburst at US Open umpire is", read, st), 'a cut before a quote is mid-clause');
  ok(!P.weakHeadline("Serena Williams' infamous NSFW outburst", read, st), 'a cut at a clause break ("at US Open") reads');
  // A whole story is never sliced to a word count: too long -> another reading or the subject.
  const long = 'Patrick Mahomes and the Kansas City Chiefs rally from fourteen points down in the fourth quarter to stun the Buffalo Bills in a thriller at Arrowhead Stadium.\nSport: NFL';
  const lr = P.readCreative(long, {});
  const lh = P.codeHeadline(lr.stories[0].text, lr.stories[0], lr, { long: true, fallback: 'Patrick Mahomes' });
  ok(lh === 'Patrick Mahomes' || (!P.weakHeadline(lh, lr, lr.stories[0]) && lh.split(' ').length <= 14), `a long story is cut only at a clause break, or falls back: "${lh}"`);
  // Older numeric rules still hold.
  const allen = P.readCreative('Josh Allen goes over 1000+ rushing yards as the Bills beat the Chiefs 30-21.\nSport: NFL', {});
  ok(!P.codeHeadline(allen.stories[0].text, allen.stories[0], allen, { all: true, long: true }).some(h => /goes over$/i.test(h)), 'no "goes over |" cut');
  ok(!P.weakHeadline('the Bills beat the Chiefs', allen, allen.stories.find(s => /Bills beat/.test(s.text)) || allen.stories[0]), 'a clause before a score reads');
  // The director path: a headline over 80 characters is dropped, never cut mid-word.
  const raw = { directions: [{ story: 's1', archetype: 'cover-boxes', headline: "Serena Williams' infamous NSFW outburst at the US Open umpire is 'nothing' compared to what Aryna Sabalenka said" }] };
  const v = P.validateDirections(raw, read, {}, { want: 4 });
  ok(!v.directions.length, 'a director headline over 80 characters is dropped, not cut');
  const full = raw.directions[0].headline;
  ok(v.dropped.length === 1 && full.startsWith(v.dropped[0].headline) && full[v.dropped[0].headline.length] === ' ', `the logged headline is cut at a word boundary ("${v.dropped[0]?.headline}")`);
  ok(P.spareHeadlines({ headlines: [{ story: 's1', text: 'x'.repeat(40) + ' ' + 'y'.repeat(50) }] }, read).length === 0, 'a spare line over 80 characters is not cut');
}

// ── 2. The font gate ──────────────────────────────────────────────────────
{
  ok(Object.values(C.FONTS).every(f => f === `"${C.ARTWORK_FONT.family}", sans-serif`), 'every role is the Acumin Post (Black) face, no Roboto in the stack');
  ok(Object.values(C.FONT_WEIGHT).every(w => w === 900), 'every role at 900');
  ok(C.ARTWORK_FONT.file === 'fonts/acumin-post-legacy.otf' && C.ARTWORK_FONT.weight === 900, 'the Black face file');
  // The font file really is Acumin Pro Condensed Black (OS/2 weight class 900, name table).
  const otf = fs.readFileSync(path.join(ROOT, C.ARTWORK_FONT.file));
  const tables = otf.readUInt16BE(4);
  let weight = 0;
  for (let i = 0; i < tables; i += 1) {
    const at = 12 + i * 16;
    if (otf.toString('latin1', at, at + 4) === 'OS/2') weight = otf.readUInt16BE(otf.readUInt32BE(at + 8) + 4);
  }
  ok(weight === 900, `the face is weight 900 (${weight})`);
  ok(otf.toString('latin1').includes('AcuminProCond-Black'), 'the face is AcuminProCond-Black');
  const pal = C.makePalette(['#0A7DFA', '#FFFFFF']);
  const base = () => C.build('cover-boxes', { palette: pal, headline: 'Serena Williams owns the night', photo: { src: '/x.jpg' } });
  for (const bad of [{ font: 'roboto' }, { font: 'Comic Sans' }, { fontFamily: 'Roboto Condensed' }, { font: 'display', fontFamily: 'Arial' }]) {
    const scene = base();
    scene.layers.push({ type: 'text', role: 'label', text: 'LABEL', x: 100, y: 600, w: 300, h: 60, size: 40, color: pal.ink, ...bad });
    const res = C.checkScene(scene);
    ok(!res.ok && res.errors.some(e => e.rule === 'font-family'), `${JSON.stringify(bad)} is a hard error`);
  }
  const good = base();
  good.layers.push({ type: 'text', role: 'label', text: 'LABEL', x: 100, y: 600, w: 300, h: 60, font: 'condensed', size: 40, weight: 500, color: pal.ink });
  const res = C.checkScene(good);
  ok(!res.errors.some(e => e.rule === 'font-family'), 'role keys (display / condensed / body / pill) are all Acumin Black');
  ok(!good.layers.some(l => 'weight' in l && l.weight !== 900), 'a lighter weight is removed (the face is 900)');
  // Guidelines say so.
  ok(/Acumin Pro Condensed Black for all artwork text/.test(GUIDE.COMPOSED_RULES.find(r => r.id === 'composed-fonts').rule), 'composed-fonts rule');
  ok(/Acumin Pro Condensed Black for all artwork text/.test(GUIDE.RULES.find(r => r.id === 'font-family').rule), 'font-family rule');
  ok(!JSON.stringify(GUIDE.FONTS).includes('Roboto'), 'no Roboto in the guideline fonts');
  ok(/Acumin Pro Condensed Black for all artwork text/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')), 'the FAQ says so');
}

// ── 3. Overflow is a hard error ───────────────────────────────────────────
{
  const report = { items: [{ type: 'text', role: 'headline', size: 84, overflow: true, contrast: 7 }] };
  const h = C.scoreReport(report, { size: { w: 1080, h: 1350 }, layers: [] });
  ok(h.blocked === true && h.score === 1 && h.errors.some(e => e.rule === 'text-fit'), 'scoreReport blocks an overflowing headline');
  const label = C.scoreReport({ items: [{ type: 'text', role: 'label', size: 30, overflow: true }] }, { size: { w: 1080, h: 1350 }, layers: [] });
  ok(label.blocked, 'any overflowing text blocks the design, not only headlines');
  ok(!C.scoreReport({ items: [{ type: 'text', role: 'headline', size: 120, overflow: false, contrast: 7 }] }, { size: { w: 1080, h: 1350 }, layers: [] }).blocked, 'a fitting design is not blocked');
  const pal = C.makePalette(['#0A7DFA', '#FFFFFF']);
  const scene = C.build('cover-boxes', { palette: pal, headline: 'Serena Williams owns the night', photo: { src: '/x.jpg' } });
  ok(!C.checkScene(JSON.parse(JSON.stringify(scene)), { report }).ok, 'checkScene with a render report: overflow is an error');
  const src = fs.readFileSync(path.join(ROOT, 'frameup-compose.js'), 'utf8');
  ok(!/a\.lines = lines\.slice\(0, cap\)/.test(src), 'fitText never slices lines');
}

// ── 4. Headless Chrome: only Acumin Black on every layout; a missing face blocks ──
const CHROME = findChrome();
if (!CHROME || typeof WebSocket !== 'function') {
  console.log(`generate type: ${checks} checks passed (browser part skipped: no Chrome)`);
  process.exit(0);
}
const OUT = process.env.GEN_TYPE_OUT || '';
const compose = fs.readFileSync(path.join(ROOT, 'frameup-compose.js'), 'utf8');
const page = '<!doctype html><meta charset="utf-8"><title>type</title><body style="margin:0">';
const { server, base } = await startServer({
  extra: url => {
    if (url.pathname === '/__type.html') return { type: 'text/html', body: `${page}<script src="/frameup-compose.js"></script>` };
    // A page whose font file is broken (the script's base is /broken/).
    if (url.pathname === '/broken/__type.html') return { type: 'text/html', body: `${page}<script src="/broken/frameup-compose.js"></script>` };
    if (url.pathname === '/broken/frameup-compose.js') return { type: 'text/javascript', body: compose };
    if (url.pathname === '/broken/fonts/acumin-post-legacy.otf') return { type: 'font/otf', body: 'not a font' };
    return qaFile(url);
  },
});
const chrome = await startChrome(CHROME);
const { send, evaluate } = chrome;
let exitCode = 0;
try {
  // Every layout that fits the Serena brief (and the QA briefs with numbers for the stat looks).
  const jobs = [];
  // Serena first; the QA briefs give the stat, quote and versus looks an input.
  const plans = [await buildPlan(SERENA[2], { want: 6 }), await buildPlan('Serena Williams wins her 23rd Grand Slam title at the Australian Open, beating Venus Williams 6-4, 6-4.\nSport: Tennis', { want: 6 })];
  for (const b of BRIEFS) plans.push(await buildPlan(b.text));
  const inputs = plans.flatMap(p => p.directions.map(d => d.input)).filter(Boolean);
  inputs.sort((a, b) => (Boolean(b.cutout) - Boolean(a.cutout)) || ((b.numbers?.length || 0) - (a.numbers?.length || 0)));
  const serenaInputs = plans[0].directions.map(d => d.input).filter(Boolean);
  for (const a of C.ARCHETYPES) {
    const input = serenaInputs.find(i => { try { return C.fits(a.id, i); } catch { return false; } }) || inputs.find(i => { try { return C.fits(a.id, i); } catch { return false; } });
    if (!input) continue;
    let scene = null;
    try { scene = C.build(a.id, { ...input, size: 'portrait' }, 0); } catch { scene = null; }
    if (!scene) continue;
    const checked = C.checkScene(scene, { facts: input.facts });
    jobs.push({ id: a.id, scene: checked.scene, gate: checked.ok, errors: checked.errors });
  }
  ok(jobs.length >= 40, `nearly every layout renders (${jobs.length} of ${C.ARCHETYPES.length})`);
  await send('Page.enable');
  await send('Page.navigate', { url: `${base}/__type.html` });
  for (let i = 0; i < 60 && !(await evaluate('Boolean(window.FrameUpCompose)').catch(() => false)); i += 1) await sleep(150);
  const PROBE = `(async (jobs) => {
    const C = window.FrameUpCompose;
    const proto = CanvasRenderingContext2D.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'font');
    const seen = new Set();
    Object.defineProperty(proto, 'font', { configurable: true, get() { return desc.get.call(this); }, set(v) { seen.add(String(v)); desc.set.call(this, v); } });
    const out = [];
    for (const job of jobs) {
      seen.clear();
      const canvas = document.createElement('canvas');
      let report = null; let error = '';
      try { report = await C.render(job.scene, canvas, { scale: 1 }); } catch (e) { error = e.message; }
      const fonts = [...seen].filter(f => !/^10px sans-serif$/.test(f));
      out.push({ id: job.id, error, fonts, blocked: Boolean(report?.heuristic?.blocked), errors: report?.heuristic?.errors || [], png: ${OUT ? "canvas.toDataURL('image/png')" : "''"} });
    }
    Object.defineProperty(proto, 'font', desc);
    // The face really is the loaded Black file (not a fallback): its width differs from sans-serif.
    const g = document.createElement('canvas').getContext('2d');
    g.font = '900 100px "Acumin Post", sans-serif'; const a = g.measureText('SERENA WILLIAMS').width;
    g.font = '900 100px sans-serif'; const b = g.measureText('SERENA WILLIAMS').width;
    const loaded = [...document.fonts].filter(f => f.family.replace(/["']/g, '') === 'Acumin Post').map(f => f.status);
    return { out, widthAcumin: a, widthFallback: b, loaded, status: C.fontStatus() };
  })`;
  const res = await evaluate(`${PROBE}(${JSON.stringify(jobs.map(j => ({ id: j.id, scene: j.scene })))})`);
  ok(res.loaded.includes('loaded') && res.status.ready && !res.status.error, `Acumin Post loaded (${res.loaded})`);
  ok(Math.abs(res.widthAcumin - res.widthFallback) > 20, `the Black face is drawn, not a fallback (${Math.round(res.widthAcumin)} vs ${Math.round(res.widthFallback)})`);
  const FONT = /^900 [\d.]+px "Acumin Post", sans-serif$/;
  res.out.forEach(r => {
    ok(!r.error, `${r.id}: render failed: ${r.error}`);
    const other = r.fonts.filter(f => !FONT.test(f));
    ok(!other.length, `${r.id}: fonts other than Acumin Black: ${other.join(' | ')}`);
    ok(r.fonts.length > 0, `${r.id}: set some text`);
  });
  const blocked = res.out.filter(r => r.blocked);
  console.log(`generate type: ${res.out.length} layouts in Chrome, all Acumin Pro Condensed Black; ${blocked.length} held back for text that does not fit${blocked.length ? ` (${blocked.map(b => b.id).join(', ')})` : ''}`);
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true });
    res.out.forEach((r, k) => { if (r.png) fs.writeFileSync(path.join(OUT, `${String(k + 1).padStart(2, '0')}-${r.id}${r.blocked ? '-BLOCKED' : ''}.png`), Buffer.from(r.png.split(',')[1], 'base64')); });
    console.log(`generate type: PNGs in ${OUT}`);
  }
  // Overflow in the browser: a headline that cannot fit keeps every word and is marked.
  const over = await evaluate(`(() => {
    const C = window.FrameUpCompose;
    const g = document.createElement('canvas').getContext('2d');
    const text = 'SERENA WILLIAMS INFAMOUS NSFW OUTBURST AT US OPEN UMPIRE IS NOTHING COMPARED TO WHAT ARYNA SABALENKA SAID AFTER HER SEMIFINAL LOSS IN MELBOURNE';
    const fit = C._pill.fitText(g, { type: 'text', role: 'headline', text, x: 50, y: 50, w: 400, h: 120, font: 'display', size: 120, minSize: 84, maxLines: 2 });
    return { overflow: fit.overflow, words: fit.lines.join(' ').split(/\\s+/).length, want: text.split(' ').length };
  })()`);
  ok(over.overflow === true, 'an impossible fit is marked overflow');
  ok(over.words === over.want, `no line dropped (${over.words} of ${over.want} words kept)`);
  // A face that fails to load: render() throws, nothing is drawn in a fallback.
  await send('Page.navigate', { url: `${base}/broken/__type.html` });
  for (let i = 0; i < 60 && !(await evaluate('Boolean(window.FrameUpCompose)').catch(() => false)); i += 1) await sleep(150);
  const broken = await evaluate(`(async (scene) => {
    const C = window.FrameUpCompose;
    try { await C.render(scene, document.createElement('canvas'), { scale: 0.3 }); return { threw: false }; }
    catch (e) { return { threw: true, code: e.code, msg: e.message, status: C.fontStatus() }; }
  })(${JSON.stringify(jobs[0].scene)})`);
  ok(broken.threw && broken.code === 'artwork-font-missing', `a missing face blocks the render (${JSON.stringify(broken)})`);
  ok(/Acumin Pro Condensed Black/.test(broken.msg) && broken.status.error, 'the failure is reported');
  console.log(`generate type: ${checks} checks passed`);
} catch (error) {
  console.error('generate type: FAIL', error.message || error);
  exitCode = 1;
} finally {
  chrome.close();
  server.close();
}
process.exit(exitCode);
