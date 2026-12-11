// The Social carousel holds 10 slides (owner, 2026-12-05; it held 5), in the
// real editor (index.html) in headless Chrome. /api/* is stubbed (no AI, no
// Supabase, no network); the briefs and names are synthetic.
//   - the editor has MAX_INSTAGRAM_SLIDES (10) slide states, the same number
//     as frameup-rules.js LIST.maxSlides; a fresh editor shows one slide
//     button plus "Add a slide" (no empty ten-wide strip);
//   - a 7-slide brief fills slides 1-7 in order (slide 1 from the options,
//     slots 1-6 from data.slides); a stale slide 9 from an earlier draft is
//     cleared, with "Put it back"; the strip shows 7 buttons plus Add;
//   - the slide buttons, Previous / Next and Add navigate; Next stops at the
//     last slide in use; an empty slide opened with Add hides again when left;
//   - "Export all 7 slides" downloads every filled slide, in order;
//   - ten buttons fit at 375, 1024 and 1280: only the numbers scroll; Previous,
//     Next, Add and the slide menu stay whole inside the bar and the canvas card
//     (a full carousel at 1024 pushed them out before);
//   - autosave + reload brings the 7 slides back; a 10-slide carousel
//     round-trips; a 5-slide draft (saved before the change) opens, and the
//     slides after it are emptied.
// Run: node scripts/check-carousel-10.mjs  (skips without Chrome)
//   CAROUSEL_SHOTS=<dir> saves the bottom bar at 7 slides and at 10 (375 / 1024).
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('carousel 10: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('carousel 10: skipped (needs Node with WebSocket)'); process.exit(0); }

// ─── A synthetic 7-slide brief (tennis; nothing from the owner's examples) ──
const SLIDE_COUNT = 7;
const pillsFor = n => [`Serve Week`, `Card ${n} Of ${SLIDE_COUNT}`];
const cover = (n, id) => ({ template: 'cover', label: 'Cover Image', why: 'The headline over a photo', layout: 'stagger', fields: { pills: pillsFor(n) }, lines: pillsFor(n), listicle: null, sport: 'Tennis', team: '', warnings: [], source: 'rules', id, rank: 0 });
const BRIEF = Array.from({ length: SLIDE_COUNT }, (_, i) => (i === 0 ? 'cover: serve week' : `slide ${i}: card ${i + 1} of ${SLIDE_COUNT}`)).join('\n');

let calls = 0;
const api = async (req, url, body) => {
  if (url.pathname !== '/api/brief-design') return null;
  // Only the design call (the AI-layouts follow-up gets the default reply).
  if (body?.mode && body.mode !== 'design') return null;
  calls += 1;
  // A reply that skips a slot (slots 1, 2, 4): slot 3 must not keep an earlier design.
  if (/skip a slot/.test(body?.brief || '')) return { status: 200, delay: 200, body: {
    options: [cover(1, 'gap-0')],
    slides: [1, 2, 4].map(slot => ({ n: slot + 1, slot, title: `GAP ${slot + 1}`, option: { ...cover(slot + 1, `gap-s${slot + 1}`), fields: { pills: ['Gap Run', `Slot ${slot + 1}`] }, lines: ['Gap Run', `Slot ${slot + 1}`] } })),
    slideCount: 5, photos: [{ url: '/__qa/photo/p-1.svg', title: 'A player' }], tweets: [], subject: 'A player', notes: [], engine: 'ai', ms: 200, costUsd: 0.001,
  } };
  return { status: 200, delay: 200, body: {
    options: [cover(1, 'c10-0')],
    slides: Array.from({ length: SLIDE_COUNT - 1 }, (_, i) => ({ n: i + 2, slot: i + 1, title: `CARD ${i + 2}`, option: cover(i + 2, `c10-s${i + 2}`) })),
    slideCount: SLIDE_COUNT, photos: [{ url: '/__qa/photo/p-1.svg', title: 'A player' }], tweets: [], subject: 'A player', notes: [], engine: 'ai', ms: 200, costUsd: 0.001,
  } };
};
const extra = url => (/^\/__qa\/photo\/[a-z0-9-]+\.svg$/.test(url.pathname) ? { type: 'image/svg+xml', body: figureSvg({ pose: 'bust', cutout: false }) } : null);
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://*.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'];
const failures = [];
let checks = 0;
const expect = (ok, what) => { checks += 1; if (!ok) failures.push(what); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(120); } return false; };
// 'ok' when the element shows whole: inside the window and every clipping parent.
const clipOf = sel => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return 'missing';
  const r = el.getBoundingClientRect();
  if (!r.width || el.closest('[hidden]') || getComputedStyle(el).visibility === 'hidden') return 'not shown';
  if (r.left < -1 || r.right > innerWidth + 1) return 'off screen ' + Math.round(r.left) + '-' + Math.round(r.right);
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const b = p.getBoundingClientRect();
    if (r.left < b.left - 1 || r.right > b.right + 1) return 'clipped by ' + (p.id || p.className.split(' ')[0]);
  }
  return 'ok';
})()`;
const editorReady = `document.readyState === 'complete' && Boolean(window.FrameUpSpec) && Boolean(window.FrameUpAutosave) && document.body.dataset.currentPage === 'instagram'`;

async function boot() {
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(BRIEF_BOX);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html#instagram` });
}
async function settle() {
  if (!await waitFor(editorReady, 30000)) throw new Error('the editor did not load: ' + await evaluate('location.href'));
  await evaluate(`window.FrameUpAutosave.restored.then(() => true)`);
  await sleep(900);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);
}
const shownButtons = `[...document.querySelectorAll('[data-carousel-slide]')].filter(b => !b.hidden && b.offsetParent !== null).map(b => Number(b.dataset.carouselSlide))`;
const addShown = `(() => { const a = document.querySelector('[data-carousel-add]'); return Boolean(a && !a.hidden && a.offsetParent !== null); })()`;
const linesOf = i => `JSON.stringify(instagramSlideStates[${i}].lines)`;
const setText = text => `(() => { const t = document.getElementById('pill-text'); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); flushPendingTextChange(); return true; })()`;

const SHOTS = process.env.CAROUSEL_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
async function shot(name) {
  if (!SHOTS) return;
  const r = await evaluate(`(() => { const b = document.querySelector('.carousel-workspace-nav')?.closest('.canvas-bottom-actions') || document.querySelector('.carousel-workspace-nav'); const x = b.getBoundingClientRect(); return { x: Math.max(0, x.left - 8), y: Math.max(0, x.top - 8), width: x.width + 16, height: x.height + 16, scale: 2 }; })()`);
  const out = await send('Page.captureScreenshot', { format: 'png', clip: r });
  if (out.result?.data) fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(out.result.data, 'base64'));
}

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await boot();
  await settle();

  // ── Ten slide states, one constant, a tidy strip.
  expect(await evaluate(`instagramSlideStates.length === 10 && MAX_INSTAGRAM_SLIDES === 10 && window.FrameUpRules.LIST.maxSlides === MAX_INSTAGRAM_SLIDES`), 'setup: 10 slide states, matching FrameUpRules.LIST.maxSlides');
  expect(await evaluate(`document.querySelectorAll('[data-carousel-slide]').length === 10`), 'setup: a button exists for each of the 10 slides');
  expect(await evaluate(`JSON.stringify(${shownButtons}) === '[0]'`) && await evaluate(addShown), `fresh editor: only slide 1 and "Add a slide" show (shown: ${await evaluate(`JSON.stringify(${shownButtons})`)})`);
  expect(await evaluate(`document.getElementById('carousel-slide-next').disabled === true`), 'fresh editor: Next is off with one slide');

  // An earlier draft left slide 9 filled: it must be cleared by the 7-slide brief.
  await evaluate(`(switchInstagramSlide(8), true)`);
  await evaluate(setText('OLD SLIDE NINE'));
  await evaluate(`(switchInstagramSlide(0), true)`);
  expect(await evaluate(`JSON.stringify(${shownButtons}) === '[0,1,2,3,4,5,6,7,8]'`), 'stale draft: slides up to the last one in use show (9)');

  // ── A 7-slide brief through the brief panel.
  await waitFor(`Boolean(document.querySelector('.fu-brief'))`, 8000);
  await evaluate(`(() => { document.querySelector('.fu-brief__launch')?.click(); const b = document.getElementById('fu-brief-input'); b.focus(); b.value = ${JSON.stringify(BRIEF)}; b.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.fu-brief-dock [data-brief="go"]').click(); return true; })()`);
  const ready = `!document.querySelector('.fu-brief__result').hidden && !document.querySelector('.fu-brief').classList.contains('is-busy')`;
  expect(await waitFor(ready, 20000), 'brief: ready');
  expect(calls === 1, `brief: one server call (${calls})`);
  await waitFor(`activeInstagramSlide === 0`, 6000);
  for (let i = 0; i < SLIDE_COUNT; i += 1) {
    expect(await evaluate(`instagramSlideStates[${i}].postType === 'cover' && ${linesOf(i)} === ${JSON.stringify(JSON.stringify(pillsFor(i + 1)))}`), `brief: slide ${i + 1} holds its own copy, verbatim (${await evaluate(linesOf(i))})`);
  }
  expect(await evaluate(`[7, 8, 9].every(i => instagramSlideIsBlank(instagramSlideStates[i]))`), 'brief: slides 8-10 are empty (the stale slide 9 was cleared)');
  expect(await evaluate(`/Slide 9 still held an earlier design/.test(document.querySelector('.fu-brief__note--act')?.textContent || '') && Boolean(document.querySelector('[data-brief-note="putback"]'))`), 'brief: the panel says slide 9 was cleared, with "Put it back"');
  expect(await evaluate(`JSON.stringify(${shownButtons}) === '[0,1,2,3,4,5,6]'`) && await evaluate(addShown), `strip: 7 slide buttons plus Add (shown: ${await evaluate(`JSON.stringify(${shownButtons})`)})`);
  expect(await evaluate(`[0,1,2,3,4,5,6].every(i => document.querySelector('[data-carousel-slide="' + i + '"]').classList.contains('has-content'))`), 'strip: slides 1-7 carry the content dot');

  await shot('strip-7-1440');
  // ── Navigation.
  for (const i of [3, 6, 1]) {
    await evaluate(`(document.querySelector('[data-carousel-slide="${i}"]').click(), true)`);
    expect(await waitFor(`activeInstagramSlide === ${i} && JSON.stringify(state.lines) === ${JSON.stringify(JSON.stringify(pillsFor(i + 1)))}`, 3000), `nav: the slide ${i + 1} button opens slide ${i + 1}`);
  }
  await evaluate(`(document.querySelector('[data-carousel-slide="6"]').click(), true)`);
  expect(await evaluate(`document.getElementById('carousel-slide-next').disabled === true`), 'nav: Next stops at slide 7, the last in use');
  await evaluate(`(document.getElementById('carousel-slide-previous').click(), true)`);
  expect(await evaluate(`activeInstagramSlide === 5`), 'nav: Previous goes back to slide 6');
  await evaluate(`(document.getElementById('carousel-slide-next').click(), true)`);
  expect(await evaluate(`activeInstagramSlide === 6`), 'nav: Next goes to slide 7');
  await evaluate(`(document.querySelector('[data-carousel-add]').click(), true)`);
  expect(await evaluate(`activeInstagramSlide === 7 && JSON.stringify(${shownButtons}) === '[0,1,2,3,4,5,6,7]'`), 'add: "Add a slide" opens slide 8 and shows its button');
  await evaluate(`(document.querySelector('[data-carousel-slide="0"]').click(), true)`);
  expect(await evaluate(`activeInstagramSlide === 0 && JSON.stringify(${shownButtons}) === '[0,1,2,3,4,5,6]'`), 'add: the empty slide 8 hides again once left');

  // ── Export all 7.
  await evaluate(`(() => { window.__downloads = []; saveCanvasDownload = (canvas, filename, type, quality, done) => { window.__downloads.push({ filename, slide: activeInstagramSlide, w: canvas.width, h: canvas.height }); done(null); }; return true; })()`);
  await evaluate(`(requestExport(), true)`);
  expect(await waitFor(`[...document.querySelectorAll('button')].some(b => /^Export all 7 slides$/.test(b.textContent.trim()))`, 4000), 'export: the dialog offers "Export all 7 slides"');
  await evaluate(`([...document.querySelectorAll('button')].find(b => /^Export all 7 slides$/.test(b.textContent.trim())).click(), true)`);
  expect(await waitFor(`window.__downloads.length === 7`, 12000), `export: 7 files downloaded (${await evaluate('window.__downloads.length')})`);
  expect(await evaluate(`JSON.stringify(window.__downloads.map(d => d.slide)) === '[0,1,2,3,4,5,6]' && window.__downloads.every(d => d.w === 1080 && d.h === 1350)`), `export: slides 1-7 in order, 1080 x 1350 (${await evaluate('JSON.stringify(window.__downloads.map(d => d.slide))')})`);
  await waitFor(`activeInstagramSlide === 0`, 3000);

  // ── Reload: the 7 slides come back.
  await evaluate(`window.FrameUpAutosave.saveNow().then(() => true)`);
  await send('Page.reload', {});
  await sleep(500);
  await settle();
  for (let i = 0; i < SLIDE_COUNT; i += 1) expect(await evaluate(`${linesOf(i)} === ${JSON.stringify(JSON.stringify(pillsFor(i + 1)))}`), `reload: slide ${i + 1} is back as it was`);
  expect(await evaluate(`[7, 8, 9].every(i => instagramSlideIsBlank(instagramSlideStates[i]))`), 'reload: slides 8-10 are still empty');
  expect(await evaluate(`JSON.stringify(${shownButtons}) === '[0,1,2,3,4,5,6]'`), 'reload: the strip shows 7 slides');

  // ── On a phone with 7 slides and slide 1 open, Previous, Next and Add stay in view (only the numbers scroll).
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  await evaluate(`(switchInstagramSlide(0), true)`);
  await sleep(200);
  for (const [sel, name] of [['#carousel-slide-previous', 'Previous'], ['#carousel-slide-next', 'Next'], ['[data-carousel-add]', 'Add a slide']]) {
    const v = await evaluate(clipOf(sel));
    expect(v === 'ok', `7 slides at 375: ${name} is fully in view (${v})`);
  }
  await shot('strip-7-375-first');
  await send('Emulation.clearDeviceMetricsOverride', {});
  await sleep(300);

  // ── A full 10-slide carousel round-trips.
  for (const i of [7, 8, 9]) { await evaluate(`(switchInstagramSlide(${i}), true)`); await evaluate(setText(`EXTRA ${i + 1}`)); }
  await evaluate(`(switchInstagramSlide(0), true)`);
  expect(await evaluate(`JSON.stringify(${shownButtons}) === '[0,1,2,3,4,5,6,7,8,9]'`) && !await evaluate(addShown), 'ten: all 10 buttons show and "Add a slide" hides when the carousel is full');
  await evaluate(`window.FrameUpAutosave.saveNow().then(() => true)`);
  await send('Page.reload', {});
  await sleep(500);
  await settle();
  expect(await evaluate(`[7, 8, 9].every(i => instagramSlideStates[i].lines[0] === 'EXTRA ' + (i + 1))`) && await evaluate(`${linesOf(0)} === ${JSON.stringify(JSON.stringify(pillsFor(1)))}`), 'ten: a 10-slide carousel comes back after a reload');

  // ── Ten buttons fit a phone: the strip scrolls inside itself, the page never does.
  for (const width of [375, 1024, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 812, deviceScaleFactor: 1, mobile: width < 768 });
    await sleep(400);
    const fit = await evaluate(`(() => { const sw = document.querySelector('.carousel-slide-switcher'); const r = sw.getBoundingClientRect(); return { page: document.scrollingElement.scrollWidth, w: innerWidth, left: Math.round(r.left), right: Math.round(r.right) }; })()`);
    if (width === 375) {
      await evaluate(`(document.querySelector('[data-carousel-slide="9"]').click(), true)`);
      const seen = await evaluate(`(() => { const sw = document.querySelector('.carousel-slide-switcher').getBoundingClientRect(); const b = document.querySelector('[data-carousel-slide="9"]').getBoundingClientRect(); return b.left >= sw.left - 1 && b.right <= sw.right + 1; })()`);
      expect(await evaluate('activeInstagramSlide === 9') && seen, 'ten at 375: opening slide 10 scrolls its button into view');
    }
    // Nothing in the bar is pushed out of the dock or the canvas card (seen at 1024 with 10 slides).
    for (const [sel, name] of [['#carousel-slide-previous', 'Previous'], ['#carousel-slide-next', 'Next'], ['.fu-slide-menu__btn', 'the slide menu']]) {
      const v = await evaluate(clipOf(sel));
      expect(v === 'ok', `ten at ${width}: ${name} is fully in view (${v})`);
    }
    await shot(`strip-10-${width}`);
    expect(fit.page <= fit.w + 1 && fit.left >= -1 && fit.right <= fit.w + 1, `ten at ${width}: the slide strip stays on screen (${JSON.stringify(fit)})`);
  }
  await send('Emulation.clearDeviceMetricsOverride', {});
  await evaluate(`(switchInstagramSlide(0), true)`);
  await sleep(300);

  // ── A draft saved with 5 slides (before the change) still opens.
  const opened = await evaluate(`(async () => { const snap = window.FrameUpAutosave.cloudSnapshot(); const payload = JSON.parse(JSON.stringify(snap.payload)); payload.editor.states.instagram = payload.editor.states.instagram.slice(0, 5); payload.editor.activeInstagramSlide = 0; await window.FrameUpAutosave.applyCloudPayload(payload); return true; })()`).catch(e => String(e));
  expect(opened === true, `old draft: a 5-slide draft opens (${opened})`);
  await sleep(700);
  expect(await evaluate(`[0,1,2,3,4].every(i => JSON.stringify(instagramSlideStates[i].lines) === JSON.stringify(${JSON.stringify(Array.from({ length: 5 }, (_, i) => pillsFor(i + 1)))}[i]))`), 'old draft: its 5 slides are restored');
  expect(await evaluate(`[5,6,7,8,9].every(i => instagramSlideIsBlank(instagramSlideStates[i]))`), 'old draft: slides 6-10 from the design open before are emptied');
  expect(await evaluate(`JSON.stringify(${shownButtons}) === '[0,1,2,3,4]'`), 'old draft: the strip shows 5 slides');

  // ── A reply that skips slot 3: the earlier design on slide 4 is cleared, with "Put it back".
  expect(await evaluate(`!instagramSlideIsBlank(instagramSlideStates[3])`), 'gap: slide 4 holds an earlier design before the brief');
  await evaluate(`(() => { document.querySelector('.fu-brief [data-brief="edit"]')?.click(); document.querySelector('.fu-brief__launch')?.click(); const b = document.getElementById('fu-brief-input'); b.focus(); b.value = ${JSON.stringify('cover: skip a slot\nslide 1: two\nslide 2: three\nslide 3: five')}; b.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.fu-brief-dock [data-brief="go"]').click(); return true; })()`);
  expect(await waitFor(`!document.querySelector('.fu-brief__result').hidden && !document.querySelector('.fu-brief').classList.contains('is-busy') && /Gap Run/.test(JSON.stringify(instagramSlideStates[4].lines))`, 20000), 'gap: the second brief is ready');
  expect(await evaluate(`instagramSlideIsBlank(instagramSlideStates[3])`), `gap: the skipped slide 4 no longer holds the earlier design (${await evaluate(linesOf(3))})`);
  expect(await evaluate(`[1, 2, 4].every(i => instagramSlideStates[i].lines[1] === 'Slot ' + (i + 1))`), 'gap: slides 2, 3 and 5 hold the new copy');
  expect(await evaluate(`/Slide 4 still held an earlier design/.test(document.querySelector('.fu-brief__note--act')?.textContent || '')`), `gap: the panel says slide 4 was cleared (${await evaluate(`document.querySelector('.fu-brief__note--act')?.textContent || ''`)})`);

  expect(!errors.length, `no page errors (${errors.slice(0, 3).join(' | ')})`);
} catch (error) {
  failures.push('crashed: ' + (error.stack || error.message || error));
} finally {
  browser.close();
  server.close();
}
if (failures.length) {
  exitCode = 1;
  console.log(`carousel 10: ${failures.length} of ${checks} checks failed`);
  failures.forEach(f => console.log('  FAIL ' + f));
} else {
  console.log(`carousel 10: ${checks} checks passed`);
}
process.exit(exitCode);
