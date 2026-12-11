// Swap photo on templates that draw photos without one main photo (audit X3),
// in real headless Chrome (/api/* stubbed: no AI, no Supabase, no network):
//   Head-to-Head: Swap photo opens a Top / Bottom menu; each side takes the
//     next checked photo of its own person; the other side stays; the
//     "Different photo" chip swaps the subject's side with no server call;
//   Two-Person Quote whose subject is side b: the chip swaps the bottom photo;
//     one photo per person: Swap photo is not shown (main's rule: an action
//     that can't run is hidden, a greyed button reads as broken);
//   Three-Up: Swap photo opens the template fields with the first panel's ES
//     Image Pool search; the chip does the same with no server call;
//   Multiple Tweets: Swap photo puts each checked photo behind the posts, then
//     clears the backdrop;
//   the side menu fits at 1440, 1024, 768 and 375, light and dark; no page errors.
// Review fixes (2026-12-10):
//   a side photo that fails to load shows "could not be loaded", leaves both
//     sides as they were, and the next Bottom click skips it;
//   the chip on a design whose subject is on neither side says so (no swap,
//     the brief keeps its photo);
//   a Head-to-Head brief switched by hand to Three-Up: "different photo" in
//     Edit with AI opens the Three-Up panel picker (not the brief's Swap photo).
// Run: node scripts/check-brief-photo-slots.mjs  (skips without Chrome)
//   PHOTO_SHOTS=<dir> saves screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('brief photo slots: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('brief photo slots: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.PHOTO_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const photo = (who, n) => ({ url: `/__qa/photo/p-${who}-${n}.svg`, title: who, verified: true, sourceUrl: `https://image-cdn.essentiallysports.com/${who}-${n}.jpg` });
const withIds = list => list.map((option, rank) => ({ ...option, id: `brief-qa-${rank}`, rank }));
const H2H_FIELDS = { headline: 'Mahomes vs Allen', a: { name: 'Patrick Mahomes', stats: [{ value: '320', label: 'YDS' }, { value: '3', label: 'TD' }, { value: '1', label: 'INT' }, { value: '110', label: 'RTG' }] }, b: { name: 'Josh Allen', stats: [{ value: '290', label: 'YDS' }, { value: '2', label: 'TD' }, { value: '0', label: 'INT' }, { value: '105', label: 'RTG' }] } };
// The lines the server sends with the fields (es-generate.js checkFields), so
// the canvas shows these players (Edit with AI reads the canvas).
const H2H_LINES = createRequire(import.meta.url)('../netlify/functions/es-generate.js').briefKit.checkFields('stats-double-ent', H2H_FIELDS).lines;
const QUOTE_FIELDS = { a: { quote: 'We just keep winning', name: 'Patrick Mahomes', context: '' }, b: { quote: 'Our time is coming', name: 'Josh Allen', context: '' } };
const TWEET = n => ({ url: `https://x.com/espn/status/12345678${n}`, authorName: 'ESPN', handle: 'espn', text: `Post number ${n} about the game tonight.`, dateLabel: 'Dec 4, 2026', metrics: '', avatarDataUrl: '', avatarUrl: '', verified: true });

let mode = 'h2h';
const missing = (who, n) => ({ url: `/__qa/missing/p-${who}-${n}.svg`, title: who, verified: true, sourceUrl: `https://image-cdn.essentiallysports.com/${who}-${n}-gone.jpg` });
let calls = [];
const api = async (req, url, body) => {
  if (url.pathname !== '/api/brief-design') return null;
  calls.push(body);
  if (body?.mode === 'edit') return { status: 200, body: { ok: false, reply: 'Nothing changed.', ops: [], kind: 'none', engine: 'rules', tier: 'free', costUsd: 0, ms: 1 } };
  if (mode === 'h2h') {
    return { status: 200, delay: 200, body: { options: withIds([{ template: 'stats-double-ent', label: 'Head-to-Head Stats', why: 'Both players, the same four stats', layout: 'default', fields: H2H_FIELDS, lines: H2H_LINES, listicle: null, sport: 'NFL', team: '', warnings: [], source: 'ai' }]),
      photos: [photo('mahomes', 1), photo('mahomes', 2)], sidePhotos: [{ slot: 'right', who: 'Josh Allen', photos: [photo('allen', 1), photo('allen', 2)] }], tweets: [], subject: 'Patrick Mahomes', notes: [], engine: 'ai', ms: 200, costUsd: 0.002 } };
  }
  if (mode === 'h2h-broken') {
    return { status: 200, delay: 200, body: { options: withIds([{ template: 'stats-double-ent', label: 'Head-to-Head Stats', why: 'Both players, the same four stats', layout: 'default', fields: H2H_FIELDS, lines: H2H_LINES, listicle: null, sport: 'NFL', team: '', warnings: [], source: 'ai' }]),
      photos: [photo('mahomes', 1), photo('mahomes', 2)], sidePhotos: [{ slot: 'right', who: 'Josh Allen', photos: [photo('allen', 1), missing('allen', 9), photo('allen', 2)] }], tweets: [], subject: 'Patrick Mahomes', notes: [], engine: 'ai', ms: 200, costUsd: 0.002 } };
  }
  if (mode === 'h2h-kelce') {
    // The brief's subject is on neither side (the photos are of Kelce).
    return { status: 200, delay: 200, body: { options: withIds([{ template: 'stats-double-ent', label: 'Head-to-Head Stats', why: 'Both players, the same four stats', layout: 'default', fields: H2H_FIELDS, lines: H2H_LINES, listicle: null, sport: 'NFL', team: '', warnings: [], source: 'ai' }]),
      photos: [photo('kelce', 1), photo('kelce', 2)], sidePhotos: [{ slot: 'right', who: 'Josh Allen', photos: [photo('allen', 1)] }], tweets: [], subject: 'Travis Kelce', notes: [], engine: 'ai', ms: 200, costUsd: 0.002 } };
  }
  if (mode === 'quote-b' || mode === 'quote-one') {
    // The brief is about Allen (side b); the plan found one other photo of Mahomes.
    const photos = mode === 'quote-b' ? [photo('allen', 1), photo('allen', 2)] : [photo('allen', 1)];
    return { status: 200, delay: 200, body: { options: withIds([{ template: 'double-entity-quote', label: 'Two-Person Quote', why: 'Both quotes', layout: 'default', fields: QUOTE_FIELDS, lines: [], listicle: null, sport: 'NFL', team: '', warnings: [], source: 'ai' }]),
      photos, sidePhotos: [{ slot: 'right', who: 'Patrick Mahomes', photos: [photo('mahomes', 1)] }], tweets: [], subject: 'Josh Allen', notes: [], engine: 'ai', ms: 200, costUsd: 0.002 } };
  }
  if (mode === 'three') {
    return { status: 200, delay: 200, body: { options: withIds([{ template: 'three-up', label: 'Three-Up Panels', why: 'Who is in or out', layout: 'default', fields: { title: 'THE INJURY REPORT', panels: [{ name: 'Jalen Brown', caption: 'OUT' }, { name: 'Jayson Tatum', caption: 'QUESTIONABLE' }, { name: 'Derrick White', caption: 'IN' }] }, lines: [], listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai' }]),
      photos: [], tweets: [], subject: '', notes: [], engine: 'ai', ms: 200, costUsd: 0.002 } };
  }
  if (mode === 'tweets') {
    return { status: 200, delay: 200, body: { options: withIds([{ template: 'twitter-multi', label: 'Multiple Tweets', why: 'Both posts', layout: 'default', fields: { headline: 'THE REACTION' }, lines: ['THE REACTION'], listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai' }]),
      photos: [photo('crowd', 1), photo('crowd', 2)], tweets: [TWEET(1), TWEET(2)], subject: 'ESPN', notes: [], engine: 'ai', ms: 200, costUsd: 0.002 } };
  }
  return null;
};
const extra = url => {
  const m = url.pathname.match(/^\/__qa\/photo\/([a-z0-9-]+)\.svg$/);
  if (!m) return null;
  return { type: 'image/svg+xml', body: figureSvg({ pose: m[1].endsWith('2') ? 'bust' : 'stand', cutout: false, colour: /allen/.test(m[1]) ? '#00338D' : '#E31837' }) };
};
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://*.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'];
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log('ok  ', what); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(120); } return false; };
const shot = async name => {
  if (!SHOTS) return;
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
};
const setSize = w => send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 500 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 500 });
const typeBrief = text => evaluate(`(() => { const b = document.getElementById('fu-brief-input'); b.focus(); b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const submit = () => evaluate(`(() => { document.querySelector('.fu-brief-dock [data-brief="go"]').click(); return true; })()`);
const resultShown = `!document.querySelector('.fu-brief__result').hidden && !document.querySelector('.fu-brief').classList.contains('is-busy')`;
const idle = `!document.querySelector('.fu-brief').classList.contains('is-busy')`;
const top = `(state.photo?.src || '')`;
const bottom = `(state.entityPhoto2?.src || '')`;
const swap = `document.querySelector('[data-brief="swap"]')`;
const items = `[...document.querySelectorAll('[data-swap-menu] [role="menuitem"]')]`;
const chip = text => evaluate(`(() => { const b = [...document.querySelectorAll('.fu-brief__chip-btn')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
const chips = () => evaluate(`[...document.querySelectorAll('.fu-brief__chip-btn')].map(b => b.textContent.trim())`);
async function design(next, brief) {
  mode = next;
  calls = [];
  await evaluate(`(window.FrameUpBrief.open(), true)`);
  await waitFor(`Boolean(document.getElementById('fu-brief-input')) && !document.querySelector('.fu-brief-dock').hidden`, 4000);
  // A finished session: start a new brief.
  await evaluate(`(() => { const e = document.querySelector('.fu-brief__sent [data-brief="edit"]'); if (e && e.offsetParent) e.click(); return true; })()`);
  await sleep(150);
  await typeBrief(brief);
  await submit();
  return waitFor(resultShown, 15000);
}

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await setSize(1440);
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(BRIEF_BOX);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html#instagram` });
  if (!await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpSpec) && document.body.dataset.currentPage === 'instagram'`, 30000)) throw new Error('the editor did not load');
  await sleep(1200);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);
  await waitFor(`Boolean(window.FrameUpBrief)`, 8000);

  // ── Head-to-Head: a Top / Bottom menu.
  expect(await design('h2h', 'Mahomes vs Allen this season: Patrick Mahomes 320 YDS, 3 TD, 1 INT, 110 RTG; Josh Allen 290 YDS, 2 TD, 0 INT, 105 RTG'), 'h2h: ready');
  expect(await waitFor(`state.postType === 'stats-double-ent' && /mahomes-1/.test(${top}) && /allen-1/.test(${bottom})`, 8000), 'h2h: Mahomes top, Allen bottom (unchanged apply)');
  expect(await evaluate(`!${swap}.hidden && !${swap}.disabled && ${swap}.getAttribute('aria-haspopup') === 'menu'`), 'h2h: Swap photo is on, with a menu');
  await evaluate(`${swap}.click(), true`);
  expect(await waitFor(`!document.querySelector('[data-swap-menu]').hidden && ${swap}.getAttribute('aria-expanded') === 'true'`, 3000), 'h2h: the side menu opens');
  const labels = await evaluate(`${items}.map(b => b.textContent.trim() + (b.disabled ? ' (off)' : ''))`);
  expect(JSON.stringify(labels) === JSON.stringify(['Top: Patrick Mahomes', 'Bottom: Josh Allen']), `h2h: Top / Bottom with the names (${labels.join(' | ')})`);
  expect(await evaluate(`document.activeElement === ${items}[0]`), 'h2h: focus moves into the menu');
  // The menu fits on screen, light and dark, desktop and phone.
  for (const w of [1440, 1024, 768, 375]) {
    for (const theme of ['light', 'dark']) {
      await setSize(w);
      await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply(${JSON.stringify(theme)}) : (document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
      await sleep(400);
      await evaluate(`(() => { if (document.querySelector('[data-swap-menu]').hidden) ${swap}.click(); document.querySelector('[data-swap-menu]').scrollIntoView({ block: 'nearest' }); return true; })()`);
      await sleep(200);
      const fit = await evaluate(`(() => { const m = document.querySelector('[data-swap-menu]'); const r = m.getBoundingClientRect(); const its = [...m.querySelectorAll('[role="menuitem"]')].map(b => b.getBoundingClientRect()); return { shown: !m.hidden && r.width > 100, inside: r.left >= 0 && r.right <= innerWidth + 1, items: its.every(b => b.height >= 40 && b.right <= r.right + 1), label: (() => { const t = document.querySelector('[data-brief="swap"] .fu-brief__act-text'); return t.scrollWidth <= t.clientWidth + 1; })(), hscroll: document.scrollingElement.scrollWidth > innerWidth + 1, menuOnTop: document.elementFromPoint(r.left + r.width / 2, its[1].top + its[1].height / 2)?.closest('[data-swap-menu]') === m }; })()`);
      expect(fit.shown && fit.inside && fit.items && fit.label && !fit.hscroll && fit.menuOnTop, `h2h: the side menu fits at ${w} ${theme} (${JSON.stringify(fit)})`);
      await shot(`h2h-menu-${w}-${theme}`);
    }
  }
  await setSize(1440);
  await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply('light') : (document.documentElement.dataset.theme = 'light'), true)`);
  await sleep(300);
  await evaluate(`(() => { if (document.querySelector('[data-swap-menu]').hidden) ${swap}.click(); return true; })()`);
  // Escape closes it and gives focus back.
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
  expect(await waitFor(`document.querySelector('[data-swap-menu]').hidden && document.activeElement === ${swap}`, 2000), 'h2h: Escape closes the menu, focus back on Swap photo');
  // Bottom: Allen's next photo, Mahomes stays.
  await evaluate(`${swap}.click(), true`);
  await waitFor(`!document.querySelector('[data-swap-menu]').hidden`, 2000);
  await evaluate(`${items}[1].click(), true`);
  expect(await waitFor(`/allen-2/.test(${bottom}) && /mahomes-1/.test(${top})`, 6000), 'h2h: Bottom -> Allen\'s other photo; the top stays Mahomes');
  await waitFor(idle, 6000);
  expect(await evaluate(`document.querySelector('[data-swap-menu]').hidden`), 'h2h: the menu closes after a pick');
  // Top: Mahomes's next photo, Allen stays.
  await evaluate(`${swap}.click(), true`);
  await waitFor(`!document.querySelector('[data-swap-menu]').hidden`, 2000);
  await evaluate(`${items}[0].click(), true`);
  expect(await waitFor(`/mahomes-2/.test(${top}) && /allen-2/.test(${bottom})`, 6000), 'h2h: Top -> Mahomes\'s other photo; the bottom stays Allen');
  await waitFor(idle, 6000);
  await shot('h2h-swapped');
  // The "Different photo" chip: the subject's (top) side, no server call.
  const c1 = await chips();
  expect(c1.includes('Different photo'), `h2h: Edit with AI offers "Different photo" (${c1.join(' | ')})`);
  calls = [];
  await chip('Different photo');
  expect(await waitFor(`/mahomes-1/.test(${top}) && /allen-2/.test(${bottom})`, 6000), 'h2h chip: the top (Mahomes) takes his next photo; Allen stays');
  expect(!calls.some(c => c?.mode === 'edit'), 'h2h chip: no server call');
  await waitFor(idle, 6000);

  // ── A side photo that fails to load: a message, both sides stay, the next click skips it.
  expect(await design('h2h-broken', 'Mahomes vs Allen this season, again: Patrick Mahomes 320 YDS, 3 TD, 1 INT, 110 RTG; Josh Allen 290 YDS, 2 TD, 0 INT, 105 RTG'), 'broken: ready');
  expect(await waitFor(`state.postType === 'stats-double-ent' && /mahomes-1/.test(${top}) && /allen-1/.test(${bottom})`, 8000), 'broken: Mahomes top, Allen bottom');
  await evaluate(`(() => { window.__toasts = []; const t = window.showToast; window.showToast = (m, k) => { window.__toasts.push(m); return t?.(m, k); }; return true; })()`);
  await evaluate(`${swap}.click(), true`);
  await waitFor(`!document.querySelector('[data-swap-menu]').hidden`, 2000);
  await evaluate(`${items}[1].click(), true`);
  expect(await waitFor(`window.__toasts.some(m => /could not be loaded/.test(m))`, 8000), 'broken: "That photo could not be loaded." shows');
  await waitFor(idle, 6000);
  expect(await evaluate(`/allen-1/.test(${bottom}) && /mahomes-1/.test(${top})`), 'broken: both sides stay as they were');
  await evaluate(`${swap}.click(), true`);
  await waitFor(`!document.querySelector('[data-swap-menu]').hidden`, 2000);
  await evaluate(`${items}[1].click(), true`);
  expect(await waitFor(`/allen-2/.test(${bottom}) && /mahomes-1/.test(${top})`, 6000), 'broken: the next Bottom click skips the broken photo (Allen photo 2)');
  await waitFor(idle, 6000);

  // ── The chip when the subject is on neither side: says so, nothing changes.
  expect(await design('h2h-kelce', 'Kelce on Mahomes vs Allen: Patrick Mahomes 320 YDS, 3 TD, 1 INT, 110 RTG; Josh Allen 290 YDS, 2 TD, 0 INT, 105 RTG'), 'neither: ready');
  await waitFor(`state.postType === 'stats-double-ent' && /allen-1/.test(${bottom})`, 8000);
  const before = await evaluate(`JSON.stringify([${top}, ${bottom}, window.FrameUpBrief.session().photoIndex])`);
  calls = [];
  expect(await chip('Different photo'), 'neither: Edit with AI offers "Different photo"');
  expect(await waitFor(`/Neither side here is Travis Kelce/.test(document.querySelector('.fu-brief__edit-status')?.textContent || '')`, 6000), 'neither: the chip says neither side is the subject (not "swapped")');
  expect(await evaluate(`JSON.stringify([${top}, ${bottom}, window.FrameUpBrief.session().photoIndex])`) === before, 'neither: both sides and the brief\'s photo stay');
  expect(!calls.some(c => c?.mode === 'edit'), 'neither: no server call');
  await waitFor(idle, 6000);

  // ── A Head-to-Head switched by hand to Three-Up: Edit with AI opens the
  // Three-Up panel picker (it used to run the brief option's Swap photo).
  expect(await design('h2h', 'Mahomes vs Allen, one more time: Patrick Mahomes 320 YDS, 3 TD, 1 INT, 110 RTG; Josh Allen 290 YDS, 2 TD, 0 INT, 105 RTG'), 'hand-switched: ready');
  await waitFor(`state.postType === 'stats-double-ent' && /mahomes-1/.test(${top})`, 8000);
  await evaluate(`(switchInstagramPostType('three-up'), render(), true)`);
  expect(await waitFor(`state.postType === 'three-up' && window.FrameUpBriefEdit.designNow()?.design.template === 'three-up'`, 6000), 'hand-switched: the design on screen is Three-Up, the brief option is still Head-to-Head');
  await evaluate(`(window.FrameUpBrief.open(), true)`);
  await sleep(300);
  const handBefore = await evaluate(`JSON.stringify([window.FrameUpBrief.session().photoIndex, document.querySelector('[data-swap-menu]').hidden])`);
  calls = [];
  await evaluate(`(window.FrameUpBriefEdit.run('different photo'), true)`);
  expect(await waitFor(`!document.querySelector('#three-up-fields [data-tpl4-pool-box="0"]').hidden`, 4000), 'hand-switched: the Three-Up panel 1 ES Image Pool search opens');
  expect(await evaluate(`JSON.stringify([window.FrameUpBrief.session().photoIndex, document.querySelector('[data-swap-menu]').hidden])`) === handBefore, 'hand-switched: the brief\'s photo and Swap photo menu are untouched');
  expect(/first empty one is open/.test(await evaluate(`document.querySelector('.fu-brief__edit-status')?.textContent || ''`)), 'hand-switched: the status says the picker is open');
  expect(!calls.some(c => c?.mode === 'edit'), 'hand-switched: no server call');
  await shot('hand-switched-three-up');

  // ── Two-Person Quote about Allen (side b): the chip swaps the bottom photo.
  expect(await design('quote-b', 'Mahomes and Allen trade words: "We just keep winning" - Patrick Mahomes; "Our time is coming" - Josh Allen'), 'quote: ready');
  expect(await waitFor(`state.postType === 'double-entity-quote' && /allen-1/.test(${bottom}) && /mahomes-1/.test(${top})`, 8000), 'quote: Allen bottom, Mahomes top');
  await evaluate(`${swap}.click(), true`);
  await waitFor(`!document.querySelector('[data-swap-menu]').hidden`, 2000);
  const qItems = await evaluate(`${items}.map(b => ({ t: b.textContent.trim(), off: b.disabled }))`);
  expect(qItems[0]?.off === true && qItems[1]?.off === false, `quote: Top (one Mahomes photo) is greyed, Bottom is on (${JSON.stringify(qItems)})`);
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
  calls = [];
  await chip('Different photo');
  expect(await waitFor(`/allen-2/.test(${bottom}) && /mahomes-1/.test(${top})`, 6000), 'quote chip: the subject\'s side (bottom) changes, the top stays');
  expect(!calls.some(c => c?.mode === 'edit'), 'quote chip: no server call');
  await waitFor(idle, 6000);
  // One photo per person: nothing else to swap in.
  expect(await design('quote-one', 'Mahomes and Allen trade words: "We just keep winning" - Patrick Mahomes; "Our time is coming" - Josh Allen.'), 'quote one: ready');
  expect(await waitFor(`state.postType === 'double-entity-quote' && ${swap}.disabled && ${swap}.hidden && ${swap}.closest('[data-swap-wrap]').hidden`, 6000), 'quote one: nothing to swap in, so Swap photo is not shown (as on main)');

  // ── Three-Up: the panel photo picker.
  expect(await design('three', 'Celtics injury report: Jalen Brown out, Jayson Tatum questionable, Derrick White in'), 'three-up: ready');
  expect(await waitFor(`state.postType === 'three-up' && !${swap}.hidden && !${swap}.disabled && !${swap}.hasAttribute('aria-haspopup')`, 6000), 'three-up: Swap photo is on (no menu)');
  expect(/panel/.test(await evaluate(`${swap}.title`)), 'three-up: its title says it picks a photo per panel');
  await evaluate(`${swap}.click(), true`);
  expect(await waitFor(`!document.querySelector('#three-up-fields [data-tpl4-pool-box="0"]').hidden`, 4000), 'three-up: panel 1\'s ES Image Pool search opens');
  expect(await waitFor(`document.activeElement?.closest('[data-tpl4-pool-box="0"]') !== null && document.activeElement?.closest('[data-tpl4-pool-box="0"]') !== undefined`, 3000), 'three-up: focus is in its search box');
  expect(await waitFor(`document.querySelector('.fu-brief-dock').hidden || !document.querySelector('.fu-brief-dock').classList.contains('is-open') || getComputedStyle(document.querySelector('.fu-brief-dock')).display === 'none'`, 3000), 'three-up: the brief panel steps aside');
  await shot('three-up-picker');
  // The chip, from the panel: the same picker, no server call.
  await evaluate(`(window.FrameUpBrief.open(), true)`);
  await sleep(300);
  const c3 = await chips();
  expect(c3.includes('Different photo'), `three-up: Edit with AI offers "Different photo" (${c3.join(' | ')})`);
  calls = [];
  await chip('Different photo');
  await sleep(600);
  expect(await evaluate(`!document.querySelector('#three-up-fields [data-tpl4-pool-box="0"]').hidden`), 'three-up chip: the picker is open');
  expect(!calls.some(c => c?.mode === 'edit'), 'three-up chip: no server call');
  expect(await evaluate("document.querySelector('.fu-brief__edit textarea, .fu-brief__edit input[type=text]')?.value === ''"), 'three-up chip: the ask is cleared once the picker opens');

  // ── Multiple Tweets: the backdrop, then none.
  expect(await design('tweets', 'React to these posts https://x.com/espn/status/123456781 https://x.com/espn/status/123456782'), 'tweets: ready');
  expect(await waitFor(`state.postType === 'twitter-multi' && !${swap}.hidden`, 6000), 'tweets: Swap photo shows');
  await evaluate(`(async () => { await window.FrameUpBriefApply.setPhoto(null); render(); window.FrameUpBrief.edit.paint(); return true; })()`);
  await sleep(300);
  expect(await evaluate(`!${swap}.disabled && /backdrop/.test(${swap}.title)`), 'tweets: with no backdrop, Swap photo adds one');
  const seen = [];
  for (let i = 0; i < 3; i += 1) {
    await evaluate(`${swap}.click(), true`);
    await sleep(500);
    await waitFor(idle, 6000);
    seen.push(await evaluate(`(state.photo?.src || 'none').replace(/^.*\\/p-/, '')`));
    if (i === 0) await shot('tweets-backdrop');
  }
  expect(JSON.stringify(seen) === JSON.stringify(['crowd-1.svg', 'crowd-2.svg', 'none']), `tweets: photo 1, photo 2, then no backdrop (${seen.join(' -> ')})`);
  expect(/backdrop/.test(await evaluate(`${swap}.title`)) && !(await evaluate(`${swap}.disabled`)), 'tweets: after clearing, Swap photo can add it again');
  // The chip: the next checked photo as the backdrop, no server call.
  await evaluate(`(window.FrameUpBrief.open(), true)`);
  await sleep(300);
  calls = [];
  expect(await chip('Different photo'), 'tweets: Edit with AI offers "Different photo"');
  expect(await waitFor(`/crowd-1/.test(${top})`, 6000), 'tweets chip: a checked photo goes behind the posts');
  expect(!calls.some(c => c?.mode === 'edit'), 'tweets chip: no server call');
  await waitFor(idle, 6000);

  expect(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (error) {
  failures.push('crashed: ' + String(error?.message || error));
} finally {
  browser.close();
  server.close();
}
if (failures.length) { console.log('\nFAILED:\n- ' + failures.join('\n- ')); process.exit(1); }
console.log('brief photo slots: all passed');
