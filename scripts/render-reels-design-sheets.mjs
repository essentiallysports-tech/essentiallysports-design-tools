#!/usr/bin/env node
// Contact sheets for the REELS-DESIGN lane (2026-12-01): the 6 reference reels
// (scripts/fixtures/reels4) and an NFL clip reel, drawn by the real engine
// (the scripts reel-maker.html loads, frameup-rules.js .. reel-lint.js, which
// include reel-clay.js) in headless Chrome, at key frames (every beat settled,
// the first entries, transitions, the close), with team colours and the FrameUp
// logo library's logos as the page passes them. Clips are rasterised
// broadcast frames at 1920 x 1080 and 1280 x 720 (with a score bug and a lower
// third), so the sheets show the caption band clear of them; every drawImage
// of a clip is measured (destination / source pixels) and reported.
//   out: project-docs/generate-checks/reels-design/<reel>-<variant>.png (+ key
//   frames at full size, sheet-report.json)
// Run: node scripts/render-reels-design-sheets.mjs   (skips without Chrome)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, findChrome, startServer, startChrome, sleep, figureSvg } from './_qa-chrome.mjs';

const require = createRequire(import.meta.url);
const CHROME = findChrome();
if (!CHROME || typeof WebSocket !== 'function') { console.log('reels design sheets: skipped (no Chrome)'); process.exit(0); }
const OUT = path.join(ROOT, 'project-docs/generate-checks/reels-design');
fs.mkdirSync(OUT, { recursive: true });
const LOGOS = require('../logo-library.js');
const KIT = require('../brand-kit.js');
const E4 = require('../reel-es4.js');

const pageHtml = fs.readFileSync(path.join(ROOT, 'reel-maker.html'), 'utf8');
const srcs = [...pageHtml.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
const from = srcs.findIndex(s => /^frameup-rules\.js/.test(s));
const to = srcs.findIndex(s => /^reel-lint\.js/.test(s));
const ENGINE = srcs.slice(from, to + 1);

// A broadcast frame: field, a player, a score bug and a lower third at the foot.
function broadcast(w, h, colour = '#E31837') {
  const k = w / 1920;
  const fig = figureSvg({ pose: 'stand', cutout: true, colour, w: Math.round(620 * k), h: Math.round(830 * k) }).replace('<svg ', `<svg x="${Math.round(650 * k)}" y="${Math.round(120 * k)}" `);
  const lines = Array.from({ length: 9 }, (_, i) => `<rect x="${Math.round((120 + i * 210) * k)}" y="${Math.round(560 * k)}" width="${Math.max(2, Math.round(6 * k))}" height="${Math.round(520 * k)}" fill="#ffffff" opacity="0.6"/>`).join('');
  const bug = `<rect x="${Math.round(60 * k)}" y="${Math.round(950 * k)}" width="${Math.round(860 * k)}" height="${Math.round(80 * k)}" fill="#111"/><rect x="${Math.round(60 * k)}" y="${Math.round(950 * k)}" width="${Math.round(200 * k)}" height="${Math.round(80 * k)}" fill="#E31837"/><text x="${Math.round(80 * k)}" y="${Math.round(1004 * k)}" font-family="Arial" font-weight="700" font-size="${Math.round(44 * k)}" fill="#fff">KC 27</text><rect x="${Math.round(260 * k)}" y="${Math.round(950 * k)}" width="${Math.round(200 * k)}" height="${Math.round(80 * k)}" fill="#00338D"/><text x="${Math.round(280 * k)}" y="${Math.round(1004 * k)}" font-family="Arial" font-weight="700" font-size="${Math.round(44 * k)}" fill="#fff">BUF 24</text><text x="${Math.round(500 * k)}" y="${Math.round(1004 * k)}" font-family="Arial" font-size="${Math.round(40 * k)}" fill="#fff">4TH  1:32  3RD &amp; 11</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${Math.round(560 * k)}" fill="#5B6B7C"/><rect y="${Math.round(560 * k)}" width="${w}" height="${h - Math.round(560 * k)}" fill="#3F7A3A"/>${lines}${fig}${bug}</svg>`;
}
const MEDIA = {
  'clip-1080': () => broadcast(1920, 1080),
  'clip-720': () => broadcast(1280, 720),
  photo: () => figureSvg({ pose: 'bust', cutout: false, colour: '#E31837', w: 1200, h: 1500 }),
  card: () => figureSvg({ pose: 'bust', cutout: false, colour: '#1D428A', w: 750, h: 1050 }),
  cutout: () => figureSvg({ pose: 'stand', cutout: true, colour: '#AA0000', w: 900, h: 1200 }),
};

// Team colours the way the page resolves them (reel-maker.js teamStyle).
function teamStyle(name, sport) {
  if (!name) return null;
  const n = String(name).toLowerCase();
  const kit = KIT.filter(k => k.team && k.primary).find(k => k.team.toLowerCase() === n);
  const entry = LOGOS.findTeam(name, sport);
  const colors = kit ? [kit.primary.background, ...((entry && entry.colors) || [])] : ((entry && entry.colors) || []);
  return { name, colors: colors.slice(0, 3), ...(kit ? { ink: kit.primary.foreground } : {}) };
}

const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/reels4/reference-plans.json'), 'utf8')).plans;
const NFL = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/reels-design/nfl-clip-reel.json'), 'utf8'));
// What each sheet draws: [reel, variant].
const RUNS = [
  ...FIX.map(e => [e, { name: 'clean' }]),
  [NFL, { name: 'clean' }],
  [NFL, { name: 'clean-720', clip: '720' }],
  [NFL, { name: 'captions-off', captions: false }],
  [NFL, { name: 'directed', edits: true }],
  [NFL, { name: 'clay', skin: 'clay' }],
  ...FIX.filter(e => /kittle|ravens/.test(e.id)).map(e => [e, { name: 'clay', skin: 'clay' }]),
];

function inputs(entry, v) {
  const plan = JSON.parse(JSON.stringify(entry.plan));
  if (v.skin) plan.skin = v.skin;
  if (v.captions === false) plan.captions = false;
  const assets = {}; const photos = {}; const images = {};
  const clipKey = v.clip === '720' ? 'clip-720' : 'clip-1080';
  plan.chapters.forEach((ch, ci) => ch.beats.forEach((b, bi) => {
    if (v.edits) { b.camera = E4.CAMERAS[(ci + bi) % E4.CAMERAS.length]; b.transition = bi === 0 ? ['whip', 'zoomPunch', 'clayPop', 'match', 'cut'][ci % 5] : ['match', 'whip', 'zoomPunch', 'clayPop'][bi % 4]; }
    const m = b.media;
    if (!m || m.kind === 'none') return;
    const isClip = m.kind === 'clip' || m.kind === 'presser';
    if (m.kind === 'cards') {
      if (entry.id !== 'nfl-clip-reel') (m.cards || []).forEach((c, i) => { const id = `card:${b.id}:${i}`; assets[id] = { kind: 'photo', rights: {} }; images[id] = 'card'; c.asset = id; });
      return;
    }
    const key = isClip ? clipKey : m.kind === 'cutout' ? 'cutout' : 'photo';
    const id = `${key}:${b.id}`;
    const [w, h] = isClip ? (v.clip === '720' ? [1280, 720] : [1920, 1080]) : [1200, 1500];
    assets[id] = { kind: isClip ? 'clip' : 'photo', durationMs: 8000, clipIn: 0.4, width: w, height: h, rights: {} };
    images[id] = key;
    m.asset = id; photos[b.id] = [id];
  }));
  const teamLogos = {};
  const names = new Set();
  plan.chapters.forEach(ch => ch.beats.forEach(b => { const md = b.module || {}; (md.rows || []).forEach(r => names.add(r.team || r.label)); if (md.type === 'compare') { names.add(md.from.label); names.add(md.to.label); } ((b.media && b.media.cards) || []).forEach(c => names.add(c.name)); }));
  ((plan.close && plan.close.options) || []).forEach(o => names.add(o.text));
  [...names].filter(Boolean).forEach(name => {
    const e = LOGOS.findTeam(name, plan.sport);
    if (!e) return;
    const id = `logo:lib:${e.id}`;
    assets[id] = { kind: 'logo', src: LOGOS.srcFor(e), rights: {} };
    images[id] = `/${LOGOS.srcFor(e)}`;
    teamLogos[E4.logoKey(name)] = id;
  });
  const team = teamStyle(typeof plan.team === 'string' ? plan.team : plan.team && plan.team.name, plan.sport);
  return { plan, opts: { style: 'es', esStyle: plan.esStyle, skin: plan.skin, assets, photos, sources: plan.sources, sport: plan.sport, team, teamLogos }, images };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>reels design sheets</title>
<link href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&family=Roboto+Condensed:wght@700;800&display=swap" rel="stylesheet">
<style>@font-face{font-family:"Acumin Post";src:url("/fonts/acumin-post-legacy.otf")}body{margin:0;background:#fff}</style>
${ENGINE.map(s => `<script src="/${s}"></script>`).join('\n')}
</head><body></body></html>`;
const { server, base } = await startServer({
  extra: url => {
    if (url.pathname === '/__rd/page.html') return { type: 'text/html', body: PAGE };
    const m = url.pathname.match(/^\/__rd\/media\/([\w-]+)\.svg$/);
    if (m && MEDIA[m[1]]) return { type: 'image/svg+xml', body: MEDIA[m[1]]() };
    return null;
  },
});

const IN_PAGE = String.raw`
window.RD = {
  imgs: {},
  async image(src) {
    if (this.imgs[src]) return this.imgs[src];
    const url = src.startsWith('/') ? src : '/__rd/media/' + src + '.svg';
    const img = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = url; });
    let out = img;
    // Rasterise at the image's own size (a real frame of that resolution).
    if (img && /\.svg$/.test(url)) { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); c.qa = src; out = c; }
    if (out) out.qa = src;
    this.imgs[src] = out;
    return out;
  },
  async run(input, opts) {
    const R = window.ReelRender;
    const images = {};
    for (const [id, src] of Object.entries(input.images)) images[id] = await this.image(src);
    const measure = (text, font) => { const c = this.mc || (this.mc = document.createElement('canvas').getContext('2d')); c.font = font; return c.measureText(text).width; };
    const tl = R.buildTimeline(input.plan, { ...input.opts, measure });
    const env = { measure, images, videos: {}, cutouts: {}, stills: {} };
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const g = c.getContext('2d');
    // Measure every clip draw: destination / source pixels.
    let worst = 0;
    const draw0 = g.drawImage.bind(g);
    g.drawImage = function (img, ...a) { if (a.length === 8 && img && /^clip/.test(img.qa || '')) { const tr = g.getTransform(); const s = Math.hypot(tr.a, tr.b); worst = Math.max(worst, (a[6] / a[2]), (a[7] / a[3])); } return draw0(img, ...a); };
    if (input.plan.skin === 'clay' && window.ReelClay) { R.drawFrame(g, tl, 100, env); await window.ReelClay.settle(); }
    const times = [];
    tl.beats.forEach((b, i) => {
      if (i < 3) times.push({ t: Math.round(b.inMs + 300), label: b.id + ' enter' });
      times.push({ t: Math.round(b.inMs + (b.outMs - b.inMs) * 0.72), label: b.id + (b.kind === 'cta' ? ' close' : '') });
    });
    (tl.wipes || []).slice(0, 3).forEach(w => times.push({ t: Math.round(w.at - w.ms * 0.2), label: (w.kind || 'slab') + ' in' }), );
    (tl.accents || []).slice(0, 2).forEach(a => times.push({ t: Math.round(a.at + 120), label: a.kind + ' accent' }));
    times.sort((p, q) => p.t - q.t);
    const sw = 270, sh = 480, per = 8, lab = 26;
    const sheet = document.createElement('canvas'); sheet.width = per * (sw + 10) + 10; sheet.height = Math.ceil(times.length / per) * (sh + lab + 10) + 10;
    const sg = sheet.getContext('2d'); sg.fillStyle = '#ffffff'; sg.fillRect(0, 0, sheet.width, sheet.height);
    const keys = {};
    times.forEach((f, i) => {
      g.clearRect(0, 0, 1080, 1920); R.drawFrame(g, tl, f.t, env);
      const x = 10 + (i % per) * (sw + 10); const y = 10 + Math.floor(i / per) * (sh + lab + 10);
      sg.drawImage(c, x, y, sw, sh); sg.strokeStyle = '#ddd'; sg.strokeRect(x, y, sw, sh);
      sg.fillStyle = '#121212'; sg.font = '500 15px Roboto, Arial'; sg.fillText(f.label + ' · ' + (f.t / 1000).toFixed(2) + ' s', x, y + sh + 18);
      if (opts.keys && opts.keys.some(k => f.label.startsWith(k) && !/enter/.test(f.label))) keys[f.label.replace(/\W+/g, '-')] = c.toDataURL('image/png');
    });
    return { sheet: sheet.toDataURL('image/png'), keys, worst: Math.round(worst * 1000) / 1000, accent: tl.accent, frames: times.length, layouts: tl.tracks.graphics.map(g2 => g2.beat + ':' + g2.data.layout).join(' ') };
  },
};`;

const report = [];
async function session(label, args, runs) {
  const page = await startChrome(CHROME, { width: 1100, height: 1000, args });
  const errors = [];
  page.on(m => { if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]); });
  await page.send('Page.enable'); await page.send('Runtime.enable');
  await page.send('Page.navigate', { url: `${base}/__rd/page.html` });
  for (let i = 0; i < 100; i++) { await sleep(150); if (await page.evaluate(`document.readyState === 'complete' && Boolean(window.ReelRender && window.ReelES4)`).catch(() => false)) break; }
  await page.evaluate('document.fonts.ready.then(() => true)');
  await page.evaluate(IN_PAGE);
  for (const [entry, v] of runs) {
    const input = inputs(entry, v);
    const keys = entry.id === 'nfl-clip-reel' && v.name === 'clean' ? ['n1', 'n2', 'n4', 'n5', 'n6', 'close'] : entry.id === 'nfl-clip-reel' && v.name === 'clay' ? ['n2', 'n5', 'close'] : [];
    const r = await page.evaluate(`RD.run(${JSON.stringify(input)}, ${JSON.stringify({ keys })})`);
    const name = `${entry.id.split('-')[0]}-${v.name}`;
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.sheet.split(',')[1], 'base64'));
    Object.entries(r.keys).forEach(([k, url]) => fs.writeFileSync(path.join(OUT, `${name}-${k}.png`), Buffer.from(url.split(',')[1], 'base64')));
    report.push({ sheet: `${name}.png`, frames: r.frames, maxClipScale: r.worst, accent: r.accent, layouts: r.layouts });
    console.log(`${name}: ${r.frames} frames, clip drawn at most ${r.worst}x its source, accent ${r.accent ? r.accent.fill : 'ES blue'}`);
  }
  if (errors.length) console.log(`${label}: page errors: ${errors.slice(0, 3).join(' | ')}`);
  page.close();
}
try {
  await session('2d', [], RUNS.filter(([, v]) => v.skin !== 'clay'));
  await session('webgl', ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], RUNS.filter(([, v]) => v.skin === 'clay'));
} finally {
  server.close();
}
fs.writeFileSync(path.join(OUT, 'sheet-report.json'), JSON.stringify(report, null, 2));
console.log(`reels design sheets: ${report.length} sheets in ${path.relative(ROOT, OUT)}`);
