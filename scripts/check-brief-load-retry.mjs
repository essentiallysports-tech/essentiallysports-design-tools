// Design from a brief when part of it doesn't load, and when the AI edit
// times out, in real headless Chrome (/api/* stubbed: no AI, no Supabase):
//   1. frameup-brief-core.js fails once: frameup-brief.js tries again with a
//      fresh key, the brief box works, and Design makes a design.
//   2. it keeps failing: Design shows "Part of FrameUp didn't load" with Try
//      again (no dead button, no uncaught error); a second failure offers
//      Reload; when the file comes back, Try again designs, and Edit with AI
//      (which waited for it) loads too.
//   4. only Edit with AI fails: the design works, and a note with Try again
//      (then Reload) sits where the edit box would be.
//   3. Edit with AI gets a 502 { reason: 'ai-timeout' }: the panel says the AI
//      took too long (not "The design service had a problem") with Try
//      again, which runs the same ask again.
// Run: node scripts/check-brief-load-retry.mjs  (skips without Chrome)
//   LOAD_SHOTS=<dir> saves screenshots of the error view (1440 / 375, light / dark).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('brief load retry: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('brief load retry: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.LOAD_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// How frameup-brief-core.js is served: 'ok', 'first' (the first try of each
// page load fails, the retry with &r= works) or 'all' (every request fails).
let coreMode = 'ok';
let coreHits = [];
// frameup-brief-edit.js (Edit with AI) the same way: 'ok' or 'all'.
let editMode = 'ok';
const extra = url => {
  const file = { '/frameup-brief-core.js': 'core', '/frameup-brief-edit.js': 'edit' }[url.pathname];
  if (!file) return null;
  if (file === 'core') coreHits.push(url.search);
  const mode = file === 'core' ? coreMode : editMode;
  const fails = mode === 'all' || (mode === 'first' && !url.searchParams.has('r'));
  return fails ? { status: 503, type: 'text/plain', body: 'unavailable' } : { type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, url.pathname.slice(1))) };
};
let editCalls = [];
let editReplies = [];
let reports = [];
const api = async (req, url, body) => {
  if (url.pathname === '/api/client-errors') { reports.push(...(body?.errors || [])); return { status: 200, body: { ok: true } }; }
  if (url.pathname !== '/api/brief-design') return null;
  if (body?.mode === 'edit') {
    editCalls.push(body.instruction);
    return editReplies.shift() || { status: 200, body: { ok: false, reply: 'Nothing changed.', ops: [], kind: 'none', engine: 'ai', tier: 'fast', costUsd: 0, ms: 1 } };
  }
  // A design: the service is down, so the page designs from the brief's own words.
  return { status: 500, body: { error: 'down in this test' } };
};
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
let errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://*.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'];
const failures = [];
const expect = (ok, what) => { if (!ok) { failures.push(what); console.log('FAIL', what); } else console.log('ok  ', what); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(120); } return false; };
const shot = async name => {
  if (!SHOTS) return;
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
};
const setSize = async width => {
  await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 812 : 900, deviceScaleFactor: 1, mobile: width < 600 });
  await sleep(400);
};
async function open() {
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(BRIEF_BOX);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); return true; })()`);
  coreHits = [];
  errors = [];
  reports = [];
  await send('Page.navigate', { url: `${base}/index.html#instagram` });
  if (!await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpSpec) && document.body.dataset.currentPage === 'instagram'`, 90000)) throw new Error('the editor did not load');
  await sleep(1500);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);
}
const coreReports = () => reports.filter(r => r.kind === 'resource' && /frameup-brief-core/.test(r.source || ''));
const BRIEF = 'LeBron James drops 41 as the Lakers beat the Suns 120-112';
const typeBrief = text => evaluate(`(() => { const b = document.getElementById('fu-brief-input'); b.focus(); b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const submit = () => evaluate(`(() => { document.querySelector('.fu-brief-dock [data-brief="go"]').click(); return true; })()`);
const errorShown = `(() => { const e = document.querySelector('.fu-brief__error'); return Boolean(e) && !e.hidden && e.getBoundingClientRect().height > 0; })()`;
const errorText = `document.querySelector('.fu-brief__error-text')?.textContent || ''`;
const retryLabel = `document.querySelector('.fu-brief-dock [data-brief="retry"]')?.textContent.trim() || ''`;
const resultShown = `!document.querySelector('.fu-brief__result').hidden && !document.querySelector('.fu-brief').classList.contains('is-busy')`;
const editStatus = `document.querySelector('.fu-brief__edit-status')?.textContent || ''`;

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await setSize(1440);

  // ── 1. One failed load: retried with a fresh key, nobody notices.
  coreMode = 'first';
  await open();
  expect(await waitFor(`Boolean(window.FrameUpBriefCore) && Boolean(window.FrameUpBriefEdit)`, 10000), 'one failed load: the core (and Edit with AI after it) loaded on the retry');
  expect(coreHits.some(q => !/[?&]r=/.test(q)) && coreHits.some(q => /[?&]r=\d+/.test(q)), `one failed load: the retry used a fresh key (${coreHits.join(' ')})`);
  expect(await evaluate(`document.querySelectorAll('script[src*="frameup-brief-core.js"]').length === 1`), 'one failed load: the failed tag was removed');
  await typeBrief(BRIEF);
  await submit();
  expect(await waitFor(resultShown, 15000), 'one failed load: Design makes a design');
  // The error reporter (frameup-errors.js) skips the first tag (data-fallback): nothing to report.
  await sleep(2600);
  expect(reports.length > 0 ? !coreReports().length : true, `one failed load: not reported as "Script failed to load" (${reports.length ? `${coreReports().length} of ${reports.length} reports` : 'reporter not signed in here: not checked'})`);

  // ── 3. Edit with AI: an AI timeout says so, with Try again.
  editCalls = [];
  editReplies = [{ status: 502, body: { error: 'The AI took too long on this change, so nothing changed. Try again, or ask for a smaller change.', reason: 'ai-timeout', retryable: true } }];
  expect(await waitFor(`Boolean(document.querySelector('.fu-brief__edit-input')) && !document.querySelector('.fu-brief__edit').hidden`, 6000), 'edit: the Edit with AI box is there');
  await evaluate(`window.FrameUpBriefEdit.run('make it feel more dramatic'), true`);
  expect(await waitFor(`/took too long/.test(${editStatus})`, 8000), `edit: a 502 ai-timeout says the AI took too long ("${(await evaluate(editStatus)).slice(0, 90)}")`);
  expect(!/design service had a problem/i.test(await evaluate(editStatus)), 'edit: not the generic "The design service had a problem"');
  const retryBtn = `document.querySelector('.fu-brief__edit [data-edit="retry"]')`;
  expect(await evaluate(`(() => { const b = ${retryBtn}; return Boolean(b) && !b.hidden && b.getBoundingClientRect().width > 40 && b.textContent.trim() === 'Try again'; })()`), 'edit: Try again is shown under the message');
  await shot('edit-timeout-1440-light');
  await evaluate(`${retryBtn}.click(), true`);
  expect(await waitFor(`/Nothing changed/.test(${editStatus})`, 8000) && editCalls.length === 2 && editCalls[1] === editCalls[0], `edit: Try again sends the same ask again (${editCalls.join(' | ')})`);
  expect(await evaluate(`${retryBtn}.hidden`), 'edit: Try again goes away once the ask was answered');

  // ── 2. It keeps failing: a calm message, Try again, then Reload.
  coreMode = 'all';
  await open();
  await sleep(800);
  expect(await evaluate(`!window.FrameUpBriefCore && Boolean(document.getElementById('fu-brief-input'))`), 'still failing: the core did not load, the brief box is there');
  await typeBrief(BRIEF);
  await submit();
  expect(await waitFor(errorShown, 10000), 'still failing: Design shows the error view (not a dead button)');
  expect(/Part of FrameUp didn’t load\. Check your connection and try again\./.test(await evaluate(errorText)), `still failing: the calm message ("${await evaluate(errorText)}")`);
  expect(await evaluate(retryLabel) === 'Try again', 'still failing: the first failure offers Try again');
  expect(await evaluate(`document.querySelector('.fu-brief-dock [data-edit="error"]').hidden`), 'still failing: no "Edit brief" (it cannot help)');
  // Visual check: the error view, 1440 / 375, light / dark.
  for (const theme of ['light', 'dark']) {
    await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply(${JSON.stringify(theme)}) : (document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
    for (const width of [1440, 375]) {
      await setSize(width);
      const fit = await evaluate(`(() => { const e = document.querySelector('.fu-brief__error'); const r = e.getBoundingClientRect(); const b = document.querySelector('.fu-brief-dock [data-brief="retry"]').getBoundingClientRect(); return { inView: r.left >= 0 && r.right <= innerWidth + 0.5, noScroll: document.documentElement.scrollWidth <= innerWidth + 1, button: b.height >= 32 && b.width >= 64 }; })()`);
      expect(fit.inView && fit.noScroll && fit.button, `still failing: the error view fits at ${width} ${theme} (${JSON.stringify(fit)})`);
      await shot(`load-error-${width}-${theme}`);
    }
  }
  await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply('light') : (document.documentElement.dataset.theme = 'light'), true)`);
  await setSize(1440);
  // A second failure: Reload.
  await evaluate(`document.querySelector('.fu-brief-dock [data-brief="retry"]').click(), true`);
  expect(await waitFor(`${errorShown} && (${retryLabel}) === 'Reload'`, 10000), `still failing: a second failure offers Reload ("${await evaluate(retryLabel)}")`);
  await shot('load-error-reload-1440-light');
  await sleep(2600);
  expect(reports.length > 0 ? coreReports().length === 1 : true, `still failing: the load that stayed broken is reported once (${coreReports().length})`);
  expect(!errors.some(e => /did not load|frameup-brief/i.test(e)), `still failing: no uncaught error or unhandled rejection (${errors.join(' | ') || 'none'})`);

  // ── 2b. It comes back: Try again designs, Edit with AI loads too.
  coreMode = 'all';
  await open();
  await typeBrief(BRIEF);
  await submit();
  expect(await waitFor(errorShown, 10000) && await evaluate(retryLabel) === 'Try again', 'comes back: the first failure shows Try again');
  coreMode = 'ok';
  await evaluate(`document.querySelector('.fu-brief-dock [data-brief="retry"]').click(), true`);
  expect(await waitFor(resultShown, 15000), 'comes back: Try again loads the core and designs');
  expect(await waitFor(`Boolean(window.FrameUpBriefEdit) && Boolean(document.querySelector('.fu-brief__edit-input'))`, 10000), 'comes back: Edit with AI loads too (it waited for the core)');
  expect(!errors.length, `comes back: no uncaught errors (${errors.join(' | ') || 'none'})`);

  // ── 4. Only Edit with AI fails to load: the design works, a note with Try again sits in its place.
  coreMode = 'ok';
  editMode = 'all';
  await open();
  await typeBrief(BRIEF);
  await submit();
  expect(await waitFor(resultShown, 15000), 'edit missing: Design still makes a design');
  const note = `(() => { const box = document.querySelector('.fu-brief__edit'); return box && !box.hidden ? box.textContent.replace(/\\s+/g, ' ').trim() : ''; })()`;
  const editRetry = `document.querySelector('.fu-brief__edit [data-brief="edit-retry"]')`;
  expect(await waitFor(`/Edit with AI didn’t load\\. Check your connection and try again\\./.test(${note})`, 6000), `edit missing: a note in the edit box's place ("${await evaluate(note)}")`);
  expect(await evaluate(`${editRetry}?.textContent.trim() === 'Try again'`), 'edit missing: with Try again');
  for (const theme of ['light', 'dark']) {
    await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply(${JSON.stringify(theme)}) : (document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
    for (const width of [1440, 375]) {
      await setSize(width);
      await evaluate(`${editRetry}?.scrollIntoView({ block: 'center' }), true`);
      await shot(`edit-missing-${width}-${theme}`);
    }
  }
  await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply('light') : (document.documentElement.dataset.theme = 'light'), true)`);
  await setSize(1440);
  await evaluate(`${editRetry}.click(), true`);
  expect(await waitFor(`${editRetry}?.textContent.trim() === 'Reload'`, 10000), 'edit missing: a second failure offers Reload');
  // A new page load: Edit with AI fails, then comes back on Try again.
  await open();
  await typeBrief(BRIEF);
  await submit();
  expect(await waitFor(`${resultShown} && Boolean(${editRetry})`, 15000), 'edit comes back: the note shows first');
  editMode = 'ok';
  await evaluate(`${editRetry}.click(), true`);
  expect(await waitFor(`Boolean(window.FrameUpBriefEdit) && Boolean(document.querySelector('.fu-brief__edit-input')) && !${editRetry}`, 10000), 'edit comes back: Try again loads Edit with AI and the edit box replaces the note');
  expect(!errors.length, `edit missing: no uncaught errors (${errors.join(' | ') || 'none'})`);

} catch (error) {
  failures.push(`crashed: ${error.stack || error.message}`);
  console.log('FAIL crashed:', error.stack || error.message);
} finally {
  browser.close();
  server.close();
}
console.log(failures.length ? `\nbrief load retry: ${failures.length} failed` : '\nbrief load retry: all passed');
process.exit(failures.length ? 1 : 0);
