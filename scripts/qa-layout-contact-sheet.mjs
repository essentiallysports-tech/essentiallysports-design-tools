// Layout AI contact sheet: the two new layouts for every case in
// scripts/fixtures/layout-eval/cases.json, through the real pipeline:
//   _layout-ai.js design() (prompt built, the reply parsed, compiled, validated,
//   checkScene, one repair turn) -> the page's improve() (frameup-compose render,
//   the critic call, one improvement round) -> a JPEG per layout and a sheet.
// No Gateway key here, so the AI replies are STUBBED: the designer stub answers
// each structure with FrameUp's own code-built spec for it (fallbackSpec), and
// the critic stub answers with no vision verdicts, so the score is compose's
// free heuristic (x2). Photos are STAND-INS: the editor's own sample photos
// (assets/infographics/sample-golf.webp, sample-tennis.webp), not the brief's
// subjects. Three of our real templates lead the sheet for comparison.
// Run: node scripts/qa-layout-contact-sheet.mjs [outDir]   (skips without Chrome)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findChrome, startServer, startChrome, figureSvg, ROOT } from './_qa-chrome.mjs';

const require = createRequire(import.meta.url);
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '.claude', 'shots', 'layout-ai'));
fs.mkdirSync(OUT, { recursive: true });
const CHROME = findChrome();
if (!CHROME) { console.log('layout contact sheet: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('layout contact sheet: skipped (needs Node with WebSocket)'); process.exit(0); }

const LAYOUT_AI = require('../netlify/functions/_layout-ai.js');
const LAYOUT = require('../frameup-layout-ai-core.js');
const CORE = require('../frameup-brief-core.js');
const { cases } = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/layout-eval/cases.json'), 'utf8'));
const COLOURS = ['#1D428A', '#C8102E', '#00338D', '#E31837', '#004C54', '#FDBB30', '#4F2683'];

// The stubbed designer: whatever structure the prompt asks for, the code's spec for it.
function stubAi(data) {
  return async ({ messages }) => {
    const ask = [].concat(messages?.[0]?.content || '').map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n');
    const structure = (ask.match(/## Your structure: ([a-z-]+)/) || [])[1];
    const spec = LAYOUT.fallbackSpec(structure, data);
    return { text: JSON.stringify(spec), cost: 0, model: 'stub' };
  };
}

const STAND_INS = ['/assets/infographics/sample-tennis.webp', '/assets/infographics/sample-golf.webp'];
const WAGLER = {
  id: 'wagler-lendeborg', brief: 'Slide 2: (pic left: Keaton Wagler on 2026 draft night) (pic right: Yaxel Lendeborg on 2026 draft night)\nHeadline: June 2026\nLeft:\n• Pick No. 5, Clippers\n• Age 19\n• Cost them Ivica Zubac\nRight:\n• Pick No. 11, Warriors\n• Age 23\n• Oldest first-rounder in the draft',
  ask: { headline: 'June 2026' }, versus: { a: { name: 'Keaton Wagler', facts: ['Pick No. 5, Clippers', 'Age 19', 'Cost them Ivica Zubac'] }, b: { name: 'Yaxel Lendeborg', facts: ['Pick No. 11, Warriors', 'Age 23', 'Oldest first-rounder in the draft'] } },
  photos: ['Keaton Wagler on 2026 draft night', 'Yaxel Lendeborg on 2026 draft night'], people: ['Keaton Wagler', 'Yaxel Lendeborg'], subject: 'Keaton Wagler', expect: { shape: 'versus' },
};
const ROOKIE = {
  id: 'wrong-rookie', brief: 'Headline: Did the Clippers draft the wrong rookie?\nLeft:\n• Keaton Wagler went No. 5\n• 19 years old\nRight:\n• Yaxel Lendeborg went No. 11\n• Ready to play now',
  ask: { headline: 'Did the Clippers draft the wrong rookie?' }, versus: { a: { name: 'Keaton Wagler', facts: ['Keaton Wagler went No. 5', '19 years old'] }, b: { name: 'Yaxel Lendeborg', facts: ['Yaxel Lendeborg went No. 11', 'Ready to play now'] } },
  photos: ['Keaton Wagler', 'Yaxel Lendeborg'], people: ['Keaton Wagler', 'Yaxel Lendeborg'], subject: 'Keaton Wagler', expect: { shape: 'versus' },
};
const runs = [];
for (const c of [WAGLER, ROOKIE, ...cases]) {
  const photos = (c.photos || []).map((title, i) => ({ url: STAND_INS[i % 2], title, verified: true, person: c.people?.[i] || c.subject || '' }));
  const rows = c.rowPhotos && c.research?.items ? c.research.items.map((it, i) => ({ rank: String(it.rank), name: it.name, team: it.team, value: it.value, photo: STAND_INS[i % 2] })) : null;
  const data = LAYOUT.dataFrom({ brief: c.brief, ask: c.ask ? { ...CORE.readAsk(''), ...c.ask } : CORE.readAsk(c.brief), research: c.research || null, rows, subject: c.subject || '', photos, versus: c.versus || null });
  const t0 = Date.now();
  const designed = await LAYOUT_AI.design({ brief: c.brief, research: c.research || null, rows, photos, subject: c.subject || '', deps: { aiCall: stubAi(data) }, ...(c.versus ? { ask: c.ask, versus: c.versus } : {}) });
  runs.push({ c, designed, serverMs: Date.now() - t0 });
}

const svgs = new Map();
const { server, base } = await startServer({
  extra: url => {
    const m = url.pathname.match(/^\/__qa\/photo\/(.+)\.svg$/);
    if (m) {
      if (!svgs.has(m[1])) { const k = svgs.size; svgs.set(m[1], figureSvg({ pose: /row/.test(m[1]) ? 'bust' : ['stand', 'swing', 'bust'][k % 3], cutout: false, colour: COLOURS[k % COLOURS.length] })); }
      return { type: 'image/svg+xml', body: svgs.get(m[1]) };
    }
    if (url.pathname === '/__qa/sheet.html') return { type: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>sheet</title><body><script src="/frameup-rules.js"></script><script src="/frameup-compose.js"></script><script src="/frameup-layout-ai-core.js"></script><script src="/frameup-layout-ai.js?v=qa"></script></body>' };
    return null;
  },
});
const chrome = await startChrome(CHROME, { width: 1400, height: 1000 });
const errors = [];
chrome.on(m => { if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]); });
await chrome.send('Runtime.enable');
await chrome.send('Page.enable');
await chrome.send('Page.navigate', { url: `${base}/__qa/sheet.html` });
for (let i = 0; i < 100; i += 1) { if (await chrome.evaluate('Boolean(window.FrameUpLayoutAI && window.FrameUpLayoutCore && window.FrameUpCompose)')) break; await new Promise(r => setTimeout(r, 100)); }

const summary = [];
const tiles = [];
// Three of our real templates first, for comparison.
for (const [file, label] of [['instagram-cover', 'Our template · Cover Image'], ['instagram-double-entity-quote', 'Our template · Two-Person Quote'], ['instagram-listicle-type-2', 'Our template · Ranked List']]) {
  const png = await chrome.evaluate(`(async () => { const img = new Image(); img.src = '/assets/template-thumbs/${file}.webp'; await img.decode(); const c = document.createElement('canvas'); c.width = 540; c.height = 675; c.getContext('2d').drawImage(img, 0, 0, 540, 675); return c.toDataURL('image/jpeg', 0.85); })()`);
  tiles.push({ caseId: 'reference', label, sub: 'reference: a real FrameUp template', image: png });
}
for (const { c, designed, serverMs } of runs) {
  const input = { layouts: designed.layouts.map(l => ({ id: l.id, scene: l.scene, name: l.name, structure: l.structure, source: l.source })), brief: c.brief, data: designed.dataModel };
  const out = await chrome.evaluate(`(async () => {
    const input = ${JSON.stringify(input)};
    const t0 = performance.now();
    const r = await window.FrameUpLayoutAI.improve(input.layouts, { brief: input.brief, data: input.data, critique: async () => ({ verdicts: [], source: 'stub' }) });
    const shots = [];
    for (const l of r.layouts) {
      const s = await window.FrameUpLayoutAI.snapshot(l.scene, 540);
      const v = window.FrameUpLayoutCore.validate(JSON.parse(JSON.stringify(l.scene)), input.data);
      shots.push({ id: l.id, name: l.name, structure: l.structure, source: l.source, score: l.score, applied: l.applied.length, image: s.dataUrl, overflow: (s.report.items || []).filter(i => i.overflow).length, missing: (s.report.missing || []).length, errors: v.errors.map(e => e.msg) });
    }
    return { ms: Math.round(performance.now() - t0), shots };
  })()`);
  out.shots.forEach((s, i) => {
    const file = path.join(OUT, `${c.id}-${i + 1}-${s.structure}.jpg`);
    fs.writeFileSync(file, Buffer.from(s.image.split(',')[1], 'base64'));
    tiles.push({ caseId: c.id, label: `${c.id} · ${s.name}`, sub: `${s.source} · score ${s.score} · ${s.errors.length ? `${s.errors.length} rule errors` : 'passes the ES checks'}${s.overflow ? ` · ${s.overflow} cut off` : ''}`, image: s.image });
  });
  summary.push({ id: c.id, shape: designed.data.shape, expected: c.expect.shape, structures: designed.structures, layouts: out.shots.map(s => ({ structure: s.structure, source: s.source, score: s.score, overflow: s.overflow, missing: s.missing, errors: s.errors, applied: s.applied })), serverMs, pageMs: out.ms, notes: designed.notes });
}

// The sheet: 4 layouts a row (2 cases), labels under each.
const sheet = await chrome.evaluate(`(async () => {
  const tiles = ${JSON.stringify(tiles)};
  const tw = 270, th = 338, pad = 24, labelH = 54, cols = 4;
  const rows = Math.ceil(tiles.length / cols);
  const pages = [];
  const perPage = cols * 4;
  for (let p = 0; p * perPage < tiles.length; p += 1) {
    const list = tiles.slice(p * perPage, (p + 1) * perPage);
    const r = Math.ceil(list.length / cols);
    const c = document.createElement('canvas');
    c.width = pad + cols * (tw + pad);
    c.height = 70 + r * (th + labelH + pad);
    const g = c.getContext('2d');
    g.fillStyle = '#F4F5F7'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111'; g.font = '600 22px Roboto, Arial'; g.fillText('FrameUp AI layouts in the ES look · sheet ' + (p + 1) + ' (stubbed AI replies; STAND-IN sample photos, not the subjects)', pad, 42);
    for (const [i, t] of list.entries()) {
      const x = pad + (i % cols) * (tw + pad);
      const y = 70 + Math.floor(i / cols) * (th + labelH + pad);
      const img = new Image();
      await new Promise(res => { img.onload = res; img.onerror = res; img.src = t.image; });
      g.drawImage(img, x, y, tw, th);
      g.strokeStyle = '#D0D4DA'; g.strokeRect(x - 0.5, y - 0.5, tw + 1, th + 1);
      g.fillStyle = '#111'; g.font = '600 13px Roboto, Arial'; g.fillText(t.label.slice(0, 40), x, y + th + 20);
      g.fillStyle = '#5B6573'; g.font = '400 12px Roboto, Arial'; g.fillText(t.sub.slice(0, 46), x, y + th + 38);
    }
    pages.push(c.toDataURL('image/png'));
  }
  return pages;
})()`);
const sheets = sheet.map((png, i) => {
  const file = path.join(OUT, `contact-sheet-${i + 1}.png`);
  fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
  return file;
});
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ stubbed: true, about: 'AI replies stubbed (code-built specs); critic stubbed (heuristic score x2).', cases: summary, pageErrors: errors }, null, 2));
chrome.close();
server.close();

const bad = summary.flatMap(s => s.layouts.filter(l => l.errors.length || l.overflow || l.missing).map(l => `${s.id}/${l.structure}: ${[...l.errors, l.overflow ? `${l.overflow} cut off` : '', l.missing ? `${l.missing} missing image` : ''].filter(Boolean).join('; ')}`));
console.log(`layout contact sheet: ${summary.length} briefs, ${tiles.length} layouts -> ${sheets.join(', ')}`);
summary.forEach(s => console.log(`  ${s.id.padEnd(22)} ${s.shape.padEnd(12)} ${s.layouts.map(l => `${l.structure}(${l.score})`).join(' + ')}  server ${s.serverMs} ms, page ${s.pageMs} ms`));
if (bad.length) console.log(`  issues:\n   - ${bad.join('\n   - ')}`);
if (errors.length) console.log(`  page errors: ${errors.join(' | ')}`);
process.exit(bad.length || errors.length ? 1 : 0);
