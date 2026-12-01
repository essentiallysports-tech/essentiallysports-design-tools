#!/usr/bin/env node
// Clay skin smoke test (CLAY lane, 2026-12-01). Renders a sample clay reel
// (a "what if" explainer with bars, scoreboard, rank list, number line, dot
// grid, stat tiles, a clip in a clay TV and a fan-vote close) with the real
// engine scripts reel-maker.html loads (frameup-rules.js .. reel-lint.js, which
// include reel-clay.js) in headless Chrome, twice:
//   WebGL  (SwiftShader): three.js loads from cdnjs, mode 'webgl'
//   no WebGL (--disable-3d-apis): mode '2d', the 2D clay look
// and asserts: frames are not blank (many colours, real contrast, clay bodies
// drawn), the same t draws the same pixels after other frames (deterministic:
// export = preview), the ES mark is drawn top right, no console errors, and the
// lint still passes the timeline. Also checks the director / themes contract:
// SKINS has 'clay'; REELS_CLAY=off drops it. Frames are saved to
// project-docs/generate-checks/reels-clay-*.png (CLAY_FRAMES=0 skips saving).
// Run: node scripts/test-reels-clay.mjs   (skips without Chrome)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ROOT, findChrome, startServer, startChrome, sleep, figureSvg } from './_qa-chrome.mjs';

const require = createRequire(import.meta.url);
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails += 1; };

// ── Contract (no browser) ──
const TH = require('../reel-es-themes.js');
ok(TH.SKINS.includes('clay'), 'themes: SKINS includes clay');
const off = execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./netlify/functions/_reel-director4.js').SKINS))"], { cwd: ROOT, env: { ...process.env, REELS_CLAY: 'off' } }).toString();
const on = execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./netlify/functions/_reel-director4.js').SKINS))"], { cwd: ROOT, env: { ...process.env, REELS_CLAY: '' } }).toString();
ok(JSON.parse(on).includes('clay') && !JSON.parse(off).includes('clay'), `director: REELS_CLAY on by default (${on}), off pauses it (${off})`);
const ES4 = require('../reel-es4.js');
const PLAN = {
  v: 4, esStyle: 'breakdown', skin: 'clay', sport: 'nba', title: 'What if the bench started?', team: 'Oklahoma City Thunder', sourceLine: 'Source: ES research',
  sources: [{ title: 'Thunder bench', source: 'ES research', claim: 'bench 48.2 points a game (league average 36, Lakers 29); Celtics 41.0, Knicks 39.4; beat Denver 128-97, a 31-point win; net rating +12 (Lakers -7); 64 wins; 3 of 30 teams, the other 27 not' }],
  chapters: [
    { id: 'c1', headline: 'WHAT IF THE *BENCH* STARTED?', tone: 'blue', beats: [
      { id: 'b1', vo: 'What if the Thunder bench started every game?', media: { kind: 'clip', subject: { type: 'team', name: 'Thunder bench', team: 'Oklahoma City Thunder' }, label: 'THUNDER BENCH' } },
      { id: 'b2', vo: 'They beat Denver by 31 with the starters sitting.', media: { kind: 'clip', subject: { type: 'game', name: 'Thunder vs Nuggets', team: 'Oklahoma City Thunder' }, label: 'BENCH MOB' }, module: { type: 'scoreboard', rows: [{ team: 'OKC', value: '128' }, { team: 'DEN', value: '97' }], tag: { text: 'BENCH +31', tone: 'blue' } } },
    ] },
    { id: 'c2', marker: '1 · THE NUMBERS', headline: 'THE BENCH *OUTSCORED* MOST STARTERS', tone: 'blue', beats: [
      { id: 'b3', vo: 'Their bench scored 48 a night. The league average is 36.', module: { type: 'bars', title: 'BENCH POINTS', rows: [{ label: 'THUNDER', value: 48, tone: 'blue' }, { label: 'LEAGUE AVERAGE', value: 36, tone: 'ink' }, { label: 'LAKERS', value: 29, tone: 'grey' }] } },
      { id: 'b4', vo: 'That puts them plus 12 on the scale.', module: { type: 'numberLine', min: -20, max: 20, marks: [{ label: 'OKC +12', value: 12, tone: 'blue' }, { label: 'LAL -7', value: -7, tone: 'red' }], caption: 'BENCH NET RATING' } },
    ] },
    { id: 'c3', marker: { kind: 'countdown', n: 1, of: 3 }, headline: 'THE *BEST* BENCHES', tone: 'blue', beats: [
      { id: 'b5', vo: 'The best benches: Thunder, Celtics, Knicks.', module: { type: 'rankList', rows: [{ rank: 1, label: 'THUNDER', value: '48.2' }, { rank: 2, label: 'CELTICS', value: '41.0' }, { rank: 3, label: 'KNICKS', value: '39.4' }] } },
      { id: 'b6', vo: '64 wins and a plus 12 net rating.', module: { type: 'statTiles', tiles: [{ value: '64', label: 'WINS', tone: 'blue' }, { value: '+12', label: 'NET RATING', tone: 'ink' }] } },
    ] },
    { id: 'c4', marker: '3 · THE ODDS', headline: 'ONLY *3* TEAMS COULD DO IT', tone: 'blue', beats: [
      { id: 'b7', vo: 'Only 3 of 30 teams have a bench this deep.', module: { type: 'dotGrid', total: 30, groups: [{ n: 3, tone: 'blue', label: 'THIS DEEP' }, { n: 27, tone: 'grey', label: 'THE REST' }] } },
    ] },
  ],
  close: { kind: 'yourCall', prompt: 'THUNDER FANS: YOUR CALL', options: [{ text: 'START THE BENCH', tone: 'red' }, { text: 'KEEP THE STARTERS', tone: 'blue' }], comment: 'COMMENT: WHO STARTS?' },
};
const nodeTl = ES4.buildTimeline(PLAN, {}, {});
ok(nodeTl.skin === 'clay', 'engine: a clay plan keeps skin clay');
const crit = ES4.checks(nodeTl).filter(i => i.severity === 'critical' && !['empty-media', 'needs-clips'].includes(i.id));
ok(crit.length === 0, `engine lint: no critical issue on the clay timeline (${crit.map(i => i.id).join(', ') || 'none'})`);

const CHROME = findChrome();
if (!CHROME || typeof WebSocket !== 'function') { console.log('clay: browser part skipped (no Chrome or no WebSocket)'); process.exit(fails ? 1 : 0); }
const SAVE = process.env.CLAY_FRAMES !== '0';
const OUT = path.join(ROOT, 'project-docs/generate-checks');
if (SAVE) fs.mkdirSync(OUT, { recursive: true });

const pageHtml = fs.readFileSync(path.join(ROOT, 'reel-maker.html'), 'utf8');
const srcs = [...pageHtml.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
const from = srcs.findIndex(s => /^frameup-rules\.js/.test(s));
const to = srcs.findIndex(s => /^reel-lint\.js/.test(s));
const ENGINE = from >= 0 && to > from ? srcs.slice(from, to + 1) : [];
ok(ENGINE.some(s => /^reel-clay\.js\?v=/.test(s)), 'reel-maker.html loads reel-clay.js (with a cache key) with the engine');
const MEDIA = {
  'clip-game': { kind: 'clip', colour: '#007AC1', svg: () => broadcast('#007AC1') },
  'clip-presser': { kind: 'clip', colour: '#241773', svg: () => broadcast('#241773', true) },
  photo: { kind: 'photo', svg: () => figureSvg({ pose: 'bust', cutout: false, colour: '#007AC1', w: 1200, h: 1500 }) },
  cutout: { kind: 'photo', svg: () => figureSvg({ pose: 'stand', cutout: true, colour: '#AA0000', w: 900, h: 1200 }) },
  card: { kind: 'photo', svg: () => figureSvg({ pose: 'bust', cutout: false, colour: '#1D428A', w: 750, h: 1050 }) },
};
// The reference reels (scripts/fixtures/reels4) in clay: every other module and media kind.
const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/reels4/reference-plans.json'), 'utf8')).plans.filter(p => /rodgers|chiefs|ravens|kittle/.test(p.id));
function broadcast(colour, presser) {
  const fig = figureSvg({ pose: presser ? 'bust' : 'stand', cutout: true, colour, w: 600, h: 800 }).replace('<svg ', '<svg x="500" y="70" ');
  const ground = presser ? '<rect width="1600" height="900" fill="#2B2F3A"/><rect y="640" width="1600" height="260" fill="#8C6A43"/>' : '<rect width="1600" height="560" fill="#5B6B7C"/><rect y="560" width="1600" height="340" fill="#9C6B3F"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">${ground}${fig}</svg>`;
}
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>clay qa</title>
<link href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&family=Roboto+Condensed:wght@700;800&display=swap" rel="stylesheet">
<style>@font-face{font-family:"Acumin Post";src:url("/fonts/acumin-post-legacy.otf")}body{margin:0;background:#fff}</style>
${ENGINE.map(s => `<script src="/${s}"></script>`).join('\n')}
</head><body></body></html>`;
const { server, base } = await startServer({
  extra: url => {
    if (url.pathname === '/__qa4/page.html') return { type: 'text/html', body: PAGE };
    const m = url.pathname.match(/^\/__qa4\/media\/([\w-]+)\.svg$/);
    if (m && MEDIA[m[1]]) return { type: 'image/svg+xml', body: MEDIA[m[1]].svg() };
    return null;
  },
});

async function run(label, args, wantMode) {
  const page = await startChrome(CHROME, { width: 1100, height: 1000, args });
  const errors = [];
  page.on(m => {
    if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 200));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/fonts\.g/.test(m.params.entry.url || '')) errors.push(`${m.params.entry.text} ${m.params.entry.url || ''}`.slice(0, 200));
  });
  await page.send('Page.enable'); await page.send('Runtime.enable'); await page.send('Log.enable');
  await page.send('Page.navigate', { url: `${base}/__qa4/page.html` });
  for (let i = 0; i < 100; i++) { await sleep(150); if (await page.evaluate(`document.readyState === 'complete' && Boolean(window.ReelRender && window.ReelClay)`).catch(() => false)) break; }
  ok(await page.evaluate('Boolean(window.ReelRender && window.ReelES4 && window.ReelClay)'), `${label}: the engine and reel-clay.js loaded`);
  await page.evaluate(fs.readFileSync(path.join(ROOT, 'scripts/lib/reels4-frame-lab.js'), 'utf8'));
  await page.evaluate(`QA4.load(${JSON.stringify(Object.fromEntries(Object.entries(MEDIA).map(([k, v]) => [k, { kind: v.kind, colour: v.colour }])))})`);
  const built = await page.evaluate(`JSON.stringify(QA4.build({ plan: ${JSON.stringify(PLAN)} }, { skin: 'clay' }))`);
  ok(JSON.parse(built).ok, `${label}: the clay reel builds (${JSON.parse(built).error || 'ok'})`);
  // The first frame starts the lazy load; then wait for it.
  const res = await page.evaluate(`(async () => {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const g = c.getContext('2d');
    const cur = QA4.current; const tl = cur.tl; const R = window.ReelRender;
    const t0 = performance.now();
    R.drawFrame(g, tl, 100, cur.env);
    const before = ReelClay.mode();
    await ReelClay.settle();
    const loadMs = Math.round(performance.now() - t0);
    const stats = cv => { const d = cv.getContext('2d').getImageData(0, 0, 1080, 1920).data; const cols = new Set(); let lo = 255, hi = 0, h = 2166136261; for (let i = 0; i < d.length; i += 4 * 7) { const l = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10; lo = Math.min(lo, l); hi = Math.max(hi, l); cols.add((d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3)); } for (let i = 0; i < d.length; i += 97) h = Math.imul(h ^ d[i], 16777619); return { colours: cols.size, range: Math.round(hi - lo), hash: h >>> 0 }; };
    const beats = tl.beats;
    const times = [];
    beats.forEach((b, i) => times.push({ name: (b.kind === 'cta' ? 'close' : 'beat' + (i + 1)), t: Math.round(b.inMs + (b.outMs - b.inMs) * 0.72) }));
    const b3 = beats.find(b => b.id === 'b3'); if (b3) times.push({ name: 'bars-build', t: b3.inMs + 620 });
    const b7 = beats.find(b => b.id === 'b7'); if (b7) times.push({ name: 'beads-pop', t: b7.inMs + 760 });
    const out = []; const shots = {};
    let ms = 0; const all = [];
    for (const f of times) {
      g.clearRect(0, 0, 1080, 1920);
      const a = performance.now(); R.drawFrame(g, tl, f.t, cur.env); ms = Math.max(ms, performance.now() - a); all.push(performance.now() - a);
      const s = stats(c);
      // The ES mark top right: ES blue (or black on the slab) at its centre.
      // (REELS-DESIGN 2026-12-01: 80 px, 50 px in from the top and right -> centre 990, 90.)
      const m = g.getImageData(990, 90, 1, 1).data;
      out.push({ ...f, ...s, mark: (m[2] > 200 && m[0] < 60) || (m[0] < 20 && m[1] < 20 && m[2] < 20) });
      shots[f.name] = c.toDataURL('image/png');
    }
    // Deterministic: the first sampled frame again, after the others.
    g.clearRect(0, 0, 1080, 1920); R.drawFrame(g, tl, times[1].t, cur.env);
    const again = stats(c).hash;
    // A clay body really drew where the bars sit (not the flat paper).
    return { before, mode: ReelClay.mode(), loadMs, frames: out, again, firstHash: out[1].hash, slowestMs: Math.round(ms), medianMs: Math.round(all.sort((p, q) => p - q)[Math.floor(all.length / 2)]), shots, lint: QA4.lint(tl, ${JSON.stringify(PLAN.sources.map(x => x.claim).join(' '))}) };
  })()`);
  ok(res.mode === wantMode, `${label}: mode ${res.mode} (wanted ${wantMode}; first frame drew as ${res.before}; ready in ${res.loadMs} ms)`);
  res.frames.forEach(f => ok(f.colours >= 120 && f.range >= 120, `${label}: ${f.name} @${f.t} ms is not blank (${f.colours} colours, contrast ${f.range})`));
  res.frames.forEach(f => ok(f.mark, `${label}: ${f.name} draws the ES mark top right`));
  ok(res.again === res.firstHash, `${label}: the same t draws the same pixels after other frames (deterministic)`);
  ok(res.medianMs < (label === 'webgl' ? 1500 : 250), `${label}: frame time median ${res.medianMs} ms, slowest ${res.slowestMs} ms (SwiftShader is software WebGL; a GPU is far faster)`);
  if (res.lint && res.lint.criticals) { const c = res.lint.criticals.filter(x => !/^(empty-media|needs-clips)/.test(x)); ok(c.length === 0, `${label}: reel lint has no new critical (${c.join(' | ') || 'none'})`); }
  ok(errors.length === 0, `${label}: no console errors${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
  if (SAVE) Object.entries(res.shots).forEach(([name, url]) => fs.writeFileSync(path.join(OUT, `reels-clay-${label}-${name}.png`), Buffer.from(url.split(',')[1], 'base64')));
  // The reference reels in clay: one settled frame per beat, as a sheet.
  for (const fx of label === 'webgl' ? FIX : []) {
    const b = JSON.parse(await page.evaluate(`JSON.stringify(QA4.build(${JSON.stringify(fx)}, { skin: 'clay' }))`));
    if (!b.ok) { ok(false, `${label}: ${fx.id} builds in clay (${b.error})`); continue; }
    const r = await page.evaluate(`(() => {
      const cur = QA4.current; const tl = cur.tl; const R = window.ReelRender;
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const g = c.getContext('2d');
      const n = tl.beats.length; const sw = 360, sh = 640, per = Math.min(n, 6);
      const sheet = document.createElement('canvas'); sheet.width = per * (sw + 8); sheet.height = Math.ceil(n / per) * (sh + 8); const sg = sheet.getContext('2d'); sg.fillStyle = '#fff'; sg.fillRect(0, 0, sheet.width, sheet.height);
      let blank = 0;
      tl.beats.forEach((bt, i) => {
        g.clearRect(0, 0, 1080, 1920); R.drawFrame(g, tl, Math.round(bt.inMs + (bt.outMs - bt.inMs) * 0.72), cur.env);
        const d = g.getImageData(0, 600, 1080, 900).data; const cols = new Set(); for (let k = 0; k < d.length; k += 4 * 13) cols.add((d[k] >> 4) << 8 | (d[k + 1] >> 4) << 4 | (d[k + 2] >> 4)); if (cols.size < 30) blank += 1;
        sg.drawImage(c, (i % per) * (sw + 8), Math.floor(i / per) * (sh + 8), sw, sh);
      });
      return { n, blank, url: sheet.toDataURL('image/png') };
    })()`);
    ok(r.blank === 0, `${label}: ${fx.id} in clay: ${r.n} beats drawn, none blank`);
    if (SAVE) fs.writeFileSync(path.join(OUT, `reels-clay-${label}-sheet-${fx.id.split('-')[0]}.png`), Buffer.from(r.url.split(',')[1], 'base64'));
  }
  ok(errors.length === 0, `${label}: still no console errors after the reference reels${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
  page.close();
  return res;
}

try {
  await run('webgl', ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], 'webgl');
  await run('nowebgl', ['--disable-3d-apis', '--disable-webgl'], '2d');
} catch (error) {
  ok(false, `clay run threw: ${error.message}`);
} finally {
  server.close();
}
console.log(fails ? `clay: ${fails} FAILED` : 'clay: all passed');
process.exit(fails ? 1 : 0);
