// Long Quote name tag in the real editor, headless Chrome (/api/* stubbed: no
// AI, no Supabase, no network):
//   a Generate spec with fields.speaker prints the speaker (state, the panel's
//   Name tag field, the export payload's byline, the canvas);
//   a name typed for that quote, then a NEW Generate design with no speaker:
//   the default "BY ES STAFF" comes back (the typed name never stays);
//   Design from a brief (frameup-brief-apply.js): the brief's speaker on the
//   tag; an edit of a Long Quote (ctx.edit) keeps a typed name; a new brief
//   design with no named speaker resets it.
//   Generate page (generate.html, ES templates, Long Quote picked): a reply
//   with no designs and the server's "No Long Quote:" note shows that note
//   (name the speaker), not the generic "didn't fit this brief"; checked at
//   1440 and 375, light and dark, with no horizontal scroll.
// Run: node scripts/check-long-quote-speaker.mjs  (skips without Chrome)
//   QUOTE_SHOTS=<dir> saves the canvas for each state.
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('long quote speaker: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('long quote speaker: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.QUOTE_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const SPEAKER_NOTE = 'No Long Quote: it shows who said the words, and neither the brief nor the research names them. Name the speaker in the brief (for example: Mahomes: "...").';
const genBodies = [];
const api = async (req, url, body) => {
  if (url.pathname === '/api/ai-status') return { body: { ok: true, mode: 'ai', userLimitUsd: 20, userSpentUsd: 1, teamLimitUsd: 45, teamSpentUsd: 2, admin: false } };
  if (url.pathname === '/api/es-generate' && req.method === 'GET') return { body: { roles: {} } };
  if (url.pathname === '/api/es-generate' && !body?.mode) { genBodies.push(body); return { body: { designs: [], runId: 'qa', notes: ['Skipped design 1 (long-quote): long quote names no speaker from the brief or the research', SPEAKER_NOTE] } }; }
  if (url.pathname === '/api/es-generate') return { body: { designs: [] } };
  return { status: 200, body: { ok: false } };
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
  const url = await evaluate(`document.getElementById('preview').toDataURL('image/png')`);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
};
const QUOTE = 'We have to be better in the fourth quarter, and that starts with me.';
const tag = `({ state: state.longQuoteName, field: document.getElementById('long-quote-name')?.value || '', byline: getLongQuotePostPayload().fields.byline, postType: state.postType })`;
const typeName = name => evaluate(`(() => { const el = document.getElementById('long-quote-name'); el.value = ${JSON.stringify(name)}; el.dispatchEvent(new Event('input', { bubbles: true })); return state.longQuoteName; })()`);
const genSpec = speaker => JSON.stringify({ postType: 'long-quote', sport: 'NFL', team: 'Kansas City Chiefs', lines: [QUOTE], fields: { text: QUOTE, ...(speaker ? { speaker } : {}) }, photo: null, photoFallback: false });

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html#instagram` });
  if (!await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpSpec) && document.body.dataset.currentPage === 'instagram'`, 30000)) throw new Error('the editor did not load');
  await sleep(1200);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);

  // 1. Generate: the speaker on the tag.
  await evaluate(`window.FrameUpSpec.apply(${genSpec('Patrick Mahomes')}).then(() => true)`);
  let t = await evaluate(tag);
  expect(t.postType === 'long-quote' && t.state === 'PATRICK MAHOMES' && t.field === 'PATRICK MAHOMES' && t.byline === 'PATRICK MAHOMES', `Generate speaker: tag ${JSON.stringify(t)}`);
  expect(await evaluate(`getComputedStyle(document.getElementById('long-quote-name-field')).display !== 'none'`), 'Generate speaker: the Name tag field shows on the panel');
  await shot('1-generate-speaker');

  // 2. A name typed for that quote; a NEW Generate design with no speaker.
  expect(await typeName('TRAVIS KELCE') === 'TRAVIS KELCE', 'typed: the name tag follows the field');
  await evaluate(`window.FrameUpSpec.apply(${genSpec('')}).then(() => true)`);
  t = await evaluate(tag);
  expect(t.state === 'BY ES STAFF' && t.field === 'BY ES STAFF' && t.byline === 'BY ES STAFF', `new Generate design, no speaker: default tag back ${JSON.stringify(t)}`);
  await shot('2-generate-default');

  // 3. Design from a brief, through frameup-brief-apply.js.
  expect(await waitFor(`Boolean(window.FrameUpBriefApply)`, 15000), 'brief: the appliers loaded');
  const option = JSON.stringify({ template: 'long-quote', fields: { text: QUOTE }, lines: [QUOTE], sport: 'NFL', team: 'Kansas City Chiefs' });
  const apply = ctx => evaluate(`window.FrameUpBriefApply.apply(${option}, ${JSON.stringify({ workspace: 'instagram', photoFallback: false, ...ctx })}).then(() => true)`);
  await apply({ brief: `Mahomes on the loss: "${QUOTE}"`, subject: 'Patrick Mahomes' });
  t = await evaluate(tag);
  expect(t.state === 'PATRICK MAHOMES' && t.byline === 'PATRICK MAHOMES', `brief: the brief's speaker (full name) ${JSON.stringify(t)}`);
  await typeName('PAT MAHOMES');
  await apply({ brief: `"${QUOTE}"`, edit: true });
  t = await evaluate(tag);
  expect(t.state === 'PAT MAHOMES' && t.field === 'PAT MAHOMES', `brief edit, no speaker: the typed name stays ${JSON.stringify(t)}`);
  await apply({ brief: `"${QUOTE}"` });
  t = await evaluate(tag);
  expect(t.state === 'BY ES STAFF' && t.field === 'BY ES STAFF' && t.byline === 'BY ES STAFF', `new brief design, no speaker: default tag ${JSON.stringify(t)}`);

  // 4. A long name stays on the canvas (the tag grows to the right).
  await evaluate(`window.FrameUpSpec.apply(${genSpec('Shai Gilgeous-Alexander')}).then(() => true)`);
  t = await evaluate(tag);
  expect(t.state === 'SHAI GILGEOUS-ALEXANDER', 'long name: on the tag');
  const width = await evaluate(`(() => { const c = document.createElement('canvas').getContext('2d'); c.font = '900 29px "' + POST_FONT_FAMILY + '", "Roboto Condensed", sans-serif'; return Math.ceil(c.measureText('X'.repeat(40)).width + 12) + LONG_QUOTE_TEMPLATE.card.x + LONG_QUOTE_TEMPLATE.byline.x; })()`);
  expect(width <= 1080, `long name: a 40-character tag ends inside the 1080 px canvas (${width} px, worst case)`);
  await shot('3-generate-long-name');

  // 5. Generate page: the speaker note reaches the person.
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(`localStorage.setItem('frameup.generate.look.v1', 'templates'); localStorage.setItem('frameup.generate.director.v1', JSON.stringify({ plan: false })); sessionStorage.clear(); true`);
  await send('Page.navigate', { url: `${base}/generate.html` });
  if (!await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpGenerate) && Boolean(document.querySelector('#gen-formats [data-type="long-quote"]'))`, 30000)) throw new Error('Generate did not load');
  await sleep(600);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);
  await evaluate(`document.getElementById('gen-plan')?.getAttribute('aria-checked') === 'true' && document.getElementById('gen-plan').click(), true`);
  await evaluate(`document.querySelector('#gen-formats [data-type="long-quote"]').click(), true`);
  await evaluate(`(() => { const b = document.getElementById('gen-brief'); b.value = ${JSON.stringify(`Long quote post: "${QUOTE}"`)}; b.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('gen-submit').click(); return true; })()`);
  expect(await waitFor(`!document.getElementById('gen-notice').hidden && !window.FrameUpGenerate.isBusy()`, 20000), 'Generate: the empty reply shows a notice');
  expect(genBodies.length === 1 && JSON.stringify(genBodies[0].formats) === '["long-quote"]', `Generate: one request, Long Quote picked (${JSON.stringify(genBodies.map(b => b.formats))})`);
  const notice = await evaluate(`document.getElementById('gen-notice').innerText`);
  expect(/No Long Quote this time/.test(notice) && /Name the speaker in the brief/.test(notice) && !/No Long Quote:/.test(notice) && /It shows who said the words/.test(notice), `Generate: the speaker note is shown (${JSON.stringify(notice)})`);
  expect(!/didn't fit this brief/.test(notice), 'Generate: not the generic "didn\'t fit this brief"');
  expect(await evaluate(`[...document.querySelectorAll('#gen-notice button')].some(b => /Use Auto and retry/.test(b.textContent))`), 'Generate: the "Use Auto and retry" action stays');
  for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [375, 'light'], [375, 'dark']]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
    await evaluate(`window.FrameUpTheme?.apply?.(${JSON.stringify(theme)}), true`);
    await sleep(300);
    const fit = await evaluate(`(() => { const n = document.getElementById('gen-notice'); n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); const doc = document.documentElement; return { scroll: doc.scrollWidth - doc.clientWidth, left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, clipped: [...n.querySelectorAll('*')].some(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible') }; })()`);
    expect(fit.scroll <= 0 && fit.left >= 0 && fit.right <= fit.vw && !fit.clipped, `Generate notice at ${width} ${theme}: inside the page, no horizontal scroll (${JSON.stringify(fit)})`);
    if (SHOTS) {
      const capture = await send('Page.captureScreenshot', { format: 'png' });
      if (capture.result?.data) fs.writeFileSync(path.join(SHOTS, `4-generate-note-${width}-${theme}.png`), Buffer.from(capture.result.data, 'base64'));
    }
  }

  expect(!errors.length, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (error) {
  failures.push(`run: ${error.message}`);
} finally {
  browser.close();
  server.close();
}

if (failures.length) {
  console.error(`\nlong quote speaker: ${failures.length} failed\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('\nlong quote speaker: all checks passed');
