// NL Puzzle page (nl-puzzle.html) in headless Chrome. /api/es-image-search is
// stubbed (results + the ?image= proxy serving a licensed-photo fixture).
//   - sidebar entry right under Newsletter, the page loads with 3 answers
//   - answers: Add up to 4 (then disabled), Delete down to 3 (then disabled)
//   - Download stays off until photo, question and every answer are filled
//   - Image Pool search -> pick -> preview draws tiles, "?" centre is green
//   - crop click hides another tile; Shuffle changes the order
//   - Newsletter dropdown: every newsletter, Golf by default, colours follow it, remembered
//   - JPG and PNG download at exactly 1344x704, tracked as exported
//   - UI scan at 1440/1024/768/375, light and dark
// Run: node scripts/check-nl-puzzle-ui.mjs   (NLP_SHOTS=<dir> saves screenshots)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const CHROME = findChrome() || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => fs.existsSync(p)) || '';
if (!CHROME) { console.log('nl puzzle ui: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('nl puzzle ui: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.NLP_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// A licensed-photo fixture (raw RGBA) -> PNG bytes.
function fixture(name) {
  const buf = zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/fi', `${name}.rgba.gz`)));
  return { width: buf.readUInt32LE(0), height: buf.readUInt32LE(4), data: buf.subarray(8) };
}
const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = buf => { let c = -1; for (const x of buf) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function png({ width: w, height: h, data }) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; data.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const chunk = (type, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(type), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PHOTO = png(fixture('manning-src'));
const CDN = 'https://image-cdn.essentiallysports.com/wp-content/uploads/';

const searches = [];
const api = (req, url) => {
  if (url.pathname !== '/api/es-image-search') return null;
  const q = url.searchParams.get('query') || '';
  searches.push(q);
  return { status: 200, body: { query: q, results: [1, 2, 3].map(i => {
    const sourceUrl = `${CDN}photo-${i}.jpg`;
    return { id: `p${i}`, title: `Photo ${i}`, credit: 'Imago', sourceUrl, proxyUrl: `/api/es-image-search?image=${encodeURIComponent(sourceUrl)}`, thumbUrl: `/api/es-image-search?image=${encodeURIComponent(sourceUrl)}` };
  }) } };
};
const extra = url => (url.pathname === '/api/es-image-search' && url.searchParams.get('image') ? { type: 'image/png', body: PHOTO } : null);

const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://www.essentiallysports.com/*', '*://image-cdn.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*'];
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); };
const waitFor = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(150); } return false; };

// The Hero FI UI scan, pointed at this page.
const fiCheck = fs.readFileSync(path.join(ROOT, 'scripts/check-fi-ui.mjs'), 'utf8');
const SCAN = fiCheck.match(/const SCAN = (`[\s\S]*?\}\)\(\)`);/)[1]
  .replace("getElementById('fi-view')", "getElementById('np-view')")
  .replace("'no fi view'", "'no np view'")
  .replace("'.fi-step, .fi-person, .fi-downloads, .fi-row'", "'.np-step, .np-option, .np-downloads, .np-row'");
const scanExpr = eval(SCAN); // the template literal -> the page script
const WIDTHS = [1440, 1024, 768, 375];
const uiIssues = [];
async function setSize(w) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 500 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 500 }); }
const setTheme = theme => evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply(${JSON.stringify(theme)}) : (document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
async function shot(file) {
  if (!SHOTS) return;
  const m = await send('Page.getLayoutMetrics');
  const h = Math.min(6000, Math.ceil(m.result?.cssContentSize?.height || 900));
  const w = Math.ceil(m.result?.cssLayoutViewport?.clientWidth || 1440);
  const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 }, captureBeyondViewport: true });
  if (r.result?.data) fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.result.data, 'base64'));
}
async function sweep(stateName) {
  for (const w of WIDTHS) {
    await setSize(w);
    await sleep(400);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await sleep(250);
      let r = await evaluate(scanExpr);
      if (r.issues.length) { await sleep(800); r = await evaluate(scanExpr); }
      r.issues.forEach(issue => uiIssues.push(`${stateName} ${w} ${theme}: ${issue}`));
      await shot(`${stateName}-${w}-${theme}.png`);
    }
  }
  await setSize(1440);
  await setTheme('light');
}
const click = sel => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
const type = (sel, text) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const frame = () => sleep(120);

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); return true; })()`);
  await send('Page.navigate', { url: `${base}/nl-puzzle.html` });
  const ok = await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpNLPuzzle) && document.getElementById('np-view').dataset.state !== 'loading'`, 30000);
  if (!ok) throw new Error('nl-puzzle did not load: ' + await evaluate('location.href'));
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove();
    window.__downloads = []; window.__tracked = []; const blobs = new Map(); const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = b => { const u = make(b); blobs.set(u, b); return u; };
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__downloads.push({ name: this.download, blob: blobs.get(this.href) }); };
    Object.defineProperty(window, 'FrameUpTrack', { configurable: true, writable: true, value: { track: () => null, exported: info => { window.__tracked.push(info); return null; } } });
    return true; })()`);

  // ── Sidebar: NL Puzzle right under Newsletter, and current.
  await waitFor(`Boolean(document.querySelector('.es-sidebar [data-shell-id="nl-puzzle"]'))`, 8000);
  expect(await evaluate(`(() => { const ids = [...document.querySelectorAll('.es-sidebar [data-shell-id]')].map(a => a.dataset.shellId); const i = ids.indexOf('newsletter'); return i >= 0 && ids[i + 1] === 'nl-puzzle'; })()`), 'nav: NL Puzzle sits right under Newsletter in the sidebar');
  expect(await evaluate(`(() => { const a = document.querySelector('.es-sidebar [data-shell-id="nl-puzzle"]'); return a && (a.getAttribute('aria-current') === 'page' || a.classList.contains('is-active') || a.classList.contains('active')); })()`), 'nav: NL Puzzle is the current page');

  // ── Empty state.
  expect(await evaluate(`document.querySelectorAll('#np-options input').length === 3`), 'empty: three answers to start');
  expect(await evaluate(`[...document.querySelectorAll('.np-remove')].every(b => b.disabled)`), 'empty: delete is off at 3 answers');
  expect(await evaluate(`document.getElementById('np-dl-jpg').disabled && /photo/.test(document.getElementById('np-missing').textContent)`), 'empty: download is off and says what is missing');
  await sweep('empty');

  // ── Answers: add to 4, then capped; delete back to 3, then capped.
  await click('#np-add'); await frame();
  expect(await evaluate(`document.querySelectorAll('#np-options input').length === 4 && document.getElementById('np-add').disabled`), 'answers: Add goes to 4, then is off');
  expect(await evaluate(`[...document.querySelectorAll('.np-remove')].every(b => !b.disabled)`), 'answers: delete is on at 4');
  await click('#np-add'); await frame();
  expect(await evaluate(`document.querySelectorAll('#np-options input').length === 4`), 'answers: never more than 4');
  await type('#np-option-3', 'To delete');
  await click('.np-option:nth-child(4) .np-remove'); await frame();
  expect(await evaluate(`document.querySelectorAll('#np-options input').length === 3 && !document.getElementById('np-add').disabled && FrameUpNLPuzzle.state.options.length === 3 && !FrameUpNLPuzzle.state.options.includes('To delete')`), 'answers: delete removes that answer, back to 3');

  // ── Photo from the ES Image Pool.
  await type('#np-search', 'David Frost');
  await evaluate(`document.getElementById('np-search-form').requestSubmit(), true`);
  expect(await waitFor(`document.querySelectorAll('.np-result').length === 3`), 'photo: Image Pool search shows results');
  expect(searches.includes('David Frost'), 'photo: search sends the query');
  await click('.np-result');
  expect(await waitFor(`document.getElementById('np-view').dataset.state === 'ready' && !document.getElementById('np-crop-wrap').hidden`), 'photo: picking a result loads it and shows the crop');
  await sleep(300);
  // Centre of the "?" tile is green; a photo tile is not paper colour.
  const px = await evaluate(`(() => { const c = document.getElementById('np-canvas').getContext('2d'); const at = (x, y) => [...c.getImageData(x, y, 1, 1).data]; return { q: at(${8 + 220 + 14 + 20}, ${8 + 220 + 14 + 20}), tile: at(118, 118), gap: at(${8 + 220 + 7}, 118) }; })()`);
  expect(px.q[1] > px.q[0] + 20 && px.q[1] < 90, `preview: the "?" tile is dark green (${px.q})`);
  expect(!(px.tile[0] > 240 && px.tile[1] > 235), `preview: tile 1 shows the photo (${px.tile})`);
  expect(px.gap[0] > 240 && px.gap[1] > 235, `preview: gaps between tiles are paper (${px.gap})`);

  // Crop click hides another piece; Shuffle changes the order.
  const before = await evaluate(`JSON.stringify(NLPuzzleRender.planTiles(FrameUpNLPuzzle.state.seed, FrameUpNLPuzzle.state.hidden))`);
  await evaluate(`(() => { const c = document.getElementById('np-crop'); const r = c.getBoundingClientRect(); const o = { bubbles: true, pointerId: 1, clientX: r.left + r.width / 2 - Math.min(r.width, r.height) / 2 + 6, clientY: r.top + r.height / 2 }; c.dispatchEvent(new PointerEvent('pointerdown', o)); c.dispatchEvent(new PointerEvent('pointerup', o)); return true; })()`);
  await frame();
  expect(await evaluate(`FrameUpNLPuzzle.state.hidden !== 4`), 'crop: clicking a tile hides it');
  await click('#np-shuffle'); await frame();
  const after = await evaluate(`JSON.stringify(NLPuzzleRender.planTiles(FrameUpNLPuzzle.state.seed, FrameUpNLPuzzle.state.hidden))`);
  expect(before !== after, 'shuffle: the order changes');

  // ── Text, then download.
  expect(await evaluate(`document.getElementById('np-dl-jpg').disabled`), 'download: still off without the question');
  await type('#np-headline', "Which Golfer Recently Said Global Schedule Doesn't Work for Americans?");
  await type('#np-option-0', 'Bryson DeChambeau');
  await type('#np-option-1', 'Brooks Koepka');
  await type('#np-option-2', 'David Frost');
  await frame();
  expect(await evaluate(`!document.getElementById('np-dl-jpg').disabled && !document.getElementById('np-missing').textContent`), 'download: on once everything is filled');
  // ── Zoom goes to 5x.
  await type('#np-zoom', '5'); await frame();
  expect(await evaluate(`document.getElementById('np-zoom').value === '5' && document.getElementById('np-zoom-out').textContent === '5.0x' && window.FrameUpNLPuzzle.state.crop.zoom === 5`), 'zoom: the slider reaches 5x');
  await shot('zoom-5x.png');
  await type('#np-zoom', '1'); await frame();
  await sweep('ready');

  for (const [btn, fmt, mime] of [['#np-dl-jpg', 'jpg', 'image/jpeg'], ['#np-dl-png', 'png', 'image/png']]) {
    await click(btn);
    expect(await waitFor(`window.__downloads.some(d => d.name.endsWith('.${fmt}'))`), `download: ${fmt} saved`);
    const info = await evaluate(`(async () => { const d = window.__downloads.find(d => d.name.endsWith('.${fmt}')); const bmp = await createImageBitmap(d.blob); return { name: d.name, type: d.blob.type, w: bmp.width, h: bmp.height }; })()`);
    expect(info.w === 1344 && info.h === 704 && info.type === mime, `download: ${fmt} is 1344x704 ${mime} (${JSON.stringify(info)})`);
    expect(info.name === `nl-puzzle-essentially-golf-which-golfer-recently-said-global-schedule-doesn.${fmt}`, `download: file name (${info.name})`);
  }
  expect(await evaluate(`window.__tracked.length === 2 && window.__tracked.every(t => t.tool === 'nl-puzzle' && t.width === 1344 && t.dest === 'download')`), 'download: both tracked as exported');

  // ── Newsletter dropdown.
  expect(await evaluate(`document.getElementById('np-publication').options.length === NLPuzzleRender.PUBLICATIONS.length && document.getElementById('np-publication').value === 'essentially-golf'`), 'newsletter: every newsletter listed, Essentially Golf by default');
  await evaluate(`(() => { const s = document.getElementById('np-publication'); s.value = 'steelers-huddle'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(300);
  const q2 = await evaluate(`[...document.getElementById('np-canvas').getContext('2d').getImageData(${8 + 220 + 14 + 20}, ${8 + 220 + 14 + 20}, 1, 1).data]`);
  expect(q2[0] < 20 && q2[1] < 20 && q2[2] < 20, `newsletter: Steelers Huddle makes the "?" tile black (${q2})`);
  expect(await evaluate(`localStorage.getItem('frameup.nlPuzzle.publication') === 'steelers-huddle'`), 'newsletter: the choice is remembered');
  await click('#np-dl-jpg');
  expect(await waitFor(`window.__downloads.some(d => d.name.startsWith('nl-puzzle-steelers-huddle-'))`), 'newsletter: the file name carries the newsletter');
  expect(await evaluate(`window.__tracked.at(-1)?.meta?.publication === 'steelers-huddle'`), 'newsletter: tracked with the newsletter');
  if (SHOTS) {
    // Every newsletter's puzzle on one sheet, for a look.
    const sheet = await evaluate(`(async () => {
      const pubs = NLPuzzleRender.PUBLICATIONS; const cols = 4; const w = 672, h = 352, pad = 16, lab = 28;
      const rows = Math.ceil(pubs.length / cols);
      const c = document.createElement('canvas'); c.width = cols * (w + pad) + pad; c.height = rows * (h + lab + pad) + pad;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      const one = document.createElement('canvas'); one.width = NLPuzzleRender.WIDTH; one.height = NLPuzzleRender.HEIGHT;
      pubs.forEach((p, i) => {
        NLPuzzleRender.drawPuzzle(one.getContext('2d'), { ...FrameUpNLPuzzle.state, publication: p.id });
        const cx = pad + (i % cols) * (w + pad), cy = pad + Math.floor(i / cols) * (h + lab + pad);
        x.fillStyle = '#111'; x.font = '700 18px Roboto'; x.fillText(p.label, cx, cy + 20);
        x.drawImage(one, cx, cy + lab, w, h);
      });
      return c.toDataURL('image/png').split(',')[1];
    })()`);
    fs.writeFileSync(path.join(SHOTS, 'publications.png'), Buffer.from(sheet, 'base64'));
  }

  // Save the final image for a look.
  if (SHOTS) {
    const b64 = await evaluate(`(async () => { const d = window.__downloads.find(d => d.name.endsWith('.png')); const buf = await d.blob.arrayBuffer(); let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); })()`);
    fs.writeFileSync(path.join(SHOTS, 'export.png'), Buffer.from(b64, 'base64'));
  }

  expect(!errors.length, 'no page errors: ' + errors.join(' | '));
} catch (error) {
  failures.push('crashed: ' + (error.stack || error.message));
} finally {
  browser.close();
  server.close();
}

const real = uiIssues;
if (failures.length || real.length) {
  failures.forEach(f => console.log('  FAIL ' + f));
  real.forEach(i => console.log('  UI   ' + i));
  exitCode = 1;
}
console.log(`nl puzzle ui: ${failures.length} failures, ${real.length} UI issues`);
process.exit(exitCode);
