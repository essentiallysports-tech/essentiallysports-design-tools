// Newsletter "Quote of the Day" block in the real editor (index.html), headless
// Chrome over CDP with the real ES fonts. Nothing real is called (Supabase and
// /api are answered locally).
//   - listed under Newsletter asset > Text blocks, 960 x 350, no photo tabs,
//     no Newsletter Brand picker;
//   - the panel: Header, Header colour (one swatch per ES brand colour),
//     Quote, Attribution; typing edits the design, words drawn exactly as typed;
//   - every word drawn (fillText) sits inside the 32px safe margin, below the
//     rule, centred, nothing overlaps; no ink at all outside the safe area;
//   - the pill is the chosen colour with readable text (white / black);
//   - autofit: a long quote wraps to 3 lines smaller, a short one sits on 1
//     line at the largest size; the longest allowed quote is never cut;
//   - export: JPEG 960 x 350 download, the email link plan is JPEG 0.85;
//   - Reset text brings back the example.
// Run: node scripts/check-nl-quote.mjs   (skips without Chrome)
//   NL_QUOTE_SHOTS=<dir>  saves renders as nl-quote-*.png
//   NL_QUOTE_THUMB=1      also writes the template picker thumbnail
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, ROOT } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('nl-quote: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('nl-quote: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.NL_QUOTE_SHOTS ? path.resolve(process.env.NL_QUOTE_SHOTS) : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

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
await send('Page.enable');
await send('Runtime.enable');
await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${base}/__blank` });
await sleep(200);
await ev(FAKE_SESSION);
await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); localStorage.removeItem('frameup.infographic.quote-of-the-day'); return true; })()`);
await send('Page.navigate', { url: `${base}/index.html#newsletter` });
let ready = false;
for (let t = 0; t < 90000 && !ready; t += 200) { ready = await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && typeof getEsBrandSwatchOptions === "function")').catch(() => false); if (!ready) await sleep(200); }
if (!ready) { console.log('nl-quote: editor did not load'); chrome.close(); server.close(); process.exit(1); }
await sleep(700);

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); };

// Open the template, wait for its fonts.
const opened = await ev(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  if (activeWorkspace !== 'newsletter') { window.switchWorkspace?.('newsletter'); await sleep(300); }
  const select = document.getElementById('newsletter-asset-select');
  const option = select.querySelector('option[value="ig-quote-of-the-day"]');
  select.value = 'ig-quote-of-the-day';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(300);
  await Promise.all(['700 40px "Acumin Post"', '700 40px "Acumin Pro Condensed Local"'].map(f => document.fonts.load(f)));
  await sleep(200);
  render(); flushPendingRender?.();
  await sleep(150);
  // The stepped panel shows the fields on step 2 (Text).
  [...document.querySelectorAll('button')].find(x => /^Next: Text/.test(x.textContent.trim()) && x.getClientRects().length)?.click();
  await sleep(400);
  window.__rec = { on: false, text: [] };
  const P = CanvasRenderingContext2D.prototype;
  if (!P.__nlq) {
    P.__nlq = true;
    const orig = P.fillText;
    P.fillText = function (t, x, y, ...rest) {
      const rec = window.__rec;
      if (rec.on && String(t).trim()) { const m = this.measureText(String(t)); const L = m.actualBoundingBoxLeft || 0, R = m.actualBoundingBoxRight || m.width, A = m.actualBoundingBoxAscent || 0, D = m.actualBoundingBoxDescent || 0; rec.text.push({ t: String(t), x: x - L, y: y - A, w: L + R, h: A + D, font: this.font, fill: this.fillStyle, cw: this.canvas.width }); }
      return orig.call(this, t, x, y, ...rest);
    };
  }
  window.__export = () => { const rec = window.__rec; rec.on = true; rec.text = []; let out; try { out = renderExportImage(); } finally { rec.on = false; } return out; };
  window.__set = async (id, value) => { const input = document.getElementById('infographic-quote-of-the-day-' + id); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); await sleep(60); flushPendingRender?.(); };
  window.__swatch = async key => { const b = [...document.querySelectorAll('#infographic-fields .ig-swatch')].find(x => x.getAttribute('aria-label') === key); b?.click(); await sleep(60); flushPendingRender?.(); return Boolean(b); };
  const vis = el => el && el.getClientRects().length && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
  const ws = getWorkspace();
  return {
    asset: activeNewsletterAsset,
    group: option?.parentElement?.label,
    width: ws.width, height: ws.height, exportType: ws.exportType,
    brandCard: vis(document.getElementById('newsletter-brand-card')),
    imageless: IMAGELESS_NEWSLETTER_ASSETS.has('ig-quote-of-the-day'),
    fonts: document.fonts.check('700 40px "Acumin Post"') && document.fonts.check('700 40px "Acumin Pro Condensed Local"'),
    inputs: ['header', 'quote', 'attribution'].map(id => { const el = document.getElementById('infographic-quote-of-the-day-' + id); let hid = el; while (hid && getComputedStyle(hid).display !== 'none') hid = hid.parentElement; return el ? { id, tag: el.tagName, value: el.value, visible: Boolean(vis(el)), hiddenBy: hid ? (hid.id || hid.className) : '' } : null; }),
    inspector: document.body.dataset.studioInspector,
    swatches: [...document.querySelectorAll('#infographic-fields .ig-swatch')].map(b => b.getAttribute('aria-label')),
    palette: getEsBrandSwatchOptions().map(o => o.key),
    labels: [...document.querySelectorAll('#infographic-fields .ig-label')].map(l => l.textContent.trim()),
  };
})()`);
ok(opened.asset === 'ig-quote-of-the-day', `template opens (${opened.asset})`);
ok(opened.group === 'Text blocks', `listed under Text blocks (${opened.group})`);
ok(opened.width === 960 && opened.height === 350, `960 x 350 (${opened.width} x ${opened.height})`);
ok(opened.exportType === 'image/jpeg', 'exports as JPEG');
ok(!opened.brandCard, 'Newsletter Brand picker hidden');
ok(opened.imageless, 'imageless asset (no photo tabs)');
ok(opened.fonts, 'ES fonts loaded');
ok(opened.inputs.every(i => i && i.visible), `Header, Quote, Attribution fields shown (${JSON.stringify(opened.inputs)})`);
ok(opened.inputs[1]?.tag === 'TEXTAREA', 'Quote is a textarea');
ok(JSON.stringify(opened.labels) === JSON.stringify(['Header', 'Header colour', 'Quote', 'Attribution']), `panel labels (${opened.labels.join(', ')})`);
ok(opened.swatches.length >= 20 && JSON.stringify(opened.swatches) === JSON.stringify(opened.palette), `one swatch per ES brand colour (${opened.swatches.length})`);

// One export, checked: words in the safe area, centred, no overlap, no ink outside.
const CHECK = `(() => {
  const out = window.__export();
  const c = out.offscreen;
  const L = infographicCustomLayouts['quote-of-the-day'];
  const S = ES_INFOGRAPHIC_LAYOUTS.quoteOfTheDaySpec;
  const texts = window.__rec.text.filter(t => t.cw === c.width);
  const bad = [];
  const M = S.margin;
  texts.forEach(t => {
    if (t.x < M - 0.5 || t.x + t.w > c.width - M + 0.5 || t.y < M - 0.5 || t.y + t.h > c.height - M + 0.5) bad.push('outside the safe area: ' + t.t + ' ' + JSON.stringify([t.x, t.y, t.w, t.h].map(Math.round)));
  });
  const body = texts.filter(t => t.y > S.ruleY);
  body.forEach(t => { if (t.y < S.ruleY + S.ruleH + 8) bad.push('too close to the rule: ' + t.t); if (Math.abs(t.x + t.w / 2 - c.width / 2) > 3) bad.push('not centred: ' + t.t); });
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j];
    const ov = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ov > 1 && oh > 1) bad.push('overlap: ' + a.t + ' / ' + b.t);
  }
  // No ink in the margin band (between the 2px border and the safe area).
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let stray = 0;
  for (let y = 4; y < c.height - 4; y++) for (let x = 4; x < c.width - 4; x++) {
    if (x >= M - 1 && x < c.width - M + 1 && y >= M - 1 && y < c.height - M + 1) continue;
    const i = (y * c.width + x) * 4;
    if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) stray++;
  }
  if (stray) bad.push('ink outside the safe area: ' + stray + ' px');
  const px = (x, y) => { const i = (Math.round(y) * c.width + Math.round(x)) * 4; return '#' + [d[i], d[i + 1], d[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(); };
  const pill = L.pill;
  const pillText = texts.find(t => pill && t.t === pill.text);
  return {
    bad, w: c.width, h: c.height, layout: L,
    drawn: texts.map(t => t.t),
    pillFill: pill ? px(pill.x + 4, pill.y + 4) : null,
    pillTextFill: pillText ? pillText.fill : null,
    swatch: getInfographicSwatch(getInfographicTemplate(), 'headerColor'),
    png: c.toDataURL('image/png'),
    plan: linkImagePlan({ width: c.width, height: c.height, type: out.workspace.exportType, workspace: 'newsletter', quality: out.exportQuality, hasAlpha: false }),
    quality: out.exportQuality, filename: out.filename,
  };
})()`;
const save = (name, res) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, `nl-quote-${name}.png`), Buffer.from(res.png.split(',')[1], 'base64')); };
const MAXQ = await ev('ES_INFOGRAPHIC_LAYOUTS.quoteOfTheDaySpec.quoteMax');
const DEFAULT_QUOTE = '"To be number one, you have to train like you\'re number two."';

// Default text.
let res = await ev(CHECK);
save('default', res);
ok(res.w === 960 && res.h === 350, `export 960 x 350 (${res.w} x ${res.h})`);
ok(!res.bad.length, `default: ${res.bad.join('; ')}`);
ok(res.layout.quote.lines.length === 2, `default quote on 2 lines (${res.layout.quote.lines.length})`);
ok(res.layout.quote.lines.map(l => l.text).join(' ') === DEFAULT_QUOTE, 'default quote verbatim');
ok(JSON.stringify(res.drawn) === JSON.stringify(['QUOTE OF THE DAY', ...res.layout.quote.lines.map(l => l.text), '– Maurice Greene']), `drawn words (${res.drawn.join(' | ')})`);
ok(res.pillFill === '#0A7DFA' && res.pillTextFill.toUpperCase() === '#FFFFFF', `ES Blue pill, white text (${res.pillFill} / ${res.pillTextFill})`);
ok(res.quality === 0.94 && /\.jpeg$/.test(res.filename), `download JPEG 0.94 (${res.filename})`);
ok(res.plan.type === 'image/jpeg' && res.plan.quality === 0.85 && res.plan.width === 960, `email link JPEG 0.85, 960 wide (${JSON.stringify(res.plan)})`);
console.log(`default: quote ${res.layout.quote.size}px x ${res.layout.quote.lines.length} lines, pill ${res.layout.pill.size.toFixed(1)}px, attribution ${res.layout.attribution.size}px`);

// Pill colours: white text on dark, black on light.
for (const [key, name, text] of [['Essentially Golf', 'golf-green', '#FFFFFF'], ['Break Point', 'break-point-lime', '#000000'], ['ES Navy', 'es-navy', '#FFFFFF'], ['Lucky Dog On Track', 'lucky-dog-yellow', '#000000']]) {
  const clicked = await ev(`window.__swatch(${JSON.stringify(key)})`);
  res = await ev(CHECK);
  if (['golf-green', 'break-point-lime', 'es-navy'].includes(name)) save(`pill-${name}`, res);
  ok(clicked && res.swatch.key === key, `${key} picked`);
  ok(res.pillFill === res.swatch.fill.toUpperCase(), `${key}: pill drawn in ${res.swatch.fill} (${res.pillFill})`);
  ok(res.pillTextFill.toUpperCase() === text, `${key}: ${text === '#FFFFFF' ? 'white' : 'black'} text (${res.pillTextFill})`);
  ok(!res.bad.length, `${key}: ${res.bad.join('; ')}`);
}
await ev(`window.__swatch('ES Blue')`);

// Long quote: 3 lines, smaller; short quote: 1 line, largest.
const LONG = '"Excellence is not a singular act but a habit. You are what you repeatedly do, and the greatest champions are the ones who keep showing up when no one is watching."';
await ev(`window.__set('quote', ${JSON.stringify(LONG)})`);
await ev(`window.__set('attribution', ${JSON.stringify('— Coach K, after the final')})`);
res = await ev(CHECK);
save('long', res);
ok(res.layout.quote.lines.length === 3, `long quote on 3 lines (${res.layout.quote.lines.length})`);
ok(res.layout.quote.size >= 32 && res.layout.quote.size < MAXQ, `long quote ${res.layout.quote.size}px (32-${MAXQ - 1})`);
ok(res.layout.quote.lines.map(l => l.text).join(' ') === LONG, 'long quote verbatim, nothing cut');
ok(res.layout.attribution.text === '— Coach K, after the final', 'attribution verbatim (em dash kept)');
ok(!res.bad.length, `long: ${res.bad.join('; ')}`);
console.log(`long: quote ${res.layout.quote.size}px x ${res.layout.quote.lines.length} lines`);

await ev(`window.__set('quote', '“Win.”')`);
await ev(`window.__set('header', 'Words of the week')`);
res = await ev(CHECK);
save('short', res);
ok(res.layout.quote.lines.length === 1 && res.layout.quote.size === MAXQ, `short quote: 1 line at ${MAXQ}px (${res.layout.quote.size})`);
ok(res.drawn.includes('“Win.”') && res.drawn.includes('Words of the week'), 'curly quotes and lower case kept as typed');
ok(!res.bad.length, `short: ${res.bad.join('; ')}`);

// The longest the field allows: never clipped.
const MAX = await ev(`(() => { const el = document.getElementById('infographic-quote-of-the-day-quote'); return el.maxLength; })()`);
const maxText = ('"Every single day you have to wake up and decide again that you want this, because nobody else can decide it for you, and the work does not care how you feel about it at all."' + ' More words here.'.repeat(4)).slice(0, MAX);
await ev(`window.__set('quote', ${JSON.stringify(maxText)})`);
res = await ev(CHECK);
save('max-length', res);
ok(res.layout.quote.lines.map(l => l.text).join(' ') === maxText.trim().replace(/\s+/g, ' '), `max-length quote (${MAX} chars): every word drawn`);
ok(!res.layout.quote.overflow && !res.bad.length, `max length: ${res.bad.join('; ')}`);
console.log(`max length (${MAX} chars): quote ${res.layout.quote.size}px x ${res.layout.quote.lines.length} lines`);

// Reset text to the example.
const reset = await ev(`(async () => { document.querySelector('#infographic-fields .ig-reset').click(); await new Promise(r => setTimeout(r, 100)); flushPendingRender?.(); return document.getElementById('infographic-quote-of-the-day-quote').value; })()`);
ok(reset === DEFAULT_QUOTE, 'Reset text brings back the example');

// Template picker thumbnail (480 px wide webp, like the other newsletter previews).
if (process.env.NL_QUOTE_THUMB === '1') {
  const webp = await ev(`(() => { const out = renderExportImage(); const c = document.createElement('canvas'); c.width = 480; c.height = Math.round(480 * out.offscreen.height / out.offscreen.width); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(out.offscreen, 0, 0, c.width, c.height); return c.toDataURL('image/webp', 0.9); })()`);
  ok(webp.startsWith('data:image/webp'), 'thumbnail encoded as webp');
  fs.writeFileSync(path.join(ROOT, 'assets/template-thumbs/newsletter-ig-quote-of-the-day.webp'), Buffer.from(webp.split(',')[1], 'base64'));
}

ok(!errors.length, `no page errors (${errors.join(' | ')})`);
chrome.close();
server.close();
if (fails.length) {
  console.log(`nl-quote: ${fails.length} of ${checks} checks failed`);
  fails.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log(`nl-quote: ${checks} checks passed`);
process.exit(0);
