// Newsroom (newsroom.html + newsroom-view.js) in real headless Chrome, with
// /api/newsroom stubbed from scripts/fixtures/newsroom-reply-synthetic.json
// (SYNTHETIC stories and pages; hostile strings kept on purpose). No AI, no
// Supabase, no network: image-cdn photos are answered with drawn figures.
// Behaviour:
//   the sidebar lists Newsroom under AI Studio, admin-only, behind
//   FEATURES.newsroom; 403 / not configured / 502 / empty page show their copy;
//   the freshness line, the page picker (counts, swatch colours, a bad colour
//   falls back), the row order equals `ranked`, search / sport / photo
//   filters, Newest and Most pages;
//   hostile feed strings render as text (no script runs, no img[src=x], no
//   javascript: or http: link);
//   zero POSTs to /api/newsroom on load, filter and Details; exactly one after
//   "AI editor", then "Done for this edition";
//   Design this post: the payload shape, the brief carries the grounded
//   headline verbatim (an ungrounded card is never used), every number in a
//   brief is in the story, the photo goes through the same-origin proxy, the
//   palette is the page's, and it opens index.html?nr=<id>#instagram;
//   Make options in Generate writes frameup.generateTrend.v1 and opens
//   generate.html?brief=&trend=; the caption is exact; Schedule post is
//   disabled with the owner note; keyboard focus is visible.
// UI (loading, ready, details, empty, not configured, admin, error) at 1440,
//   1024, 768 and 375, light and dark: fonts, contrast, clipped text, controls
//   spilling out, misaligned buttons, unlabelled controls, broken images,
//   horizontal scroll, off-grid spacing, console errors.
// Run: node scripts/check-newsroom-ui.mjs   (skips without Chrome)
//   NEWSROOM_SHOTS=<dir> saves a screenshot of every state.
//   NEWSROOM_REPLY=<file> uses another reply (e.g. the server's normalise output).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('newsroom ui: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('newsroom ui: skipped (needs Node with WebSocket)'); process.exit(0); }

const SHOTS = process.env.NEWSROOM_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const FIXTURE = JSON.parse(fs.readFileSync(process.env.NEWSROOM_REPLY || path.join(ROOT, 'scripts/fixtures/newsroom-reply-synthetic.json'), 'utf8'));

// Dates in the fixture are fixed; move them so the edition is 3 minutes old.
function shifted() {
  const offset = Date.now() - 3 * 60 * 1000 - Date.parse(FIXTURE.edition);
  const walk = v => {
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v)) return new Date(Date.parse(v) + offset).toISOString();
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(FIXTURE);
}

let mode = 'ok';
let posts = [];
let gets = 0;
const api = (req, url, body) => {
  if (url.pathname === '/api/es-image-search' && url.searchParams.get('image')) return { status: 200, type: 'image/svg+xml', body: figureSvg({ pose: 'bust', cutout: false }) };
  if (url.pathname !== '/api/newsroom') return null;
  if (req.method === 'POST') {
    posts.push(body);
    if (mode === 'ai-free') return { status: 200, body: { ok: true, ai: false, limited: 'free', message: 'AI is in free mode this week, so the AI editor is off.' } };
    return { status: 200, delay: 300, body: { ok: true, ai: true, cached: false, calls: 1, page: body?.page, edition: body?.edition, picks: [{ id: 'w-9000005', selected: true, bucket: 'FEATURE', template: 'headline', hook: 'NOSTALGIA', angle: 'A throwback the older fans will share.', why: 'Nostalgia posts do well on this page.', card: { kicker: 'Throwback', headline: 'The 1998 Comets Backcourt', highlight: '1998', dek: 'The 1998 Comets reached the conference finals.' }, score: 50, heat: 0, from: 'ai', grounded: true, issues: [] }] } };
  }
  gets++;
  if (mode === 'admin') return { status: 403, body: { ok: false, reason: 'admin-only', error: 'Newsroom is for admins for now.' } };
  if (mode === 'not-configured') return { status: 200, body: { ok: true, configured: false, admin: true, reason: 'not-configured', message: "Newsroom isn't connected yet.", stories: [], pages: [], picks: {}, ranked: {} } };
  if (mode === 'error') return { status: 502, body: { ok: false, configured: true, reason: 'upstream', error: "The ES newspaper feed didn't answer. Try again in a minute." } };
  if (mode === 'slow') return { status: 200, delay: 60000, body: shifted() };
  return { status: 200, body: shifted() };
};
let blockLeave = true;
const extra = url => {
  // Hand-offs leave the page: answer with a blank page so the stored payload can be read.
  if (blockLeave && ['/index.html', '/generate.html'].includes(url.pathname)) return { type: 'text/html', body: '<!doctype html><title>left</title>' };
  return null;
};

const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 200));
  // ES photos: a drawn figure instead of the real CDN.
  if (m.method === 'Fetch.requestPaused') {
    const body = Buffer.from(figureSvg({ pose: /2|fans|1998/.test(m.params.request.url) ? 'bust' : 'stand', cutout: false, colour: '#1D428A' })).toString('base64');
    send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }], body });
  }
});
const BLOCKED = ['*://*.supabase.co/*', '*://www.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*', '*evil.example.com*'];
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(120); } return false; };

// ─── UI scan (the same rules as check-brief-design.mjs), scoped to the view ──
const SCAN = `(() => {
  const issues = []; const grid = [];
  const root = document.getElementById('nr-view');
  if (!root) return { issues: ['no newsroom view'], grid };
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
      const r = e.getBoundingClientRect(); const p = e.closest('.trends-filters') ? null : e.closest('.td-kit__sec, .trend-actions, .td-toolbar, .nr-filters, .trend-row, .es-empty, .es-error-state')?.getBoundingClientRect();
      if (p && (r.left < p.left - 1 || r.right > p.right + 1)) issues.push('spills out: ' + name(e) + ' "' + (e.textContent.trim() || e.getAttribute('aria-label') || '').slice(0, 20) + '"');
      if (W < 500 && !e.closest('.trend-meta, .nr-cov, .td-kit__meta, .es-sr-only') && r.height < 32 && r.width < 32) issues.push('small touch target ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' ' + name(e));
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
const THEMES = ['light', 'dark'];
const uiIssues = [];
const gridAll = new Set();
async function setSize(w) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 500 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 500 }); }
const setTheme = theme => evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply(${JSON.stringify(theme)}) : (document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
async function shot(file, { full = true } = {}) {
  if (!SHOTS) return;
  let clip;
  if (full) {
    const m = await send('Page.getLayoutMetrics');
    const h = Math.min(6000, Math.ceil(m.result?.cssContentSize?.height || 900));
    const w = Math.ceil(m.result?.cssLayoutViewport?.clientWidth || 1440);
    clip = { x: 0, y: 0, width: w, height: h, scale: 1 };
  }
  const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip, captureBeyondViewport: true } : {}) });
  if (r.result?.data) fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.result.data, 'base64'));
}
async function sweep(state, { widths = WIDTHS } = {}) {
  for (const w of widths) {
    await setSize(w);
    await sleep(350);
    for (const theme of THEMES) {
      await setTheme(theme);
      await sleep(250);
      let r = await evaluate(SCAN);
      if (r.issues.length) { await sleep(800); r = await evaluate(SCAN); }
      r.issues.forEach(issue => uiIssues.push(`${state} ${w} ${theme}: ${issue}`));
      r.grid.forEach(g => gridAll.add(`${state}: ${g}`));
      await shot(`${state}-${w}-${theme}.png`);
      if (w < 500) { await evaluate('scrollTo(0, 0), true'); await shot(`${state}-${w}-${theme}-top.png`, { full: false }); }
    }
  }
  await setSize(1440);
  await setTheme('light');
  await sleep(200);
}

async function open(m = 'ok', { clearData = true, query = '' } = {}) {
  mode = m;
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); ${clearData ? "sessionStorage.clear(); localStorage.removeItem('frameup.newsroomPrefs.v1');" : ''} return true; })()`);
  await send('Page.navigate', { url: `${base}/newsroom.html${query}` });
  const ok = await waitFor(`document.readyState === 'complete' && Boolean(window.NewsroomKit) && document.getElementById('nr-view')`, 30000);
  if (!ok) throw new Error('newsroom did not load: ' + await evaluate('location.href'));
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); window.__copied = []; try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied.push(t); } } }); } catch (e) {} return true; })()`);
}
const ready = `document.getElementById('nr-view').dataset.state === 'ready' && document.querySelectorAll('#nr-body .trend-row').length > 0`;
const rowIds = () => evaluate(`[...document.querySelectorAll('#nr-body .trend-row')].map(r => r.dataset.id)`);
const click = sel => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://image-cdn.essentiallysports.com/*' }] });
  const started = Date.now();
  const F = shifted();
  const P1 = '9100001';

  // ── Static: the flag and the nav entry.
  const shell = fs.readFileSync(path.join(ROOT, 'app-shell.js'), 'utf8');
  expect(/const FEATURES = Object\.freeze\(\{[^}]*newsroom: 'admins'[^}]*newsroomOutbox: false/.test(shell), 'flag: FEATURES has newsroom: \'admins\' and newsroomOutbox: false');
  expect(/id: 'newsroom', label: 'Newsroom'[^}]*href: 'newsroom\.html'[^}]*adminOnly: true/.test(shell), 'flag: the Newsroom NAV item is adminOnly');
  expect(/PAUSED_NAV_IDS = \[[^\n]*FEATURES\.newsroom \? \[\] : \['newsroom'\]/.test(shell) && /group\.items\.filter\(item => !PAUSED_NAV_IDS\.includes\(item\.id\)\)/.test(shell), 'flag: the NAV item is filtered out when FEATURES.newsroom is off');

  // Static: feed text only ever reaches HTML through esc() (or textContent).
  // Lines that build markup may not interpolate a raw feed field.
  for (const file of ['newsroom-view.js', 'newsroom-handoff.js']) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const raw = src.split('\n').map((line, i) => [i + 1, line]).filter(([, line]) => /<[a-z]/i.test(line) && /\$\{\s*(?:story|pick|page|card|quote|c|p|s|photo|entry|reply|data)\??\.(?:title|summary|source|name|alt|credit|text|speaker|headline|kicker|dek|angle|why|link|src|thumb|design|label|value|dna|tags|accent|base|message|error)\s*\}/.test(line));
    expect(!raw.length, `static: ${file} interpolates feed text without esc() (lines ${raw.map(r => r[0]).join(', ')})`);
    expect(!/\son[a-z]+=\\?["']/.test(src.replace(/\/\/[^\n]*/g, '')), `static: ${file} has no inline event handlers`);
    expect(!/insertAdjacentHTML|document\.write/.test(src), `static: ${file} uses no insertAdjacentHTML / document.write`);
  }
  expect(!/innerHTML/.test(fs.readFileSync(path.join(ROOT, 'newsroom-handoff.js'), 'utf8')), 'static: newsroom-handoff.js builds its toast with textContent');

  // ── Loading skeleton (the reply never comes).
  await open('slow');
  await sleep(600);
  expect(await evaluate(`document.getElementById('nr-view').dataset.state === 'loading' && document.querySelectorAll('#nr-body .trend-row.is-skeleton').length === 4`), 'loading: four skeleton rows');
  expect(await evaluate(`/Loading the newsroom/.test(document.getElementById('nr-updated').textContent)`), 'loading: status says loading');
  await sweep('loading', { widths: [1440, 375] });

  // ── Ready.
  await open('ok');
  expect(await waitFor(ready), 'ready: rows render');
  await sleep(500);
  // The sidebar entry (desktop): under AI Studio, admin-only, shown for an admin reply.
  expect(await evaluate(`(() => { const a = document.querySelector('.es-sidebar [data-shell-id="newsroom"]'); return Boolean(a) && a.hasAttribute('data-shell-admin') && !a.hidden && a.closest('.es-sidebar__section--ai, [data-group="ai"]') !== null; })()`), 'nav: Newsroom sits under AI Studio, admin-only, visible to an admin');
  expect(await evaluate(`document.querySelector('.es-sidebar [data-shell-id="newsroom"]')?.getAttribute('aria-current') === 'page' || document.querySelector('.es-sidebar [data-shell-id="newsroom"]')?.classList.contains('is-active')`), 'nav: Newsroom is the current page');
  expect(await evaluate(`/^Updated (3m|2m|4m) ago$/.test(document.getElementById('nr-updated').textContent.trim())`), 'ready: freshness "Updated 3m ago"');
  expect(await evaluate(`/9\\s*stories/.test(document.getElementById('nr-stats').textContent) && /${F.sources.length}\\s*sources/.test(document.getElementById('nr-stats').textContent)`), 'ready: "9 stories · N sources"');
  expect(await evaluate(`document.getElementById('nr-page').value === '${P1}'`), 'picker: opens on the page with the most stories');
  expect(await evaluate(`[...document.querySelectorAll('#nr-page option')].find(o => o.value === '${P1}').textContent === 'Gridiron Sunday Crew (5)'`), 'picker: option shows the story count');
  expect(await evaluate(`document.querySelectorAll('#nr-page optgroup').length === 2 && document.querySelector('#nr-page optgroup:last-child option').value === '9100006'`), 'picker: pages with no stories are grouped last');
  expect(await evaluate(`(() => { const s = getComputedStyle(document.getElementById('nr-swatch')); const b = getComputedStyle(document.querySelector('#nr-swatch .nr-swatch__base')); return s.backgroundColor === 'rgb(255, 122, 26)' && b.backgroundColor === 'rgb(11, 31, 58)'; })()`), 'picker: swatch shows the page accent and base');
  expect(JSON.stringify(await rowIds()) === JSON.stringify(F.ranked[P1].map(r => r.id)), 'rows: order equals ranked');
  expect(await evaluate(`/Editor’s pick/.test(document.querySelector('.trend-row').textContent) && /Report/.test(document.querySelector('.trend-row .trend-meta').textContent) && /Pick score 94/.test(document.querySelector('.trend-row').textContent) && /Fit score \\d+/.test(document.querySelector('.trend-row[data-id="w-9000009"]').textContent)`), 'rows: pick tag, card type and the score labelled by where it came from');
  expect(await evaluate(`/8 outlets/.test(document.querySelector('.trend-row').textContent) && /▲ 4\\.2M/.test(document.querySelector('.trend-row').textContent) && /Hot/.test(document.querySelector('.trend-row .td-signal').textContent)`), 'rows: outlets, reach and heat');
  expect(await evaluate(`/Made for this page · Fresh · 8 outlets/.test(document.querySelector('.trend-row .td-why-now').textContent)`), 'rows: why line from reason codes');
  expect(await evaluate(`/Angle \\(AI idea\\)/.test(document.querySelector('.trend-row .nr-angle').textContent)`), 'rows: the angle is labelled an AI idea');
  expect(await evaluate(`document.querySelectorAll('.trend-row [data-design]').length === 4 && document.querySelectorAll('.trend-row .nr-design').length === 5 && [...document.querySelectorAll('.trend-row [data-kit]')].every(b => b.getAttribute('aria-expanded') === 'false')`), 'rows: Design this post and Details on every row');
  // Another outlet's story with no checked facts can't be designed (its headline never goes on an ES card).
  expect(await evaluate(`(() => { const b = document.querySelector('.trend-row[data-id="w-9000003"] .nr-design'); return b.getAttribute('aria-disabled') === 'true' && !b.hasAttribute('data-design'); })()`), 'rows: a wire story with no checked facts is not designable');
  // Warnings sit in their own pill, not in the why line.
  expect(await evaluate(`(() => { const r = document.querySelector('.trend-row[data-id="w-9000003"]'); return /Facts not checked yet/.test(r.querySelector('.nr-warns')?.textContent || '') && !/not checked/.test(r.querySelector('.td-why-now')?.textContent || ''); })()`), 'rows: warnings are a separate pill');
  expect(await evaluate(`document.querySelectorAll('#nr-view .es-btn--primary').length <= 1`), 'rows: at most one primary button in the view');

  // XSS: hostile strings are text.
  expect(await evaluate(`window.__xss === undefined && !document.querySelector('img[src="x"]') && !document.querySelector('a[href^="javascript:"]') && !document.querySelector('#nr-view a[href^="http:"]') && !document.querySelector('#nr-view script')`), 'xss: nothing runs, no img[src=x], no javascript: or http: link');
  expect(await evaluate(`[...document.querySelectorAll('.trend-title')].some(t => t.textContent.includes('<img src=x onerror='))`), 'xss: a hostile title shows as text');
  expect(await evaluate(`(() => { const r = document.querySelector('.trend-row[data-id="w-9000003"]'); return r.querySelector('a[data-open]') === null && r.querySelector('[aria-disabled="true"]') !== null; })()`), 'xss: a javascript: story link is not clickable');

  // Filters.
  await evaluate(`(() => { const i = document.getElementById('nr-search'); i.value = 'rally'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(300);
  expect(JSON.stringify(await rowIds()) === '["es-9000002"]', 'filter: search narrows to one story');
  await evaluate(`(() => { const i = document.getElementById('nr-search'); i.value = 'zzzz'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(300);
  expect(await evaluate(`!document.getElementById('nr-empty').hidden && /No stories match/.test(document.getElementById('nr-empty').textContent)`), 'filter: no match shows Clear filters');
  await sweep('filtered-empty', { widths: [1440] });
  await click('[data-clear]');
  await sleep(200);
  await click('#nr-chips [data-sport="CFB"]');
  await sleep(200);
  expect(JSON.stringify(await rowIds()) === '["w-9000009"]', 'filter: sport chip');
  await click('#nr-chips [data-sport="all"]');
  await click('#nr-chips [data-photo]');
  await sleep(200);
  expect(JSON.stringify(await rowIds()) === '["es-9000001","es-9000002"]', 'filter: verified photo chip');
  await click('#nr-chips [data-photo]');
  await click('#nr-sort [data-sort="new"]');
  await sleep(200);
  expect(JSON.stringify(await rowIds()) === '["es-9000001","es-9000002","w-9000003","w-9000009","es-9000008"]', 'sort: Newest');
  await click('#nr-sort [data-sort="pages"]');
  await sleep(200);
  const pagesOrder = await rowIds();
  expect(pagesOrder[0] === 'es-9000001' && pagesOrder[1] === 'w-9000003', 'sort: Most pages');
  await click('#nr-sort [data-sort="picks"]');
  await sleep(200);

  // Details.
  await click('.trend-row[data-id="es-9000001"] [data-kit]');
  await sleep(300);
  expect(await evaluate(`(() => { const k = document.getElementById('nk-es-9000001'); return !k.hidden && /Dante Rivers was ruled out/.test(k.textContent) && /We'll know more after the scans tomorrow\\./.test(k.textContent) && k.querySelectorAll('.nr-cov a').length === 3 && k.querySelectorAll('.nr-photo').length === 1 && /Verified/.test(k.querySelector('.nr-photo').textContent); })()`), 'details: summary, facts, quote, coverage links and the verified photo');
  expect(await evaluate(`(() => { const k = document.getElementById('nk-es-9000001'); return /Hawks Lose Rivers Early/.test(k.querySelector('.nr-card').textContent) && /Used in the design/.test(k.textContent) && k.querySelector('.ais-badge') && /Angle \\(AI idea\\)/.test(k.textContent); })()`), 'details: the grounded card, marked AI');
  expect(await evaluate(`(() => { const b = document.querySelector('#nk-es-9000001 .nr-schedule button'); return b.disabled && /The owner must connect ES Social Post first\\./.test(document.querySelector('#nk-es-9000001 .nr-schedule').textContent); })()`), 'details: Schedule post is disabled with the owner note');
  // facts[0] mostly repeats the title, so the caption uses facts[1].
  const cap = [F.stories[0].title, F.stories[0].ed.facts[1], 'Full story in the first comment.', '#NFL #NFLNews'].join('\n\n');
  expect(await evaluate(`window.NewsroomKit.captionFor(${JSON.stringify(F.stories[0])}, ${JSON.stringify(F.pages[0])})`) === cap, 'caption: exact text');
  await click('#nk-es-9000001 [data-copy-caption]');
  await sleep(200);
  expect(await evaluate(`window.__copied[0]`) === cap, 'caption: Copy caption copies it');
  await click('.trend-row[data-id="es-9000002"] [data-kit]');
  await sleep(200);
  expect(await evaluate(`/Not used: 41-3 isn.t in the story/.test(document.getElementById('nk-es-9000002').textContent)`), 'details: an ungrounded card says why it is not used');
  await click('.trend-row[data-id="w-9000003"] [data-kit]');
  await sleep(200);
  expect(await evaluate(`(() => { const k = document.getElementById('nk-w-9000003'); return k.querySelectorAll('.nr-cov a').length === 1 && k.querySelector('.nr-cov a').href.startsWith('https://safe.example.com') && !k.querySelector('.nr-photo') && window.__xss === undefined; })()`), 'details: only https coverage links; a non-ES photo is dropped');
  await click('.trend-row[data-id="w-9000003"] [data-kit]');
  await click('.trend-row[data-id="es-9000002"] [data-kit]');
  await sleep(200);
  expect(posts.length === 0, `ai: zero POSTs after load, filters and Details (saw ${posts.length})`);
  await evaluate(`document.querySelector('.trend-row[data-id="es-9000001"]').scrollIntoView({ block: 'start' }), true`);
  await sweep('details', { widths: [1440, 1024, 768, 375] });
  await evaluate(`scrollTo(0, 0), true`);
  await click('.trend-row[data-id="es-9000001"] [data-kit]');
  await sleep(150);
  await sweep('ready');

  // Keyboard focus is visible on the row's main action.
  await evaluate(`document.getElementById('nr-search').focus(), true`);
  let focusOk = false;
  for (let i = 0; i < 40 && !focusOk; i++) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    focusOk = await evaluate(`(() => { const a = document.activeElement; if (!a?.matches('[data-design]')) return false; const s = getComputedStyle(a); return (parseFloat(s.outlineWidth) >= 2 && s.outlineStyle !== 'none') || /0px 0px 0px [2-9]/.test(s.boxShadow); })()`);
  }
  expect(focusOk, 'a11y: keyboard focus on Design this post is visible');

  // Design this post.
  await click('.trend-row[data-id="es-9000001"] [data-design]');
  expect(await waitFor(`location.pathname === '/index.html'`), 'design: leaves for the editor');
  expect(await evaluate(`location.search === '?nr=es-9000001' && location.hash === '#instagram'`), 'design: opens index.html?nr=<id>#instagram');
  const payload = await evaluate(`JSON.parse(sessionStorage.getItem('frameup.newsroomDesign.v1') || 'null')`);
  const s1 = F.stories[0];
  const corpus = await evaluate(`window.NewsroomKit ? '' : ''`).catch(() => '');
  void corpus;
  expect(payload && payload.v === 1 && payload.from === 'newsroom' && payload.id === 'es-9000001' && typeof payload.at === 'number', 'design: payload header');
  expect(payload?.page?.id === P1 && payload.page.accent === '#FF7A1A' && payload.page.base === '#0B1F3A' && JSON.stringify(payload.page.tags) === '["NFL","NFLNews"]', 'design: page');
  expect(payload?.palette?.accent === '#FF7A1A' && payload.palette.base === '#0B1F3A', 'design: palette is the page\'s');
  const brief = payload?.brief || '';
  expect(brief.split('\n')[0] === 'Injury Update' && brief.split('\n')[1] === 'Hawks Lose Rivers Early' && brief.includes('Dante Rivers was ruled out with an ankle injury in the first quarter.'), 'design: the brief carries the grounded card copy verbatim');
  expect(brief.includes('(Highlight Rivers in #FF7A1A)') && brief.includes('Photo: Dante Rivers') && brief.includes(s1.link), 'design: highlight and photo directions, and the ES link');
  expect(!brief.includes(F.picks[P1][0].angle) && !brief.includes(F.picks[P1][0].why), 'design: no AI angle or why in the brief');
  expect(brief.length <= 1500, 'design: brief within 1500 characters');
  expect(payload?.photo?.url?.startsWith('/api/es-image-search?image=https%3A%2F%2Fimage-cdn.essentiallysports.com') && payload.photo.verified === true && Array.isArray(payload.photo.face?.box) && payload.photo.sourceUrl.startsWith('https://image-cdn.essentiallysports.com/'), 'design: the verified photo goes through the same-origin proxy with its face box');
  expect(payload?.trend?.id === 'nr-es-9000001' && payload.trend.type === 'news' && payload.trend.url === s1.link && payload.trend.titles?.[0] === 'Hawks Lose Rivers Early' && payload.trend.related.length === 3 && payload.trend.imageKind === 'photo', 'design: trend context');
  expect(typeof payload?.caption === 'string' && payload.caption.endsWith('#NFL #NFLNews'), 'design: caption rides along');

  // Every number in every brief is in its story (the kit, run in the page).
  await open('ok', { clearData: false });
  await waitFor(ready);
  const numbersOk = await evaluate(`(() => { const K = window.NewsroomKit; const d = ${JSON.stringify(F)}; const bad = []; for (const page of d.pages) for (const r of (d.ranked[page.id] || [])) { const s = d.stories.find(x => x.id === r.id); const p = (d.picks[page.id] || []).find(x => x.id === r.id) || null; const b = K.briefFor(s, p, page).split('\\n').filter(l => !/^\\(Highlight|^Photo:|^https:/.test(l)).join(' '); const corpus = K.corpusOf(s); K.numbersIn(b).forEach(n => { if (!corpus.includes(n)) bad.push(s.id + ':' + n); }); } return bad; })()`);
  expect(Array.isArray(numbersOk) && !numbersOk.length, `design: every number in a brief is in its story (${JSON.stringify(numbersOk)})`);
  expect(await evaluate(`(() => { const K = window.NewsroomKit; const d = ${JSON.stringify(F)}; const s = d.stories[1]; const b = K.briefFor(s, d.picks['${P1}'][1], d.pages[0]); return !b.includes('41-3') && b.startsWith(s.title); })()`), 'design: an ungrounded card is never used (the story title instead)');
  expect(await evaluate(`(() => { const K = window.NewsroomKit; const d = ${JSON.stringify(F)}; const p = K.payloadFor(d.stories[0], null, d.pages[6]); return p.palette.accent === '#0A7DFA' && p.palette.base === '#0B1F3A' && p.page.tags.join() === 'NFL,Hot'; })()`), 'design: a bad page colour falls back to the ES default');
  expect(await evaluate(`(() => { const K = window.NewsroomKit; const d = ${JSON.stringify(F)}; return K.bestPhoto(d.stories[1]) === null && K.bestPhoto(d.stories[2]) === null && K.payloadFor(d.stories[2], null, d.pages[0]).photo === null; })()`), 'design: no photo without exactly one face, none from a non-ES host');

  // Make options in Generate.
  await click('.trend-row[data-id="es-9000001"] [data-kit]');
  await sleep(200);
  await click('#nk-es-9000001 [data-generate]');
  expect(await waitFor(`location.pathname === '/generate.html'`), 'generate: leaves for Generate');
  const gen = await evaluate(`({ q: location.search, stored: JSON.parse(sessionStorage.getItem('frameup.generateTrend.v1') || 'null') })`);
  const q = new URLSearchParams(gen.q);
  expect(q.get('trend') === 'nr-es-9000001' && q.get('brief')?.startsWith('Injury Update\nHawks Lose Rivers Early'), 'generate: generate.html?brief=&trend=');
  expect(gen.stored?.trend?.id === 'nr-es-9000001' && gen.stored.from === 'newsroom' && gen.stored.brief === q.get('brief'), 'generate: frameup.generateTrend.v1 written');

  // AI editor: exactly one POST, then the cached label.
  posts = [];
  await open('ok');
  await waitFor(ready);
  await evaluate(`(() => { const s = document.getElementById('nr-page'); s.value = '9100004'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(200);
  expect(await evaluate(`/Topic rule/.test(document.querySelector('.nr-head').textContent)`), 'page: the topic rule shows');
  // A story that misses the rule sits in the collapsed "Doesn't fit the topic rule" group, not the ranking.
  expect(await evaluate(`(() => { const off = document.querySelector('#nr-body details.nr-off'); const main = [...document.querySelectorAll('#nr-body > .nr-group > .trends-list > .trend-row')].map(r => r.dataset.id); return off && !off.open && /Doesn.t fit the topic rule/.test(off.querySelector('summary').textContent) && off.querySelector('.trend-row[data-id="es-9000004"]') && !main.includes('es-9000004') && /Outside the topic rule/.test(off.querySelector('.nr-warns').textContent); })()`), 'page: an off-rule story is in the collapsed group with its warning');
  expect(await evaluate(`!document.getElementById('nr-ai').hidden && document.getElementById('nr-ai-label').textContent === 'AI editor'`), 'ai: the AI editor button is ready');
  await click('#nr-ai');
  await waitFor(`document.getElementById('nr-ai-label').textContent === 'Done for this edition'`, 5000);
  expect(posts.length === 1 && posts[0].mode === 'editor' && posts[0].page === '9100004' && posts[0].edition, `ai: exactly one POST with mode, page and edition (saw ${posts.length})`);
  expect(await evaluate(`document.getElementById('nr-ai').getAttribute('aria-disabled') === 'true' && document.getElementById('nr-ai-label').textContent === 'Done for this edition'`), 'ai: then "Done for this edition"');
  expect(await evaluate(`(() => { const r = document.querySelector('.trend-row[data-id="w-9000005"]'); return /AI pick/.test(r.textContent) && document.querySelector('#nr-body .trend-row').dataset.id === 'w-9000005'; })()`), 'ai: the AI pick is tagged and ordered');
  await click('#nr-ai');
  await sleep(400);
  expect(posts.length === 1, 'ai: a second click does not call again');
  await sweep('ai-done', { widths: [1440, 375] });
  // Free mode: a calm message, no second call.
  posts = [];
  await open('ai-free');
  await waitFor(ready);
  await click('#nr-ai');
  await sleep(500);
  expect(posts.length === 1 && await evaluate(`/free mode/.test(document.querySelector('.es-toast-region')?.textContent || '') && document.getElementById('nr-ai').getAttribute('aria-disabled') === 'true'`), 'ai: free mode shows the message and stops');

  // Empty page.
  await evaluate(`(() => { const s = document.getElementById('nr-page'); s.value = '9100006'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(200);
  expect(await evaluate(`!document.getElementById('nr-empty').hidden && document.getElementById('nr-empty').textContent.includes('No stories for Fairway Legends in the last 36 hours') && document.getElementById('nr-ai').hidden`), 'empty: "No stories for <page> in the last 36 hours"');
  await sweep('empty');
  // A hostile page name / colour.
  await evaluate(`(() => { const s = document.getElementById('nr-page'); s.value = '9100007'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(200);
  expect(await evaluate(`window.__xss === undefined && !document.querySelector('img[src="x"]') && getComputedStyle(document.getElementById('nr-swatch')).backgroundColor === 'rgb(10, 125, 250)' && document.querySelector('.nr-head__name').textContent.includes('<img src=x')`), 'xss: a hostile page name is text and a bad colour falls back');

  // Phone: first paint from this tab's copy, before the network answers.
  await open('slow', { clearData: false });
  await sleep(500);
  expect(await evaluate(`document.getElementById('nr-view').dataset.state === 'ready' && document.querySelectorAll('#nr-body .trend-row').length > 0`), 'first paint: this tab\'s last copy shows at once');

  // ── Not configured, admin-only, error.
  await open('not-configured');
  expect(await waitFor(`document.querySelector('[data-nr-state="not-configured"]') !== null`), 'not configured: state shows');
  expect(await evaluate(`/Newsroom isn’t connected yet/.test(document.getElementById('nr-body').textContent) && document.getElementById('nr-filters').hidden && document.getElementById('nr-pick').hidden`), 'not configured: "Newsroom isn\'t connected yet", no filters');
  expect(await evaluate(`document.getElementById('nr-refresh').hidden && Boolean(document.querySelector('[data-nr-state="not-configured"] [data-diag]'))`), 'not configured: no Refresh button; an admin "Check the setup" button');
  await sweep('not-configured', { widths: [1440, 768, 375] });
  await open('admin');
  expect(await waitFor(`document.querySelector('[data-nr-state="admin"]') !== null`), 'admin: state shows');
  expect(await evaluate(`/Newsroom is for admins for now\\./.test(document.getElementById('nr-body').textContent)`), 'admin: "Newsroom is for admins for now."');
  await sweep('admin', { widths: [1440, 375] });
  await open('error');
  expect(await waitFor(`document.querySelector('#nr-body .es-error-state') !== null`), 'error: state shows');
  expect(await evaluate(`/The ES newspaper feed didn.t answer/.test(document.getElementById('nr-body').textContent) && Boolean(document.querySelector('#nr-body [data-refresh]'))`), 'error: message with Try again');
  const before = gets;
  mode = 'ok';
  await click('#nr-body [data-refresh]');
  expect(await waitFor(ready) && gets === before + 1, 'error: Try again loads the newsroom');
  mode = 'error';
  await open('error');
  await waitFor(`document.querySelector('#nr-body .es-error-state') !== null`);
  await sweep('error', { widths: [1440, 375] });

  const offGrid = [...gridAll];
  console.log(`newsroom ui: ${failures.length} behaviour failure(s), ${uiIssues.length} UI issue(s), ${offGrid.length} off-grid value(s), ${errors.length} console error(s) in ${Math.round((Date.now() - started) / 1000)}s`);
  failures.forEach(f => console.log('FAIL ' + f));
  uiIssues.forEach(f => console.log('UI   ' + f));
  offGrid.forEach(f => console.log('GRID ' + f));
  errors.forEach(f => console.log('ERR  ' + f));
  if (failures.length || uiIssues.length || offGrid.length || errors.length) exitCode = 1;
} catch (error) {
  console.error('newsroom ui: crashed:', error);
  exitCode = 1;
} finally {
  browser.close();
  server.close();
}
process.exit(exitCode);
