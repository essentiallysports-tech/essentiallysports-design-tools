// Newsletter "NFL Scorecard" in the real editor (index.html), headless Chrome.
// Nothing real is called (Supabase and /api are answered locally).
//   - listed under Newsletter asset > Scorecards, 1425 x 663, no brand picker;
//   - each team field shows all 32 NFL logos; one click changes logo, city, name;
//   - every team, on both sides, with narrow and wide scores: the name stays
//     between its logo and the score;
//   - the underline follows the higher score, none when level;
//   - a cut-out stands whole on the bottom edge, a normal photo covers the frame;
//   - export is a 1425 x 663 JPEG; undo brings the last team back;
//   - no sideways overflow in the panel at 1440 / 1024 / 768 / 375, light + dark.
// Run: node scripts/check-nl-scorecard.mjs   (skips without Chrome)
//   NL_SCORE_SHOTS=<dir>  saves renders      NL_SCORE_THUMB=1  writes the picker thumbnail
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, ROOT } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('nl-scorecard: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('nl-scorecard: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.NL_SCORE_SHOTS ? path.resolve(process.env.NL_SCORE_SHOTS) : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
// NL_SCORE_FONTS=<css file>: use these @font-face rules when Google Fonts can't be reached.
const FONT_CSS = process.env.NL_SCORE_FONTS ? fs.readFileSync(process.env.NL_SCORE_FONTS).toString('base64') : '';
const { server, base } = await startServer({});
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
ok(!errors.length, `no page errors (${errors.slice(0, 3)})`);
done();
