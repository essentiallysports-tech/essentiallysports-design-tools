// Hero FI page (fi-studio.html) in headless Chrome, every API stubbed:
// /api/fi-restyle (config, subjects, restyle with the cached Gemini fixture),
// /api/es-image-search (results + the ?image= proxy serving the licensed
// fixtures). No real network, no Gateway.
//   - the flag + nav entry (admins only, hidden for others)
//   - three steps, Find people from a headline, the cost on the button
//   - Make: three layouts (Lead centre, Lead left, Team colours), each desktop + mobile; full-size downloads at the
//     exact sizes (D 2560x1240, M 1478x2560, newsletter 1347x654, zip)
//   - disclosure + credits, the AI-retouch wording, headline overlay verbatim
//   - the admins-only state; a UI scan at 1440/1024/768/375, light and dark
// Run: perl -e 'alarm 300; exec @ARGV' node scripts/check-fi-ui.mjs
//   FI_SHOTS=<dir> saves screenshots.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('fi ui: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('fi ui: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.FI_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// Fixtures (raw RGBA, 200 px) -> PNG bytes.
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
const PNGS = Object.fromEntries(['manning-src', 'manning-ai', 'burrow-src', 'burrow-ai'].map(n => [n, png(fixture(n))]));
const CDN = 'https://image-cdn.essentiallysports.com/wp-content/uploads/';
const who = text => (/burrow/i.test(text) ? 'burrow' : 'manning');

let mode = 'ok';
const posts = [];
const searches = [];
const api = (req, url, body) => {
  if (url.pathname === '/api/es-image-search') {
    const q = url.searchParams.get('query') || '';
    if (q) searches.push(q);
    const n = who(q);
    return { status: 200, body: { query: q, source: 'mcp-agency', results: [1, 2, 3].map(i => {
      const sourceUrl = `${CDN}${n}-${i}.jpg`;
      return { id: `${n}${i}`, title: `${n} photo ${i}`, credit: 'Imago', sourceUrl, proxyUrl: `/api/es-image-search?image=${encodeURIComponent(sourceUrl)}`, thumbUrl: `/api/es-image-search?image=${encodeURIComponent(sourceUrl)}` };
    }) } };
  }
  if (url.pathname !== '/api/fi-restyle') return null;
  if (mode === 'admins') return { status: 403, body: { error: 'Hero FI is open to admins only for now.', reason: 'admins' } };
  if (req.method === 'GET') return { status: 200, body: { configured: true, access: 'admins', model: 'google/gemini-nano-banana-2.1', promptVersion: 'fi-bw-2', perSubjectUsd: 0.0336 } };
  posts.push(body);
  if (body?.op === 'subjects') return { status: 200, body: { ok: true, headline: body.text, subjects: [{ name: 'Arch Manning', expression: 'focused', team: 'Texas' }, { name: 'Joe Burrow', expression: 'angry', team: 'Bengals' }], source: 'ai' } };
  // mode 'misalign': the AI image of the OTHER person (never lines up).
  const aiOf = url => (mode === 'misalign' ? (who(url) === 'burrow' ? 'manning' : 'burrow') : who(url));
  if (body?.op === 'restyle') return { status: 200, delay: mode === 'slow' ? 1500 : 200, body: { ok: true, image: `data:image/png;base64,${PNGS[`${aiOf(body.imageUrl || '')}-ai`].toString('base64')}`, model: 'google/gemini-nano-banana-2.1', costUsd: 0.042, cached: false, promptVersion: 'fi-bw-2' } };
  return { status: 400, body: { error: 'Bad request.' } };
};
// Image bytes go through `extra` (the api stub JSON-encodes bodies).
const extra = url => {
  const image = url.pathname === '/api/es-image-search' && url.searchParams.get('image');
  return image ? { type: 'image/png', body: PNGS[`${who(image)}-src`] } : null;
};
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://www.essentiallysports.com/*', '*://image-cdn.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'];
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); };
const waitFor = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(150); } return false; };

const SCAN = `(() => {
  const issues = []; const grid = [];
  const root = document.getElementById('fi-view');
  if (!root) return { issues: ['no fi view'], grid };
  const rgb = v => { const m = String(v).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const name = e => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/)[0] : '');
  const vis = e => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 1 && r.height > 1 && !e.closest('[hidden]') && !e.closest('.es-sr-only'); };
  const W = innerWidth;
  if (document.scrollingElement.scrollWidth > W + 1) issues.push('horizontal scroll: ' + document.scrollingElement.scrollWidth + ' at ' + W);
  const bgOf = e => { const layers = []; for (let a = e; a; a = a.parentElement) { const s = getComputedStyle(a); if (s.backgroundImage !== 'none') return null; const c = rgb(s.backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; } } let base = rgb(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255 }; if (base.a === 0) base = { r: 255, g: 255, b: 255 }; for (let i = layers.length - 1; i >= 0; i--) { const c = layers[i]; base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) }; } return base; };
  const br = root.getBoundingClientRect();
  if (br.left < -1 || br.right > W + 1) issues.push('view off screen ' + Math.round(br.left) + '..' + Math.round(br.right));
  const all = [root, ...root.querySelectorAll('*')].filter(e => !['svg', 'path', 'circle', 'rect', 'line', 'polyline'].includes(e.tagName.toLowerCase()) && vis(e));
  all.forEach(e => {
    const s = getComputedStyle(e);
    const text = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    if (text) {
      const fam = s.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      if (!/^(Roboto|Roboto Condensed|Acumin)/i.test(fam)) issues.push('font ' + fam + ' on ' + name(e));
      if (!e.closest(':disabled') && !e.closest('[aria-disabled="true"]') && !e.closest('.es-skeleton')) {
        const fg = rgb(s.color); const bg = bgOf(e);
        if (fg && bg) { let op = 1; for (let a = e; a; a = a.parentElement) op *= Number(getComputedStyle(a).opacity); const ink = { r: fg.r * op + bg.r * (1 - op), g: fg.g * op + bg.g * (1 - op), b: fg.b * op + bg.b * (1 - op) }; const size = parseFloat(s.fontSize); const need = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700) ? 3 : 4.5; const r = ratio(ink, bg); if (r < need - 0.02) issues.push('contrast ' + r.toFixed(2) + ' "' + text.slice(0, 24) + '" on ' + name(e)); }
      }
      if (/hidden|clip/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis' && !(+s.webkitLineClamp > 0) && !e.closest('[style*="-webkit-line-clamp"]') && getComputedStyle(e).webkitLineClamp === 'none') issues.push('clipped text "' + text.slice(0, 24) + '" on ' + name(e));
      const range = document.createRange(); range.selectNodeContents(e); const tr = range.getBoundingClientRect();
      if (tr.width && (tr.right > br.right + 1 || tr.left < br.left - 1) && s.textOverflow !== 'ellipsis' && !e.closest('.trends-filters')) issues.push('text outside the view "' + text.slice(0, 24) + '"');
    }
    if (e.matches('button, a[href], select, textarea, input:not([type=hidden]):not([type=file]), [role=radio], [role=menuitem]')) {
      const lab = e.getAttribute('aria-label') || e.textContent.trim() || e.getAttribute('title') || [...(e.labels || [])].map(l => l.textContent.trim()).join(' ') || '';
      if (!lab) issues.push('unlabelled ' + name(e));
      const r = e.getBoundingClientRect(); const p = e.closest('.trends-filters') ? null : e.closest('.fi-step, .fi-person, .fi-downloads, .fi-row')?.getBoundingClientRect();
      if (p && (r.left < p.left - 1 || r.right > p.right + 1)) issues.push('spills out: ' + name(e) + ' "' + (e.textContent.trim() || e.getAttribute('aria-label') || '').slice(0, 20) + '"');
      if (W < 500 && !e.closest('.es-sr-only') && r.height < 32 && r.width < 32) issues.push('small touch target ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' ' + name(e));
    }
    if (e.tagName === 'IMG' && e.getAttribute('src') && e.complete && !e.naturalWidth) issues.push('broken image ' + e.getAttribute('src').slice(0, 60));
    const sp = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].map(k => parseFloat(s[k]));
    if (/flex|grid/.test(s.display)) { const g1 = parseFloat(s.rowGap), g2 = parseFloat(s.columnGap); if (!isNaN(g1)) sp.push(g1); if (!isNaN(g2)) sp.push(g2); }
    if (!e.matches('input, select, textarea') && sp.some(v => v > 2.5 && Math.abs(v - Math.round(v / 4) * 4) > 0.6)) grid.push(name(e) + ' ' + sp.join('/'));
  });
  const rows = new Map();
  root.querySelectorAll('button, a.es-btn, a.td-act').forEach(b => { if (!vis(b)) return; const p = b.parentElement; const r = b.getBoundingClientRect(); if (!rows.has(p)) rows.set(p, []); rows.get(p).push(r); });
  for (const [p, rs] of rows) { const byTop = new Map(); rs.forEach(r => { const k = Math.round(r.top / 3); byTop.set(k, [...(byTop.get(k) || []), r.height]); }); for (const hs of byTop.values()) if (hs.length > 1 && Math.max(...hs) - Math.min(...hs) > 1.5) issues.push('misaligned buttons in ' + name(p) + ': ' + hs.map(Math.round).join('/')); }
  return { issues: [...new Set(issues)], grid: [...new Set(grid)] };
})()`;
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
async function sweep(state, widths = WIDTHS) {
  for (const w of widths) {
    await setSize(w);
    await sleep(400);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await sleep(250);
      let r = await evaluate(SCAN);
      if (r.issues.length) { await sleep(800); r = await evaluate(SCAN); }
      r.issues.forEach(issue => uiIssues.push(`${state} ${w} ${theme}: ${issue}`));
      await shot(`${state}-${w}-${theme}.png`);
    }
  }
  await setSize(1440);
  await setTheme('light');
}
async function open(m = 'ok') {
  mode = m;
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); indexedDB.deleteDatabase('frameup-fi'); return true; })()`);
  await send('Page.navigate', { url: `${base}/fi-studio.html` });
  const ok = await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpFIStudio) && document.getElementById('fi-view').dataset.state !== 'loading'`, 30000);
  if (!ok) throw new Error('fi-studio did not load: ' + await evaluate('location.href'));
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove();
    window.__downloads = []; const blobs = new Map(); const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = b => { const u = make(b); blobs.set(u, b); return u; };
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__downloads.push({ name: this.download, blob: blobs.get(this.href) }); };
    window.__copied = []; try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied.push(t); } } }); } catch (e) {} return true; })()`);
}
const click = sel => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  const started = Date.now();

  // ── Static: the flag, nav entry and page id.
  const shell = fs.readFileSync(path.join(ROOT, 'app-shell.js'), 'utf8');
  expect(/const FEATURES = Object\.freeze\(\{[^}]*webFi: 'admins'/.test(shell), 'flag: FEATURES.webFi is admins');
  expect(/id: 'hero-fi', label: 'Hero FI'[^}]*href: 'fi-studio\.html'[^}]*adminOnly: true/.test(shell), 'flag: the Hero FI nav item is adminOnly');
  expect(/FEATURES\.webFi \? \[\] : \['hero-fi'\]/.test(shell), 'flag: the nav item is filtered out when webFi is off');
  const pageJs = fs.readFileSync(path.join(ROOT, 'fi-studio.js'), 'utf8');
  expect(!/innerHTML|insertAdjacentHTML|document\.write/.test(pageJs), 'static: fi-studio.js builds the page with DOM nodes / textContent only');

  // ── Admins-only state.
  await open('admins');
  expect(await evaluate(`document.getElementById('fi-view').dataset.state === 'blocked' && document.getElementById('fi-grid').hidden && /admins only/.test(document.getElementById('fi-notice').textContent)`), 'admins: non-admins see the admins-only notice and no tool');
  expect(await evaluate(`(() => { const a = document.querySelector('.es-sidebar [data-shell-id="hero-fi"]'); return !a || a.hidden; })()`), 'admins: the sidebar item stays hidden for non-admins');

  // ── Empty page.
  await open('ok');
  expect(await evaluate(`document.querySelectorAll('.fi-step').length === 3`), 'empty: three steps');
  expect(await evaluate(`document.getElementById('fi-make').disabled`), 'empty: Make is disabled with nobody added');
  expect(await evaluate(`/\\$0\\.04 each/.test(document.getElementById('fi-cost').textContent)`), 'empty: the cost per person is shown');
  await sweep('empty', [1440, 375]);

  // ── Find people from a headline (typed text kept verbatim).
  const HEADLINE = 'Arch Manning STUNS as Joe Burrow fumes — “not again”';
  await evaluate(`(() => { const i = document.getElementById('fi-headline'); i.value = ${JSON.stringify(HEADLINE)}; return true; })()`);
  await click('#fi-find');
  expect(await waitFor(`document.querySelectorAll('.fi-person').length === 2 && document.querySelectorAll('.fi-photo[aria-checked="true"]').length === 2`), 'find: two people, each with a photo picked');
  expect(posts.some(p => p.op === 'subjects' && p.text === HEADLINE), 'find: the headline is sent as typed');
  expect(await evaluate(`document.getElementById('fi-overlay').value === ${JSON.stringify(HEADLINE)}`), 'find: the preview headline is the typed text, unchanged');
  expect(await evaluate(`/≈ \\$0\\.08/.test(document.getElementById('fi-make').textContent) && !document.getElementById('fi-make').disabled`), 'find: Make shows the estimated cost (≈ $0.08 for 2)');
  expect(await evaluate(`document.querySelector('.fi-star[aria-pressed="true"]')?.getAttribute('aria-label').includes('Arch Manning')`), 'find: the first person is the lead');

  // ── Make.
  await click('#fi-make');
  const made = await waitFor(`document.querySelectorAll('.fi-variant').length === 3 && !document.getElementById('fi-preview').hidden`, 60000);
  expect(made, `make: three layouts appear (status: ${await evaluate(`[...document.querySelectorAll('.fi-status, .fi-note')].map(s => s.textContent).join(' | ') + ' / ' + document.getElementById('fi-notice').textContent`)})`);
  if (!made) throw new Error('no layouts');
  expect(posts.filter(p => p.op === 'restyle').length === 2, 'make: one restyle per person');
  expect(posts.filter(p => p.op === 'restyle').every(p => /^https:\/\/image-cdn\.essentiallysports\.com\//.test(p.imageUrl)), 'make: restyles send the ES photo link (server fetches it)');
  expect(await evaluate(`[...document.querySelectorAll('.fi-variant')].every(v => v.querySelector('canvas.fi-variant__d') && v.querySelector('canvas.fi-variant__m'))`), 'make: each layout shows desktop and mobile');
  expect(await evaluate(`(() => { const d = document.querySelector('.fi-variant__d'); const m = document.querySelector('.fi-variant__m'); return Math.abs(d.width / d.height - 2560 / 1240) < 0.01 && Math.abs(m.width / m.height - 1478 / 2560) < 0.01; })()`), 'make: preview shapes match D and M');
  expect(await evaluate(`[...document.querySelectorAll('.fi-status')].every(s => /Ready/.test(s.textContent))`), 'make: every person reads Ready');
  // The paper is grey at the top and the bottom is black in the desktop preview.
  expect(await evaluate(`(() => { const c = document.querySelector('.fi-variant__d'); const x = c.getContext('2d'); const top = x.getImageData(5, 5, 1, 1).data; const bottom = x.getImageData(5, c.height - 3, 1, 1).data; return top[0] > 215 && top[2] >= top[0] && top[2] - top[0] < 30 && bottom[0] < 8; })()`), 'make: light (Figma lavender-grey) paper on top, black at the bottom');
  expect(await evaluate(`/Team colours/.test(document.querySelectorAll('.fi-variant')[2]?.textContent || '')`), 'make: the third layout is Team colours (a kit colour was found)');
  expect(await evaluate(`(() => { const c = document.querySelectorAll('.fi-variant__d')[2]; const p = c.getContext('2d').getImageData(2, 5, 1, 1).data; const chroma = Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]); const plain = document.querySelectorAll('.fi-variant__d')[0].getContext('2d').getImageData(2, 5, 1, 1).data; return chroma > 25 && Math.abs(p[0] - plain[0]) + Math.abs(p[1] - plain[1]) > 20; })()`), 'make: Team colours washes the paper from the edge in the kit colour');
  expect(await evaluate(`/Original face|original photo/i.test(document.getElementById('fi-disclosure').textContent) && /Arch Manning: Imago/.test(document.getElementById('fi-credits').textContent)`), 'disclosure: shown with credits for every person');

  // Headline overlay: typed text, verbatim, in both slots.
  await evaluate(`(() => { const i = document.getElementById('fi-overlay'); i.value = 'Typed by me, kept AS-IS!'; i.dispatchEvent(new Event('input')); return true; })()`);
  expect(await evaluate(`document.getElementById('fi-slot-d-text').textContent === 'Typed by me, kept AS-IS!' && document.getElementById('fi-slot-m-text').textContent === 'Typed by me, kept AS-IS!'`), 'overlay: the typed headline shows verbatim');

  // Pick another layout with the keyboard.
  await evaluate(`document.querySelector('.fi-variant[aria-checked="true"]').focus(), true`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  expect(await waitFor(`document.querySelectorAll('.fi-variant')[1].getAttribute('aria-checked') === 'true'`, 3000), 'variants: arrow keys move the pick');

  await sweep('made');

  // ── Downloads at the exact sizes.
  const dims = async (button, count = 1) => {
    await evaluate('window.__downloads = [], true');
    await click(button);
    await waitFor(`window.__downloads.length >= ${count}`, 60000);
    return evaluate(`Promise.all(window.__downloads.map(async d => { if (/\\.zip$/.test(d.name)) return { name: d.name, zip: d.blob.size }; const b = await createImageBitmap(d.blob); return { name: d.name, w: b.width, h: b.height, type: d.blob.type, kb: Math.round(d.blob.size / 1024) }; }))`);
  };
  const d = await dims('#fi-dl-d');
  expect(d[0]?.w === 2560 && d[0]?.h === 1240 && d[0]?.type === 'image/jpeg', `download: desktop is 2560x1240 JPG (${JSON.stringify(d[0])})`);
  expect(d[0]?.name === 'Arch Manning focused Joe Burrow angry D.jpg', `download: WordPress-style name (${d[0]?.name})`);
  const m = await dims('#fi-dl-m');
  expect(m[0]?.w === 1478 && m[0]?.h === 2560, `download: mobile is 1478x2560 (${JSON.stringify(m[0])})`);
  const n = await dims('#fi-dl-n');
  expect(n[0]?.w === 1347 && n[0]?.h === 654, `download: newsletter is 1347x654 (${JSON.stringify(n[0])})`);
  const z = await dims('#fi-dl-both');
  expect(/D \+ M\.zip$/.test(z[0]?.name || '') && z[0]?.zip > 20000, `download: D + M zip (${JSON.stringify(z[0])})`);
  await click('#fi-copy-credit');
  expect(await evaluate(`window.__copied.some(t => /Joe Burrow: Imago/.test(t))`), 'credits: Copy credits copies every credit');

  // ── Team colours: pick the card, the full-size desktop keeps the exact size.
  await click('.fi-variant:nth-child(3)');
  const dTeam = await dims('#fi-dl-d');
  expect(dTeam[0]?.w === 2560 && dTeam[0]?.h === 1240, `team colours: the desktop download is 2560x1240 (${JSON.stringify(dTeam[0])})`);
  // The team card goes away (no kit, no known team): the pick falls back to
  // its own layout, Lead centre (not the card at the same index, Lead left),
  // and comes back to Team colours when the card does.
  const saved = await evaluate(`JSON.stringify(window.FrameUpFIStudio.state.people.map(p => [p.kit, p.palette]))`);
  await evaluate(`(async () => { const S = window.FrameUpFIStudio; S.state.people.forEach(p => { p.kit = null; p.palette = null; }); await S.renderVariants(); return true; })()`);
  expect(await waitFor(`document.querySelectorAll('.fi-variant').length === 2 && /Lead centre/.test(document.querySelector('.fi-variant[aria-checked="true"]')?.textContent || '')`, 30000), 'team colours gone: the picked layout falls back to Lead centre');
  await evaluate(`(async () => { const S = window.FrameUpFIStudio; const saved = ${saved}; S.state.people.forEach((p, i) => { [p.kit, p.palette] = saved[i] || [null, null]; }); await S.renderVariants(); return true; })()`);
  expect(await waitFor(`document.querySelectorAll('.fi-variant').length === 3 && /Team colours/.test(document.querySelector('.fi-variant[aria-checked="true"]')?.textContent || '')`, 30000), 'team colours back: the pick returns to Team colours');
  expect(await evaluate(`window.FrameUpFIStudio.state.people.some(p => Array.isArray(p.palette) && p.palette.length)`), 'team colours: a known team (Texas / Bengals) gives a palette');
  await click('.fi-variant:nth-child(1)');
  expect(posts.filter(p => p.op === 'restyle').every(p => !('expression' in p) && !('mood' in p)), 'mood: no restyle request carries the mood (it only picks the photo)');

  // ── AI retouch: opt-in, disclosed.
  await click('#fi-face [data-face="ai"]');
  expect(await waitFor(`/AI retouched/.test(document.getElementById('fi-disclosure-text').textContent)`, 5000), 'disclosure: AI retouch says the AI retouched the photos');
  expect(await waitFor(`document.querySelectorAll('.fi-variant').length === 3`, 30000), 'AI retouch: the layouts re-render');
  await evaluate('window.__copied = [], true');
  await click('#fi-copy-credit');
  expect(await evaluate(`window.__copied.some(t => /AI-retouched/.test(t))`), 'AI retouch: the copied credits say AI-retouched');
  const dAi = await dims('#fi-dl-d');
  expect(/AI retouch D\.jpg$/.test(dAi[0]?.name || ''), `AI retouch: the file name carries it (${dAi[0]?.name})`);
  await click('#fi-face [data-face="original"]');

  // ── The M headline stays in the black at 375 px (two lines at most, bottom quarter).
  await setSize(375);
  await evaluate(`(() => { const i = document.getElementById('fi-overlay'); i.value = 'Typed by me, kept AS-IS, and long enough to wrap onto three or four lines here'; i.dispatchEvent(new Event('input')); return true; })()`);
  await sleep(300);
  expect(await evaluate(`(() => { const t = document.getElementById('fi-slot-m-text'); const f = t.parentElement.getBoundingClientRect(); const r = t.getBoundingClientRect(); const lines = Math.round(r.height / parseFloat(getComputedStyle(t).lineHeight)); return lines <= 2 && r.top >= f.top + f.height * 0.7; })()`), 'overlay: the M headline is at most 2 lines and inside the black (375 px)');
  await setSize(1440);

  // ── A new search (expression change) keeps the ES pick and its result.
  await evaluate(`(() => { const s = document.querySelector('[aria-label="Expression for Joe Burrow"]'); s.value = 'smiling'; s.dispatchEvent(new Event('change')); return true; })()`);
  await waitFor(`!window.FrameUpFIStudio.state.people.some(p => p.searching)`, 5000);
  expect(await evaluate(`(() => { const p = window.FrameUpFIStudio.state.people.find(x => x.name === 'Joe Burrow'); return p.status === 'ready' && /burrow-1\.jpg$/.test(p.photo.sourceUrl); })()`), 'search: an ES pick still in the results is kept with its result');

  // ── An upload survives a new search.
  await evaluate(`(() => { const p = window.FrameUpFIStudio.state.people.find(x => x.name === 'Joe Burrow'); p.photo = { upload: true, dataUrl: document.querySelector('.fi-variant__d').toDataURL('image/jpeg', 0.5), credit: 'Getty / Test', title: 'mine.jpg' }; return true; })()`);
  await evaluate(`(() => { const s = document.querySelector('[aria-label="Expression for Joe Burrow"]'); s.value = 'serious'; s.dispatchEvent(new Event('change')); return true; })()`);
  await waitFor(`!window.FrameUpFIStudio.state.people.some(p => p.searching)`, 5000);
  const upl = await evaluate(`(() => { const p = window.FrameUpFIStudio.state.people.find(x => x.name === 'Joe Burrow'); return JSON.stringify({ upload: p.photo?.upload, credit: p.photo?.credit, picked: [...document.querySelectorAll('.fi-photo[aria-checked="true"] img')].map(i => i.src.slice(0, 30)) }); })()`);
  expect(/"upload":true/.test(upl) && /Getty \/ Test/.test(upl) && /data:image\/jpeg/.test(upl), `search: an uploaded licensed photo is kept and still shown as picked (${upl})`);

  // ── A Figma-style mood after the name: "(smirk)" picks the mood, searches with it.
  searches.length = 0;
  await evaluate(`window.FrameUpFIStudio.addPerson({ name: 'Joe Burrow (smirk)' }), true`);
  await waitFor(`!window.FrameUpFIStudio.state.people.some(p => p.searching)`, 5000);
  expect(await evaluate(`(() => { const list = window.FrameUpFIStudio.state.people; const p = list[list.length - 1]; return p.name === 'Joe Burrow' && p.expression === 'smirking' && document.querySelector('[aria-label="Expression for Joe Burrow"] option[value="smirking"]') !== null; })()`), 'mood: "Joe Burrow (smirk)" adds Joe Burrow with the smirking mood');
  expect(searches.includes('Joe Burrow smirking'), `mood: the photo search uses the mood (${searches.join(' / ')})`);
  await evaluate(`(() => { const s = window.FrameUpFIStudio.state; const p = s.people[s.people.length - 1]; p.removed = true; s.people = s.people.filter(x => x !== p); return true; })()`);

  // ── Remove a person: the lead moves.
  await click('.fi-person [aria-label="Remove Arch Manning"]');
  expect(await waitFor(`document.querySelectorAll('.fi-person').length === 1 && document.querySelector('.fi-star[aria-pressed="true"]')?.getAttribute('aria-label').includes('Joe Burrow')`, 5000), 'remove: the other person becomes the lead');

  // ── A late restyle never lands on another photo.
  await open('slow');
  await evaluate(`window.FrameUpFIStudio.addPerson({ name: 'Joe Burrow', expression: 'angry' }), true`);
  await waitFor(`document.querySelectorAll('.fi-photo').length === 3`, 10000);
  await click('#fi-make');
  await waitFor(`window.FrameUpFIStudio.state.people[0].status === 'restyle'`, 10000);
  await click('.fi-photo:nth-child(2)');
  await sleep(2200);
  expect(await evaluate(`(() => { const p = window.FrameUpFIStudio.state.people[0]; return /burrow-2\.jpg$/.test(p.photo.sourceUrl) && p.status === 'idle' && !p.src && !p.prep; })()`), 'race: picking another photo mid-restyle drops the late result');
  expect(await evaluate(`!document.getElementById('fi-make').disabled`), 'race: Make is available again');

  // ── A restyle that does not line up: left out, never "Ready", not credited.
  await open('misalign');
  await evaluate(`window.FrameUpFIStudio.addPerson({ name: 'Joe Burrow', expression: 'angry' }), true`);
  await waitFor(`document.querySelectorAll('.fi-photo[aria-checked="true"]').length === 1`, 10000);
  await click('#fi-make');
  await waitFor(`!window.FrameUpFIStudio.state.busy && window.FrameUpFIStudio.state.people[0].status !== 'restyle' && window.FrameUpFIStudio.state.people[0].status !== 'photo' && window.FrameUpFIStudio.state.people[0].status !== 'align'`, 30000);
  expect(await evaluate(`(() => { const p = window.FrameUpFIStudio.state.people[0]; const chip = document.querySelector('.fi-status')?.textContent || ''; return p.status === 'nocut' && !/Ready/.test(chip) && /left out/.test(document.querySelector('.fi-note')?.textContent || ''); })()`), 'misaligned: status says left out, not Ready');
  expect(await evaluate(`!/Joe Burrow/.test(document.getElementById('fi-credits').textContent)`), 'misaligned: credits do not name someone who is not pictured');

  expect(!errors.length, `no page errors (${errors.slice(0, 3).join(' | ')})`);
  console.log(`fi ui: ${Math.round((Date.now() - started) / 1000)} s`);
} catch (error) {
  failures.push(`crash: ${error.message}`);
} finally {
  browser.close();
  server.close();
}
uiIssues.forEach(issue => console.log(`  ui: ${issue}`));
failures.forEach(f => console.log(`FAIL ${f}`));
if (failures.length || uiIssues.length) exitCode = 1;
console.log(`check-fi-ui: ${failures.length} failures, ${uiIssues.length} UI issues`);
process.exit(exitCode);
