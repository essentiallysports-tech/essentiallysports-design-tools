// Long Quote name tag in the real editor, headless Chrome (/api/* stubbed: no
// AI, no Supabase, no network):
//   a Generate spec with fields.speaker prints the speaker (state, the panel's
//   Name tag field, the export payload's byline, the canvas);
//   a name typed for that quote, then a NEW Generate design with no speaker:
//   the default "BY ES STAFF" comes back (the typed name never stays);
//   Design from a brief (frameup-brief-apply.js): the brief's speaker on the
//   tag; an edit of a Long Quote (ctx.edit) keeps a typed name; a new brief
//   design with no named speaker resets it.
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

const { server, base } = await startServer({ api: async () => ({ status: 200, body: { ok: false } }) });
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
