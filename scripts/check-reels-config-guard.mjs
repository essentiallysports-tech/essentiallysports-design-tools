// Reels Studio regression (UI lane, 2026-11-28): the page must load when the
// config reply is partial (no `voice` block: an old server, a proxy answering
// 200, a trimmed reply). It used to throw "reading 'ready'" in costEstimate and
// leave Create blank. Also checks the Write layout does not jump while the
// config and the stories load (2026-11-30: no style cards; the AI decides).
// Real headless Chrome over CDP (scripts/_qa-chrome.mjs); every API is stubbed.
// Run: node scripts/check-reels-config-guard.mjs   (skips if Chrome isn't installed)
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('reels config guard: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('reels config guard: skipped (needs Node with WebSocket)'); process.exit(0); }

const REPLIES = {
  'no voice': { ok: true, ai: true },
  'voice null': { ok: true, ai: true, voice: null },
  'empty object': {},
};
let reply = REPLIES['no voice'];
let slow = 0;
const api = async (req, url, body) => {
  if (url.pathname === '/api/reel-maker') {
    if (body && body.mode === 'config') return { status: 200, body: reply, delay: slow };
    if (body && body.mode === 'trends') return { status: 200, body: { ok: true, items: [{ id: 't1', sport: 'nfl', title: 'A story', publishedAt: new Date().toISOString() }] }, delay: slow };
    return { status: 200, body: { ok: true, projects: [] } };
  }
  if (url.pathname === '/api/ai-status') return { status: 200, body: { ok: true, mode: 'ai' } };
  return null;
};

const { server, base } = await startServer({ api });
const page = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = page;
const errors = [];
page.on(m => { if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]); });
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*://*.supabase.co/rest/v1/*'] });
await send('Page.navigate', { url: `${base}/__blank` }); await sleep(400);
await evaluate(FAKE_SESSION);

const fails = [];
for (const [name, body] of Object.entries(REPLIES)) {
  reply = body;
  errors.length = 0;
  await evaluate(`(() => { try { sessionStorage.setItem('frameup.tours.offered', '1'); } catch {} return 1; })()`);
  await send('Page.navigate', { url: `${base}/reel-maker.html` });
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) { await sleep(200); ready = await evaluate('Boolean(window.ReelMakerPage && window.ReelMakerCtx)').catch(() => false); }
  await sleep(800);
  const r = await evaluate(`({ hint: (document.querySelector('#rm-make-hint')?.textContent || '').trim(), make: Boolean(document.querySelector('#rm-make') && document.querySelector('#rm-make').getBoundingClientRect().height > 0), prompt: Boolean(document.querySelector('#rm-prompt') && document.querySelector('#rm-prompt').getBoundingClientRect().height > 0), cards: document.querySelectorAll('[data-style4], [data-length]').length, voice: JSON.stringify(window.ReelMakerCtx?.state.config.voice || null) })`).catch(e => ({ error: String(e) }));
  const bad = errors.filter(e => /ready|voice|config/i.test(e));
  if (!ready) fails.push(`${name}: the page did not start`);
  if (bad.length) fails.push(`${name}: ${bad[0]}`);
  if (!r.hint || !r.make || !r.prompt) fails.push(`${name}: Write did not render (hint "${r.hint}", Make ${r.make}, script box ${r.prompt})`);
  if (r.cards) fails.push(`${name}: ${r.cards} style / length options are back on Write (the AI decides the treatment)`);
  if (!/"ready":false/.test(r.voice || '')) fails.push(`${name}: config.voice is not a captions-only default: ${r.voice}`);
}

// Layout shift: Make my reel and the script box stay put while the config and the stories arrive (slow replies).
reply = REPLIES['no voice'];
slow = 1500;
const sizes = [];
const pos = `(() => { const m = document.querySelector('#rm-make'); const p = document.querySelector('#rm-prompt'); if (!m || !p) return null; return { make: Math.round(m.getBoundingClientRect().top + scrollY), prompt: Math.round(p.getBoundingClientRect().height), hint: Math.round(document.querySelector('#rm-make-hint').getBoundingClientRect().height) }; })()`;
for (const w of [1440, 1024, 768, 390]) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 });
  await send('Page.navigate', { url: `${base}/reel-maker.html` });
  let before = null;
  for (let i = 0; i < 60 && !before; i++) { await sleep(100); before = await evaluate(`window.ReelMakerCtx ? ${pos} : null`).catch(() => null); }
  await sleep(2600);
  const after = await evaluate(pos);
  sizes.push(`${w}: ${before && before.make}->${after && after.make}`);
  if (!before || !after) fails.push(`${w}: Write did not render`);
  else if (Math.abs(after.make - before.make) > 2) fails.push(`layout shift at ${w}: Make my reel moved ${after.make - before.make} px when the config / stories arrived`);
}
slow = 0;

page.close(); server.close();
console.log('sizes', sizes.join(', '));
if (fails.length) { fails.forEach(f => console.log(`FAIL ${f}`)); console.log(`reels config guard: ${fails.length} problem(s)`); process.exit(1); }
console.log(`reels config guard: the page loads with ${Object.keys(REPLIES).length} partial config replies; Make my reel stays put (top px before->after ${sizes.join(', ')})`);
