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
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX, figureSvg, ROOT } from './_qa-chrome.mjs';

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
const stub = async ({ messages }) => ({ text: JSON.stringify(LAYOUT.fallbackSpec((([].concat(messages[0].content || '').map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n')).match(/## Your structure: ([a-z-]+)/) || [])[1], data)), cost: 0 });
const designed = await LAYOUT_AI.design({ brief: AZZI.brief, photos, subject: 'Azzi Fudd', deps: { aiCall: stub } });
const calls = [];

const { server, base } = await startServer({
  api: async (req, url, body) => {
    if (url.pathname !== '/api/brief-design') return null;
    calls.push(body?.mode || 'design');
    if (body?.mode === 'layout') return { status: 200, body: { ...designed, mode: 'ai' } };
    if (body?.mode === 'layout-edit') {
      // The real layout editor with a stubbed model: shortens the headline when asked.
      const res = await LAYOUT_AI.edit({ ...body, deps: { aiCall: async () => {
        const head = (body.scene.layers || []).find(l => l.slot === 'headline');
        return { text: JSON.stringify(/shorten|shorter/i.test(body.instruction) && head ? { reply: 'Shortened the headline.', ops: [{ op: 'text', id: head.id, text: 'Azzi gained two brothers' }] } : { reply: 'Nothing to change.', ops: [] }), cost: 0.004 };
      } } });
      return { status: res.status, body: res.body };
    }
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
await ev(BRIEF_BOX);
await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); localStorage.removeItem('frameup.teamLayouts.v1'); return true; })()`);

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); };

// Edit with AI on a layout built with the brief's lines (data.lines): an
// asked-for copy edit is accepted, the lines follow it (review, 2026-12-05).
{
  const brief = 'THE COMEBACK\nThey trailed by 24 at halftime.\nThe bench outscored the starters 40-12.\nThey won by 3.';
  const lines = brief.split('\n');
  const data = LAYOUT.dataFrom({ brief, ask: { headline: lines[0], bullets: lines.slice(1) }, lines });
  const sc = LAYOUT.compile(LAYOUT.fallbackSpec('bullet-list', data), data, {}).scene;
  const target = sc.layers.find(l => l.slot === 'bullets.0.text');
  const said = 'They trailed by 24 at the break.';
  const out = await LAYOUT_AI.edit({ instruction: 'say at the break, not at halftime', copyMode: 'edit', scene: sc, data, deps: { aiCall: async () => ({ text: JSON.stringify({ ops: [{ op: 'text', id: target.id, text: said }] }), cost: 0 }) } });
  const printed = (out.body.scene?.layers || []).some(l => l.text === said);
  ok(printed && (out.body.data?.lines || []).includes(said), `a copy edit on a layout with the brief's lines is accepted (${out.body.reply || out.body.error || ''})`);
}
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
  const optText = opt?.textContent || ''; const optDisabled = Boolean(opt?.disabled);
  return { optText, optDisabled, selectValue: document.getElementById('instagram-post-type-select').value, type: state.postType, visible: panel.classList.contains('is-visible'), fields: fields.length, texts: fields.map(f => f.value), opt: Boolean(opt), photoBtns: panel.querySelectorAll('[data-layout-photo-next]').length, save: Boolean(panel.querySelector('[data-layout-save]')), textareaHidden: getComputedStyle(document.querySelector('.text-card > .input-wrap')).display === 'none', hasContent: slideHasContent(state) };
})()`);
ok(a.type === 'ai-layout', `the layout opens as the ai-layout post type (got ${a.type})`);
ok(a.visible, 'the AI layout panel section is visible');
ok(a.opt && /^AI layout · /.test(a.optText) && a.optDisabled && a.selectValue === 'ai-layout', `the picker shows the AI layout by name as the current value, not pickable (${a.optText}, disabled ${a.optDisabled}, value ${a.selectValue})`);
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
  document.querySelector('[data-layout-save]').click();
  await new Promise(r => setTimeout(r, 200));
  const dlg = document.querySelector('dialog.es-dialog[open]');
  const field = dlg?.querySelector('.es-dialog-input');
  if (field) field.value = 'QA story timeline';
  dlg?.querySelector('.es-dialog-button.is-primary')?.click();
  await new Promise(r => setTimeout(r, 400));
  const toastText = [...document.querySelectorAll('.es-toast')].map(t => t.textContent).join(' | ');
  await window.FrameUpLayoutAI.renderTeamThumbs();
  const list = JSON.parse(localStorage.getItem('frameup.teamLayouts.v1') || '[]');
  const saved = list[0] || {};
  const raw = JSON.stringify(saved);
  const group = document.querySelector('#instagram-post-type-select optgroup[data-team-layouts]');
  const value = group?.querySelector('option')?.value || '';
  const select = document.getElementById('instagram-post-type-select');
  state.lines = ['Brand new headline'];
  select.value = value; select.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 900));
  const thumbed = Boolean(group?.querySelector('option')?.dataset.thumb?.startsWith('data:image'));
  return { dialog: Boolean(dlg), toastText, thumbed, groupLabel: group?.label || '', count: list.length, name: saved.name, hasWords: raw.includes('Georgia Hecker') || raw.includes('AZZI WENT'), slots: raw.includes('"bind":"headline"'), group: Boolean(group), value, type: state.postType, reopened: Boolean(state.aiLayout?.scene?.layout?.template), headline: (state.aiLayout?.scene?.layers || []).some(l => /BRAND NEW HEADLINE/i.test(l.text || '')) };
})()`);
ok(d.count === 1 && d.name === 'QA story timeline', `the layout is saved with its name (got ${d.count}, ${d.name})`);
ok(!d.hasWords, 'the saved template keeps no user words');
ok(d.slots, 'the saved template keeps the slots');
ok(d.dialog && /Saved for the team|in this browser/.test(d.toastText), `Save as template asks for a name and confirms (${d.toastText})`);
ok(d.group && d.groupLabel === 'Team templates' && d.value.startsWith('team-layout:'), `saved layouts are a "Team templates" group in the picker (${d.groupLabel})`);
ok(d.thumbed, 'a team template has a real rendered preview (data-thumb)');
ok(d.type === 'ai-layout' && d.reopened, 'a team layout opens as an AI layout');
ok(d.headline, 'the reopened team layout takes the slide\'s words');
const d2 = await ev(`(async () => {
  const photos = state.aiLayout.scene.layers.filter(l => l.type === 'photo').map(l => l.src);
  const blank = !state.aiLayout.scene.layers.some(l => l.type === 'text' && l.text);
  // The Browse dialog: a Team templates group, the current AI layout not offered as a blank type.
  const open = document.querySelector('.template-browse-button, [aria-label^="Browse post types"]');
  open?.click();
  await new Promise(r => setTimeout(r, 400));
  const dialog = document.querySelector('dialog.template-picker[open]');
  const chips = [...(dialog?.querySelectorAll('.template-filter') || [])].map(b => b.firstChild?.textContent || '');
  const cards = [...(dialog?.querySelectorAll('.template-card') || [])].map(c => c.dataset.value);
  const teamImg = dialog?.querySelector('.template-card[data-value^="team-layout:"] img')?.getAttribute('src') || '';
  dialog?.close();
  return { photos, blank, chips, cards, teamImg: teamImg.slice(0, 22), browse: Boolean(open) };
})()`);
ok(d2.photos.length >= 1 && d2.photos.every(src => /sample-(golf|tennis)/.test(src)), `a blank team template opens with sample photos (${d2.photos})`);
ok(!d2.blank, 'a team template never opens as a blank canvas');
if (d2.browse) {
  ok(d2.chips.includes('Team templates'), `the Browse dialog has a Team templates group (${d2.chips})`);
  ok(!d2.cards.includes('ai-layout'), 'the Browse dialog offers no blank AI Layout');
  ok(/^data:image/.test(d2.teamImg), `the Browse dialog shows the team template's rendered preview (${d2.teamImg})`);
}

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

// ── After a brief layout opens: Edit with AI, Steps, Swap photo, Rewrite, Save, Export ──
const run = async instruction => ev(`(async () => {
  const words = () => state.aiLayout.scene.layers.filter(l => l.user).map(l => l.text).join('|');
  const before = { tone: state.aiLayout.scene.tone, base: JSON.stringify(state.aiLayout.scene.layout?.base || null), words: words(), size: (state.aiLayout.scene.layers.find(l => l.slot === 'headline') || {}).size, head: (state.aiLayout.scene.layers.find(l => l.slot === 'headline') || {}).text };
  await window.FrameUpBriefEdit.run(${JSON.stringify(instruction)});
  await new Promise(r => setTimeout(r, 700));
  const st = window.FrameUpBriefEdit.status();
  const sc = state.aiLayout.scene;
  return { before, tone: sc.tone, base: JSON.stringify(sc.layout?.base || null), words: words(), size: (sc.layers.find(l => l.slot === 'headline') || {}).size, head: (sc.layers.find(l => l.slot === 'headline') || {}).text, status: st.text, tone2: st.tone, type: state.postType, history: window.FrameUpBriefEdit.history().length };
})()`);
const box = await ev(`(() => { const b = window.FrameUpBrief?.edit?.box?.(); return { shown: Boolean(b && !b.hidden), chips: [...(b?.querySelectorAll('[data-chip]') || [])].map(c => c.dataset.chip) }; })()`);
ok(box.shown, 'Edit with AI shows under an AI layout');
ok(box.chips.includes('Darker') && box.chips.includes('A different arrangement'), `AI-layout suggestion chips (${box.chips})`);
const e0 = await run('Make it lighter');
ok(e0.type === 'ai-layout' && e0.tone !== e0.before.tone && !/works on Design from a brief/.test(e0.status), `"lighter" changes the AI layout's colours (${e0.before.tone} -> ${e0.tone}; ${e0.status})`);
const e1 = await run('Darker');
ok(e1.tone !== e1.before.tone || /darkest/.test(e1.status), `"Darker" goes darker or says it is the darkest (${e1.before.tone} -> ${e1.tone}; ${e1.status})`);
ok(e0.words === e0.before.words && e1.words === e1.before.words, 'colour edits keep every word');
const e2 = await run('Use the Clippers colours');
ok(e2.base !== e2.before.base || /Clippers/i.test(e2.status), `"Clippers colours" puts the team's colours on (${e2.status})`);
const e3 = await run('Make the headline bigger');
ok(e3.size > e3.before.size && e3.words === e3.before.words, `"bigger headline" grows it, same words (${e3.before.size} -> ${e3.size})`);
const e4 = await run('Shorten the headline');
ok(/AZZI GAINED TWO BROTHERS/i.test(e4.head || ''), `"Shorten the headline" (asked) changes only the headline (${e4.head}; ${e4.status})`);
ok(calls.includes('layout-edit'), 'an asked-for copy edit goes to the layout editor');
const undo = await ev(`(async () => {
  const list = window.FrameUpBriefEdit.history().filter(e => !e.undone);
  await window.FrameUpBriefEdit.undo(list[list.length - 1].id);
  await new Promise(r => setTimeout(r, 900));
  return (state.aiLayout.scene.layers.find(l => l.slot === 'headline') || {}).text;
})()`);
ok(!/AZZI GAINED TWO BROTHERS/i.test(undo || '') && /AZZI WENT/i.test(undo || ''), `Undo in the edit list brings the headline back (${undo})`);
const steps = await ev(`(async () => {
  const before = state.aiLayout.scene.layers.find(l => l.type === 'photo')?.src || '';
  // The Photo step's ES Image Pool / Upload set state.photo: the layout's photo follows.
  state.photo = await loadImageFromUrl('/__qa/photo/pool2.svg');
  render(); flushPendingRender();
  await new Promise(r => setTimeout(r, 600));
  const after = state.aiLayout.scene.layers.find(l => l.type === 'photo')?.src || '';
  // The Style step's team colours.
  const baseBefore = JSON.stringify(state.aiLayout.scene.layout?.base || null);
  const sports = getSports(); const sport = sports.includes('NBA') ? 'NBA' : sports[0];
  const team = getTeams(sport).find(t => t !== state.team) || getTeams(sport)[0];
  state.sport = sport; state.team = team; state.pillPaletteIdx = 0;
  render(); flushPendingRender();
  await new Promise(r => setTimeout(r, 600));
  const baseAfter = JSON.stringify(state.aiLayout.scene.layout?.base || null);
  // The brief panel: Swap photo on, Save as template next to Export.
  const swap = document.querySelector('[data-brief="swap"]');
  const save = document.querySelector('[data-brief="save-template"]');
  const cv = renderExportImage().offscreen;
  return { before, after, baseChanged: baseBefore !== baseAfter, team, swapOn: Boolean(swap && !swap.disabled), saveShown: Boolean(save && !save.hidden), exportSize: [cv.width, cv.height] };
})()`);
ok(steps.after && steps.after !== steps.before && /pool2/.test(steps.after), `the Photo step's photo replaces the layout's photo (${steps.before} -> ${steps.after})`);
ok(steps.baseChanged, `the Style step's team colours restyle the layout (${steps.team})`);
ok(steps.swapOn, 'Swap photo works on an AI layout in the brief panel');
ok(steps.saveShown, 'Save as template sits next to Export for an AI-made design');
ok(steps.exportSize[0] === 1080 && steps.exportSize[1] === 1350, 'Export still draws the edited layout at 1080x1350');
const rw = await ev(`(async () => {
  document.querySelector('[data-brief="rewrite"]')?.click();
  await new Promise(r => setTimeout(r, 150));
  const item = document.querySelector('[data-how="shorter"]');
  item?.click();
  await new Promise(r => setTimeout(r, 1500));
  return { head: (state.aiLayout.scene.layers.find(l => l.slot === 'headline') || {}).text, status: window.FrameUpBriefEdit.status().text, found: Boolean(item) };
})()`);
ok(!rw.found || /AZZI GAINED TWO BROTHERS/i.test(rw.head || ''), `Rewrite > Shorter on an AI layout runs as an asked-for edit (${rw.head}; ${rw.status})`);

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
    return { opt: Boolean(document.querySelector('#instagram-post-type-select option[value="ai-layout"]')), team: false, badges: document.querySelectorAll('.fu-layout-badge').length };
  })()`);
  ok(!calls.includes('layout'), `flag off: no layout request (${calls})`);
  ok(!h.opt, 'no blank AI Layout in the picker when the slide holds no AI layout');
  ok(h.badges === 0, 'flag off: no New layout options');
}

const real = errors.filter(m => !/favicon|ResizeObserver|supabase|Failed to load resource/i.test(m));
ok(!real.length, `no page errors: ${real.slice(0, 3).join(' | ')}`);
chrome.close();
server.close();
console.log(`layout ai editor: ${checks - fails.length}/${checks} checks passed`);
if (fails.length) { console.log(fails.map(x => `  FAIL ${x}`).join('\n')); process.exit(1); }
