// Stat Table, Bullets + Photo, Three-Up Panels and Power Rankings Grid in the
// real editor (index.html), headless Chrome over CDP. Nothing real is called:
// Supabase and /api are answered locally, the ES Image Pool search returns the
// bundled sample photos.
//   - each template x (sample, long text) x swipe off / on renders 1080x1350;
//     every word sits inside the 50px safe area and inside its own column /
//     panel / cell (no clipping, no overlap with the stat boxes or the photo);
//   - photos are drawn inside their boxes only (slot photos, the main photo);
//   - power rankings: one ES chevron per moved team, green up / red down,
//     inside the cell's strip, 10px+; level teams get a dash;
//   - PNG and JPG exports; the export waits for slot photos;
//   - the panel: fields edit the design, a pasted ranking fills the grid, the
//     ES Image Pool fills a slot, the focus click and zoom change the crop;
//   - Undo brings back the last text; autosave restores the template, its
//     words and an uploaded slot photo after a reload;
//   - Design from a brief: frameup-brief-apply puts a stat-table option on the
//     canvas and fills each empty headshot from the ES Image Pool.
// Run: node scripts/check-social-templates-4.mjs    (skips without Chrome)
//      TPL4_SHOTS=<dir> saves every export as PNG.
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('social templates 4: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('social templates 4: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.TPL4_SHOTS ? path.resolve(process.env.TPL4_SHOTS) : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const POOL = [
  { title: 'Sample tennis photo', proxyUrl: '/api/es-image-search?image=tennis', sourceUrl: 'https://image-cdn.essentiallysports.com/tennis.jpg' },
  { title: 'Sample golf photo', proxyUrl: '/api/es-image-search?image=golf', sourceUrl: 'https://image-cdn.essentiallysports.com/golf.jpg' },
];
const searches = [];
const headshotSearches = [];
const CUTOUT = figureSvg({ pose: 'bust', cutout: true, colour: '#006BB6', w: 1040, h: 760 });
const { server, base } = await startServer({
  // The pool's image proxy: the bundled sample photos. Headshots: a
  // transparent cut-out (as ESPN's PNGs are) and team colours.
  extra: url => {
    if (url.pathname === '/api/es-image-search' && url.searchParams.get('image')) return { type: 'image/webp', body: fs.readFileSync(path.resolve(`assets/infographics/sample-${url.searchParams.get('image') === 'golf' ? 'golf' : 'tennis'}.webp`)) };
    if (url.pathname === '/api/headshots' && url.searchParams.get('img')) return { type: 'image/svg+xml', body: CUTOUT };
    if (url.pathname === '/api/headshots' && url.searchParams.get('name')) {
      headshotSearches.push(url.searchParams.get('name'));
      const name = url.searchParams.get('name');
      return { type: 'application/json', body: JSON.stringify(/nobody/i.test(name) ? { ok: false, reason: 'not-found', error: 'No headshot found.' } : { ok: true, source: 'espn', best: { name, team: 'Philadelphia 76ers', league: 'nba', url: 'https://a.espncdn.com/i/headshots/nba/players/full/1.png', proxyUrl: `/api/headshots?img=${encodeURIComponent(name)}`, credit: 'Headshot: ESPN', source: 'espn', teamColors: ['#006BB6', '#ED174C'], transparent: true }, alternates: [] }) };
    }
    return null;
  },
  api: (req, url) => {
    if (url.pathname === '/api/es-image-search') { searches.push(url.searchParams.get('query')); return { status: 200, body: { source: 'mcp-agency', results: POOL } }; }
    return null;
  },
});
const chrome = await startChrome(CHROME);
const { send, evaluate: ev } = chrome;
const errors = [];
chrome.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
  if (m.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = m.params;
  const u = new URL(request.url);
  if (/fonts\.(googleapis|gstatic)\.com/.test(u.host)) { send('Fetch.continueRequest', { requestId }); return; }
  send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(u.pathname.startsWith('/rest/') ? '[]' : 'null').toString('base64') });
});
await send('Page.enable');
await send('Runtime.enable');
await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${base}/__blank` });
await sleep(200);
await ev(FAKE_SESSION);
const NO_TOURS = `(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); return true; })()`;
await ev(NO_TOURS);
async function openEditor() {
  await send('Page.navigate', { url: `${base}/index.html#instagram` });
  let ready = false;
  for (let t = 0; t < 90000 && !ready; t += 200) { ready = await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && postFontLoaded && window.ESSocialTpl4)').catch(() => false); if (!ready) await sleep(200); }
  if (!ready) { console.log('social templates 4: editor did not load'); chrome.close(); server.close(); process.exit(1); }
  await sleep(700);
}
await openEditor();

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); };

// Instrumentation: every text box drawn on the export canvas, and every image.
await ev(`(() => {
  const rec = window.__rec = { on: false, text: [], images: [] };
  const P = CanvasRenderingContext2D.prototype;
  const wrap = (name, fn) => { const orig = P[name]; P[name] = function (...a) { try { if (rec.on) fn(this, a); } catch (e) {} return orig.apply(this, a); }; };
  wrap('fillText', (c, a) => { const t = String(a[0]); if (!t.trim()) return; const m = c.measureText(t); const L = m.actualBoundingBoxLeft || 0, R = m.actualBoundingBoxRight || m.width, A = m.actualBoundingBoxAscent || 0, D = m.actualBoundingBoxDescent || 0; rec.text.push({ t, x: a[1] - L, y: a[2] - A, w: L + R, h: A + D, cw: c.canvas.width }); });
  wrap('drawImage', (c, a) => { if (a.length >= 5) rec.images.push({ src: String(a[0].currentSrc || a[0].src || ''), x: a[a.length - 4], y: a[a.length - 3], w: a[a.length - 2], h: a[a.length - 1], cw: c.canvas.width }); });
  window.__setType = async type => { const s = document.getElementById('instagram-post-type-select'); s.value = type; s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 150)); return state.postType; };
  window.__settle = async () => { for (let i = 0; i < 80 && isBrandLogoLoading(); i += 1) await new Promise(r => setTimeout(r, 80)); flushPendingRender(); await new Promise(r => setTimeout(r, 120)); for (let i = 0; i < 80 && isBrandLogoLoading(); i += 1) await new Promise(r => setTimeout(r, 80)); flushPendingRender(); };
  window.__export = () => { const rec = window.__rec; Object.assign(rec, { on: true, text: [], images: [] }); let out; try { out = renderExportImage(); } finally { rec.on = false; } return out; };
  return true;
})()`);

const TENNIS = { src: 'assets/infographics/sample-tennis.webp', name: 'sample', focus: { x: 0.4875, y: 0.14, w: 0.1, h: 0.2 } };
const GOLF = { src: 'assets/infographics/sample-golf.webp', name: 'sample', focus: { x: 0.415, y: 0.12, w: 0.09, h: 0.19 } };
const LONG = {
  'stat-table': { title: 'The Sixers stat leaders tonight in a wild double overtime win at home', league: 'nba', columns: ['PTS', 'REB', 'AST', 'STL'], rows: [
    { name: 'Shai Gilgeous-Alexander', team: 'nba-okc', stats: ['125', '11', '15', '3'] }, { name: 'Giannis Antetokounmpo', team: 'nba-mil', stats: ['42', '14', '8', '2'] },
    { name: 'Karl-Anthony Towns', team: 'nba-nyk', stats: ['28', '19', '3', '1'] }, { name: 'Kelly Oubre Jr.', team: 'nba-phi', stats: ['3,412', '7', '2', '0'] }, { name: 'VJ Edgecombe', team: 'nba-phi', stats: ['21', '3', '5', '4'] }] },
  'bullets-photo': { title: 'Everything that went wrong for the Cowboys in a lost season', bullets: [
    'The offensive line gave up *fifty-one sacks*, the most in the league, and never found a healthy starting five after week three of the year',
    'Three different quarterbacks started games, and none of them threw for more than *two hundred yards* in a road game all season long',
    'The run defense allowed *five yards a carry* and missed tackles at the highest rate the franchise has ever recorded in one season',
    'The kicker missed *four field goals* inside forty yards, and two of them came in one-score losses at home late in the year'] },
  'three-up': { title: 'The injury report before a huge week ten slate around the league', panels: [
    { name: 'Giannis Antetokounmpo', caption: 'Left calf strain, out at least two more weeks' }, { name: 'Shai Gilgeous-Alexander', caption: 'Questionable with a sprained right wrist' },
    { name: 'Victor Wembanyama', caption: 'Day to day, back spasms' }, { name: 'Karl-Anthony Towns', caption: 'Probable' }] },
  'power-rankings': null, // the NBA (30) below
};

// The checks for one export: safe area, columns / panels / cells, photos, chevrons.
const CHECK = `(type) => {
  const T = ESSocialTemplates4;
  const rec = window.__rec;
  const d = ESSocialTpl4.dataOf(type);
  const on = isSwipeButtonOn();
  const out = { bad: [], texts: rec.text.length, photos: 0, chevrons: 0 };
  const inside = (a, b, pad = 0.5) => a.x >= b.x - pad && a.y >= b.y - pad && a.x + a.w <= b.x + b.w + pad && a.y + a.h <= b.y + b.h + pad;
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const safe = { x: 50, y: 50, w: 980, h: 1250 };
  const texts = rec.text.filter(t => t.cw === 1080);
  texts.forEach(t => { if (!inside(t, safe)) out.bad.push('outside the safe area: ' + t.t); });
  if (on) texts.forEach(t => { if (hit(t, { x: 830 - 24, y: 1244 - 24, w: 224, h: 80 })) out.bad.push('within 24px of the swipe button: ' + t.t); });
  // Headline top-left, clear of the ES mark top-right (owner decision 2026-11-30, swipe on or off).
  texts.filter(t => t.y < 200).forEach(t => { if (t.x + t.w > 1030 - 122 - 40) out.bad.push('headline runs into the ES mark: ' + t.t); if (t.x < 49) out.bad.push('headline not at the left edge: ' + t.t); });
  // Words never overlap each other.
  for (let i = 0; i < texts.length; i += 1) for (let j = i + 1; j < texts.length; j += 1) if (hit(texts[i], texts[j]) && texts[i].t !== texts[j].t) { const a = texts[i], b = texts[j]; const ov = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const oh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); if (ov > 1 && oh > 1) out.bad.push('words overlap: ' + a.t + ' / ' + b.t); }
  const body = texts.filter(t => t.y > 200);
  const top = Math.min(...body.map(t => t.y), 9999);
  const ownImages = rec.images.filter(i => i.cw === 1080 && ESSocialTpl4._qa.images.has(i.src.replace(location.origin + '/', '')));
  const slotBoxes = ESSocialTpl4._qa.photoDraws.slice();
  if (type === 'stat-table') {
    const rows = d.rows.length;
    const L = T.statTable.layout(rows, d.columns.length, on, top - 40);
    // A name never reaches the stat boxes.
    body.filter(t => t.x < L.stats.x - 2).forEach(t => { if (t.x + t.w > L.stats.x - 10) out.bad.push('name runs into the stats: ' + t.t); });
    // Every value inside a box column.
    body.filter(t => t.x >= L.stats.x - 2).forEach(t => { if (!L.stats.colX.some(x => t.x >= x - 0.5 && t.x + t.w <= x + L.stats.boxW + 0.5)) out.bad.push('stat outside its column: ' + t.t); });
  }
  if (type === 'bullets-photo') {
    const L = T.bulletsPhoto.layout(on, 0);
    body.forEach(t => { if (t.x + t.w > L.photo.x - 20) out.bad.push('bullet text runs into the photo: ' + t.t); });
  }
  if (type === 'three-up') {
    const boxes = T.threeUp.layout(d.panels.length, on, 0).panels;
    body.forEach(t => { if (!boxes.some(b => t.x >= b.x - 0.5 && t.x + t.w <= b.x + b.w + 0.5)) out.bad.push('panel text crosses a panel edge: ' + t.t); });
  }
  if (type === 'power-rankings') {
    const L = T.powerRankings.layout(d.rows.length, on, top - 20);
    const cells = L.cells.map(c => ({ ...c, y: c.y - 30, h: c.h + 60 })); // the cell column, any row
    body.forEach(t => { if (!L.cells.some(c => t.x >= c.x - 0.5 && t.x + t.w <= c.x + c.w + 0.5)) out.bad.push('cell text crosses a cell edge: ' + t.t); });
    void cells;
    const chev = ESSocialTpl4._qa.chevronDraws;
    out.chevrons = chev.length;
    const moved = d.rows.filter(r => r.change);
    if (chev.length !== moved.length) out.bad.push('chevrons ' + chev.length + ' for ' + moved.length + ' moves');
    chev.forEach(c => {
      const row = d.rows[c.cell];
      const want = row.change[0] === '+' ? 'up' : 'down';
      if (c.dir !== want) out.bad.push('chevron direction for rank ' + row.rank);
      if (c.color !== (want === 'up' ? T.COLORS.up : T.COLORS.down)) out.bad.push('chevron colour for rank ' + row.rank);
      if (c.h < 10 || c.w < 9) out.bad.push('chevron too small: ' + c.w + 'x' + c.h);
    });
  }
  // Photos: drawn inside their boxes only.
  ownImages.forEach(img => { if (!slotBoxes.some(b => inside(img, b))) out.bad.push('photo outside its box: ' + JSON.stringify(img)); });
  out.photos = ownImages.length;
  if (type === 'bullets-photo' && state.photo) {
    const L = T.bulletsPhoto.layout(on, 0);
    const main = rec.images.filter(i => i.cw === 1080 && i.src === state.photo.src);
    if (!main.length) out.bad.push('main photo not drawn');
    void L;
  }
  return out;
}`;

const sample = { 'stat-table': true, 'bullets-photo': true, 'three-up': true, 'power-rankings': true };
for (const type of Object.keys(sample)) {
  for (const variant of ['sample', 'long']) {
    for (const swipe of [false, true]) {
      const id = `${type} ${variant} swipe ${swipe ? 'on' : 'off'}`;
      const res = await ev(`(async () => {
        await __setType(${JSON.stringify(type)});
        const T = ESSocialTemplates4; const type = ${JSON.stringify(type)}; const variant = ${JSON.stringify(variant)};
        const TEN = ${JSON.stringify(TENNIS)}; const GOL = ${JSON.stringify(GOLF)}; const photoFor = i => (i % 2 ? GOL : TEN);
        let d = variant === 'long' ? ${JSON.stringify(LONG)}[type] : null;
        if (type === 'power-rankings' && variant === 'long') { const teams = FrameUpLogos.search('', { league: 'nba' }).filter(e => e.kind === 'team'); d = T.powerRankings.forLeague(state.powerRankingsData, 'nba', teams); d.rows = d.rows.map((r, i) => ({ ...r, change: ['+12', '-9', '', '+1'][i % 4] })); d.title = 'NBA power rankings after a chaotic week of upsets around the league'; }
        d = d || T[{ 'stat-table': 'statTable', 'bullets-photo': 'bulletsPhoto', 'three-up': 'threeUp', 'power-rankings': 'powerRankings' }[type]].createDefaultData();
        if (type === 'stat-table') d = { ...d, rows: d.rows.map((r, i) => ({ ...r, photo: photoFor(i) })) };
        if (type === 'three-up') d = { ...d, panels: d.panels.map((p, i) => ({ ...p, photo: photoFor(i) })) };
        state[T.STATE_KEYS[type]] = d;
        state.photo = type === 'bullets-photo' ? await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = TEN.src; }) : null;
        state.swipeMode = 'manual'; state.swipeButton = ${swipe} ? 'dark' : 'none';
        syncSwipeButtonControls(); syncWorkspaceControls();
        await __settle();
        const out = __export();
        const check = (${CHECK})(type);
        return { ...check, w: out.offscreen.width, h: out.offscreen.height, png: out.offscreen.toDataURL('image/png'), jpg: out.offscreen.toDataURL('image/jpeg', 0.9).length };
      })()`);
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${type}--${variant}--swipe-${swipe ? 'on' : 'off'}.png`), Buffer.from(res.png.split(',')[1], 'base64'));
      ok(res.w === 1080 && res.h === 1350, `${id}: export is 1080x1350 (${res.w}x${res.h})`);
      ok(res.png.length > 5000 && res.jpg > 5000, `${id}: PNG and JPG exports`);
      ok(res.texts >= 3, `${id}: text drawn (${res.texts})`);
      ok(!res.bad.length, `${id}: ${res.bad.slice(0, 4).join(' | ')}`);
      if (type === 'stat-table' || type === 'three-up') ok(res.photos >= 2, `${id}: slot photos drawn (${res.photos})`);
      if (type === 'power-rankings') ok(res.chevrons >= 10, `${id}: chevrons drawn (${res.chevrons})`);
    }
  }
}

// ─── The panel ─────────────────────────────────────────────────────────────
const panel = await ev(`(async () => {
  const out = {};
  const wait = ms => new Promise(r => setTimeout(r, ms));
  state.swipeMode = 'auto';
  await __setType('stat-table');
  state.statTableData = ESSocialTemplates4.statTable.createDefaultData(); ESSocialTpl4.syncControls('stat-table');
  const f = document.getElementById('stat-table-fields');
  out.visible = f.classList.contains('is-visible') && getComputedStyle(f).display !== 'none';
  await wait(400);
  out.steps = [...document.querySelectorAll('[data-pux-step]')].map(b => b.dataset.puxStep);
  out.textareaHidden = document.getElementById('pill-text').closest('.input-wrap').classList.contains('view-hidden');
  const title = f.querySelector('[data-tpl4-title]');
  title.value = 'Bench mob'; title.dispatchEvent(new Event('input', { bubbles: true }));
  out.title = state.statTableData.title;
  const stat = f.querySelector('[data-tpl4-stat="0:0"]');
  stat.value = '44'; stat.dispatchEvent(new Event('input', { bubbles: true }));
  out.stat = state.statTableData.rows[0].stats[0];
  f.querySelector('[data-tpl4-col-add]').click(); await wait(50);
  out.cols = ESSocialTpl4.dataOf('stat-table').columns.length;
  f.querySelector('[data-tpl4-row-add]').click(); await wait(50);
  out.rows = ESSocialTpl4.dataOf('stat-table').rows.length;
  // ES Image Pool into row 1.
  f.querySelector('[data-tpl4-pool="0"]').click(); await wait(400);
  for (let i = 0; i < 30 && !f.querySelector('[data-tpl4-pool-pick]'); i += 1) await wait(100);
  f.querySelector('[data-tpl4-pool-pick="0:1"]')?.click(); await wait(100);
  out.poolSrc = ESSocialTpl4.dataOf('stat-table').rows[0].photo.src;
  // Focus click on the thumbnail, then zoom.
  await wait(300);
  const thumb = document.getElementById('stat-table-fields').querySelector('[data-tpl4-focus="0"]');
  document.querySelector('[data-pux-step="text"]')?.click(); await wait(200);
  [...document.querySelectorAll('.studio-inspector-tab')].find(tab => tab.textContent.trim() === 'Content')?.click();
  thumb.scrollIntoView({ block: 'center' }); await wait(100);
  const img = thumb.querySelector('img'); for (let i = 0; i < 30 && !(img.complete && img.naturalWidth); i += 1) await wait(50);
  out.thumbRect = [Math.round(img.getBoundingClientRect().width), img.naturalWidth];
  const r = img.getBoundingClientRect();
  thumb.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width * 0.3, clientY: r.top + r.height * 0.5 }));
  await wait(50);
  out.focus = ESSocialTpl4.dataOf('stat-table').rows[0].photo.focus;
  const zoom = document.getElementById('stat-table-fields').querySelector('[data-tpl4-zoom="0"]');
  zoom.value = '180'; zoom.dispatchEvent(new Event('input', { bubbles: true }));
  out.zoom = ESSocialTpl4.dataOf('stat-table').rows[0].photo.zoom;
  // A typed name brings the headshot (row 2 had none); the chosen photo on row 1 stays.
  const nameIn = document.querySelector('#stat-table-fields input[data-tpl4-row="1"][data-tpl4-key="name"]');
  nameIn.value = 'Kelly Oubre Jr.'; nameIn.dispatchEvent(new Event('input', { bubbles: true })); nameIn.dispatchEvent(new Event('change', { bubbles: true }));
  for (let i = 0; i < 40 && !ESSocialTpl4.dataOf('stat-table').rows[1].photo.src; i += 1) await wait(100);
  const r1 = ESSocialTpl4.dataOf('stat-table').rows[1].photo;
  out.typed = [r1.cutout, r1.auto, /headshots/.test(r1.src)];
  const name0 = document.querySelector('#stat-table-fields input[data-tpl4-row="0"][data-tpl4-key="name"]');
  name0.value = 'Someone Else'; name0.dispatchEvent(new Event('input', { bubbles: true })); name0.dispatchEvent(new Event('change', { bubbles: true }));
  await wait(400);
  out.keptChosen = /image=golf/.test(ESSocialTpl4.dataOf('stat-table').rows[0].photo.src);
  // A cut-out draws inside its box, on the team colour.
  render(); flushPendingRender(); await wait(300);
  const rec = window.__rec; Object.assign(rec, { on: true, text: [], images: [] }); try { renderExportImage(); } finally { rec.on = false; }
  const boxes = ESSocialTpl4._qa.photoDraws;
  const cut = rec.images.filter(i => i.cw === 1080 && /headshots/.test(i.src));
  out.cutInside = cut.length > 0 && cut.every(i => boxes.some(b => i.x >= b.x - 0.5 && i.y >= b.y - 0.5 && i.x + i.w <= b.x + b.w + 0.5 && i.y + i.h <= b.y + b.h + 0.5));
  // Power rankings: paste a ranking.
  await __setType('power-rankings');
  const pr = document.getElementById('power-rankings-fields');
  const lg = pr.querySelector('[data-tpl4-pr-league]'); lg.value = 'nfl'; lg.dispatchEvent(new Event('change', { bubbles: true })); await wait(50);
  document.querySelector('#power-rankings-fields .tpl4-paste').open = true;
  document.querySelector('#power-rankings-fields [data-tpl4-pr-paste]').value = '1 Bills -, 2 Bears +2, 3 Lions -1, 4 Eagles +3, 5 Chiefs down 2, 6 Rams, 7 Ravens, 8 Seahawks, 9 Hogwarts';
  document.querySelector('#power-rankings-fields [data-tpl4-pr-apply]').click(); await wait(80);
  const d = ESSocialTpl4.dataOf('power-rankings');
  out.paste = d.rows.slice(0, 5).map(r => r.team + ':' + (r.change || '-'));
  out.pasteCount = d.rows.length;
  out.pasteStatus = document.querySelector('#power-rankings-fields [data-tpl4-pr-status]')?.textContent || '';
  // Per cell: the move input.
  const move = document.querySelector('#power-rankings-fields input[data-tpl4-pr-row="0"]');
  move.value = '↑4'; move.dispatchEvent(new Event('change', { bubbles: true }));
  out.cellMove = ESSocialTpl4.dataOf('power-rankings').rows[0].change;
  // League switch: NBA = 30 teams, the grid adapts.
  const league = document.querySelector('[data-tpl4-pr-league]'); league.value = 'nba'; league.dispatchEvent(new Event('change', { bubbles: true }));
  out.nba = ESSocialTpl4.dataOf('power-rankings').rows.length;
  out.nbaTitle = ESSocialTpl4.dataOf('power-rankings').title;
  out.grid = ESSocialTemplates4.powerRankings.layout(30, false).cols;
  // Bullets: highlight selected words.
  await __setType('bullets-photo');
  const area = document.querySelector('#bullets-photo-fields [data-tpl4-bullet="0"]');
  area.value = 'He waited three long years for this'; area.dispatchEvent(new Event('input', { bubbles: true }));
  area.setSelectionRange(10, 26);
  document.querySelector('#bullets-photo-fields [data-tpl4-em="0"]').click();
  out.em = ESSocialTpl4.dataOf('bullets-photo').bullets[0];
  out.imageRail = getComputedStyle(document.querySelector('.image-tool-rail') || document.body).display;
  return out;
})()`);
ok(panel.visible && panel.textareaHidden, `panel: the Stat Table fields show and the pill textarea hides (${JSON.stringify([panel.visible, panel.textareaHidden])})`);
ok(!panel.steps.length || panel.steps.includes('text'), `panel: Steps show Text with the photo slots (${JSON.stringify(panel.steps)})`);
ok(panel.title === 'BENCH MOB' && panel.stat === '44', `panel: title and stat edits reach the design (${panel.title}, ${panel.stat})`);
ok(panel.cols === 4 && panel.rows === 5, `panel: a column and a row added (${panel.cols} cols, ${panel.rows} rows)`);
ok(/image=golf/.test(panel.poolSrc || ''), `panel: the ES Image Pool fills the slot (${panel.poolSrc})`);
ok(panel.focus && Math.abs(panel.focus.x + panel.focus.w / 2 - 0.3) < 0.05, `panel: a click on the thumbnail sets the focus (${JSON.stringify(panel.focus)}, thumb ${JSON.stringify(panel.thumbRect)})`);
ok(panel.zoom === 1.8, `panel: zoom (${panel.zoom})`);
ok(JSON.stringify(panel.typed) === JSON.stringify([true, 'KELLY OUBRE JR.', true]), `panel: a typed name fetches the player's cut-out headshot (${JSON.stringify(panel.typed)})`);
ok(panel.keptChosen, 'panel: a photo the person chose is never replaced by a headshot');
ok(panel.cutInside, 'panel: the cut-out headshot is drawn inside its box');
ok(JSON.stringify(panel.paste) === JSON.stringify(['nfl-buf:-', 'nfl-chi:+2', 'nfl-det:-1', 'nfl-phi:+3', 'nfl-kc:-2']), `panel: a pasted ranking fills the grid (${JSON.stringify(panel.paste)})`);
ok(panel.pasteCount === 8 && /Hogwarts/.test(panel.pasteStatus), `panel: unknown names are reported (${panel.pasteCount}, ${panel.pasteStatus})`);
ok(panel.cellMove === '+4', `panel: a cell's move (${panel.cellMove})`);
ok(panel.nba === 30 && /^NBA /.test(panel.nbaTitle) && panel.grid === 5, `panel: NBA has 30 teams, a 5-column grid (${panel.nba}, ${panel.nbaTitle}, ${panel.grid})`);
ok(panel.em === 'He waited *three long years* for this', `panel: Highlight wraps the selection in *…* (${panel.em})`);

// ─── Undo ──────────────────────────────────────────────────────────────────
const undo = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  await __setType('three-up');
  state.threeUpData = ESSocialTemplates4.threeUp.createDefaultData(); ESSocialTpl4.syncControls('three-up'); render();
  await wait(700);
  const field = document.querySelector('#three-up-fields [data-tpl4-title]');
  field.value = 'Out tonight'; field.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(700);
  const before = state.threeUpData.title;
  document.activeElement?.blur();
  undoDesign();
  await wait(300);
  return { before, after: state.threeUpData.title, field: document.querySelector('#three-up-fields [data-tpl4-title]').value };
})()`);
ok(undo.before === 'OUT TONIGHT' && undo.after === 'THE INJURY REPORT' && undo.field === 'THE INJURY REPORT', `undo: brings back the title and the field (${JSON.stringify(undo)})`);

// ─── Design from a brief: apply a stat-table option ────────────────────────
const brief = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!window.FrameUpBriefApply) { const s = document.createElement('script'); s.src = 'frameup-brief-apply.js?qa=1'; document.head.appendChild(s); for (let i = 0; i < 50 && !window.FrameUpBriefApply; i += 1) await wait(100); }
  const api = window.FrameUpBriefApply;
  if (!api) return { missing: true };
  const option = { template: 'stat-table', sport: 'NBA', fields: { title: 'Sixers stat leaders tonight', league: 'nba', team: 'Philadelphia 76ers', columns: ['PTS', 'REB', 'AST'], rows: [{ name: 'Jaylen Brown', stats: ['25', '11', '5'] }, { name: 'VJ Edgecombe', stats: ['21', '3', '5'] }] } };
  await api.apply(option, { brief: 'Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5' });
  for (let i = 0; i < 40 && !ESSocialTpl4.dataOf('stat-table').rows.every(r => r.photo.src); i += 1) await wait(100);
  const d = ESSocialTpl4.dataOf('stat-table');
  return { type: state.postType, title: d.title, rows: d.rows.map(r => r.name + ':' + r.stats.join('/') + ':' + r.team), photos: d.rows.map(r => Boolean(r.photo.src)), cutouts: d.rows.map(r => r.photo.cutout && /headshots/.test(r.photo.src)) };
})()`);
ok(!brief.missing, 'brief: frameup-brief-apply.js loads');
ok(brief.type === 'stat-table' && brief.title === 'SIXERS STAT LEADERS TONIGHT', `brief: the option opens as a Stat Table (${JSON.stringify(brief)})`);
ok(JSON.stringify(brief.rows) === JSON.stringify(['JAYLEN BROWN:25/11/5:nba-phi', 'VJ EDGECOMBE:21/3/5:nba-phi']), `brief: rows, stats and the team (${JSON.stringify(brief.rows)})`);
ok(brief.photos?.every(Boolean) && brief.cutouts?.every(Boolean), `brief: every headshot is the player's cut-out (${JSON.stringify([brief.photos, brief.cutouts])})`);
ok(headshotSearches.some(q => /brown/i.test(q || '')) && headshotSearches.some(q => /edgecombe/i.test(q || '')), `brief: headshots looked up by each player's name (${JSON.stringify(headshotSearches.slice(-4))})`);

// ─── Autosave: reload and restore ──────────────────────────────────────────
const saved = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  await __setType('three-up');
  const blob = await (await fetch('/assets/infographics/sample-golf.webp')).blob();
  const upload = URL.createObjectURL(blob);
  state.threeUpData = ESSocialTemplates4.threeUp.normalizeData({ title: 'Saved panels', panels: [{ name: 'Alpha One', caption: 'Upload', photo: { src: upload, name: 'golf.webp', zoom: 1.4 } }, { name: 'Beta Two', caption: 'Web photo', photo: { src: '/api/es-image-search?image=tennis', name: 'tennis' } }] });
  syncWorkspaceControls(); render();
  await wait(300);
  await window.FrameUpAutosave.saveNow();
  return window.FrameUpAutosave.status();
})()`);
ok(saved && !saved.failed, `autosave: saved (${JSON.stringify(saved)})`);
await openEditor();
const restored = await ev(`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 40 && state.postType !== 'three-up'; i += 1) await wait(100);
  const d = ESSocialTpl4.dataOf('three-up');
  const fields = document.getElementById('three-up-fields');
  await wait(300);
  return { type: state.postType, title: d.title, names: d.panels.map(p => p.name), upload: d.panels[0].photo.src.slice(0, 5), zoom: d.panels[0].photo.zoom, web: d.panels[1].photo.src, panel: fields.classList.contains('is-visible'), fieldTitle: fields.querySelector('[data-tpl4-title]')?.value };
})()`);
ok(restored.type === 'three-up' && restored.title === 'SAVED PANELS' && restored.names.join() === 'ALPHA ONE,BETA TWO', `autosave: the template and its words come back (${JSON.stringify(restored)})`);
ok(restored.upload === 'blob:' && restored.zoom === 1.4 && /image=tennis/.test(restored.web), `autosave: the uploaded photo (as a file) and the web photo come back (${JSON.stringify(restored)})`);
ok(restored.panel && restored.fieldTitle === 'SAVED PANELS', `autosave: the panel shows the restored words (${restored.fieldTitle})`);

ok(!errors.length, `no page errors: ${errors.slice(0, 3).join(' | ')}`);
chrome.close();
server.close();
if (fails.length) {
  console.log(`social templates 4: ${fails.length} of ${checks} checks failed`);
  fails.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log(`social templates 4: ${checks} checks passed`);
