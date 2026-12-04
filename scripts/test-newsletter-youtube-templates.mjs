#!/usr/bin/env node
// Newsletter and YouTube template audit fixes (project-docs/template-audit-newsletter-youtube.md):
//   1. core (frameup-brief-core.js): a list headline over 100 chars is cut at
//      a word with "…", never mid-word; the page's own fallback (design
//      service down) can offer the Video FI, which has no words;
//   2. index.html: YouTube Quote Mode keeps 3 typed lines (the workspace's 2
//      dropped the third); Tag FI / Archive Page FI labels too long for the
//      frame end in whole words and "…" (ellipsizeCanvasLabel);
//   3. infographic-templates.js: the Defending Champion name pill ends at 920,
//      in line with the cards (40 px margin);
//   4. headless Chrome (skips without Chrome; set CHROME_PATH): the real
//      editor draws every word of those cases inside the frame.
// No network: nothing real is called.
// Run: node scripts/test-newsletter-youtube-templates.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const Core = require('../frameup-brief-core.js');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

// ── 1. core
{
  const long = 'Patrick Mahomes and the Kansas City Chiefs survive another nail-biter as the Bills fall short in overtime again';
  const articles = [long, 'Caitlin Clark sets the WNBA rookie assist record', 'Rory McIlroy finally completes the career Grand Slam', 'Shohei Ohtani hits his 50th home run of the season', 'Jannik Sinner beats Carlos Alcaraz in the final']
    .map((title, i) => ({ title, url: `https://www.essentiallysports.com/story-${i}/` }));
  const list = Core.rulesFill('newsletter', 'list', 'Top stories', { articles });
  const first = list.items[0].text;
  ok(first.length <= 100 && first.endsWith('…'), 'list: a long headline is cut to 100 chars with "…"');
  ok(long.startsWith(first.slice(0, -1)) && long[first.length - 1] === ' ', 'list: cut at a word, never mid-word');
  eq(list.items[1].text, articles[1].title, 'list: a short headline is untouched');
  ok(!Core.checkFields('newsletter', 'list', list).error, 'list: the cut headlines pass the checker');
  const local = Core.localOptions('newsletter', 'Watch the highlights: Nelly Korda wins in Evian');
  ok(local.some(option => option.template === 'youtube-fi' && Array.isArray(option.lines) && option.lines.length === 0), 'local: the Video FI is offered (no words to fill)');
  ok(local.length <= 3, 'local: still at most 3 options');
  ok(!Core.localOptions('newsletter', 'Nelly Korda wins in Evian').some(option => option.template === 'youtube-fi'), 'local: no Video FI without a video word');
}

// ── 2. index.html
const html = read('index.html');
{
  const onText = html.slice(html.indexOf('function onTextChange()'), html.indexOf('function syncStatsPostFieldsFromLines'));
  ok(/activeWorkspace === 'youtube' && state\.youtubeQuote\)\s*\n?\s*\? \(postTypeConfig\.maxLines/.test(onText), 'onTextChange: YouTube Quote Mode uses the quote template\'s line limit');
  const quoteAt = html.indexOf("label: 'Quote Thumbnail',");
  const quote = html.slice(quoteAt, quoteAt + 400);
  ok(/maxLines: QUOTE_POST_TEMPLATE\.text\.maxLines/.test(quote), 'quote config: the quote template\'s lines');
  ok(/maxLines: 3,/.test(html.slice(html.indexOf('const QUOTE_POST_TEMPLATE'), html.indexOf('const QUOTE_POST_TEMPLATE') + 1200)), 'quote template: 3 lines');

  const start = html.indexOf('function ellipsizeCanvasLabel');
  const src = html.slice(start, html.indexOf('\n}\n', start) + 2);
  const sandbox = {};
  vm.runInNewContext(`${src}; this.fn = ellipsizeCanvasLabel;`, sandbox);
  const ctx = { measureText: text => ({ width: [...text].length * 10 }) };
  eq(sandbox.fn(ctx, 'TENNIS', 100), 'TENNIS', 'label: a short label is untouched');
  eq(sandbox.fn(ctx, 'RORY MCILROY FINALLY COMPLETES THE CAREER GRAND SLAM', 300), 'RORY MCILROY FINALLY…', 'label: whole words and "…"');
  eq(sandbox.fn(ctx, 'GOLF, TENNIS AND MORE', 130), 'GOLF, TENNIS…', 'label: no comma before "…"');
  eq(sandbox.fn(ctx, 'SUPERCALIFRAGILISTIC', 100), 'SUPERCALI…', 'label: one huge word is cut by letters');
  ok(sandbox.fn(ctx, 'A'.repeat(50), 100).length * 10 <= 100, 'label: always fits');

  const tag = html.slice(html.indexOf('function drawNewsletterTagFI'), html.indexOf('const ARCHIVE_PAGE_FI_DEFAULT_TAG'));
  ok(/const label = ellipsizeCanvasLabel\(ctx, typed, maxTextWidth\);/.test(tag) && /fillText\(label,/.test(tag), 'Tag FI: draws the fitted label');
  const archive = html.slice(html.indexOf('function drawNewsletterArchivePageFI'), html.indexOf('function drawNewsletterSectionHeader('));
  ok(/const label = ellipsizeCanvasLabel\(ctx, typed, maxTextWidth\);/.test(archive) && /fillText\(label,/.test(archive), 'Archive Page FI: draws the fitted label');
}

// ── 3. infographic templates
{
  const sandbox = { window: {} };
  vm.runInNewContext(read('infographic-templates.js'), sandbox);
  const templates = sandbox.window.ES_INFOGRAPHIC_TEMPLATES;
  const champ = templates.find(t => t.id === 'defending-champion');
  const name = champ.layers.find(l => l.id === 'name');
  ok(name.x + name.w <= champ.width - 40, 'Defending Champion: the name pill keeps the 40 px right margin');
  // Every text layer of every FI is inside its frame.
  templates.forEach(t => t.layers.filter(l => l.type === 'text' && !l.panelOnly && l.x != null).forEach(l => {
    ok(l.x >= 0 && l.x + l.w <= t.width + 0.5, `${t.id}.${l.id || 'text'}: inside the frame`);
  }));
  // Fonts: ES fonts only.
  const families = new Set(templates.flatMap(t => t.layers.map(l => l.font?.family).filter(Boolean)));
  ok([...families].every(f => /^(Roboto|Roboto Condensed|Acumin.*)$/.test(f)), `ES fonts only (${[...families].join(', ')})`);
}

// ── 4. the real editor
const { findChrome, startServer, startChrome, sleep, FAKE_SESSION } = await import('./_qa-chrome.mjs');
const CHROME = findChrome();
if (!CHROME || typeof WebSocket !== 'function') {
  console.log(`newsletter / youtube templates: ${passed} checks passed (browser part skipped: no Chrome; set CHROME_PATH)`);
  process.exit(0);
}
const { server, base } = await startServer({});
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
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await send('Page.navigate', { url: `${base}/__blank` });
  await sleep(200);
  await ev(FAKE_SESSION);
  await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); return true; })()`);
  const open = async hash => {
    await send('Page.navigate', { url: `${base}/index.html#${hash}` });
    let ready = false;
    for (let t = 0; t < 90000 && !ready; t += 200) { ready = await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && postFontLoaded)').catch(() => false); if (!ready) await sleep(200); }
    ok(ready, `editor loads (#${hash})`);
    await sleep(600);
    await ev(`(() => {
      const rec = window.__rec = { on: false, text: [] };
      const P = CanvasRenderingContext2D.prototype; const orig = P.fillText;
      P.fillText = function (t, x, y) { if (rec.on && String(t).trim()) { const m = this.measureText(String(t)); rec.text.push({ t: String(t), l: x - (m.actualBoundingBoxLeft || 0), r: x + (m.actualBoundingBoxRight || m.width), cw: this.canvas.width }); } return orig.apply(this, arguments); };
      window.__type = async value => { const b = document.getElementById('pill-text'); b.value = value; onTextChange(); flushPendingTextChange(); await new Promise(r => setTimeout(r, 200)); return state.lines.slice(); };
      window.__export = () => { rec.on = true; rec.text = []; let o; try { o = renderExportImage(); } finally { rec.on = false; } return { W: o.W, H: o.H, text: rec.text.filter(t => t.cw === o.W) }; };
      return true; })()`);
  };
  const setAsset = value => ev(`(async () => { const s = document.getElementById('newsletter-asset-select'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 400)); return activeNewsletterAsset; })()`);

  await open('newsletter');
  for (const asset of ['tag-fi', 'archive-page-fi']) {
    eq(await setAsset(asset), asset, `${asset}: selected`);
    await ev(`window.__type('Rory McIlroy finally completes the career Grand Slam at Augusta National, and the whole of golf stops to watch it happen')`);
    const out = await ev('window.__export()');
    const label = out.text.find(t => /RORY/.test(t.t));
    ok(label && label.r <= out.W - 20 && label.l >= 0, `${asset}: a long label stays inside the frame (${label?.t}, right ${Math.round(label?.r)} of ${out.W})`);
    const full = 'RORY MCILROY FINALLY COMPLETES THE CAREER GRAND SLAM AT AUGUSTA NATIONAL, AND THE WHOLE OF GOLF STOPS TO WATCH IT HAPPEN';
    const kept = label ? label.t.replace(/…$/, '') : '';
    ok(label && label.t.endsWith('…') && full.startsWith(kept) && /[ ,]/.test(full[kept.length]) && !kept.endsWith(','), `${asset}: ends in a whole word and "…" (${label?.t})`);
    await ev(`window.__type('Tennis')`);
    const short = await ev('window.__export()');
    ok(short.text.some(t => t.t === 'TENNIS'), `${asset}: a short label is drawn as typed`);
  }
  eq(await setAsset('ig-defending-champion'), 'ig-defending-champion', 'defending champion: selected');
  await ev(`(() => { setInfographicText(getInfographicTemplate(), 'name', 'Christiaan Bezuidenhout'); render(); return true; })()`);
  const champ = await ev('window.__export()');
  const champName = champ.text.find(t => /BEZUIDENHOUT/.test(t.t));
  ok(champName && champName.r <= champ.W - 40, `defending champion: a long name stays inside the 40 px margin (right ${Math.round(champName?.r)})`);

  await open('youtube');
  await ev('(() => { if (!state.youtubeQuote) toggleYoutubeQuoteMode(); return true; })()');
  eq(await ev(`window.__type('I played the\\nbest tennis\\nof my life')`), ['I played the', 'best tennis', 'of my life'], 'YouTube quote: 3 typed lines are kept');
  const yq = await ev('window.__export()');
  ok(['I PLAYED THE', 'BEST TENNIS', 'OF MY LIFE'].every(line => yq.text.some(t => t.t.toUpperCase() === line)), 'YouTube quote: all 3 lines are drawn');
  ok(yq.text.every(t => t.l >= 0 && t.r <= yq.W), 'YouTube quote: inside the frame');
  eq(await ev(`window.__type('one\\ntwo\\nthree\\nfour')`), ['one', 'two', 'three'], 'YouTube quote: still at most 3');
  await ev('(() => { toggleYoutubeQuoteMode(); return true; })()');
  eq((await ev(`window.__type('Sinner vs Alcaraz\\nThe new Big Two\\nAgain')`)).length, 2, 'YouTube (not quote): still 2 pills');
  eq(errors, [], 'no page errors');
} finally {
  chrome.close();
  server.close();
}
console.log(`newsletter / youtube templates: ${passed} checks passed`);
process.exit(0);
