// Headless check (local static server, /api stubbed; never production).
// Round 2 (2026-12-08): Undo after a brief fill on a carousel.
//   node scripts/check-brief-undo.mjs   (QA_SHOTS=<dir> keeps screenshots)
//  A. carousel Undo / Redo after a 4-slide brief, on slide 1 and slide 3.
//  B. no-AI fallback (500) on a carousel brief after an AI carousel: slide 1 from
//     the new brief's own words (label cut), slides 2-4 cleared with Put them back,
//     the note; Put them back restores; Undo on slide 1 returns the AI design.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = process.env.QA_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX, figureSvg } = await import(pathToFileURL(path.join(ROOT, 'scripts/_qa-chrome.mjs')).href);
const SHOTS = process.env.QA_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'brief-undo-'));
fs.mkdirSync(SHOTS, { recursive: true });
const CHROME = findChrome();
if (!CHROME) { console.log('skipped: no chrome'); process.exit(0); }
let mode = 'ok';
const cover = (pills, id) => ({ template: 'cover', label: 'Cover Image', why: 'Headline over a photo', layout: 'stagger', fields: { pills }, lines: pills, listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai', id, rank: 0 });
const api = async (req, url, body) => {
  if (url.pathname !== '/api/brief-design') return null;
  if (body?.mode && body.mode !== 'design') return null;
  if (mode === 'error500') return { status: 500, delay: 200, body: { error: 'Internal error' } };
  return { status: 200, delay: 200, body: {
    options: [cover(['AI Slide One', 'Headline'], 'ai-0')],
    slides: [1, 2, 3].map(slot => ({ n: slot + 1, slot, title: `S${slot + 1}`, option: cover([`AI Slide ${slot + 1}`, 'Body'], `ai-s${slot + 1}`) })),
    slideCount: 4, photos: [{ url: '/__qa/photo/p-1.svg', title: 'A player' }], tweets: [], subject: 'A player', notes: [], engine: 'ai', ms: 200, costUsd: 0.001,
  } };
};
const extra = url => (/^\/__qa\/photo\/[a-z0-9-]+\.svg$/.test(url.pathname) ? { type: 'image/svg+xml', body: figureSvg({ pose: 'bust', cutout: false }) } : null);
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => { if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200)); });
const results = [];
const expect = (ok, what, info = '') => { results.push([Boolean(ok), what, info]); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(150); } return false; };
const shot = async name => { const out = await send('Page.captureScreenshot', { format: 'png' }); if (out.result?.data) fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(out.result.data, 'base64')); };
const linesOf = i => evaluate(`JSON.stringify(instagramSlideStates[${i}].lines || [])`);
const typeBrief = text => evaluate(`(() => { const b = document.getElementById('fu-brief-input'); b.focus(); b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const submit = () => evaluate(`(() => { document.querySelector('.fu-brief-dock [data-brief="go"]').click(); return true; })()`);
const resultShown = `!document.querySelector('.fu-brief__result').hidden && !document.querySelector('.fu-brief').classList.contains('is-busy')`;
const undo = async () => { await evaluate(`document.querySelector('[data-history="undo"]').click(), true`); await sleep(700); };
const redo = async () => { await evaluate(`document.querySelector('[data-history="redo"]').click(), true`); await sleep(700); };
const undoOn = () => evaluate(`!document.querySelector('[data-history="undo"]').disabled`);
try {
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*://*.supabase.co/*', '*://*.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'] });
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(BRIEF_BOX);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html#instagram` });
  if (!await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpSpec) && Boolean(window.FrameUpAutosave) && document.body.dataset.currentPage === 'instagram'`, 30000)) throw new Error('editor did not load');
  await evaluate(`window.FrameUpAutosave.restored.then(() => true)`);
  await sleep(1200);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);
  // Start: slide 1 has the person's own text.
  await evaluate(`(() => { const t = document.getElementById('pill-text'); t.value = 'OLD HEADLINE'; t.dispatchEvent(new Event('input', { bubbles: true })); flushPendingTextChange(); return true; })()`);
  await sleep(900);
  const before = await linesOf(0);

  // ── A. AI carousel, then Undo / Redo.
  await typeBrief('Cover: AI slide one\nSlide 2: two\nSlide 3: three\nSlide 4: four');
  await submit();
  expect(await waitFor(resultShown, 20000), 'A: carousel result shown');
  await sleep(1200);
  const s = [];
  for (let i = 0; i < 4; i++) s.push(await linesOf(i));
  expect(s[0].includes('AI Slide One') && s[3].includes('AI Slide 4'), 'A: slides 1-4 filled', s.join(' | '));
  await shot('A1-carousel-filled');
  await evaluate(`switchInstagramSlide(0), true`); await sleep(500);
  await undo();
  const u1 = await linesOf(0);
  expect(u1 === before, 'A: Undo on slide 1 returns OLD HEADLINE in one step', u1);
  if (u1 !== before) { await undo(); expect((await linesOf(0)) === before, 'A: (info) a SECOND Undo click does return OLD HEADLINE', await linesOf(0)); await redo(); }
  await redo();
  const r1 = await linesOf(0);
  expect(r1.includes('AI Slide One'), 'A: Redo on slide 1 brings the brief design back', r1);
  await undo(); await redo();
  expect((await linesOf(0)).includes('AI Slide One'), 'A: Undo/Redo again on slide 1 not stuck', await linesOf(0));
  // Slide 3: Undo empties it (it was empty before), Redo fills again; not stuck.
  await evaluate(`switchInstagramSlide(2), true`); await sleep(700);
  expect(await undoOn(), 'A: slide 3 Undo enabled');
  await undo();
  let u3 = await linesOf(2);
  if (u3.includes('AI Slide 3')) { await undo(); expect(!(await linesOf(2)).includes('AI Slide 3'), 'A: (info) a SECOND Undo click on slide 3 does remove it', await linesOf(2)); await redo(); }
  expect(!u3.includes('AI Slide 3'), 'A: Undo on slide 3 removes the brief design', u3);
  await shot('A2-slide3-undone');
  await redo();
  expect((await linesOf(2)).includes('AI Slide 3'), 'A: Redo on slide 3', await linesOf(2));
  // A manual edit then Undo on slide 3 (swipe signature change must not eat an edit).
  await evaluate(`(() => { const t = document.getElementById('pill-text'); t.value = 'EDITED THREE'; t.dispatchEvent(new Event('input', { bubbles: true })); flushPendingTextChange(); return true; })()`);
  await sleep(900);
  await undo();
  expect((await linesOf(2)).includes('AI Slide 3'), 'A: Undo of a typed edit on slide 3', await linesOf(2));
  await redo();
  expect((await linesOf(2)).includes('EDITED THREE'), 'A: Redo of the typed edit on slide 3', await linesOf(2));
  await evaluate(`switchInstagramSlide(0), true`); await sleep(600);

  // ── B. no-AI fallback on a carousel brief.
  mode = 'error500';
  await typeBrief('Slide 1: Brunson drops 50 on the Bulls\nSlide 2: 50 points, 12 assists\nSlide 3: Knicks win 120-110\nSlide 4: Next up: Celtics');
  await submit();
  expect(await waitFor(resultShown, 20000), 'B: fallback result shown');
  await sleep(1500);
  const b = [];
  for (let i = 0; i < 4; i++) b.push(await linesOf(i));
  expect(/Brunson drops 50/.test(b[0]) && !/Slide 1/i.test(b[0]), 'B: slide 1 from the new brief, label cut', b[0]);
  expect(b.slice(1).every(x => x === '[]' || !/AI Slide/.test(x)), 'B: slides 2-4 no longer hold the AI carousel', b.slice(1).join(' | '));
  const notes = await evaluate(`[...document.querySelectorAll('.fu-brief__note')].map(n => n.textContent.trim()).join(' || ')`);
  expect(/only slide 1/.test(notes) && /all 4 slides/.test(notes), 'B: note says only slide 1, try again for all 4', notes);
  expect(await evaluate(`Boolean(document.querySelector('[data-brief-note="putback"]'))`), 'B: Put them back offered', notes);
  const strip = await evaluate(`[...document.querySelectorAll('.fu-brief__slide')].length`);
  expect(strip <= 1, 'B: slide strip does not list stale slides', String(strip));
  await shot('B1-fallback');
  await evaluate(`document.querySelector('[data-brief-note="putback"]').click(), true`);
  await sleep(1200);
  const p = [];
  for (let i = 1; i < 4; i++) p.push(await linesOf(i));
  expect(p[0].includes('AI Slide 2') && p[1].includes('EDITED THREE') && p[2].includes('AI Slide 4'), 'B: Put them back restores slides 2-4', p.join(' | '));
  await shot('B2-putback');
  await evaluate(`switchInstagramSlide(0), true`); await sleep(500);
  await undo();
  expect((await linesOf(0)).includes('AI Slide One'), 'B: Undo on slide 1 returns the AI design', await linesOf(0));
} catch (e) {
  expect(false, 'run', String(e.stack || e));
} finally {
  browser.close(); server.close();
}
for (const [ok, what, info] of results) console.log(ok ? 'PASS' : 'FAIL', what, info ? `[${info}]` : '');
console.log('page errors:', JSON.stringify(errors));
process.exit(results.every(r => r[0]) ? 0 : 1);
