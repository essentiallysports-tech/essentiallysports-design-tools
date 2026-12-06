// Newsroom end to end: the real page (newsroom.html + newsroom-view.js) in
// headless Chrome talking to the REAL server function (netlify/functions/
// newsroom.js), run in this process. Only the edges are stubbed:
//   - the ES newspaper API answers with scripts/fixtures/newsroom-api-synthetic.json
//     (SYNTHETIC stories, hostile strings kept on purpose);
//   - Supabase auth and the admin RPC answer for an admin or a non-admin;
//   - the AI model is a canned reply through the server's own toolCall seam.
// No network, no AI spend, nothing posted anywhere.
// Checks:
//   admin: the server's reply renders, row order = reply.ranked, hostile text
//     stays text, captions equal the server's caption kit, the page never uses
//     card copy the server marked ungrounded, Design this post carries the
//     server's photo / page colours, and no secret reaches the browser;
//   AI editor: nothing on load; one click = one POST through the real editor
//     path, the AI pick shows and the button says "Done for this edition"
//     (also after a reload answered by a cold server instance);
//   non-admin: the calm admin-only state and no Newsroom link in the sidebar;
//   not configured (no var, and a key without a URL): the calm "isn't
//     connected yet" state, no error, no alert;
//   kill switch: the "switched off" state; feed down: the friendly error.
// Run: perl -e 'alarm 600; exec @ARGV' node scripts/check-newsroom-e2e.mjs   (skips without Chrome)
//   NEWSROOM_SHOTS=<dir> saves screenshots of the states (desktop and phone).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('newsroom e2e: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('newsroom e2e: skipped (needs Node with WebSocket)'); process.exit(0); }

// ── The server, in this process, with only its edges stubbed ────────────────
process.env.SUPABASE_URL = 'https://db.example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'pk-test';
process.env.AI_GATEWAY_API_KEY = 'gw-test';
for (const name of ['GENERATE_AI', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'SUPABASE_SERVICE_ROLE_KEY', 'FRAMEUP_AI_SHARED_CACHE', 'AI_FAIL_CLOSED', 'AI_ECONOMY', 'AI_ROUTING', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'VERCEL', 'NETLIFY', 'AWS_LAMBDA_FUNCTION_NAME']) delete process.env[name];

// The fixture's dates are moved so its edition is 3 minutes old by the real
// clock: the server and the browser then agree on "fresh" and "Updated 3m ago".
const RAW0 = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/newsroom-api-synthetic.json'), 'utf8'));
const SHIFT = Date.now() - 3 * 60 * 1000 - Date.parse(RAW0.news.generated_at);
const walk = v => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v) ? new Date(Date.parse(v) + SHIFT).toISOString()
  : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
const RAW = walk(RAW0);
const KEY_SENTINEL = 'E2EKEYSENTINEL789';
const URL_SENTINEL = 'E2EURLSENTINEL321';
const FEED_URL = `https://newspaper.example.com/feed?sig=${URL_SENTINEL}`;
const ENV_OK = { NEWSPAPER_APi: KEY_SENTINEL, NEWSPAPER_API_URL: FEED_URL };

let role = 'admin'; // admin | user
let feedDown = false;
let upstreamCalls = 0;
const unexpected = [];
const jsonReply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const nodeFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  if (href.startsWith('http://127.0.0.1:') || href.startsWith('http://localhost:')) return nodeFetch(url, options); // the harness talking to Chrome
  const auth = String(options.headers?.Authorization || options.headers?.authorization || '');
  if (href === 'https://db.example.supabase.co/auth/v1/user') {
    if (!/^Bearer \S+/.test(auth)) return jsonReply(401, { error: 'no token' });
    return jsonReply(200, role === 'admin' ? { id: 'u-admin', email: 'qa@essentiallysports.com' } : { id: 'u-user', email: 'qa@essentiallysports.com' });
  }
  if (href === 'https://db.example.supabase.co/rest/v1/rpc/is_es_designer_admin') return jsonReply(200, role === 'admin');
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_calls_last_hour')) return jsonReply(200, 0);
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_spend')) return jsonReply(200, [{ total_usd: 0 }]);
  if (href.endsWith('/rest/v1/rpc/frameup_team_ai_spend')) return jsonReply(200, [{ total_usd: 0 }]);
  if (href.startsWith('https://newspaper.example.com/')) {
    upstreamCalls += 1;
    return feedDown ? jsonReply(500, { error: 'down' }) : jsonReply(200, RAW);
  }
  unexpected.push(href);
  throw new Error(`unexpected fetch ${href}`);
};

const require = createRequire(import.meta.url);
const NR = require(path.join(ROOT, 'netlify/functions/newsroom.js'));
const T = NR._test;
let aiCalls = 0;
const AI_PICK = { id: 'es-9000003', bucket: 'THROWBACK', hook: 'NOSTALGIA', angle: 'A legend gives back.', why: 'Retro page.', card: { kicker: 'Where Are They Now', headline: 'Leo Brandt Opens a Youth Camp', highlight: 'Youth Camp', dek: 'Leo Brandt opened a youth basketball camp in his home town.' } };
function serverFresh(env) {
  T.reset();
  feedDown = false;
  aiCalls = 0;
  T.setDeps({ env, now: () => Date.now(), toolCall: async () => { aiCalls += 1; return { text: JSON.stringify({ picks: [AI_PICK] }), cost: 0.02 }; } });
}

const bodies = [];
const posts = [];
let lastReply = null;
const api = async (req, url, body) => {
  if (url.pathname !== '/api/newsroom') return null; // other /api/* calls of the shell: {"ok":true}
  if (req.method === 'POST') posts.push(body);
  const res = await NR.handler({
    httpMethod: req.method,
    headers: { authorization: String(req.headers.authorization || '') },
    queryStringParameters: Object.fromEntries(url.searchParams),
    body: body == null ? null : JSON.stringify(body),
  });
  bodies.push(res.body || '');
  if (req.method === 'GET' && res.statusCode === 200) { try { lastReply = JSON.parse(res.body); } catch { /* not json */ } }
  return { status: res.statusCode, body: res.body || '' };
};
const extra = url => (['/index.html', '/generate.html'].includes(url.pathname) ? { type: 'text/html', body: '<!doctype html><title>left</title>' } : null);

const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 200));
  if (m.method === 'Fetch.requestPaused') {
    const body = Buffer.from(figureSvg({ pose: 'bust', cutout: false })).toString('base64');
    send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }], body });
  }
});
const BLOCKED = ['*://*.supabase.co/*', '*://www.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*', '*evil.example.com*'];
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(120); } return false; };
const click = sel => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
const bodyText = () => evaluate(`document.body.innerText`);
const stateIs = s => `document.getElementById('nr-view')?.dataset.state === ${JSON.stringify(s)}`;
const ready = `${stateIs('ready')} && document.querySelectorAll('#nr-body .trend-row').length > 0`;
const rowIds = () => evaluate(`[...document.querySelectorAll('#nr-body .trend-row')].map(r => r.dataset.id)`);

async function open({ clearData = true } = {}) {
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); ${clearData ? "sessionStorage.clear(); localStorage.removeItem('frameup.newsroomPrefs.v1');" : ''} return true; })()`);
  await send('Page.navigate', { url: `${base}/newsroom.html` });
  const ok = await waitFor(`document.readyState === 'complete' && Boolean(window.NewsroomKit) && document.getElementById('nr-view')`, 30000);
  if (!ok) throw new Error('newsroom did not load: ' + await evaluate('location.href'));
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); return true; })()`);
}
const SHOTS = process.env.NEWSROOM_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
async function shot(name) {
  if (!SHOTS) return;
  for (const w of [1440, 375]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 500 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 500 });
    await sleep(300);
    const m = await send('Page.getLayoutMetrics');
    const h = Math.min(5000, Math.ceil(m.result?.cssContentSize?.height || 900));
    const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 }, captureBeyondViewport: true });
    if (r.result?.data) fs.writeFileSync(path.join(SHOTS, `e2e-${name}-${w}.png`), Buffer.from(r.result.data, 'base64'));
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await sleep(200);
}
async function pickPage(id) {
  await evaluate(`(() => { const s = document.getElementById('nr-page'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(250);
}

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://image-cdn.essentiallysports.com/*' }] });
  const started = Date.now();

  // ── Admin, configured: the real reply renders.
  serverFresh(ENV_OK);
  role = 'admin';
  await open();
  expect(await waitFor(ready), 'admin: the server reply renders rows');
  const R = lastReply;
  expect(R && R.ok === true && R.configured === true && Array.isArray(R.stories) && R.stories.length > 0, 'admin: GET /api/newsroom answered ok from the real handler');
  expect(upstreamCalls >= 1, 'admin: the server fetched the feed');
  expect(posts.length === 0 && aiCalls === 0, 'cost: no AI and no POST on load');
  expect(await evaluate(`(() => { const a = document.querySelector('.es-sidebar [data-shell-id="newsroom"]'); return Boolean(a) && !a.hidden; })()`), 'admin: the Newsroom sidebar link shows');

  // Row order equals the server's ranking, for every page that has stories.
  const rankedPages = Object.keys(R.ranked || {});
  expect(rankedPages.length >= 2, `admin: the server ranked at least two pages (got ${rankedPages.join(', ')})`);
  for (const pageId of rankedPages) {
    await pickPage(pageId);
    const want = R.ranked[pageId].map(r => r.id).filter(id => R.stories.some(s => s.id === id));
    const got = await rowIds();
    expect(JSON.stringify(got) === JSON.stringify(want), `order: ${pageId} rows ${got.join(',')} = ranked ${want.join(',')}`);
  }
  // Hostile feed text stays text (w-hostile01 has an <img onerror> title).
  if (R.ranked['p-hoops-king']) {
    await pickPage('p-hoops-king');
    await click('.trend-row[data-id="w-hostile01"] [data-kit]');
    await sleep(300);
  }
  await shot('ready-details');
  expect(await evaluate(`window.__xss === undefined && !document.querySelector('#nr-view img[src="x"]') && ![...document.querySelectorAll('#nr-view a[href]')].some(a => !/^https:/.test(a.href) && !a.href.startsWith(location.origin))`), 'xss: no feed script ran, no injected image, only https links');

  // The caption kit: the page and the server print the same caption.
  const serverCaps = {};
  R.pages.forEach(p => R.stories.forEach(s => { serverCaps[`${s.id}|${p.id}`] = T.captionFor(s, p); }));
  const capDiff = await evaluate(`(() => { const d = ${JSON.stringify({ stories: R.stories, pages: R.pages })}; const want = ${JSON.stringify(serverCaps)}; const bad = []; d.pages.forEach(p => d.stories.forEach(s => { if (window.NewsroomKit.captionFor(s, p) !== want[s.id + '|' + p.id]) bad.push(s.id + '|' + p.id); })); return { shared: typeof window.NewsroomCaption?.captionFor === 'function', bad }; })()`);
  expect(capDiff.shared, 'caption: the page loads the shared newsroom-caption.js');
  expect(!capDiff.bad.length, `caption: page and server captions match (${capDiff.bad.slice(0, 4).join(', ')})`);
  // A page with more than 8 hashtags: both print the same 8.
  const quiet = R.pages.find(p => p.id === 'p-quiet');
  const quietCap = T.captionFor(R.stories.find(s => s.id === 'es-9000001'), quiet);
  expect((quietCap.match(/#\w+/g) || []).length === 8 && serverCaps['es-9000001|p-quiet'] === quietCap, 'caption: 8 hashtags on a page with 9, same on page and server');
  // Freshness is real: the status says minutes, not days, and the dot is not stale.
  expect(await evaluate(`/^Updated [1-9]m ago$/.test(document.getElementById('nr-updated').textContent.trim()) && !document.getElementById('nr-live').classList.contains('is-stale')`), `freshness: "Updated 3m ago" and not stale (${await evaluate(`document.getElementById('nr-updated').textContent`)})`);

  // Grounding: the page never uses card copy the server marked ungrounded.
  const ground = await evaluate(`(() => { const d = ${JSON.stringify({ stories: R.stories, picks: R.picks })}; const bad = []; let used = 0; Object.entries(d.picks).forEach(([page, list]) => list.forEach(p => { const s = d.stories.find(x => x.id === p.id); const c = window.NewsroomKit.cardCheck(s, p); if (c.usable) used++; if (c.usable && p.grounded !== true) bad.push(page + ':' + p.id); })); return { bad, used }; })()`);
  expect(!ground.bad.length, `grounding: the page used ungrounded card copy (${ground.bad.join(', ')})`);
  expect(ground.used >= 1, 'grounding: at least one grounded API card is usable on the page');

  // Design this post from the real reply.
  await pickPage('p-gridiron');
  await click('.trend-row[data-id="es-9000001"] [data-design]');
  expect(await waitFor(`location.pathname === '/index.html'`), 'design: opens the Social editor');
  const payload = await evaluate(`JSON.parse(sessionStorage.getItem('frameup.newsroomDesign.v1') || 'null')`);
  const page = R.pages.find(p => p.id === 'p-gridiron');
  const story = R.stories.find(s => s.id === 'es-9000001');
  expect(payload && payload.id === 'es-9000001' && payload.page.id === 'p-gridiron', 'design: payload names the story and page');
  expect(payload && payload.palette.accent === page.accent && payload.palette.base === page.base, 'design: palette is the server page colours');
  const verified = (story.images || []).filter(i => i.verified && i.face?.ok && i.face.faces === 1);
  expect(payload && (verified.length ? payload.photo?.url?.startsWith('/api/es-image-search?image=') && /image-cdn\.essentiallysports\.com/.test(payload.photo.sourceUrl) : payload.photo === null), 'design: the verified ES photo goes through the same-origin proxy');
  expect(payload && payload.caption === T.captionFor(story, page), 'design: the hand-off carries the server caption');

  // ── AI editor: one click, one POST, through the real editor path.
  await open({ clearData: true });
  await waitFor(ready);
  await pickPage('p-retro');
  expect(await evaluate(`!document.getElementById('nr-ai').hidden && /AI editor/.test(document.getElementById('nr-ai-label').textContent)`), 'ai: the AI editor button shows on a page with stories');
  expect(posts.length === 0, 'ai: still no POST before the click');
  await click('#nr-ai');
  expect(await waitFor(`/Done for this edition/.test(document.getElementById('nr-ai-label').textContent)`), 'ai: the button says "Done for this edition"');
  expect(posts.length === 1 && posts[0].mode === 'editor' && posts[0].page === 'p-retro' && posts[0].edition === R.edition, `ai: exactly one POST with page and edition (${JSON.stringify(posts)})`);
  expect(aiCalls === 1, `ai: one model call (${aiCalls})`);
  expect(await evaluate(`/AI pick/.test(document.querySelector('.trend-row[data-id="es-9000003"]')?.textContent || '')`), 'ai: the story is tagged AI pick');
  await click('.trend-row[data-id="es-9000003"] [data-kit]');
  await sleep(300);
  await shot('ai-card');
  expect(await evaluate(`/Leo Brandt Opens a Youth Camp/.test(document.getElementById('nk-es-9000003')?.textContent || '') && /Used in the design/.test(document.getElementById('nk-es-9000003').textContent)`), 'ai: the grounded AI card is used');
  // A reload answered by a COLD server instance (no AI picks in its memory,
  // as on a serverless deploy): the tab's own copy keeps the AI pick for the
  // same edition, and the GET is sent no-store.
  T.reset();
  T.setDeps({ env: ENV_OK, now: () => Date.now(), toolCall: async () => { aiCalls += 1; return { text: JSON.stringify({ picks: [AI_PICK] }), cost: 0.02 }; } });
  await open({ clearData: false });
  await waitFor(ready);
  await pickPage('p-retro');
  expect(await waitFor(`/Done for this edition/.test(document.getElementById('nr-ai-label').textContent) && /AI pick/.test(document.querySelector('.trend-row[data-id="es-9000003"]')?.textContent || '')`, 5000), 'ai: after a reload on a cold instance the AI pick and "Done for this edition" stay');
  expect(posts.length === 1 && aiCalls === 1, 'ai: the reload made no AI call');
  // The off-rule story (current injury news on the retro page) sits in the collapsed group.
  expect(await evaluate(`(() => { const off = document.querySelector('#nr-body details.nr-off'); return Boolean(off) && Boolean(off.querySelector('.trend-row[data-id="es-9000004"]')); })()`), 'topic rule: the current injury story is in "Doesn\'t fit the topic rule" on the retro page');

  // ── Non-admin: calm admin-only state, no sidebar link. The admin's stored
  // copy in this tab is dropped on the 403.
  serverFresh(ENV_OK);
  role = 'user';
  await open({ clearData: false });
  expect(await waitFor(`document.querySelector('[data-nr-state="admin"]') !== null`), 'non-admin: the admin-only state shows');
  await sleep(3000); // the shell's late admin reveal runs at 2.5 s
  await shot('non-admin');
  expect(await evaluate(`[...document.querySelectorAll('[data-shell-id="newsroom"]')].every(a => a.hidden || a.closest('[hidden]'))`), 'non-admin: the Newsroom link stays hidden');
  expect(await evaluate(`!document.querySelector('#nr-body .trend-row') && !document.querySelector('#nr-body .es-error-state')`), 'non-admin: no stories, no error');
  expect(!(await bodyText()).includes('Ravens Quarterback'), 'non-admin: no feed text reaches the page');
  expect(await evaluate(`sessionStorage.getItem('frameup.newsroom.v1') === null`), 'non-admin: the stored admin copy is removed on the 403');
  role = 'admin';

  // ── Not configured (no var; then a key with no URL): calm.
  for (const [label, env] of [['no var', {}], ['key only', { NEWSPAPER_APi: KEY_SENTINEL }]]) {
    serverFresh(env);
    const before = upstreamCalls;
    await open();
    expect(await waitFor(`document.querySelector('[data-nr-state="not-configured"]') !== null`), `not configured (${label}): the calm state shows`);
    expect(await evaluate(`/Newsroom isn.t connected yet/.test(document.getElementById('nr-body').textContent) && !document.querySelector('#nr-view [role="alert"], #nr-view .es-error-state') && document.getElementById('nr-notice').hidden && document.getElementById('nr-ai').hidden`), `not configured (${label}): no error, no alert, no AI button`);
    expect(upstreamCalls === before, `not configured (${label}): no fetch to any feed`);
    if (label === 'key only') await shot('not-configured');
  }

  // ── Kill switch.
  serverFresh({ ...ENV_OK, FRAMEUP_NEWSROOM: 'off' });
  await open();
  expect(await waitFor(`document.querySelector('[data-nr-state="off"]') !== null`), 'off: the switched-off state shows');

  // ── Feed down: friendly error.
  serverFresh(ENV_OK);
  feedDown = true;
  await open();
  expect(await waitFor(`document.querySelector('#nr-body .es-error-state') !== null`), 'feed down: the error state shows');
  expect(/didn.t answer/.test(await bodyText()), 'feed down: plain-English message');
  await shot('feed-down');

  // ── Secrets never reach the browser.
  const leaked = bodies.filter(b => b.includes(KEY_SENTINEL) || b.includes(URL_SENTINEL) || b.includes('newspaper.example.com'));
  expect(!leaked.length, `secrets: ${leaked.length} reply body(ies) carry the key, the feed URL or its host`);
  expect(!unexpected.length, `network: unexpected fetches ${unexpected.join(', ')}`);

  console.log(`newsroom e2e: ${failures.length} failure(s), ${errors.length} console error(s), ${bodies.length} real handler replies in ${Math.round((Date.now() - started) / 1000)}s`);
  failures.forEach(f => console.log('FAIL ' + f));
  errors.forEach(f => console.log('ERR  ' + f));
  if (failures.length || errors.length) exitCode = 1;
} catch (error) {
  console.error('newsroom e2e: crashed:', error);
  exitCode = 1;
} finally {
  browser.close();
  server.close();
}
process.exit(exitCode);
