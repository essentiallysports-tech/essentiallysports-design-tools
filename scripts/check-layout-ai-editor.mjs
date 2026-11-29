// Layout AI in the real editor (index.html?layouts=on), headless Chrome over
// CDP. Nothing real is called: Supabase and /api are answered locally, photos
// are SVG stand-ins, the brief server and the critic are stubs.
//   - the AI Layout post type: a scene opens on the Social canvas, the panel
//     section lists its words (editable) and photo (replaceable), a text edit
//     re-renders the canvas, Undo brings the old words back;
//   - export: the export canvas carries the layout, the ES mark moves top-left
//     and the swipe button is drawn when the swipe is on; Export all draws
//     every AI-layout slide;
//   - Save as template: stored with slots (no user words), listed under
//     "Team layouts" in the picker, opens again as an AI layout;
//   - Design from a brief with the flag: the new layouts join the options with
//     a "New layout" badge and open on the canvas; flag off: no layout request;
//   - FrameUpLayoutAI.applyEditPatch (the "Edit with AI" hook).
// Run: node scripts/check-layout-ai-editor.mjs   (skips without Chrome)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg, ROOT } from './_qa-chrome.mjs';

const require = createRequire(import.meta.url);
const CHROME = findChrome();
if (!CHROME) { console.log('layout ai editor: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('layout ai editor: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.LAYOUT_SHOTS ? path.resolve(process.env.LAYOUT_SHOTS) : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const LAYOUT_AI = require('../netlify/functions/_layout-ai.js');
const LAYOUT = require('../frameup-layout-ai-core.js');
const CORE = require('../frameup-brief-core.js');
const AZZI = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/layout-eval/cases.json'), 'utf8')).cases.find(c => c.id === 'azzi-slide1');
const photoUrl = '/__qa/photo/azzi.svg';
const photos = [{ url: photoUrl, title: 'Azzi Fudd', verified: true }, { url: '/__qa/photo/azzi2.svg', title: 'Azzi Fudd 2', verified: true }];
const data = LAYOUT.dataFrom({ brief: AZZI.brief, ask: CORE.readAsk(AZZI.brief), subject: 'Azzi Fudd', photos });
const stub = async ({ messages }) => ({ text: JSON.stringify(LAYOUT.fallbackSpec((String(messages[0].content).match(/## Your structure: ([a-z-]+)/) || [])[1], data)), cost: 0 });
const designed = await LAYOUT_AI.design({ brief: AZZI.brief, photos, subject: 'Azzi Fudd', deps: { aiCall: stub } });
const calls = [];

const { server, base } = await startServer({
  api: async (req, url, body) => {
    if (url.pathname !== '/api/brief-design') return null;
    calls.push(body?.mode || 'design');
    if (body?.mode === 'layout') return { status: 200, body: { ...designed, mode: 'ai' } };
    if (body?.mode === 'layout-critic') return { status: 200, body: { verdicts: (body.layouts || []).map((l, i) => ({ id: l.id, score: i === 0 ? 9.1 : 7.4, scores: {}, issues: [], ops: [] })), source: 'vision', costUsd: 0.03 } };
    return { status: 200, body: { options: [{ id: 'o1', template: 'asap-template-1', label: 'Timeline', why: 'The headline and bullets', confidence: 'high', fields: { title: data.headline, rows: data.bullets.map(b => b.text) } }, { id: 'o2', template: 'cover', label: 'Cover Image', why: 'The headline over a photo', confidence: 'high', lines: ['Azzi went from being', 'an only child'], fields: { pills: ['Azzi went from being', 'an only child'] } }], photos, subject: 'Azzi Fudd', notes: [], engine: 'ai', intent: { format: 'bullets' } } };
  },
  extra: url => (url.pathname.startsWith('/__qa/photo/') ? { type: 'image/svg+xml', body: figureSvg({ pose: 'bust', cutout: false, colour: url.pathname.includes('2') ? '#C8102E' : '#1D428A' }) } : null),
});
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
await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); localStorage.removeItem('frameup.teamLayouts.v1'); return true; })()`);

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); };
async function open(query) {
  await send('Page.navigate', { url: `${base}/index.html${query}#instagram` });
  for (let t = 0; t < 40000; t += 200) {
    if (await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && postFontLoaded && window.FrameUpLayoutAI && window.FrameUpBriefApply)').catch(() => false)) return true;
    await sleep(200);
  }
  return false;
}
// Pixels of the export canvas: the mean colour in a box (export scale 1).
const PIX = `(c, x, y, w, h) => { const d = c.getContext('2d').getImageData(x, y, w, h).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]; }`;

if (!(await open('?layouts=on'))) { console.log('layout ai editor: editor did not load'); chrome.close(); server.close(); process.exit(1); }
await sleep(600);
const scene = designed.layouts[0].scene;

// ── The post type ────────────────────────────────────────────────────────
const a = await ev(`(async () => {
  await window.FrameUpLayoutAI.put({ scene: ${JSON.stringify(scene)}, data: ${JSON.stringify(designed.dataModel)}, photos: ${JSON.stringify(photos)} });
  await new Promise(r => setTimeout(r, 400));
  flushPendingRender();
  const panel = document.getElementById('ai-layout-fields');
  const fields = [...panel.querySelectorAll('[data-layout-text]')];
  const opt = document.querySelector('#instagram-post-type-select option[value="ai-layout"]');
  return { type: state.postType, visible: panel.classList.contains('is-visible'), fields: fields.length, texts: fields.map(f => f.value), opt: Boolean(opt), photoBtns: panel.querySelectorAll('[data-layout-photo-next]').length, save: Boolean(panel.querySelector('[data-layout-save]')), textareaHidden: getComputedStyle(document.querySelector('.text-card > .input-wrap')).display === 'none', hasContent: slideHasContent(state) };
})()`);
ok(a.type === 'ai-layout', `the layout opens as the ai-layout post type (got ${a.type})`);
ok(a.visible, 'the AI layout panel section is visible');
ok(a.opt, '"AI Layout" is in the post-type picker');
ok(a.fields >= 5, `every word is editable in the panel (got ${a.fields} fields)`);
ok(a.texts.some(t => t === data.headline), 'the headline field holds the brief\'s headline as written');
ok(data.bullets.every(b => a.texts.includes(b.text)), 'every bullet field holds the bullet as written');
ok(a.save, 'Save as template is in the panel');
ok(a.textareaHidden, 'the generic text box is hidden for AI layouts');
ok(a.hasContent, 'an AI-layout slide counts as filled (carousel, Export all)');

// Screenshots of the editor with the panel (LAYOUT_SHOTS=<dir>): 1440 light / dark, 390.
if (SHOTS) {
  const snap = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.result.data, 'base64')); };
  await ev(`(() => { const st = document.createElement('style'); st.id = 'qa-still'; st.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(st); document.getElementById('ai-layout-fields')?.scrollIntoView({ block: 'start' }); return true; })()`);
  await sleep(300);
  await snap('editor-1440-light.png');
  await ev("window.FrameUpTheme?.apply?.('dark'); true");
  await sleep(300);
  await snap('editor-1440-dark.png');
  await ev("window.FrameUpTheme?.apply?.('light'); true");
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  await ev("document.getElementById('ai-layout-fields')?.scrollIntoView({ block: 'start' }); true");
  await sleep(300);
  await snap('editor-390.png');
  const overflow = await ev('document.documentElement.scrollWidth > window.innerWidth + 1');
  ok(!overflow, 'no horizontal scroll at 390');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
}

// ── Edit re-renders; Undo restores ───────────────────────────────────────
const b = await ev(`(async () => {
  const pix = ${PIX};
  const shot = () => { const out = renderExportImage(); return out.offscreen; };
  await window.FrameUpLayoutAI.renderScene(state.aiLayout.scene);
  const before = shot();
  recordDesignHistoryNow();
  const field = [...document.querySelectorAll('[data-layout-text]')].find(f => f.value === ${JSON.stringify(data.bullets[0].text)});
  field.value = 'EDITED BY QA';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 900));
  flushPendingRender();
  const changed = JSON.stringify(state.aiLayout.scene).includes('EDITED BY QA');
  await window.FrameUpLayoutAI.renderScene(state.aiLayout.scene);
  const after = shot();
  const diff = before.toDataURL() !== after.toDataURL();
  undoDesign();
  await new Promise(r => setTimeout(r, 700));
  const undone = !JSON.stringify(state.aiLayout?.scene || {}).includes('EDITED BY QA');
  const panelBack = [...document.querySelectorAll('[data-layout-text]')].some(f => f.value === ${JSON.stringify(data.bullets[0].text)});
  return { changed, diff, undone, panelBack, size: [after.width, after.height] };
})()`);
ok(b.changed, 'a panel text edit changes the scene');
ok(b.diff, 'a text edit re-renders the export');
ok(b.undone, 'Undo brings back the words before the edit');
ok(b.panelBack, 'after Undo the panel shows the words again');
ok(b.size[0] === 1080 && b.size[1] === 1350, `export is 1080x1350 (got ${b.size})`);

// ── Export with the swipe on: mark top-left, button bottom-right ─────────
const c = await ev(`(async () => {
  const pix = ${PIX};
  state.swipeButton = 'dark'; state.swipeMode = 'manual';
  const cv = renderExportImage().offscreen;
  const on = { left: pix(cv, 60, 60, 100, 80), right: pix(cv, 1080 - 50 - 110, 60, 100, 80), swipe: pix(cv, 1080 - 50 - 190, 1350 - 50 - 50, 180, 44) };
  state.swipeButton = 'none';
  const cv2 = renderExportImage().offscreen;
  const off = { left: pix(cv2, 60, 60, 100, 80), right: pix(cv2, 1080 - 50 - 110, 60, 100, 80), swipe: pix(cv2, 1080 - 50 - 190, 1350 - 50 - 50, 180, 44) };
  return { on, off };
})()`);
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const mark = rgb => rgb[2] > 200 && rgb[2] - rgb[0] > 60;
ok(mark(c.on.left) && dist(c.on.left, c.off.left) > 40, `with the swipe on the ES mark moves top-left (on ${c.on.left}, off ${c.off.left})`);
ok(mark(c.off.right) && dist(c.on.right, c.off.right) > 40, `with the swipe off the ES mark is top-right (on ${c.on.right}, off ${c.off.right})`);
ok(dist(c.on.swipe, c.off.swipe) > 40, `the swipe button is drawn bottom-right when on (on ${c.on.swipe}, off ${c.off.swipe})`);

// ── Save as template, Team layouts in the picker, reopen ─────────────────
const d = await ev(`(async () => {
  document.querySelector('[data-layout-name]').value = 'QA story timeline';
  document.querySelector('[data-layout-save]').click();
  await new Promise(r => setTimeout(r, 300));
  const list = JSON.parse(localStorage.getItem('frameup.teamLayouts.v1') || '[]');
  const saved = list[0] || {};
  const raw = JSON.stringify(saved);
  const group = document.querySelector('#instagram-post-type-select optgroup[data-team-layouts]');
  const value = group?.querySelector('option')?.value || '';
  const select = document.getElementById('instagram-post-type-select');
  state.lines = ['Brand new headline'];
  select.value = value; select.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 900));
  return { count: list.length, name: saved.name, hasWords: raw.includes('Georgia Hecker') || raw.includes('AZZI WENT'), slots: raw.includes('"bind":"headline"'), group: Boolean(group), value, type: state.postType, reopened: Boolean(state.aiLayout?.scene?.layout?.template), headline: (state.aiLayout?.scene?.layers || []).some(l => /BRAND NEW HEADLINE/i.test(l.text || '')) };
})()`);
ok(d.count === 1 && d.name === 'QA story timeline', `the layout is saved with its name (got ${d.count}, ${d.name})`);
ok(!d.hasWords, 'the saved template keeps no user words');
ok(d.slots, 'the saved template keeps the slots');
ok(d.group && d.value.startsWith('team-layout:'), 'Team layouts appear in the post-type picker');
ok(d.type === 'ai-layout' && d.reopened, 'a team layout opens as an AI layout');
ok(d.headline, 'the reopened team layout takes the slide\'s words');

// ── applyEditPatch hook ──────────────────────────────────────────────────
const e = await ev(`(async () => {
  const cur = window.FrameUpLayoutAI.current();
  const t = cur.editable.find(i => i.kind === 'text');
  const r1 = window.FrameUpLayoutAI.applyEditPatch({ op: 'text', id: t.id, text: 'PATCHED' });
  const r2 = window.FrameUpLayoutAI.applyEditPatch({ op: 'tone', tone: 'light' });
  const r3 = window.FrameUpLayoutAI.applyEditPatch({ op: 'nope' });
  return { a1: r1.applied.length, a2: r2.applied.length, s3: r3.skipped.length, tone: state.aiLayout.scene.tone, text: state.aiLayout.scene.layers.some(l => l.text === 'PATCHED') };
})()`);
ok(e.a1 === 1 && e.text, 'applyEditPatch edits a text slot');
ok(e.a2 === 1 && e.tone === 'light', 'applyEditPatch changes the colour mood');
ok(e.s3 === 1, 'applyEditPatch skips an unknown op');

// ── Export all: every AI-layout slide drawn ──────────────────────────────
const f = await ev(`(async () => {
  const s1 = state.aiLayout.scene;
  switchInstagramSlide(1);
  await window.FrameUpLayoutAI.put({ scene: ${JSON.stringify(designed.layouts[1]?.scene || scene)}, data: null, photos: [] });
  await new Promise(r => setTimeout(r, 400));
  const filled = getFilledInstagramSlides();
  const shots = [];
  for (const i of filled) { switchInstagramSlide(i); await window.FrameUpLayoutAI.renderScene(state.aiLayout.scene); shots.push(renderExportImage().offscreen.toDataURL('image/jpeg', 0.6)); }
  switchInstagramSlide(0);
  return { filled, distinct: new Set(shots).size, swipe0: instagramSlideStates[0].swipeButton, swipe1: instagramSlideStates[1].swipeButton };
})()`);
ok(f.filled.length === 2 && f.distinct === 2, `Export all draws both AI-layout slides (filled ${f.filled}, distinct ${f.distinct})`);
ok(f.swipe1 === 'none', 'the last carousel slide gets no swipe button by default');

if (SHOTS) {
  const png = await ev(`(async () => { switchInstagramSlide(0); await window.FrameUpLayoutAI.renderScene(state.aiLayout.scene); return renderExportImage().offscreen.toDataURL('image/png'); })()`);
  fs.writeFileSync(path.join(SHOTS, 'editor-export.png'), Buffer.from(png.split(',')[1], 'base64'));
}

// ── Design from a brief: new layouts join the options ────────────────────
const g = await ev(`(async () => {
  localStorage.removeItem('frameup.teamLayouts.v1');
  const strip = document.querySelector('.fu-brief-strip, [data-brief-strip], .fu-brief');
  window.FrameUpEditorUI?.ready;
  const input = document.querySelector('.fu-brief__input');
  if (!input) return { error: 'no brief box' };
  document.querySelector('.fu-brief-strip__open, [data-brief-open], .fu-brief__strip button')?.click();
  input.value = ${JSON.stringify(AZZI.brief)};
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('.fu-brief__go')?.click();
  for (let i = 0; i < 120; i += 1) {
    await new Promise(r => setTimeout(r, 250));
    if (document.querySelectorAll('.fu-brief__opt .fu-layout-badge').length >= 2) break;
  }
  const opts = [...document.querySelectorAll('.fu-brief__opt')];
  const badges = opts.filter(o => /New layout/.test(o.querySelector('.fu-layout-badge')?.textContent || '')).length;
  const team = opts.filter(o => /Team layout/.test(o.querySelector('.fu-layout-badge')?.textContent || '')).length;
  const first = opts[0]?.querySelector('.fu-brief__opt-label')?.textContent || '';
  const second = opts[1]?.querySelector('.fu-brief__opt-label')?.textContent || '';
  const newIdx = opts.findIndex(o => o.querySelector('.fu-layout-badge'));
  opts[newIdx]?.click();
  await new Promise(r => setTimeout(r, 1500));
  return { count: opts.length, badges, team, first, second, type: state.postType, thumbs: opts.filter(o => o.querySelector('img.fu-brief__thumb')?.src?.startsWith('data:')).length };
})()`);
ok(!g.error, `brief box found (${g.error || ''})`);
ok(g.badges === 2, `two "New layout" options join the template matches (got ${g.badges} of ${g.count})`);
ok(/Timeline/.test(g.first) && /New layout/.test(g.second), `a bullets brief: the bullet card stays first, the best new layout comes right after it (first: ${g.first}, second: ${g.second})`);
ok(g.team === 1, `the saved team layout that holds this data is offered too (got ${g.team})`);
ok(g.thumbs >= 3, `the new layouts show their previews (got ${g.thumbs})`);
ok(g.type === 'ai-layout', `picking a new layout opens it on the canvas (got ${g.type})`);
ok(calls.includes('layout') && calls.includes('layout-critic'), `the layout and critic requests were made (${calls})`);

// ── Flag off: no layout request, no picker entry ─────────────────────────
calls.length = 0;
await ev("localStorage.setItem('frameup.layouts.v1','off'); sessionStorage.setItem('frameup.autosave.skipRestore','1'); true");
if (await open('?layouts=off')) {
  await sleep(500);
  const h = await ev(`(async () => {
    if (state.postType === 'ai-layout') { const s = document.getElementById('instagram-post-type-select'); s.value = 'cover'; s.dispatchEvent(new Event('change', { bubbles: true })); }
    await new Promise(r => setTimeout(r, 200));
    const input = document.querySelector('.fu-brief__input');
    document.querySelector('.fu-brief-strip__open, [data-brief-open], .fu-brief__strip button')?.click();
    if (input) { input.value = 'Caitlin Clark tonight: 38 points, 12 assists, 8 rebounds'; input.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.fu-brief__go')?.click(); }
    await new Promise(r => setTimeout(r, 2500));
    return { opt: Boolean(document.querySelector('#instagram-post-type-select option[value="ai-layout"]')), team: Boolean(document.querySelector('optgroup[data-team-layouts]')), badges: document.querySelectorAll('.fu-layout-badge').length };
  })()`);
  ok(!calls.includes('layout'), `flag off: no layout request (${calls})`);
  ok(!h.opt && !h.team, 'flag off: no AI Layout or Team layouts in the picker');
  ok(h.badges === 0, 'flag off: no New layout options');
}

const real = errors.filter(m => !/favicon|ResizeObserver|supabase|Failed to load resource/i.test(m));
ok(!real.length, `no page errors: ${real.slice(0, 3).join(' | ')}`);
chrome.close();
server.close();
console.log(`layout ai editor: ${checks - fails.length}/${checks} checks passed`);
if (fails.length) { console.log(fails.map(x => `  FAIL ${x}`).join('\n')); process.exit(1); }
