// Swipe button on every Instagram template, in the real editor (index.html),
// headless Chrome over CDP. Nothing real is called: Supabase and /api are
// answered locally, photos are SVG stand-ins.
//   - every Instagram template x swipe off / on x (plain, photo + long text):
//     the button is drawn at 200x56, 50px in, bottom-right, only when on;
//     the ES mark moves top-left when on (templates that carry one); no text,
//     image or box drawn by the template overlaps the button or the mark
//     (bounding boxes recorded from the export canvas); the export (PNG and
//     JPG) contains the button;
//   - carousel defaults: on for every filled slide but the last, off on a
//     single post, a manual toggle per slide wins, toggling back = automatic;
//     every slide of "Export all" carries its own state;
//   - work saved before swipe modes opens as saved; template switches keep
//     the slide's swipe; YouTube and Newsletter never draw it;
//   - size pack: story / X / YouTube sizes drop the button, feed / square keep it;
//   - AI: FrameUpSpec.apply follows the carousel default, exportSet marks
//     every design but the last.
// Run: node scripts/check-swipe-all-ig.mjs    (skips without Chrome)
//      SWIPE_SHOTS=<dir> saves every export as PNG (before = off, after = on).
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('swipe all ig: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('swipe all ig: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.SWIPE_SHOTS ? path.resolve(process.env.SWIPE_SHOTS) : '';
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
await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); return true; })()`);
await send('Page.navigate', { url: `${base}/index.html#instagram` });

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); };
let ready = false;
for (let t = 0; t < 40000 && !ready; t += 200) { ready = await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && postFontLoaded && window.FrameUpSpec)').catch(() => false); if (!ready) await sleep(200); }
if (!ready) { console.log('swipe all ig: editor did not load'); chrome.close(); server.close(); process.exit(1); }
await sleep(800);

const photo = 'data:image/svg+xml;base64,' + Buffer.from(figureSvg({ pose: 'bust', cutout: false })).toString('base64');
const cut = 'data:image/svg+xml;base64,' + Buffer.from(figureSvg({ pose: 'stand', cutout: true })).toString('base64');

// Instrumentation: every box the template draws on the export canvas, plus
// the ES mark, the swipe button and the bottom wordmark as their own boxes.
await ev(`(() => {
  window.__img = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = src; });
  window.__P = __img(${JSON.stringify(photo)});
  window.__C = __img(${JSON.stringify(cut)});
  const rec = window.__rec = { on: false, depth: 0, boxes: [], logo: [], swipe: [], wordmark: [] };
  const P = CanvasRenderingContext2D.prototype;
  const add = (ctx, x, y, w, h, kind) => {
    if (!rec.on || rec.depth || !(w > 0 && h > 0)) return;
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (w >= W * 0.9 || h >= H * 0.9) return; // backgrounds, mists, full-bleed photos
    if (w < 3 && h < 3) return; // paper texture dots
    rec.boxes.push({ x, y, w, h, kind });
  };
  const wrap = (name, fn) => { const orig = P[name]; P[name] = function (...a) { try { fn(this, a); } catch (e) {} return orig.apply(this, a); }; };
  const textBox = (ctx, a, kind) => { const m = ctx.measureText(String(a[0])); const L = m.actualBoundingBoxLeft || 0, R = m.actualBoundingBoxRight || m.width, A = m.actualBoundingBoxAscent || 0, D = m.actualBoundingBoxDescent || 0; if (!String(a[0]).trim()) return; add(ctx, a[1] - L, a[2] - A, L + R, A + D, kind); };
  wrap('fillText', (c, a) => textBox(c, a, 'text'));
  wrap('strokeText', (c, a) => textBox(c, a, 'text'));
  wrap('fillRect', (c, a) => { if (typeof c.fillStyle === 'string') add(c, a[0], a[1], a[2], a[3], 'rect'); }); // gradient fills are mists over photos
  wrap('strokeRect', (c, a) => add(c, a[0], a[1], a[2], a[3], 'rect'));
  wrap('drawImage', (c, a) => { if (a.length >= 5) add(c, a[a.length - 4], a[a.length - 3], a[a.length - 2], a[a.length - 1], 'image'); });
  const tag = (name, list, box) => { const orig = window[name]; window[name] = function (...a) { const before = rec.depth; rec.depth += 1; try { return orig.apply(this, a); } finally { rec.depth = before; if (rec.on && !rec.depth) { const b = box(a); if (b) rec[list].push(b); } } }; };
  tag('drawEsLogoMark', 'logo', a => ({ x: a[1], y: a[2], w: a[3], h: a[4] }));
  tag('drawSwipeButton', 'swipe', a => { const [ctx, W, H, scale, force] = a; if (!force && !isSwipeButtonOn()) return null; const w = Math.round(SWIPE_BUTTON_W * scale), h = Math.round(SWIPE_BUTTON_H * scale), m = Math.round(SWIPE_BUTTON_SAFE_MARGIN * scale); return { x: W - w - m, y: H - h - m, w, h }; });
  tag('drawQuoteWordmark', 'wordmark', a => { const [ctx, W, H, scale] = a; const w = Math.round(QUOTE_POST_TEMPLATE.wordmark.width * scale), h = Math.round(QUOTE_POST_TEMPLATE.wordmark.height * scale); return { x: Math.round((W - w) / 2), y: H - Math.round(QUOTE_POST_TEMPLATE.wordmark.bottom * scale) - h, w, h }; });
  window.__setType = async type => { const s = document.getElementById('instagram-post-type-select'); s.value = type; s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 120)); return state.postType; };
  return true;
})()`);

const TYPES = await ev('Object.keys(INSTAGRAM_POST_TYPES)');
ok(TYPES.length >= 13, `expected 13+ Instagram templates, got ${TYPES.length}`);
ok(await ev('Object.values(INSTAGRAM_POST_TYPES).every(t => t.supportsSwipe === true)'), 'every Instagram template supports the swipe button');

// Content per template: 'plain' = defaults, no photo; 'long' = photos + long copy.
const CONTENT = `async (type, variant) => {
  const long = variant === 'long';
  const P = long ? await __P : null, C = long ? await __C : null;
  Object.assign(state, { photo: P, photoName: P ? 'photo' : null, entityPhoto: C, entityPhotoName: C ? 'cut' : null, entityPhoto2: C, entityPhotoName2: C ? 'cut' : null });
  const setInput = (id, v) => { const el = document.getElementById(id); if (el) { el.value = v; } };
  state.quoteLogoPlacement = long ? 'top-right' : 'bottom';
  if (type === 'cover') state.lines = long ? ['Golden State Warriors', 'Pull Off The Biggest', 'Comeback In Finals History'] : ['Warriors Win'];
  if (type === 'quote') state.lines = long ? ['We Are Not', 'Done Yet', 'Not Even Close'] : ['Terrible', 'Basketball'];
  if (type === 'long-quote') state.lines = long ? ['We are going to win this whole thing and nobody in that locker room doubts it for one second, not one of us, not the coaches, not the fans who stayed with us through every single loss this year.'] : [];
  if (type === 'double-entity-quote') state.lines = long ? ['I Will Watch It From Cabo, Honestly!', 'Lebron James', 'on running it back with team USA in 2028 after the gold medal run.', 'Never Say Never, But I Highly Doubt It Now', 'Stephen Curry', 'on LeBron running it back with team USA in 2028 and beyond.'] : [];
  if (type === 'stats-single-ent') setInput('stats-headline', long ? 'The Greatest Scoring Night Ever Recorded' : '');
  if (type === 'stats-double-ent') { setInput('stats-double-headline', long ? 'Who Really Won The Blockbuster Trade?' : ''); setInput('stats-double-last-name-primary', long ? 'Antetokounmpo' : ''); }
  if (type === 'player-stat-line') state.playerStatLineData = ESStatTemplates.playerStatLine.normalizeData({ ...state.playerStatLineData, firstName: long ? 'Giannis' : 'Player', lastName: long ? 'Antetokounmpo' : 'Name', opponent: long ? 'vs Golden State Warriors' : '' });
  if (type === 'team-record') state.teamRecordData = ESStatTemplates.teamRecord.normalizeData({ ...state.teamRecordData, subline: long ? 'Best start in franchise history ever' : '' });
  if (type === 'listicle-type-1') state.listicleData = ESListicle.normalizeListicleData({ ...ESListicle.createDefaultListicleData(), ...(long ? { title: 'The Worst MLB Records Of The Last Decade, Ranked' } : {}) });
  if (type === 'listicle-type-2') state.listicleType2Data = ESListicleType2.normalizeListicleData({ ...ESListicleType2.createDefaultListicleData(), ...(long ? { title: 'The MVP Ladder Update After A Wild Week Of Games' } : {}) });
  if (type === 'asap-template-1') state.asapTemplate1Data = ESAsapTemplate1.normalizeData(long ? { title: 'Aaron Donald has already completed two workouts with the Rams this week', rows: ['5th August - 1st workout with Rams', '7th August - 2nd workout with Rams', '9th August - Medical cleared by the team doctors', '10th August - Back in pads at practice'].map(text => ({ text })) } : ESAsapTemplate1.createDefaultData());
  if (type === 'twitter-quote') state.tweetQuote = { ...createTweetQuoteDefaults(), ...(long ? { headline: 'Breaking: The Trade Is Done', text: 'Sources: the Warriors and the Bulls agreed to a deal that sends a first-round pick and two young players to Chicago, pending physicals this weekend.' } : {}) };
  if (type === 'twitter-multi') state.multiTweetHeadline = long ? 'What The League Is Saying Tonight' : '';
  if (typeof saveTextContext === 'function') saveTextContext();
}`;

const RENDER = `async (swipe) => {
  state.swipeMode = 'manual';
  state.swipeButton = swipe ? 'dark' : 'none';
  if (typeof syncSwipeButtonControls === 'function') syncSwipeButtonControls();
  for (let i = 0; i < 40 && typeof isStatTemplateLogoLoading === 'function' && isStatTemplateLogoLoading(); i += 1) await new Promise(r => setTimeout(r, 80));
  flushPendingRender?.();
  await new Promise(r => setTimeout(r, 60));
  const rec = window.__rec;
  Object.assign(rec, { boxes: [], logo: [], swipe: [], wordmark: [], on: true, depth: 0 });
  let out;
  try { out = renderExportImage(); } finally { rec.on = false; }
  const { offscreen, workspace, exportQuality } = out;
  const W = offscreen.width, H = offscreen.height;
  const sw = { x: W - Math.round(250 * workspace.exportScale), y: H - Math.round(106 * workspace.exportScale), w: Math.round(200 * workspace.exportScale), h: Math.round(56 * workspace.exportScale) };
  const px = offscreen.getContext('2d').getImageData(sw.x, sw.y, sw.w, sw.h).data;
  return { W, H, scale: workspace.exportScale, sw, swPixels: Array.from(px.filter((_, i) => i % 16 === 0)), png: offscreen.toDataURL('image/png'), jpg: offscreen.toDataURL(workspace.exportType, exportQuality).length, boxes: rec.boxes, logo: rec.logo, swipe: rec.swipe, wordmark: rec.wordmark };
}`;

const hit = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
const LOGO_ALWAYS_LEFT = new Set(['player-stat-line']);
// Owner decision 2026-11-30: logo top-right with swipe, for exactly these four
// templates (their references); an exception to SM-02. Every other template
// still has to move the mark top-left when the button is on.
const LOGO_RIGHT_WITH_SWIPE = new Set(['stat-table', 'bullets-photo', 'three-up', 'power-rankings', 'listicle-type-1']); // listicle-type-1: owner decision 2026-12-04
const NO_ES_MARK = new Set(['double-entity-quote', 'team-record']); // these templates carry no ES mark (wordmark / none)
const summary = [];
for (const type of TYPES) {
  for (const variant of ['plain', 'long']) {
    await ev(`__setType(${JSON.stringify(type)})`);
    await ev(`(${CONTENT})(${JSON.stringify(type)}, ${JSON.stringify(variant)})`);
    const off = await ev(`(${RENDER})(false)`);
    const on = await ev(`(${RENDER})(true)`);
    const id = `${type} ${variant}`;
    if (SHOTS) {
      fs.writeFileSync(path.join(SHOTS, `${type}--${variant}--before-off.png`), Buffer.from(off.png.split(',')[1], 'base64'));
      fs.writeFileSync(path.join(SHOTS, `${type}--${variant}--after-on.png`), Buffer.from(on.png.split(',')[1], 'base64'));
    }
    // Button drawn only when on, at the brand position.
    ok(off.swipe.length === 0, `${id}: no swipe button when off`);
    ok(on.swipe.length === 1, `${id}: one swipe button when on (got ${on.swipe.length})`);
    const b = on.swipe[0] || {};
    ok(b.x === on.sw.x && b.y === on.sw.y && b.w === on.sw.w && b.h === on.sw.h, `${id}: swipe at bottom-right 50px in, 200x56 (${JSON.stringify(b)})`);
    // Export carries it: the button area changes between off and on.
    let diff = 0;
    for (let i = 0; i < on.swPixels.length; i += 1) if (Math.abs(on.swPixels[i] - off.swPixels[i]) > 24) diff += 1;
    ok(diff / on.swPixels.length > 0.2, `${id}: export shows the button (${Math.round(100 * diff / on.swPixels.length)}% of its area changed)`);
    ok(on.jpg > 1000 && on.png.length > 1000, `${id}: PNG and JPG exports made`);
    // ES mark: top-right off, top-left on.
    const m = Math.round(50 * on.scale);
    if (!NO_ES_MARK.has(type) && !(type.includes('quote') && type !== 'twitter-quote' && variant === 'plain')) {
      ok(on.logo.length === 1, `${id}: ES mark drawn once when on (got ${on.logo.length})`);
      if (LOGO_RIGHT_WITH_SWIPE.has(type)) ok(on.logo[0] && Math.round(on.logo[0].x + on.logo[0].w) === on.W - m && Math.round(on.logo[0].y) === m, `${id}: ES mark top-right with swipe (owner decision 2026-11-30) (${JSON.stringify(on.logo[0])})`);
      else ok(on.logo[0] && Math.round(on.logo[0].x) === m && Math.round(on.logo[0].y) === m, `${id}: ES mark top-left with swipe (${JSON.stringify(on.logo[0])})`);
      if (!LOGO_ALWAYS_LEFT.has(type)) ok(off.logo[0] && Math.round(off.logo[0].x + off.logo[0].w) === off.W - m, `${id}: ES mark top-right without swipe (${JSON.stringify(off.logo[0])})`);
    }
    // Nothing collides with the button, the mark or the wordmark.
    for (const [label, r] of [['on', on], ['off', off]]) {
      const keep = [...r.swipe.map(x => ['swipe button', x]), ...r.logo.map(x => ['ES mark', x]), ...r.wordmark.map(x => ['wordmark', x])];
      for (const [name, box] of keep) {
        const bad = r.boxes.filter(c => hit(c, box));
        ok(!bad.length, `${id} (${label}): ${bad.length} drawn box(es) overlap the ${name}: ${JSON.stringify(bad.slice(0, 2))}`);
      }
      for (let i = 0; i < keep.length; i += 1) for (let j = i + 1; j < keep.length; j += 1) ok(!hit(keep[i][1], keep[j][1]), `${id} (${label}): ${keep[i][0]} overlaps ${keep[j][0]}`);
    }
    summary.push(`${id}: boxes ${on.boxes.length}, logo ${on.logo.length ? 'left' : '-'}, swipe ok`);
  }
}

// ─── Carousel defaults ─────────────────────────────────────────────────────
const carousel = await ev(`(async () => {
  const slides = instagramSlideStates;
  const fill = (i, text) => { switchInstagramSlide(i); const s = state; s.postType = 'cover'; s.lines = text ? [text] : []; s.photo = null; s.swipeMode = 'auto'; saveTextContext(); };
  [0, 1, 2, 3, 4].forEach(i => fill(i, ''));
  const states = () => { applyCarouselSwipeDefaults(); return slides.map(s => s.swipeButton); };
  const out = {};
  fill(0, 'One');
  out.single = states();
  fill(1, 'Two'); fill(2, 'Three');
  out.three = states();
  // Manual: turn slide 2 (index 1) off with the real toggle.
  switchInstagramSlide(1); flushPendingRender?.(); syncSwipeButtonControls();
  const toggle = document.getElementById('swipe-button-toggle');
  out.toggleShownOn = toggle.getAttribute('aria-checked');
  toggle.click();
  out.afterToggle = [state.swipeMode, state.swipeButton];
  fill(3, 'Four');
  out.four = states();
  switchInstagramSlide(1); toggle.click();
  out.backToAuto = [state.swipeMode, state.swipeButton];
  // Template switch keeps the slide's swipe (manual on the last slide).
  switchInstagramSlide(3); toggle.click();
  out.lastManual = [state.swipeMode, state.swipeButton];
  await __setType('quote'); await __setType('cover');
  out.lastAfterSwitch = [state.swipeMode, state.swipeButton];
  toggle.click();
  // Export all: each slide's export carries its own button.
  const rec = window.__rec;
  out.exportAll = [0, 1, 2, 3].map(i => { switchInstagramSlide(i); Object.assign(rec, { swipe: [], logo: [], boxes: [], wordmark: [], on: true, depth: 0 }); try { renderExportImage(); } finally { rec.on = false; } return rec.swipe.length; });
  // Removing slides goes back to a single post: off.
  [1, 2, 3].forEach(i => fill(i, ''));
  out.backToSingle = states();
  return out;
})()`);
const fmt = a => JSON.stringify(a);
// Every carousel slide state (10 since 2026-12-05, was 5): the rest stay off.
const slidesOf = head => [...head, ...Array(Math.max(0, carousel.single.length - head.length)).fill('none')];
ok(carousel.single.length === 10, `the carousel has 10 slide states (${carousel.single.length})`);
ok(fmt(carousel.single) === fmt(slidesOf([])), `single post: off (${fmt(carousel.single)})`);
ok(fmt(carousel.three) === fmt(slidesOf(['dark', 'dark', 'none'])), `3 slides: on, on, off (${fmt(carousel.three)})`);
ok(carousel.toggleShownOn === 'true', 'toggle shows the carousel default (on)');
ok(fmt(carousel.afterToggle) === fmt(['manual', 'none']), `toggle off = manual (${fmt(carousel.afterToggle)})`);
ok(fmt(carousel.four) === fmt(slidesOf(['dark', 'none', 'dark', 'none'])), `4 slides with slide 2 off by hand (${fmt(carousel.four)})`);
ok(fmt(carousel.backToAuto) === fmt(['auto', 'dark']), `toggle back to the default = automatic (${fmt(carousel.backToAuto)})`);
ok(fmt(carousel.lastManual) === fmt(['manual', 'dark']), `last slide on by hand (${fmt(carousel.lastManual)})`);
ok(fmt(carousel.lastAfterSwitch) === fmt(['manual', 'dark']), `template switch keeps the slide's swipe (${fmt(carousel.lastAfterSwitch)})`);
ok(fmt(carousel.exportAll) === fmt([1, 1, 1, 0]), `Export all: slides 1-3 carry the button, the last does not (${fmt(carousel.exportAll)})`);
ok(fmt(carousel.backToSingle) === fmt(slidesOf([])), `back to a single post: off (${fmt(carousel.backToSingle)})`);

// ─── Saved work, other workspaces, size pack, AI ────────────────────────────
const misc = await ev(`(async () => {
  const out = {};
  const legacy = {}; normalizeRestoredSwipe(legacy, { swipeButton: 'dark', lines: ['x'] });
  const fresh = {}; normalizeRestoredSwipe(fresh, { swipeButton: 'none', swipeMode: 'auto' });
  out.legacy = legacy.swipeMode; out.fresh = fresh.swipeMode || 'untouched';
  // A saved carousel round-trips through the autosave encoding (plain JSON of the slide states).
  switchInstagramSlide(0); state.lines = ['Saved']; state.swipeMode = 'manual'; state.swipeButton = 'dark'; saveTextContext();
  const copy = JSON.parse(JSON.stringify(cloneDesignValue(state)));
  out.roundTrip = [copy.swipeMode, copy.swipeButton];
  state.swipeMode = 'auto'; state.lines = []; saveTextContext(); applyCarouselSwipeDefaults();
  // Size pack (single slide with the button on by hand).
  switchInstagramSlide(0); state.lines = ['Size Pack']; state.photo = await __P; state.swipeMode = 'manual'; state.swipeButton = 'dark'; saveTextContext();
  await __setType('stats-single-ent');
  const rec = window.__rec;
  const origDraw = window.drawCanvas;
  const drawn = []; window.drawCanvas = function (...a) { drawn.push(state.swipeButton); return origDraw.apply(this, a); };
  let items = [];
  try { items = FrameUpSizePack.buildPack(); } finally { window.drawCanvas = origDraw; }
  out.pack = { methods: items.map(i => i.target.id + ':' + i.method), drawn, stateAfter: state.swipeButton };
  await __setType('cover');
  // YouTube / Newsletter never draw it.
  out.otherWs = [];
  for (const ws of ['youtube', 'newsletter']) {
    activateWorkspace(ws); state.swipeButton = 'dark';
    Object.assign(rec, { swipe: [], logo: [], boxes: [], wordmark: [], on: true, depth: 0 });
    try { renderExportImage(); } finally { rec.on = false; }
    out.otherWs.push(rec.swipe.length);
    state.swipeButton = 'none';
  }
  activateWorkspace('instagram');
  [0, 1, 2, 3, 4].forEach(i => { switchInstagramSlide(i); state.lines = []; state.photo = null; state.swipeMode = 'auto'; saveTextContext(); });
  switchInstagramSlide(0);
  // AI: a single Generate design follows the default (off), a set marks all but the last.
  await FrameUpSpec.apply({ postType: 'cover', lines: ['Generated', 'Design'] });
  out.aiSingle = [state.swipeMode, (applyCarouselSwipeDefaults(), state.swipeButton)];
  const seen = [];
  const origExport = window.renderExportImage;
  window.renderExportImage = function (...a) { seen.push(state.swipeButton); return origExport.apply(this, a); };
  const origUrl = URL.createObjectURL; URL.createObjectURL = () => 'blob:qa';
  const origClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () {};
  try { await FrameUpSpec.exportSet([{ postType: 'cover', lines: ['One'] }, { postType: 'quote', lines: ['Two'] }, { postType: 'stats-single-ent', lines: ['Three'] }], 'qa-set'); }
  finally { window.renderExportImage = origExport; URL.createObjectURL = origUrl; HTMLAnchorElement.prototype.click = origClick; }
  out.aiSet = seen;
  state.lines = []; state.swipeMode = 'auto'; saveTextContext();
  return out;
})()`);
ok(misc.legacy === 'manual', 'work saved before swipe modes keeps its swipe as saved');
ok(misc.fresh === 'untouched', 'new saves keep their mode');
ok(fmt(misc.roundTrip) === fmt(['manual', 'dark']), `saved slide keeps mode and button (${fmt(misc.roundTrip)})`);
ok(fmt(misc.pack.drawn) === fmt(['dark', 'none']) && misc.pack.stateAfter === 'dark', `size pack: feed / square from the design with the button, story / X / YouTube from one without, state restored (${fmt(misc.pack)})`);
ok(fmt(misc.otherWs) === fmt([0, 0]), `YouTube / Newsletter never draw it (${fmt(misc.otherWs)})`);
ok(fmt(misc.aiSingle) === fmt(['auto', 'none']), `Generate design on a single post: automatic, off (${fmt(misc.aiSingle)})`);
ok(fmt(misc.aiSet) === fmt(['dark', 'dark', 'none']), `Generate set export: on, on, off (${fmt(misc.aiSet)})`);

ok(!errors.length, `no page errors: ${errors.slice(0, 3).join(' | ')}`);
chrome.close();
server.close();
if (fails.length) {
  console.log(`swipe all ig: ${fails.length} of ${checks} checks failed`);
  fails.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log(`swipe all ig: ${checks} checks passed (${TYPES.length} templates x 2 contents x off/on)`);
