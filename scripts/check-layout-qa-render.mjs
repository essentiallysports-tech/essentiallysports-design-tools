// Layout QA in the real page (headless Chrome, real fonts and text metrics):
// FrameUpLayoutAI.improve() runs the QA pass (frameup-layout-ai-core polish,
// measured with frameup-compose fitText) before a layout is drawn or scored.
//   - a story timeline with uneven gaps, a dot AND a number per item, a rule
//     past the last item and caps sentences comes out with every brief line
//     (the quote last, as typed), one marker per item on its real first line,
//     equal gaps, the rule dot to dot and the list reaching the foot;
//   - a layout the pass cannot fix (a lone headline high on an empty page) is
//     dropped, never shown.
// Nothing real is called: /api is stubbed, the critic is a stub.
// Run: node scripts/check-layout-qa-render.mjs   (skips without Chrome)
import { createRequire } from 'node:module';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const require = createRequire(import.meta.url);
const CHROME = findChrome();
if (!CHROME) { console.log('layout qa render: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('layout qa render: skipped (needs Node with WebSocket)'); process.exit(0); }
const L = require('../frameup-layout-ai-core.js');
const CORE = require('../frameup-brief-core.js');
const PLAN = require('../netlify/functions/_brief-plan.js');

const HART = [
  'SLIDE 2 – WHAT HAPPENED?',
  'During the latest episode of The Roommates Show, Josh Hart and Jalen Brunson were asked who would struggle more if they swapped lives for a week.',
  'Brunson argued that Hart had more responsibilities on and off the court.',
  'But Hart had a different take:',
  '"But you have to deal with a Black wife. That\'s the hardest thing."',
].join('\n');
const LINES = HART.split('\n').slice(1);
// The model's plan dropped the quote; the plan check restores it.
const plan = PLAN.normalisePlan({ structure: 'story', posts: 1, post: 1, subject: 'Josh Hart', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'WHAT HAPPENED?' }, ...LINES.slice(0, 3).map((t, i) => ({ id: `c${i + 2}`, slide: 1, role: 'bullet', text: t }))], instructions: [{ text: 'SLIDE 2 - WHAT HAPPENED?', kind: 'label' }], photos: [], sides: [], research: [], slides: [{ n: 1, fit: 'good', designs: [] }], notes: [] }, HART);
const input = PLAN.layoutInput(plan, 1);
const data = L.dataFrom({ brief: PLAN.slideText(plan, 1), ask: { ...CORE.readAsk(''), ...input.ask }, subject: 'Josh Hart', photos: [], lines: PLAN.slideOwnLines(plan, 1) });
const palette = { colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
const timeline = L.compile({ structure: 'vertical-timeline', tone: 'dark', layers: [
  { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
  { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 230, w: 980, h: 150, font: 'pill', size: 100, minSize: 60, maxLines: 2, color: '$boxInk', box: { color: '$box' }, valign: 'top' },
  { type: 'shape', shape: 'rect', x: 103, y: 420, w: 6, h: 860, color: '$accent' },
  { type: 'repeat', over: 'bullets', x: 0, y: 440, dy: 190, layers: [
    { type: 'shape', shape: 'circle', x: 84, y: 60, w: 44, h: 44, color: '$accent' },
    { type: 'text', role: 'number', bind: 'item.n', x: 140, y: 0, w: 60, h: 60, font: 'display', size: 50, maxLines: 1, color: '$accent' },
    { type: 'text', role: 'body', bind: 'item.text', x: 210, y: 0, w: 820, h: 180, font: 'display', size: 40, minSize: 34, maxLines: 4, color: '$ink', valign: 'top', case: 'upper' },
  ] },
] }, data, { palette }).scene;
const lonely = L.compile({ structure: 'editorial-cover', tone: 'dark', layers: [
  { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
  { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 230, w: 980, h: 140, font: 'pill', size: 120, minSize: 60, maxLines: 1, color: '$boxInk', box: { color: '$box' }, valign: 'top' },
] }, L.dataFrom({ brief: 'SHORT', ask: { headline: 'SHORT' } }), { palette }).scene;

const { server, base } = await startServer({ api: async () => null });
const chrome = await startChrome(CHROME);
const { send, evaluate: ev } = chrome;
const errors = [];
chrome.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
  if (m.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = m.params;
  const u = new URL(request.url);
  if (/fonts\.(googleapis|gstatic)\.com/.test(u.host)) { send('Fetch.continueRequest', { requestId }); return; }
  send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(u.pathname.startsWith('/rest/') ? '[]' : 'null').toString('base64') });
});
const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); };
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await send('Page.navigate', { url: `${base}/__blank` });
  await sleep(200);
  await ev(FAKE_SESSION);
  await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html?layouts=on#instagram` });
  for (let t = 0; t < 40000; t += 200) { if (await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && window.FrameUpLayoutAI)').catch(() => false)) break; await sleep(200); }
  await sleep(600);
  const res = await ev(`(async () => {
    const AI = window.FrameUpLayoutAI; await AI.libs(); await document.fonts.ready;
    const data = ${JSON.stringify(data)};
    const out = await AI.improve([{ id: 'timeline', name: 'Story timeline', scene: ${JSON.stringify(timeline)} }, { id: 'lonely', name: 'Lonely headline', scene: ${JSON.stringify(lonely)} }], { brief: ${JSON.stringify(HART)}, data, critique: async () => ({ verdicts: [], source: 'stub' }) });
    const P = window.FrameUpCompose._pill; const g = document.createElement('canvas').getContext('2d');
    const m = layer => { const fit = P.fitText(g, { ...layer, text: String(layer.text || '') }); const n = fit.lines.length; return { size: fit.size, lines: n, height: fit.vm.height(n, fit.lines), firstMid: fit.vm.firstOf(fit.lines) - fit.vm.cap / 2, overflow: Boolean(fit.overflow) }; };
    return out.layouts.map(l => ({ id: l.id, layers: l.scene.layers.map(x => ({ ...x, fit: x.text ? m(x) : null })) }));
  })()`);
  ok(res.length === 1 && res[0].id === 'timeline', `the timeline is kept and the lonely headline dropped (got ${res.map(r => r.id)})`);
  const layers = res.find(r => r.id === 'timeline')?.layers || [];
  const texts = layers.filter(l => /^bullets\.\d+\.text$/.test(l.slot || ''));
  ok(texts.length === 4, `four items (got ${texts.length})`);
  ok(texts.map(t => t.text).join('|') === LINES.join('|'), `every brief line, in order, as typed (the quote last): ${texts.map(t => t.text.slice(0, 30)).join(' / ')}`);
  ok(texts.every(t => !t.fit.overflow), 'no item is cut off');
  ok(!layers.some(l => l.ordinal), 'the numbers are gone (one marker per item)');
  const dots = layers.filter(l => l.shape === 'circle');
  ok(dots.length === 4, `four dots (got ${dots.length})`);
  dots.forEach((d, i) => { const mid = texts[i] && texts[i].y + texts[i].fit.firstMid; ok(texts[i] && Math.abs(d.y + d.h / 2 - mid) <= 4, `dot ${i + 1} at ${Math.round(d.y + d.h / 2)}, its first line at ${Math.round(mid)}`); });
  const rule = layers.find(l => l.shape === 'rect' && l.w === 6);
  ok(rule && dots.length === 4 && Math.abs(rule.y - (dots[0].y + dots[0].h / 2)) <= 2 && Math.abs(rule.y + rule.h - (dots[3].y + dots[3].h / 2)) <= 2, 'the rule runs from the first dot to the last');
  const tops = texts.map(t => t.valign === 'bottom' ? t.y + t.h - t.fit.height : t.y);
  const gaps = texts.slice(1).map((t, i) => tops[i + 1] - (tops[i] + texts[i].fit.height));
  ok(gaps.length === 3 && Math.max(...gaps) - Math.min(...gaps) <= 8, `equal gaps (got ${gaps.map(Math.round)})`);
  const foot = texts.length ? tops[3] + texts[3].fit.height : 0;
  ok(foot >= 1080, `the list reaches the foot (ends at ${Math.round(foot)})`);
  ok(texts.every(t => t.size >= L.MIN_BODY), `readable sizes (${texts.map(t => t.size)})`);
  ok(errors.length === 0, `page errors: ${errors.join(' | ')}`);
} finally {
  chrome.close();
  server.close();
}
if (fails.length) { console.error(`layout qa render: ${fails.length} of ${checks} checks failed\n  ${fails.join('\n  ')}`); process.exit(1); }
console.log(`layout qa render: ${checks}/${checks} checks passed`);
