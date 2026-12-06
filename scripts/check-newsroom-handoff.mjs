// Newsroom -> Social Media editor hand-off (newsroom-handoff.js +
// FrameUpBrief.start + ctx.colors in frameup-brief-apply.js) in real headless
// Chrome, with /api/brief-design stubbed (no AI, no Supabase, no network).
//   - A fresh entry with a matching id: the request brief is the payload
//     brief and ownPhoto is true; the design applies; state.pillPalette is the
//     page accent with a readable ink; the photo chip says "ES photo"; the
//     storage entry and ?nr are cleared; a toast offers "Copy caption".
//   - A stale entry (31 min), a mismatched id, or no entry: nothing is sent,
//     nothing changes (the storage entry is still removed, ?nr still cleaned).
//   - Without ?nr the script does nothing (the entry stays).
// Run: node scripts/check-newsroom-handoff.mjs  (skips without Chrome)
//   NEWSROOM_SHOTS=<dir> saves the editor after the hand-off.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('newsroom handoff: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('newsroom handoff: skipped (needs Node with WebSocket)'); process.exit(0); }

const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/newsroom-reply-synthetic.json'), 'utf8'));
const COVER = { template: 'cover', label: 'Cover Image', why: 'A big headline over his photo', layout: 'stagger', fields: { pills: ['Hawks Lose', 'Rivers Early'] }, lines: ['Hawks Lose', 'Rivers Early'], listicle: null, sport: 'NFL', team: '', warnings: [], source: 'ai', id: 'brief-qa-0', rank: 0 };
const calls = [];
const api = async (req, url, body) => {
  if (url.pathname === '/api/es-image-search' && url.searchParams.get('image')) return { status: 200, type: 'image/svg+xml', body: figureSvg({ pose: 'stand', cutout: false }) };
  if (url.pathname !== '/api/brief-design') return null;
  if (body?.mode !== 'layout') calls.push(body); // the layout-AI lane's own call is normal brief behaviour
  return { status: 200, delay: 300, body: { options: [COVER], photos: [{ url: '/__qa/photo/other.svg', title: 'Someone else' }], tweets: [], subject: 'Dante Rivers', notes: [], engine: 'ai', ms: 300, costUsd: 0.002 } };
};
const extra = url => (url.pathname.startsWith('/__qa/photo/') ? { type: 'image/svg+xml', body: figureSvg({ pose: 'bust', cutout: false }) } : null);
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://*.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'];
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(120); } return false; };

const KEY = 'frameup.newsroomDesign.v1';
const story = FIXTURE.stories[0];
const page = FIXTURE.pages[0];
const pick = FIXTURE.picks[page.id][0];

async function open(query, entry) {
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); sessionStorage.clear(); ${entry ? `sessionStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(JSON.stringify(entry))});` : ''} return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html${query}#instagram` });
  const ok = await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpSpec) && document.body.dataset.currentPage === 'instagram'`, 30000);
  if (!ok) throw new Error('the editor did not load: ' + await evaluate('location.href'));
  await sleep(1500);
}

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  const started = Date.now();

  // Build the payload the way Newsroom does (the kit, in a page that has it).
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await send('Page.navigate', { url: `${base}/newsroom.html` });
  await waitFor(`Boolean(window.NewsroomKit)`, 20000);
  const payload = await evaluate(`window.NewsroomKit.payloadFor(${JSON.stringify(story)}, ${JSON.stringify(pick)}, ${JSON.stringify(page)})`);
  expect(payload?.photo?.url?.startsWith('/api/es-image-search?image=https%3A%2F%2Fimage-cdn.essentiallysports.com'), 'payload: proxied ES photo');

  // ── Fresh entry, matching id.
  calls.length = 0;
  await open(`?nr=${story.id}`, payload);
  expect(await waitFor(`Boolean(document.querySelector('.fu-brief__result')) && !document.querySelector('.fu-brief__result').hidden && !document.querySelector('.fu-brief').classList.contains('is-busy')`, 20000), 'fresh: the design arrives');
  expect(calls.length === 1 && calls[0].brief === payload.brief && calls[0].ownPhoto === true && calls[0].mode === 'design' && calls[0].workspace === 'instagram', `fresh: one request with the payload brief and ownPhoto (${calls.length})`);
  expect(await evaluate(`state.pillPalette && state.pillPalette.background === '#FF7A1A' && state.pillPalette.foreground === '#000000'`), 'fresh: the page accent is the pill colour, with a readable ink');
  expect(await evaluate(`/es-image-search/.test(window.FrameUpBrief.session()?.photos?.[0]?.url || '')`), 'fresh: the ES photo is the design photo');
  expect(await evaluate(`document.querySelector('.fu-brief__chip-text')?.textContent === 'ES photo'`), 'fresh: the photo chip says "ES photo"');
  expect(await evaluate(`sessionStorage.getItem(${JSON.stringify(KEY)}) === null && location.search === '' && location.hash === '#instagram'`), 'fresh: the entry and ?nr are cleared');
  expect(await waitFor(`/Copy caption/.test(document.querySelector('.es-toast-region')?.textContent || '')`, 5000), 'fresh: a toast offers Copy caption');
  // The face box rides along and moves the crop toward the face (portrait photo: vertical only).
  const box = payload?.photo?.face?.box || [];
  expect(await evaluate(`JSON.stringify(window.FrameUpBrief.session()?.photos?.[0]?.focus || null) === ${JSON.stringify(JSON.stringify(box))}`), 'fresh: the face box reaches the design photo');
  const wantSign = Math.sign(0.4 - (box[1] + box[3] / 2));
  expect(await evaluate(`state.photoOffsetX === 0 && Math.sign(state.photoOffsetY) === ${wantSign} && Math.abs(state.photoOffsetY) <= 100`), `fresh: the crop moves toward the face (offset y ${await evaluate('state.photoOffsetY')})`);
  // Page colours count for the first design only: later re-applies keep the editor's choice.
  expect(await evaluate(`window.FrameUpBrief.session()?.colors === null && !('colors' in (window.FrameUpBrief.edit.ctxFor(0) || {}))`), 'fresh: page colours are not carried into later re-applies');
  if (process.env.NEWSROOM_SHOTS) { fs.mkdirSync(process.env.NEWSROOM_SHOTS, { recursive: true }); const shot = await send('Page.captureScreenshot', { format: 'png' }); if (shot.result?.data) fs.writeFileSync(path.join(process.env.NEWSROOM_SHOTS, 'handoff-editor-1440-light.png'), Buffer.from(shot.result.data, 'base64')); }
  // Undo puts the old pill colour back (one step).
  const undo = await evaluate(`(() => { const b = document.querySelector('[data-history="undo"]'); if (b) { b.click(); return true; } return false; })()`);
  if (undo) { await sleep(600); expect(await evaluate(`!state.pillPalette || state.pillPalette.background !== '#FF7A1A'`), 'fresh: Undo removes the page colour with the design'); }
  const kept = await evaluate(`(async () => { const ctx = { ...window.FrameUpBrief.edit.ctxFor(0), colors: { accent: '#123456' } }; await window.FrameUpBriefApply.apply({ ...window.FrameUpBrief.session().options[0], palettePick: 'darker' }, ctx); return state.pillPalette?.background || ''; })()`);
  expect(kept !== '#123456', `fresh: a colour Edit with AI picks wins over a page accent (${kept})`);

  // ── Stale entry.
  calls.length = 0;
  await open(`?nr=${story.id}`, { ...payload, at: Date.now() - 31 * 60 * 1000 });
  await sleep(1500);
  expect(calls.length === 0 && await evaluate(`sessionStorage.getItem(${JSON.stringify(KEY)}) === null && location.search === ''`), 'stale: ignored, entry removed, ?nr cleaned');
  // ── Mismatched id.
  await open('?nr=es-other', payload);
  await sleep(1500);
  expect(calls.length === 0, 'mismatch: ignored');
  // ── No entry.
  await open(`?nr=${story.id}`, null);
  await sleep(1500);
  expect(calls.length === 0 && await evaluate(`!state.pillPalette || state.pillPalette.background !== '#FF7A1A'`), 'no entry: nothing changes');
  // ── No ?nr: the entry stays untouched.
  await open('', payload);
  await sleep(1200);
  expect(calls.length === 0 && await evaluate(`sessionStorage.getItem(${JSON.stringify(KEY)}) !== null`), 'no ?nr: the script does nothing');

  console.log(`newsroom handoff: ${failures.length} failure(s), ${errors.length} console error(s) in ${Math.round((Date.now() - started) / 1000)}s`);
  failures.forEach(f => console.log('FAIL ' + f));
  errors.forEach(f => console.log('ERR  ' + f));
  if (failures.length || errors.length) exitCode = 1;
} catch (error) {
  console.error('newsroom handoff: crashed:', error);
  exitCode = 1;
} finally {
  browser.close();
  server.close();
}
process.exit(exitCode);
