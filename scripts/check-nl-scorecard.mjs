// Newsletter "NFL Scorecard" in the real editor (index.html), headless Chrome.
// Nothing real is called (Supabase and /api are answered locally).
//   - listed under Newsletter asset > Scorecards, 1425 x 663, no brand picker;
//   - each team field shows all 32 NFL logos; one click changes logo, city, name;
//   - every team, on both sides, with narrow and wide scores: the name stays
//     between its logo and the score;
//   - the underline follows the higher score, none when level;
//   - a cut-out stands whole on the bottom edge, a normal photo covers the frame;
//   - export is a 1425 x 663 JPEG; undo brings the last team back;
//   - no sideways overflow in the panel at 1440 / 1024 / 768 / 375, light + dark;
//   - "Cut out + ES black & white" (stubbed /api/fi-restyle, a real GPT guide
//     fixture): an ES Image Pool pick is cut out once and cached, the switch
//     brings the plain photo back, an upload asks for credit + rights first,
//     a failure keeps the plain photo with a clear message and Try again.
// Run: node scripts/check-nl-scorecard.mjs   (skips without Chrome)
//   NL_SCORE_SHOTS=<dir>  saves renders      NL_SCORE_THUMB=1  writes the picker thumbnail
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, ROOT } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('nl-scorecard: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('nl-scorecard: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.NL_SCORE_SHOTS ? path.resolve(process.env.NL_SCORE_SHOTS) : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
// NL_SCORE_FONTS=<css file>: use these @font-face rules when Google Fonts can't be reached.
const FONT_CSS = process.env.NL_SCORE_FONTS ? fs.readFileSync(process.env.NL_SCORE_FONTS).toString('base64') : '';
// The cut-out stub: a licensed ES fixture (Patrick Queen, 240 px) as the ES
// photo, and its real GPT Image cut-out as the guide. Never calls the Gateway.
function fixturePng(name) {
  const buf = zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/fi', `${name}.rgba.gz`)));
  const w = buf.readUInt32LE(0); const h = buf.readUInt32LE(4);
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) buf.copy(rows, y * (w * 4 + 1) + 1, 8 + y * w * 4, 8 + (y + 1) * w * 4);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const QUEEN_PHOTO = fixturePng('queen-src');
const QUEEN_GUIDE = `data:image/png;base64,${fixturePng('queen-gpt').toString('base64')}`;
const ES_QUEEN = 'https://image-cdn.essentiallysports.com/wp-content/uploads/queen-test.jpg';
// A real GPT guide that does not fit any part of the Queen photo (another
// photo's guide, recomposed by the model): a genuine line-up failure.
const MISFIT_GUIDE = `data:image/png;base64,${fixturePng('wide-gpt-1536x1024').toString('base64')}`;
const cutoutCalls = [];
const cutoutReply = () => ({ status: 200, body: { ok: true, image: QUEEN_GUIDE, model: 'openai/gpt-image-2.6-sunburst', costUsd: 0.0434, cached: false, promptVersion: 'nl-cutout-2' } });
const api = (req, url, body) => {
  if (url.pathname === '/api/es-image-search' && url.searchParams.get('image')) return { status: 200, type: 'image/png', body: QUEEN_PHOTO };
  if (url.pathname === '/api/fi-restyle') {
    cutoutCalls.push({ body, auth: req.headers.authorization || '' });
    if (String(body?.imageUrl || '').includes('queen-big')) return { status: 502, body: { error: "This photo's cut-out came back too large to send, so the plain photo is kept. A smaller or tighter photo works.", reason: 'too-large' } };
    if (String(body?.imageUrl || '').includes('queen-misfit')) return { status: 200, body: { ok: true, image: MISFIT_GUIDE, model: 'openai/gpt-image-2.6-sunburst', costUsd: 0.0434, cached: false, promptVersion: 'nl-cutout-2' } };
    if (String(body?.imageUrl || '').includes('queen-other')) return { status: 503, body: { error: "This week's AI budget is used up, so cut-outs are paused until it resets. The plain photo is kept.", reason: 'budget' } };
    return { ...cutoutReply(), delay: 150 };
  }
  return null;
};
const { server, base } = await startServer({ api });
const chrome = await startChrome(CHROME, { args: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
const { send, evaluate: ev } = chrome;
const errors = [];
chrome.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
  if (m.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = m.params;
  const u = new URL(request.url);
  if (FONT_CSS && u.host === 'fonts.googleapis.com') { send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/css' }], body: FONT_CSS }); return; }
  if (/fonts\.(googleapis|gstatic)\.com/.test(u.host)) { send('Fetch.continueRequest', { requestId }); return; }
  send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(u.pathname.startsWith('/rest/') ? '[]' : '{}').toString('base64') });
});
await send('Page.enable');
await send('Runtime.enable');
await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await size(1440, 900);
await send('Page.navigate', { url: `${base}/__blank` });
await sleep(200);
await ev(FAKE_SESSION);
await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup-tour','never'); localStorage.setItem('frameup.tour.v1', never); localStorage.setItem('frameup.tour.v1.' + h.toString(36), never); return true; })()`);
await send('Page.navigate', { url: `${base}/index.html#newsletter` });
let ready = false;
for (let t = 0; t < 90000 && !ready; t += 200) { ready = await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && typeof getInfographicTeamOptions === "function")').catch(() => false); await sleep(200); }
const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); };
const done = () => {
  chrome.close(); server.close();
  console.log(fails.length ? `nl-scorecard: ${fails.length} of ${checks} FAILED\n- ${fails.join('\n- ')}` : `nl-scorecard: ${checks} checks passed`);
  process.exit(fails.length ? 1 : 0);
};
if (!ready) { fails.push('editor did not load'); done(); }
await sleep(700);
const save = async (name, expr) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, name), Buffer.from((await ev(expr)).split(',')[1], 'base64')); };
const shot = async name => { if (SHOTS) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.result.data, 'base64')); } };

const opened = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (activeWorkspace !== 'newsletter') { window.switchWorkspace?.('newsletter'); await wait(300); }
  const select = document.getElementById('newsletter-asset-select');
  const option = select.querySelector('option[value="ig-nfl-scorecard"]');
  select.value = 'ig-nfl-scorecard';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await wait(400);
  const T = window.__T = getInfographicTemplate();
  window.__settle = async () => { for (let i = 0; i < 100 && isInfographicStillLoading(); i++) await wait(50); render(); window.flushPendingRender?.(); await wait(30); };
  window.__team = async (side, id) => { document.querySelectorAll('#infographic-fields .ig-teams')[side].querySelector('[data-team="' + id + '"]').click(); await window.__settle(); };
  window.__score = async (n, value) => { const i = document.getElementById('infographic-nfl-scorecard-score' + n); i.value = value; i.dispatchEvent(new Event('input', { bubbles: true })); await window.__settle(); };
  window.__out = () => { const o = renderExportImage(); return { canvas: o.offscreen, name: o.filename, L: infographicCustomLayouts['nfl-scorecard'] }; };
  window.__upload = async (w, h, clear) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.fillStyle = '#00ff00'; if (clear) x.fillRect(w * .3, 0, w * .4, h); else x.fillRect(0, 0, w, h);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'p.png', { type: 'image/png' }));
    const input = document.querySelector('.ig-photo[data-ig-layer="photo"] input[type=file]'); input.files = dt.files; input.dispatchEvent(new Event('change')); await wait(300); await window.__settle();
  };
  await window.__settle();
  const vis = el => Boolean(el && el.getClientRects().length);
  const ws = getWorkspace();
  const grids = [...document.querySelectorAll('#infographic-fields .ig-teams')];
  return { asset: activeNewsletterAsset, group: option?.parentElement?.label, w: ws.width, h: ws.height, type: ws.exportType, brand: vis(document.getElementById('newsletter-brand-card')),
    grids: grids.map(g => g.children.length), broken: grids.flatMap(g => [...g.querySelectorAll('img')]).filter(i => i.complete && !i.naturalWidth).length,
    gridVisible: grids.every(vis), scoreLabels: [...document.querySelectorAll('#infographic-fields .ig-cell-label')].map(l => l.textContent),
    fonts: document.fonts.check('700 40px "Roboto Condensed"') && [...document.fonts].some(f => /Roboto Condensed/.test(f.family) && f.status === 'loaded'),
    full: getInfographicTeamOptions('nfl').every(t => t.city && t.name && t.full === t.city + ' ' + t.name && t.src) };
})()`);
ok(opened.asset === 'ig-nfl-scorecard', `template opens (${opened.asset})`);
ok(opened.group === 'Scorecards', `listed under Scorecards (${opened.group})`);
ok(opened.w === 1425 && opened.h === 663 && opened.type === 'image/jpeg', '1425 x 663 JPEG');
ok(!opened.brand, 'Newsletter Brand picker hidden');
ok(opened.grids.join() === '32,32', `32 logos in both team fields (${opened.grids})`);
ok(!opened.broken && opened.full, 'every team has a logo, city and name');
ok(opened.fonts, 'Roboto Condensed loaded');
ok(opened.gridVisible, 'team grids visible in the panel');
ok(opened.scoreLabels.join() === 'Jaguars,Steelers', `score fields named by team (${opened.scoreLabels})`);
await save('default.png', `window.__out().canvas.toDataURL('image/png')`);
await shot('editor-1440.png');
if (process.env.NL_SCORE_THUMB) {
  const data = await ev(`(() => { const s = window.__out().canvas; const c = document.createElement('canvas'); c.width = 360; c.height = Math.round(360 * s.height / s.width); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, c.width, c.height); return c.toDataURL('image/webp', .85); })()`);
  fs.writeFileSync(path.join(ROOT, 'assets/template-thumbs/newsletter-ig-nfl-scorecard.webp'), Buffer.from(data.split(',')[1], 'base64'));
}

// Every team, both sides, one- and two-digit scores.
const fit = await ev(`(async () => {
  const bad = []; let smallest = 99;
  const ids = getInfographicTeamOptions('nfl').map(t => t.id);
  for (const [a, b] of [['3', '0'], ['44', '48']]) {
    await window.__score(1, a); await window.__score(2, b);
    for (let i = 0; i < ids.length; i++) {
      await window.__team(0, ids[i]); await window.__team(1, ids[(i + 1) % ids.length]);
      const { L } = window.__out();
      smallest = Math.min(smallest, L.nameSize);
      L.blocks.forEach((k, side) => { if (k.left < k.from - .5 || k.right > k.to + .5) bad.push(ids[i] + ':' + side + ' ' + a + '-' + b); });
    }
  }
  return { bad, smallest };
})()`);
ok(!fit.bad.length, `names stay clear of logo and score (${fit.bad.slice(0, 6)})`);
ok(fit.smallest >= 34, `names stay readable (smallest ${fit.smallest}px)`);

const win = await ev(`(async () => {
  const r = [];
  for (const [a, b] of [['27', '9'], ['9', '27'], ['20', '20'], ['', '7']]) { await window.__score(1, a); await window.__score(2, b); r.push(window.__out().L.winner); }
  return r;
})()`);
ok(win.join() === '-1,1,0,0', `winner follows the score (${win})`);

// Real matchups to look at.
for (const [a, s1, b, s2] of [['kc', '31', 'buf', '28'], ['tb', '17', 'wsh', '24'], ['pit', '20', 'cle', '10'], ['sf', '35', 'lar', '3']]) {
  await ev(`(async () => { await window.__team(0,'nfl-${a}'); await window.__team(1,'nfl-${b}'); await window.__score(1,'${s1}'); await window.__score(2,'${s2}'); return true; })()`);
  await save(`${a}-${b}.png`, `window.__out().canvas.toDataURL('image/png')`);
}

const photo = await ev(`(async () => {
  const px = (x, y) => { const d = window.__out().canvas.getContext('2d').getImageData(x, y, 1, 1).data; return d[1] > 120 && d[0] < 90 && d[2] < 90; };
  await window.__upload(600, 1200, true);
  const cut = { mid: px(712, 20), foot: px(712, 425), side: px(300, 200) };
  await window.__upload(1200, 800, false);
  const full = { left: px(10, 200), right: px(1415, 200), top: px(700, 5) };
  document.querySelector('.ig-photo[data-ig-layer="photo"] [aria-label^="Back to the example"]').click(); await window.__settle();
  return { cut, full, reset: !px(10, 200) };
})()`);
ok(photo.cut.mid && photo.cut.foot && !photo.cut.side, `cut-out shown whole (${JSON.stringify(photo.cut)})`);
ok(photo.full.left && photo.full.right && photo.full.top, `normal photo fills the frame (${JSON.stringify(photo.full)})`);
ok(photo.reset, 'reset brings the sample photo back');
const dock = await ev(`(async () => {
  const c = document.createElement('canvas'); c.width = 1200; c.height = 800; const x = c.getContext('2d'); x.fillStyle = '#00ff00'; x.fillRect(0, 0, 1200, 800);
  const blob = await new Promise(r => c.toBlob(r, 'image/png')); const dt = new DataTransfer(); dt.items.add(new File([blob], 'dock.png', { type: 'image/png' }));
  onPhotoUpload({ target: { files: dt.files } });
  await new Promise(r => setTimeout(r, 600)); await window.__settle();
  const d = window.__out().canvas.getContext('2d').getImageData(10, 200, 1, 1).data;
  const filled = d[1] > 120 && d[0] < 90; const thumb = document.querySelector('.ig-photo[data-ig-layer="photo"] img').src.startsWith('data:');
  document.querySelector('.ig-photo[data-ig-layer="photo"] [aria-label^="Back to the example"]').click(); await window.__settle();
  return { filled, thumb };
})()`);
ok(dock.filled && dock.thumb, `Upload Image under the canvas fills the photo (${JSON.stringify(dock)})`);

const undo = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  await window.__team(0, 'nfl-dal'); await wait(900); await window.__team(0, 'nfl-gb'); await wait(900);
  undoDesign(); await wait(400); await window.__settle();
  const { canvas, name } = window.__out();
  return { team: getInfographicTeam(getInfographicTemplate(), 'team1').id, shown: document.querySelector('.ig-teams [aria-checked="true"]').dataset.team, w: canvas.width, h: canvas.height, name };
})()`);
ok(undo.team === 'nfl-dal' && undo.shown === 'nfl-dal', `undo restores the team (${undo.team}, ${undo.shown})`);
ok(undo.w === 1425 && undo.h === 663, `export size ${undo.w} x ${undo.h}`);
ok(/nfl-scorecard/.test(undo.name), `file name (${undo.name})`);

await ev(`(async () => { await window.__team(0,'nfl-jax'); await window.__team(1,'nfl-pit'); await window.__score(1,'27'); await window.__score(2,'9'); const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); [...document.querySelectorAll('button')].find(b => /^Don.t show again$/.test(b.textContent.trim()))?.click(); return true; })()`);
for (const theme of ['light', 'dark']) {
  await ev(`window.FrameUpTheme?.apply('${theme}')`);
  for (const [w, h] of [[1440, 900], [1024, 800], [768, 1000], [375, 812]]) {
    await size(w, h);
    await sleep(500);
    if (w <= 900) { await ev(`[...document.querySelectorAll('button,a')].filter(b => b.textContent.trim() === 'Content' && b.getClientRects().length && b.getAttribute('aria-expanded') !== 'true').at(-1)?.click()`); await sleep(500); }
    const r = await ev(`(() => { const f = document.getElementById('infographic-fields'); f.scrollIntoView({ block: 'start' }); const b = f.getBoundingClientRect(); const over = [...f.querySelectorAll('*')].filter(e => { const q = e.getBoundingClientRect(); return q.width && (q.right > b.right + 1.5 || q.left < b.left - 1.5); }).length; const t = f.querySelector('.ig-team').getBoundingClientRect(); return { page: document.documentElement.scrollWidth - innerWidth, over, tile: Math.round(t.width), shown: b.width > 0 }; })()`);
    ok(r.page <= 0 && !r.over, `${theme} ${w}: no overflow (${JSON.stringify(r)})`);
    if (w <= 900) ok(r.shown && r.tile >= 44, `${theme} ${w}: 44px touch tiles (${r.tile})`);
    await sleep(150);
    await shot(`ui-${theme}-${w}.png`);
  }
}
// ── Cut out + ES black & white ──────────────────────────────────────────
await size(1440, 900);
await ev(`window.FrameUpTheme?.apply('light')`);
const cutUi = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const T = getInfographicTemplate(); const L = T.layers.find(l => l.id === 'photo');
  const box = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout');
  const toggle = box?.querySelector('input[type=checkbox]');
  return { box: Boolean(box), on: toggle?.checked, label: box?.querySelector('.ig-cutout-toggle')?.textContent, rightsHidden: box?.querySelector('.ig-cutout-rights')?.hidden, live: box?.querySelector('[aria-live]')?.getAttribute('role'), flag: L.aiCutout };
})()`);
ok(cutUi.box && cutUi.on === true && cutUi.flag === true, `cut-out switch under the photo, on by default (${JSON.stringify(cutUi)})`);
ok(/Cut out \+ ES black & white/.test(cutUi.label || '') && cutUi.rightsHidden && cutUi.live === 'status', 'switch label, rights hidden until needed, status line');
ok(cutoutCalls.length === 0, `no AI call for the sample or for see-through / unconfirmed uploads (${cutoutCalls.length})`);

const esCut = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const T = getInfographicTemplate(); const L = T.layers.find(l => l.id === 'photo');
  await applySelectedAiImageFromEsStorage({ title: 'Patrick Queen', sourceUrl: '${ES_QUEEN}', proxyUrl: '/api/es-image-search?image=' + encodeURIComponent('${ES_QUEEN}') });
  await window.__settle();
  const status = () => document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout-status');
  const plainFirst = !getInfographicPhoto(T, L)?.cut;
  let running = '';
  for (let i = 0; i < 200 && !getInfographicPhoto(T, L)?.cut; i++) { if (!running && /Cutting out/.test(status()?.textContent || '')) running = status().textContent; await wait(50); }
  await window.__settle();
  const entry = getInfographicPhoto(T, L);
  const o = window.__out();
  const px = (x, y) => [...o.canvas.getContext('2d').getImageData(x, y, 1, 1).data];
  const img = entry?.img;
  return { plainFirst, running, cut: Boolean(entry?.cut), plain: Boolean(entry?.plain), size: img ? [img.naturalWidth, img.naturalHeight] : null, seeThrough: img ? isInfographicCutout(img) : false,
    status: status()?.textContent, w: o.canvas.width, h: o.canvas.height, corner: px(5, 5) };
})()`);
ok(esCut.plainFirst && /Cutting out/.test(esCut.running), `the plain photo shows while the cut-out runs (${esCut.running})`);
ok(esCut.cut && esCut.plain && esCut.seeThrough, `ES pick is cut out, see-through, plain photo kept behind it (${JSON.stringify(esCut)})`);
ok(esCut.size && esCut.size[0] === 1425 && esCut.size[1] === 663, `cut-out is the slot size (${esCut.size})`);
ok(/ES black and white look \(AI cost about \$0\.04\)/.test(esCut.status || ''), `status names the cost (${esCut.status})`);
ok(esCut.w === 1425 && esCut.h === 663, `export with the cut-out is 1425 x 663 (${esCut.w} x ${esCut.h})`);
ok(esCut.corner[0] > 200 && esCut.corner[1] > 200, `backdrop shows around the players (${esCut.corner})`);
ok(cutoutCalls.length === 1 && cutoutCalls[0].body?.op === 'cutout' && cutoutCalls[0].body?.imageUrl === ES_QUEEN && !cutoutCalls[0].body?.imageDataUrl, `one call, the ES photo sent by link (${JSON.stringify(cutoutCalls.map(c => ({ op: c.body?.op, url: c.body?.imageUrl })))})`);
ok(/^Bearer /.test(cutoutCalls[0]?.auth || ''), 'the call carries the session');
await save('cutout-es.png', `window.__out().canvas.toDataURL('image/png')`);

const toggled = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const T = getInfographicTemplate(); const L = T.layers.find(l => l.id === 'photo');
  const toggle = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout-toggle input');
  toggle.click(); await window.__settle();
  const off = { cut: Boolean(getInfographicPhoto(T, L)?.cut), checked: toggle.checked };
  toggle.click();
  for (let i = 0; i < 200 && !getInfographicPhoto(T, L)?.cut; i++) await wait(50);
  await window.__settle();
  return { off, back: Boolean(getInfographicPhoto(T, L)?.cut), status: document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout-status').textContent };
})()`);
ok(!toggled.off.cut && !toggled.off.checked, 'switching off brings the plain photo back');
ok(toggled.back && /no new AI cost/.test(toggled.status) && cutoutCalls.length === 1, `switching on again uses the saved copy, no second call (${cutoutCalls.length}, ${toggled.status})`);

const upload = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const T = getInfographicTemplate(); const L = T.layers.find(l => l.id === 'photo');
  const blob = await (await fetch('/api/es-image-search?image=x')).blob();
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'mine.png', { type: 'image/png' }));
  const input = document.querySelector('.ig-photo[data-ig-layer="photo"] input[type=file]'); input.files = dt.files; input.dispatchEvent(new Event('change'));
  await wait(400); await window.__settle();
  const box = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout');
  const asked = { rightsShown: !box.querySelector('.ig-cutout-rights').hidden, status: box.querySelector('.ig-cutout-status').textContent, cut: Boolean(getInfographicPhoto(T, L)?.cut) };
  box.querySelector('.ig-cutout-go').click(); await wait(100);
  const noCredit = box.querySelector('.ig-cutout-status').textContent;
  const credit = box.querySelector('.ig-cutout-rights input[type=text]'); credit.value = 'Imago / QA'; credit.dispatchEvent(new Event('input'));
  const rights = box.querySelector('.ig-cutout-rights input[type=checkbox]'); rights.click();
  box.querySelector('.ig-cutout-go').click();
  for (let i = 0; i < 200 && !getInfographicPhoto(T, L)?.cut; i++) await wait(50);
  await window.__settle();
  return { asked, noCredit, cut: Boolean(getInfographicPhoto(T, L)?.cut) };
})()`);
ok(upload.asked.rightsShown && !upload.asked.cut && /credit/.test(upload.asked.status), `an upload asks for credit + rights before any AI call (${JSON.stringify(upload.asked)})`);
ok(/credit first/.test(upload.noCredit), `Cut out without a credit says so (${upload.noCredit})`);
const sent = cutoutCalls.at(-1)?.body || {};
ok(upload.cut && sent.rightsConfirmed === true && sent.credit === 'Imago / QA' && /^data:image\/jpeg;base64,/.test(sent.imageDataUrl || '') && !sent.imageUrl, `the upload is sent with its credit and rights (${JSON.stringify({ credit: sent.credit, rights: sent.rightsConfirmed })})`);

// The credit and rights belong to that one photo (as in Hero FI): the next
// upload into the slot asks again, with no AI call on the old confirmation.
const callsBefore = cutoutCalls.length;
const second = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const T = getInfographicTemplate(); const L = T.layers.find(l => l.id === 'photo');
  const c = document.createElement('canvas'); c.width = 320; c.height = 200;
  const g = c.getContext('2d'); g.fillStyle = '#345'; g.fillRect(0, 0, 320, 200); g.fillStyle = '#c33'; g.fillRect(120, 40, 80, 160);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'second.jpg', { type: 'image/jpeg' }));
  const input = document.querySelector('.ig-photo[data-ig-layer="photo"] input[type=file]'); input.files = dt.files; input.dispatchEvent(new Event('change'));
  await wait(600); await window.__settle();
  const box = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout');
  return { rightsShown: !box.querySelector('.ig-cutout-rights').hidden, credit: box.querySelector('.ig-cutout-rights input[type=text]').value, checked: box.querySelector('.ig-cutout-rights input[type=checkbox]').checked, cut: Boolean(getInfographicPhoto(T, L)?.cut) };
})()`);
ok(second.rightsShown && !second.credit && !second.checked && !second.cut && cutoutCalls.length === callsBefore, `a second upload asks for its own credit + rights, no AI call on the first one's (${JSON.stringify(second)}, calls ${cutoutCalls.length - callsBefore})`);

const failed = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const T = getInfographicTemplate(); const L = T.layers.find(l => l.id === 'photo');
  const other = 'https://image-cdn.essentiallysports.com/wp-content/uploads/queen-other.jpg';
  await applySelectedAiImageFromEsStorage({ title: 'Other', sourceUrl: other, proxyUrl: '/api/es-image-search?image=' + encodeURIComponent(other) });
  await window.__settle();
  const box = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout');
  for (let i = 0; i < 100 && !box.querySelector('.ig-cutout-status').classList.contains('is-error'); i++) await wait(50);
  const entry = getInfographicPhoto(T, L);
  return { cut: Boolean(entry?.cut), hasPhoto: Boolean(entry?.img), status: box.querySelector('.ig-cutout-status').textContent, retry: !box.querySelector('.ig-cutout-retry').hidden };
})()`);
ok(!failed.cut && failed.hasPhoto && /plain photo is kept/.test(failed.status) && failed.retry, `a failed cut-out keeps the plain photo, says so, offers Try again (${JSON.stringify(failed)})`);

const big = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const big = 'https://image-cdn.essentiallysports.com/wp-content/uploads/queen-big.jpg';
  await applySelectedAiImageFromEsStorage({ title: 'Big', sourceUrl: big, proxyUrl: '/api/es-image-search?image=' + encodeURIComponent(big) });
  await window.__settle();
  const box = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout');
  for (let i = 0; i < 100 && !/too large/.test(box.querySelector('.ig-cutout-status').textContent); i++) await wait(50);
  return { status: box.querySelector('.ig-cutout-status').textContent, retry: !box.querySelector('.ig-cutout-retry').hidden };
})()`);
ok(/too large/.test(big.status) && !big.retry, `a cut-out too large to send is a final answer: no Try again that would pay again (${JSON.stringify(big)})`);
const misfit = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const T = getInfographicTemplate(); const L = T.layers.find(l => l.id === 'photo');
  const url = 'https://image-cdn.essentiallysports.com/wp-content/uploads/queen-misfit.jpg';
  await applySelectedAiImageFromEsStorage({ title: 'Misfit', sourceUrl: url, proxyUrl: '/api/es-image-search?image=' + encodeURIComponent(url) });
  await window.__settle();
  const box = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout');
  for (let i = 0; i < 200 && !box.querySelector('.ig-cutout-status').classList.contains('is-error'); i++) await wait(50);
  const entry = getInfographicPhoto(T, L);
  return { cut: Boolean(entry?.cut), hasPhoto: Boolean(entry?.img), status: box.querySelector('.ig-cutout-status').textContent, retry: !box.querySelector('.ig-cutout-retry').hidden };
})()`);
const misfitCall = cutoutCalls.find(c => String(c.body?.imageUrl || '').includes('queen-misfit'));
ok(misfitCall && Math.abs(misfitCall.body.aspect - 1.5) < 0.01, `the photo's shape is sent, so the server asks the model for that size (${JSON.stringify(misfitCall?.body)})`);
ok(!misfit.cut && misfit.hasPhoto && /could not trace the players/.test(misfit.status) && /plain photo is kept/.test(misfit.status) && !misfit.retry, `a guide that does not fit: plain photo kept, a clear message, no Try again (same saved guide) (${JSON.stringify(misfit)})`);
// The final failure message in the panel, 1440 and 375, light and dark: it
// wraps inside the panel, shows whole, and Try again stays hidden. The
// Newsletter editor has no "Ask FrameUp" strip over the canvas.
for (const theme of ['light', 'dark']) {
  await ev(`window.FrameUpTheme?.apply('${theme}')`);
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    await size(w, h);
    await sleep(500);
    if (w <= 900) { await ev(`[...document.querySelectorAll('button,a')].filter(b => b.textContent.trim() === 'Content' && b.getClientRects().length && b.getAttribute('aria-expanded') !== 'true').at(-1)?.click()`); await sleep(500); }
    const m = await ev(`(() => {
      const box = document.querySelector('.ig-photo[data-ig-layer="photo"] .ig-cutout');
      box.scrollIntoView({ block: 'center' });
      const st = box.querySelector('.ig-cutout-status');
      const f = document.getElementById('infographic-fields').getBoundingClientRect();
      const r = st.getBoundingClientRect(); const cs = getComputedStyle(st);
      const rgb = c => (c.match(/[\\d.]+/g) || []).slice(0, 3).map(Number);
      const lum = c => { const v = rgb(c).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
      const ratio = (a, b) => { const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x); return Math.round((h + 0.05) / (l + 0.05) * 10) / 10; };
      const bg = getComputedStyle(box).backgroundColor;
      const contrast = Math.min(ratio(cs.color, bg), ratio(getComputedStyle(box.querySelector('.ig-cutout-toggle')).color, bg));
      return { contrast, colors: [cs.color, bg], red: (([r, g]) => r - g > 60)(rgb(cs.color)), text: st.textContent, wraps: r.height > parseFloat(cs.lineHeight || '16') * 1.5, inside: r.left >= f.left - 1 && r.right <= f.right + 1, clipped: st.scrollWidth > st.clientWidth + 1 || st.scrollHeight > st.clientHeight + 1, visible: r.width > 0 && r.height > 0, retry: !box.querySelector('.ig-cutout-retry').hidden, page: document.documentElement.scrollWidth - innerWidth, ask: Boolean(document.querySelector('.fu-brief')) };
    })()`);
    ok(m.visible && m.inside && !m.clipped && m.page <= 0 && /could not trace the players/.test(m.text) && /Another photo, ideally a larger one, usually works\./.test(m.text), `${theme} ${w}: the failure message wraps inside the panel, shown whole (${JSON.stringify(m)})`);
    ok(m.contrast >= 4.5 && m.red, `${theme} ${w}: the cut-out box text reads on its background, the failure in red (contrast ${m.contrast}, ${JSON.stringify(m.colors)})`);
    ok(!m.retry && !m.ask, `${theme} ${w}: no Try again, no Ask FrameUp strip (${JSON.stringify({ retry: m.retry, ask: m.ask })})`);
    await sleep(150);
    await shot(`cutout-panel-${theme}-${w}.png`);
  }
}
await size(1440, 900);
await ev(`window.FrameUpTheme?.apply('light')`);
ok(!errors.length, `no page errors (${errors.slice(0, 3)})`);
done();
