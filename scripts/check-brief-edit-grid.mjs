// Edit with AI on the Power Rankings Grid, in real headless Chrome (/api/*
// stubbed: no AI, no Supabase, no network):
//   the grid's own chips ("Keep the top 10", "Split into a carousel of 3"),
//   no Swap photo (the grid has no photo), an "Edit by hand" button;
//   "keep 10 boxes only" keeps the top 10 with no server call, Undo puts 32 back;
//   "Split into a carousel of 3" puts ranks 1-11 here and 12-32 on slides 2-3,
//   every team once, in order; Undo puts this slide and the others back;
//   "Edit by hand" closes the panel and opens the template's Text step.
// Run: node scripts/check-brief-edit-grid.mjs  (skips without Chrome)
//   GRID_SHOTS=<dir> saves a screenshot of each state.
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('brief edit grid: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('brief edit grid: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.GRID_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let calls = [];
const api = async (req, url, body) => {
  if (url.pathname !== '/api/brief-design') return null;
  calls.push(body);
  return { status: 200, body: { ok: false, reply: 'Nothing changed.', ops: [], kind: 'none', engine: 'ai', tier: 'fast', costUsd: 0, ms: 1 } };
};
const { server, base } = await startServer({ api });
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
const rows = `((typeof state !== "undefined" && state.powerRankingsData?.rows) || []).map(r => r.team)`;
const status = `document.querySelector('.fu-brief__edit-status')?.textContent || ''`;

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(BRIEF_BOX);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html#instagram` });
  if (!await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpSpec) && document.body.dataset.currentPage === 'instagram'`, 30000)) throw new Error('the editor did not load');
  await sleep(1200);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);

  // The grid on the canvas.
  await evaluate(`(() => { const sel = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'power-rankings')); sel.value = 'power-rankings'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  expect(await waitFor(`${rows}.length === 32`, 10000), 'setup: the Power Rankings Grid is on the canvas with 32 teams');
  const all = await evaluate(rows);

  // Edit with AI from the strip.
  expect(await waitFor(`Boolean(document.querySelector('.fu-brief__edit-launch')) && window.FrameUpBriefEdit?.canEditCanvas?.()`, 6000), 'strip: "Edit with AI" can edit the grid');
  await evaluate(`document.querySelector('.fu-brief__edit-launch').click(), true`);
  expect(await waitFor(`!document.querySelector('.fu-brief__edit').hidden`, 6000), 'panel: the edit box opens');
  await sleep(300);
  const chips = await evaluate(`[...document.querySelectorAll('.fu-brief__edit button')].map(b => b.textContent.trim())`);
  expect(chips.includes('Keep the top 10') && chips.includes('Split into a carousel of 3'), `chips: the grid's own (${chips.filter(c => c.length < 40).join(' | ')})`);
  expect(!chips.includes('Make it a carousel of 3'), 'chips: no generic carousel chip on a canvas design with no brief');
  expect(await evaluate(`document.querySelector('[data-brief="swap"]').hidden && getComputedStyle(document.querySelector('[data-brief="swap"]')).display === 'none'`), 'actions: no Swap photo (the grid has no photo)');
  expect(await evaluate(`(() => { const b = document.querySelector('[data-brief="fields"]'); return Boolean(b) && !b.hidden && b.getBoundingClientRect().width > 40 && /Edit by hand/.test(b.textContent); })()`), 'actions: an "Edit by hand" button (the template\'s own fields)');
  await shot('1-panel');

  // Top 10, in the page.
  calls = [];
  await evaluate(`window.FrameUpBriefEdit.run('keep 10 boxes only'), true`);
  expect(await waitFor(`${rows}.length === 10`, 8000), '"keep 10 boxes only": 10 teams on the grid');
  expect(JSON.stringify(await evaluate(rows)) === JSON.stringify(all.slice(0, 10)), '"keep 10 boxes only": the top 10, in order');
  expect(!calls.some(c => c?.mode === 'edit'), '"keep 10 boxes only": no server call (no AI, $0)');
  expect(await waitFor(`/Kept the top 10/.test(${status})`, 6000), `"keep 10 boxes only": says what it did (${(await evaluate(status)).slice(0, 80)})`);
  await waitFor(`Boolean(document.querySelector('.fu-brief__edit-item [data-undo], .fu-brief__edit-item button'))`, 6000);
  await shot('2-top10');
  await evaluate(`document.querySelector('.fu-brief__edit-item [data-undo], .fu-brief__edit-item button').click(), true`);
  expect(await waitFor(`${rows}.length === 32`, 8000), 'Undo: all 32 teams are back');

  // The chip: split into a carousel of 3.
  await evaluate(`[...document.querySelectorAll('.fu-brief__edit button')].find(b => b.textContent.trim() === 'Split into a carousel of 3').click(), true`);
  expect(await waitFor(`${rows}.length === 11 && /carousel of 3/.test(${status})`, 15000), `split: this slide has ranks 1-11 (${await evaluate(rows + '.length')}; ${(await evaluate(status)).slice(0, 90)})`);
  const slides = await evaluate(`(window.FrameUpEditorBridge?.instagramSlideStates || []).slice(1, 3).map(s => (s?.powerRankingsData?.rows || []).map(r => r.team))`);
  const joined = [...(await evaluate(rows)), ...slides.flat()];
  expect(JSON.stringify(joined) === JSON.stringify(all), `split: slides 2-3 hold the rest, every team once, in order (${slides.map(s => s.length).join('/')})`);
  expect(await evaluate(`(window.FrameUpEditorBridge?.instagramSlideStates || []).slice(1, 3).every(s => s?.template === 'power-rankings' || s?.activeTemplate === 'power-rankings' || (s?.powerRankingsData?.rows || []).length >= 4)`), 'split: slides 2-3 are grids');
  await shot('3-split');
  // "merge the slides" (it used to split slide 1 again): back to one grid of 32.
  calls = [];
  await evaluate(`window.FrameUpBriefEdit.run('merge the slides'), true`);
  expect(await waitFor(`${rows}.length === 32`, 8000), '"merge the slides": this slide has all 32 again (not split again)');
  expect(!calls.some(c => c?.mode === 'edit'), '"merge the slides": no server call');
  // The merge puts slide 1's 32 rows back first, then empties slides 2-3
  // ("Undoing…"); the panel's buttons are off until it is done (a click in
  // that window did nothing and the check read the Template step: flaky).
  expect(await waitFor(`!document.querySelector('[data-brief="fields"]')?.disabled && !/…$/.test((${status}).trim())`, 8000), '"merge the slides": the edit finishes (buttons back on)');

  // Edit by hand: the template's own fields.
  await evaluate(`document.querySelector('[data-brief="fields"]').click(), true`);
  expect(await waitFor(`document.querySelector('.fu-brief-dock').hidden || !document.querySelector('.fu-brief-dock').classList.contains('is-open')`, 4000) || await evaluate(`getComputedStyle(document.querySelector('.fu-brief-dock')).display === 'none'`), 'Edit by hand: the brief panel closes');
  const step = await evaluate(`window.FrameUpPanelUX?.mode?.() === 'steps' ? window.FrameUpPanelUX.current() : 'classic'`);
  expect(step === 'text' || step === 'classic', `Edit by hand: the Text step is open (${step})`);
  expect(await evaluate(`Boolean(document.querySelector('#power-rankings-fields')) && document.querySelector('#power-rankings-fields').getBoundingClientRect().height > 40`), 'Edit by hand: the grid\'s fields are in view');
  await shot('4-edit-options');

  expect(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (error) {
  failures.push('crashed: ' + String(error?.message || error));
} finally {
  browser.close();
  server.close();
}
if (failures.length) { console.log('\nFAILED:\n- ' + failures.join('\n- ')); process.exit(1); }
console.log('brief edit grid: all passed');
