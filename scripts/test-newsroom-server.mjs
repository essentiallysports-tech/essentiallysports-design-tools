// Newsroom server (netlify/functions/newsroom.js), offline: global fetch is
// stubbed for Supabase auth, the admin RPC, the AI caps and the upstream feed;
// the AI editor is mocked with setDeps. No network.
//   1. env resolver          7. ranking (picks, AI, page/tag fit, dna, recency, sensitive)
//   2. auth + kill switch    8. grounding of API picks
//   3. normaliser            9. AI editor (cache, 409, limits, validation, repair, merge)
//  4. secrets              10. caption kit
//   5. cache                11. adapter + vercel.json + routing
//   6. headers              12. outbox migration (draft, not applied)
// Run: perl -e 'alarm 600; exec @ARGV' node scripts/test-newsroom-server.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fnDir = path.join(root, 'netlify/functions');

// ── Env for the tests (process.env: the AI gates read it) ───────────────────
process.env.SUPABASE_URL = 'https://db.example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'pk-test';
process.env.AI_GATEWAY_API_KEY = 'gw-test';
for (const name of ['GENERATE_AI', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'SUPABASE_SERVICE_ROLE_KEY', 'FRAMEUP_AI_SHARED_CACHE', 'AI_FAIL_CLOSED', 'AI_ECONOMY', 'AI_ROUTING', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'VERCEL', 'NETLIFY', 'AWS_LAMBDA_FUNCTION_NAME']) delete process.env[name];

const RAW = JSON.parse(readFileSync(path.join(root, 'scripts/fixtures/newsroom-api-synthetic.json'), 'utf8'));
const NOW = Date.parse(RAW.news.generated_at);
const URL_SENTINEL = 'URLSENTINEL123';
const KEY_SENTINEL = 'KEYSENTINEL456';
const FEED_URL = `https://newspaper.example.com/feed?sig=${URL_SENTINEL}`;
const ENV = { NEWSPAPER_APi: KEY_SENTINEL, NEWSPAPER_API_URL: FEED_URL, NEWS_API_KEY: 'newsapi-org-key', UNRELATED_VAR: 'x' };

// ── fetch stub ──────────────────────────────────────────────────────────────
let upstream = () => new Response(JSON.stringify(RAW), { status: 200, headers: { 'content-type': 'application/json' } });
let upstreamCalls = [];
let unexpected = [];
let hourlyCount = 0;
let weeklyUsd = 0;
const jsonReply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  const auth = String(options.headers?.Authorization || options.headers?.authorization || '');
  if (href === 'https://db.example.supabase.co/auth/v1/user') {
    if (auth === 'Bearer admin-tok') return jsonReply(200, { id: 'u-admin', email: 'admin@essentiallysports.com' });
    if (auth === 'Bearer user-tok') return jsonReply(200, { id: 'u-user', email: 'designer@essentiallysports.com' });
    return jsonReply(401, { error: 'bad token' });
  }
  if (href === 'https://db.example.supabase.co/rest/v1/rpc/is_es_designer_admin') return jsonReply(200, auth === 'Bearer admin-tok');
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_calls_last_hour')) return jsonReply(200, hourlyCount);
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_spend')) return jsonReply(200, [{ total_usd: weeklyUsd }]);
  if (href.endsWith('/rest/v1/rpc/frameup_team_ai_spend')) return jsonReply(200, [{ total_usd: 0 }]);
  if (href.startsWith('https://newspaper.example.com/')) {
    upstreamCalls.push({ href, options });
    return upstream(href, options);
  }
  unexpected.push(href);
  throw new Error(`unexpected fetch ${href}`);
};

const NR = require(path.join(fnDir, 'newsroom.js'));
const T = NR._test;
const { handler } = NR;
const bodies = [];
async function call({ method = 'GET', token = 'admin-tok', query = {}, body = null } = {}) {
  const res = await handler({ httpMethod: method, headers: token ? { authorization: `Bearer ${token}` } : {}, queryStringParameters: query, body: body == null ? null : JSON.stringify(body) });
  bodies.push(res.body || '');
  return { ...res, json: res.body ? JSON.parse(res.body) : null };
}
let aiCalls = [];
let aiReplies = [];
function fresh({ env = ENV, now = NOW } = {}) {
  T.reset();
  upstreamCalls = [];
  aiCalls = [];
  aiReplies = [];
  hourlyCount = 0;
  weeklyUsd = 0;
  upstream = () => new Response(JSON.stringify(RAW), { status: 200, headers: { 'content-type': 'application/json' } });
  let clock = now;
  T.setDeps({ env, now: () => clock, toolCall: async opts => { aiCalls.push(opts); const next = aiReplies.shift(); return { text: typeof next === 'string' ? next : JSON.stringify(next || {}), cost: 0.02 }; } });
  return { tick(ms) { clock += ms; } };
}
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (error) { console.error(`FAIL ${name}`); throw error; }
}

// ── 1. Env resolver ─────────────────────────────────────────────────────────
await test('resolver', () => {
  let c = T.resolveEnv({});
  assert.equal(c.configured, false);
  assert.equal(c.reason, 'not-configured');
  c = T.resolveEnv({ NEWSPAPER_APi: 'https://paper.example.com' });
  assert.equal(c.configured, true);
  assert.equal(c.url, 'https://paper.example.com/api/news', '/api/news appended to a bare host');
  assert.equal(c.pathAppended, true);
  assert.deepEqual(c.matched, { name: 'NEWSPAPER_APi', form: 'url' });
  assert.equal(c.host, 'paper.example.com');
  assert.equal(c.auth, 'none', 'no key, no auth');
  c = T.resolveEnv({ NEWSPAPER_APi: 'https://paper.example.com/', NEWSROOM_API_PATH: '/v2/stories' });
  assert.equal(c.url, 'https://paper.example.com/v2/stories', 'NEWSROOM_API_PATH overrides the path');
  // The owner's exact name first (case matters), then NEWSPAPER_API.
  c = T.resolveEnv({ NEWSPAPER_API: 'https://second.example.com/feed', NEWSPAPER_APi: 'https://first.example.com/feed' });
  assert.equal(c.urlVar, 'NEWSPAPER_APi');
  c = T.resolveEnv({ NEWSPAPER_API: 'https://second.example.com/feed', FRAMEUP_NEWSROOM_API_URL: 'https://third.example.com/feed' });
  assert.equal(c.urlVar, 'NEWSPAPER_API');
  c = T.resolveEnv({ ES_NEWSPAPER_API_URL: 'https://b.example.com/f', FRAMEUP_NEWSROOM_API_URL: 'https://a.example.com/f' });
  assert.equal(c.urlVar, 'FRAMEUP_NEWSROOM_API_URL', 'explicit FrameUp name before ES_NEWSPAPER_API_URL');
  // Key form: the URL comes from the source's own partner name.
  c = T.resolveEnv({ NEWSPAPER_APi: 'k-123', NEWSPAPER_API_URL: 'https://paper.example.com/v1/feed' });
  assert.deepEqual([c.form, c.urlVar, c.keyVar, c.key, c.auth], ['key', 'NEWSPAPER_API_URL', 'NEWSPAPER_APi', 'k-123', 'bearer'], 'one auth header by default');
  // URL form + the fixed partner key.
  c = T.resolveEnv({ NEWSPAPER_APi: 'https://paper.example.com/v1/feed', NEWSPAPER_API_KEY: 'pk' });
  assert.deepEqual([c.urlVar, c.keyVar, c.key], ['NEWSPAPER_APi', 'NEWSPAPER_API_KEY', 'pk']);
  // JSON form.
  c = T.resolveEnv({ NEWSPAPER_APi: '{"url":"https://json.example.com/feed","key":"jk"}' });
  assert.deepEqual([c.form, c.url, c.key, c.urlVar, c.keyVar], ['json', 'https://json.example.com/feed', 'jk', 'NEWSPAPER_APi', 'NEWSPAPER_APi']);
  c = T.resolveEnv({ NEWSPAPER_APi: '{not json' });
  assert.equal(c.configured, false);
  assert.deepEqual(c.skipped, [{ name: 'NEWSPAPER_APi', why: 'bad-json' }]);
  // Key only: calm not-configured state.
  c = T.resolveEnv({ NEWSPAPER_APi: 'just-a-key' });
  assert.deepEqual([c.configured, c.reason, c.form], [false, 'url-missing', 'key']);
  // http, userinfo and empty values are skipped and listed.
  c = T.resolveEnv({ NEWSPAPER_API_URL: 'http://paper.example.com/feed', FRAMEUP_NEWSROOM_API_URL: 'https://u:p@paper.example.com/feed', ES_NEWSPAPER_API_URL: '  ' });
  assert.equal(c.configured, false);
  assert.deepEqual(c.skipped, [{ name: 'NEWSPAPER_API_URL', why: 'not-https' }, { name: 'FRAMEUP_NEWSROOM_API_URL', why: 'userinfo' }, { name: 'ES_NEWSPAPER_API_URL', why: 'empty' }]);
  // PAIRING: a key never goes to a URL from another source.
  // An unrelated key under another name is never read.
  for (const other of ['NEWSROOM_API_KEY', 'NEWSROOM_KEY', 'PAPER_API_KEY', 'ES_NEWS_API_KEY', 'NEWS_API_KEY', 'ES_NEWS_URL', 'NEWSROOM_URL']) {
    assert.ok(!T.ENV_ORDER.includes(other), `${other} is not a candidate`);
  }
  c = T.resolveEnv({ NEWSPAPER_APi: 'https://paper.example.com/feed', NEWSROOM_API_KEY: 'other-service-secret' });
  assert.deepEqual([c.key, c.keyVar, c.auth], ['', null, 'none'], 'an unrelated NEWSROOM_API_KEY is not sent to the newspaper host');
  // A key from one source never joins another source's URL.
  c = T.resolveEnv({ ES_NEWSPAPER_API_KEY: 'es-key', FRAMEUP_NEWSROOM_API_URL: 'https://a.example.com/f' });
  assert.deepEqual([c.urlVar, c.key, c.keyVar], ['FRAMEUP_NEWSROOM_API_URL', '', null]);
  c = T.resolveEnv({ FRAMEUP_NEWSROOM_API_KEY: 'fk', ES_NEWSPAPER_API_URL: 'https://b.example.com/f' });
  assert.deepEqual([c.urlVar, c.key], ['ES_NEWSPAPER_API_URL', '']);
  // The owner's key-only var with no partner URL never borrows another source's URL.
  c = T.resolveEnv({ NEWSPAPER_APi: 'owner-key', ES_NEWSPAPER_API_URL: 'https://b.example.com/f' });
  assert.deepEqual([c.urlVar, c.key, c.keyVar], ['ES_NEWSPAPER_API_URL', '', null], 'the owner key is not sent to another source URL');
  // Each source works on its own.
  for (const src of T.SOURCES) {
    const env = src.primary ? { [src.primary]: 'kk', [src.url]: 'https://x.example.com/f' } : { [src.url]: 'https://x.example.com/f', [src.key]: 'kk' };
    const got = T.resolveEnv(env);
    assert.deepEqual([got.configured, got.key], [true, 'kk'], JSON.stringify(src));
  }
  // Optional host lock.
  c = T.resolveEnv({ NEWSPAPER_APi: '{"url":"https://evil.example.org/f","key":"jk"}', NEWSROOM_API_HOST: 'essentiallysports.com' });
  assert.deepEqual([c.configured, c.key, c.keyBlocked], [true, '', true], 'host lock keeps the key off another host');
  c = T.resolveEnv({ NEWSPAPER_APi: '{"url":"https://api.essentiallysports.com/f","key":"jk"}', NEWSROOM_API_HOST: 'essentiallysports.com' });
  assert.deepEqual([c.key, c.keyBlocked], ['jk', false]);
  // Auth modes.
  const K = { NEWSPAPER_API_URL: 'https://e.example.com/f', NEWSPAPER_API_KEY: 'k' };
  assert.equal(T.resolveEnv(K).auth, 'bearer');
  assert.equal(T.resolveEnv({ ...K, NEWSROOM_API_AUTH: 'x-api-key' }).auth, 'x-api-key');
  assert.equal(T.resolveEnv({ ...K, NEWSROOM_API_AUTH: 'both' }).auth, 'bearer+x-api-key');
  const q = T.resolveEnv({ ...K, NEWSROOM_API_AUTH: 'query:token' });
  assert.deepEqual([q.auth, q.authParam], ['query', 'token']);
  assert.equal(T.resolveEnv({ ...K, NEWSROOM_API_AUTH: 'none' }).auth, 'none');
});

// ── 2. Auth and the kill switch ─────────────────────────────────────────────
await test('auth', async () => {
  fresh();
  let r = await call({ token: '' });
  assert.equal(r.statusCode, 401);
  r = await call({ token: 'bogus' });
  assert.equal(r.statusCode, 401);
  r = await call({ token: 'user-tok' });
  assert.equal(r.statusCode, 403);
  assert.deepEqual([r.json.reason, r.json.error], ['admin-only', 'Newsroom is for admins for now.']);
  r = await call({ token: 'user-tok', query: { diag: '1' } });
  assert.equal(r.statusCode, 403, 'diag is admin only');
  r = await call({ token: 'user-tok', method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: 'x' } });
  assert.equal(r.statusCode, 403, 'the AI editor is admin only');
  assert.equal(upstreamCalls.length, 0, 'no feed fetch before the admin check');
  T.setDeps({ env: { ...ENV, FRAMEUP_NEWSROOM: 'off' } });
  r = await call();
  assert.deepEqual([r.statusCode, r.json.reason], [404, 'off']);
  r = await call({ method: 'OPTIONS', token: '' });
  assert.equal(r.statusCode, 204);
});

// ── 3. Normaliser ───────────────────────────────────────────────────────────
const D = T.normalise(RAW, { now: NOW });
const story = id => D.stories.find(s => s.id === id);
const page = id => D.pages.find(p => p.id === id);
await test('normalise', () => {
  assert.deepEqual(D.counts, { stories: 7, sources: 3, pages: 6, orphanPicks: 2 });
  assert.equal(D.edition, '2026-12-01T12:00:00.000Z');
  assert.equal(D.windowHours, 36);
  const h = story('w-hostile01');
  assert.equal(h.title, 'Ray Dawson Scores 40 in Overtime Thriller');
  assert.equal(h.source, 'Wire Desk');
  assert.equal(h.link, '', 'javascript: link dropped');
  assert.ok(!/[<>]|xss/.test(h.summary), 'script block and tags stripped');
  assert.deepEqual(h.cast, [{ name: 'Ray Dawson', lead: true, inTitle: true }]);
  assert.deepEqual(h.pages, ['p-hoops-king'], 'unknown page ids dropped');
  assert.deepEqual(h.cats, ['nba']);
  assert.equal(h.coverage[0].link, '', 'javascript: coverage link dropped');
  assert.equal(h.coverage[1].link, 'https://sample-sports.example.com/hawks-ot');
  assert.equal(h.sig, null);
  assert.equal(h.ed, null);
  assert.equal(h.isEs, false);
  assert.deepEqual(h.images[0].face.box, [1, 0, 0.5, 1], 'face box clamped to 0..1');
  assert.ok(!/</.test(h.images[0].alt));
  const s1 = story('es-9000001');
  assert.equal(s1.coverage[1].link, '', 'http: link dropped');
  assert.equal(s1.coverage[1].social.url, 'https://www.reddit.com/r/nfl/comments/sample/');
  assert.equal(s1.images.length, 1, 'non-ES host and http photos dropped');
  const img = s1.images[0];
  assert.equal(img.src, 'https://image-cdn.essentiallysports.com/wp-content/uploads/sample-hale-1.jpg');
  assert.equal(img.thumb, `${img.src}?width=480`);
  assert.equal(img.design, `/api/es-image-search?image=${encodeURIComponent(`${img.src}?width=1080`)}`);
  assert.ok(img.design.startsWith('/api/es-image-search?image=https%3A%2F%2Fimage-cdn.essentiallysports.com'));
  assert.deepEqual([img.verified, img.licensed, img.subjectOk, img.face.ok, img.face.faces], [true, true, true, true, 1]);
  assert.equal(s1.isEs, true);
  assert.deepEqual(s1.hero, { name: 'Marcus Hale' });
  assert.equal(s1.bucket, 'QUOTE');
  assert.equal(story('es-9000003').bucket, 'REPORT');
  assert.equal(s1.ed.checked, true);
  assert.equal(story('es-9000004').ed.sensitive, 'injury');
  assert.deepEqual(s1.sig, { heat: 80, trend: 'up', i24: 1200000, outlets: 6 });
  assert.equal(page('p-gridiron').accent, '#0A7DFA');
  assert.deepEqual(page('p-gridiron').tags, ['NFL', 'NFLNews']);
  assert.equal(page('p-retro').accent, '#0A7DFA', 'bad colour -> default');
  assert.equal(page('p-racing').base, '#0B1F3A', 'bad colour -> default');
  assert.equal(page('p-quiet').name, 'Quiet Page');
  assert.equal(page('p-quiet').tags.length, 8, 'at most 8 hashtags');
  assert.deepEqual(story('es-9000001').ed.issues, ['The story does not say when Hale signed his extension.'], 'fact-check notes kept');
  assert.equal(page('p-gridiron').hasPicks, true);
  assert.equal(page('p-retro').hasPicks, false);
  const all = JSON.stringify(D);
  for (const gone of ['gridiron-login-secret', '"login"', '"logo"', 'registry', 'tag_lookups', '"feeds"', '/m/ai/', '/esimg/', 'evil.example.com', 'insecure.example.com', 'javascript:', '"count"', 'es-missing', 'Wrong page', 'onerror']) {
    assert.ok(!all.includes(gone), `${gone} is not in the normalised data`);
  }
  // Other shapes.
  const bare = T.normalise(RAW.news.stories, { now: NOW });
  assert.equal(bare.stories.length, 7);
  assert.deepEqual(bare.pages.find(p => p.id === 'p-gridiron'), { id: 'p-gridiron', name: 'Page p-gridiron', accent: '#0A7DFA', base: '#0B1F3A', tags: [], dna: '', hasPicks: false });
  assert.ok(bare.pages.some(p => p.id === 'p-does-not-exist'), 'derived pages come from story page ids');
  assert.ok(/^nr-[0-9a-f]{16}$/.test(bare.edition), 'no generated_at: a content hash edition');
  const flat = T.normalise({ stories: RAW.news.stories, pages: RAW.news.pages, picks: RAW.picks }, { now: NOW });
  assert.equal(flat.counts.orphanPicks, 2);
  assert.equal(T.normalise({ foo: 1 }), null, 'bad shape');
  assert.equal(T.normalise(null), null);
});

// ── 7. Ranking ──────────────────────────────────────────────────────────────
const REASONS = new Set(['page', 'tag', 'sport', 'fresh', 'outlets', 'heat', 'photo', 'es', 'dna-miss', 'dna-hit', 'sensitive', 'unchecked', 'wire']);
await test('ranking', () => {
  const ranked = T.rankAll(D, () => [], NOW);
  assert.deepEqual(ranked['p-gridiron'].map(r => [r.id, r.from]), [['es-9000007', 'pick'], ['es-9000001', 'pick']], 'selected pick first, then the other pick; the 50 h old story is out of the window');
  assert.ok(!ranked['p-quiet'], 'a page with no stories has no ranking');
  // "X only" page: tag-only stories that miss the topic are left out; a hit is kept.
  assert.deepEqual(ranked['p-qb'].map(r => r.id), ['es-9000001']);
  assert.ok(ranked['p-qb'][0].reasons.includes('tag') && ranked['p-qb'][0].reasons.includes('dna-hit'));
  // Retro page: the "Where Are They Now" story fits (a retro phrase); the
  // current injury news misses "ONLY ... No current NBA news." and goes to
  // the off-rule group at the end (dna-miss + sensitive), never the ranking.
  assert.deepEqual(ranked['p-retro'].map(r => [r.id, Boolean(r.offRule)]), [['es-9000003', false], ['es-9000004', true]]);
  assert.ok(ranked['p-retro'][0].reasons.includes('dna-hit'), 'where-are-they-now is a hit');
  assert.ok(ranked['p-retro'][1].reasons.includes('dna-miss'));
  assert.ok(ranked['p-retro'][1].reasons.includes('sensitive'));
  // Hoops page ("Ray Dawson only."): both Dawson stories are hits; the wire
  // story (no ES link, unchecked) ranks under the ES one.
  assert.deepEqual(ranked['p-hoops-king'].map(r => r.id), ['es-9000004', 'w-hostile01']);
  assert.ok(ranked['p-hoops-king'].every(r => r.reasons.includes('dna-hit')));
  assert.ok(ranked['p-hoops-king'][1].reasons.includes('wire'));
  // Tag fit: the F1 story reaches the racing page by its #F1 tag.
  assert.deepEqual(ranked['p-racing'].map(r => [r.id, r.reasons[0]]), [['w-9000005', 'tag']]);
  for (const list of Object.values(ranked)) list.forEach(r => { r.reasons.forEach(code => assert.ok(REASONS.has(code), code)); assert.ok(r.score >= 0 && r.score <= 100); });
  // Unchecked: no ed -> reason and x0.85; a wire story with no ES link x0.5.
  assert.ok(ranked['p-racing'][0].reasons.includes('unchecked'));
  const es7 = story('es-9000007');
  const es7checked = { ...es7, ed: { facts: [], quote: null, data: { stats: [], timeline: [], roles: [] }, checked: true, issues: [], sensitive: 'none', upcoming: false }, sensitive: 'none' };
  const u = T.scoreStory(page('p-gridiron'), es7, { now: NOW }).score;
  const c = T.scoreStory(page('p-gridiron'), es7checked, { now: NOW }).score;
  assert.ok(Math.abs(u - c * 0.85) <= 1, `unchecked ${u} ~ ${c} x 0.85`);
  const asWire = { ...es7checked, isEs: false, esLink: '' };
  const w = T.scoreStory(page('p-gridiron'), asWire, { now: NOW });
  assert.ok(w.reasons.includes('wire'));
  const wireBase = Math.round(c / (1) * 1); // same story, minus the es weight, x0.5
  assert.ok(w.score < wireBase * 0.6, `wire ${w.score} well under ${wireBase}`);
  const wireWithEs = T.scoreStory(page('p-gridiron'), { ...asWire, esLink: 'https://www.essentiallysports.com/x/' }, { now: NOW });
  assert.ok(!wireWithEs.reasons.includes('wire') && wireWithEs.score > w.score, 'an ES article in coverage lifts the wire penalty');
  // Page fit beats tag fit (same story).
  const onPage = T.scoreStory(page('p-gridiron'), story('es-9000001'), { now: NOW });
  const onTag = T.scoreStory(page('p-qb'), story('es-9000001'), { now: NOW });
  assert.ok(onPage.score > onTag.score, `${onPage.score} > ${onTag.score}`);
  // The formula: recency, reach, heat (sig), photo, es.
  const age = 1;
  const want = Math.round(100 * (0.4 * Math.exp(-Math.LN2 * age / 8) + 0.2 * Math.min(1, Math.log2(7) / Math.log2(13)) + 0.2 * 0.8 + 0.12 + 0.08));
  assert.equal(onPage.score, want);
  // Recency: same story, newer scores higher.
  const older = { ...story('es-9000001'), id: 'x-older', date: '2026-12-01T03:00:00Z' };
  assert.ok(T.scoreStory(page('p-gridiron'), older, { now: NOW }).score < onPage.score);
  const ordered = T.rank(page('p-gridiron'), [older, story('es-9000001')], { now: NOW });
  assert.deepEqual(ordered.map(r => r.id), ['es-9000001', 'x-older']);
  // Sensitive demotion is x0.6.
  const calm = { ...story('es-9000004'), ed: { ...story('es-9000004').ed, sensitive: 'none' }, sensitive: 'none' };
  const a = T.scoreStory(page('p-hoops-king'), calm, { now: NOW }).score;
  const b = T.scoreStory(page('p-hoops-king'), story('es-9000004'), { now: NOW }).score;
  assert.ok(Math.abs(b - a * 0.6) <= 1, `${b} ~ ${a} x 0.6`);
  // dna "only" demotes a story the API put on the page (x0.3), it does not drop it.
  const retroMiss = T.scoreStory(page('p-retro'), calm, { now: NOW });
  const noDna = T.scoreStory({ ...page('p-retro'), dna: '' }, calm, { now: NOW });
  assert.ok(Math.abs(retroMiss.score - noDna.score * 0.3) <= 1);
  assert.equal(retroMiss.offRule, true);
  // Selected picks first, AI next, the ranker's top 3, then unselected picks.
  const mixed = T.rank(page('p-hoops-king'), D.stories, { picks: [{ id: 'es-9000004', selected: false, score: 10 }], aiPicks: [{ id: 'w-hostile01' }], now: NOW });
  assert.deepEqual(mixed.map(r => [r.id, r.from, r.selected]), [['w-hostile01', 'ai', undefined], ['es-9000004', 'pick', false]], 'an unselected pick never leads');
  const fresh4 = Array.from({ length: 5 }, (_, i) => ({ ...story('es-9000001'), id: `es-f${i}`, date: new Date(NOW - (i + 1) * 600000).toISOString() }));
  const staleish = { ...story('es-9000001'), id: 'es-pick-old', date: '2026-12-01T00:00:00Z' };
  const order = T.rank(page('p-gridiron'), [...fresh4, staleish], { picks: [{ id: 'es-pick-old', selected: false, score: 99 }, { id: 'es-f4', selected: true, score: 40 }], now: NOW });
  assert.deepEqual(order.map(r => r.id), ['es-f4', 'es-f0', 'es-f1', 'es-f2', 'es-pick-old', 'es-f3'], 'selected pick, ranker top 3, the unselected pick, the rest');
  assert.deepEqual([order[0].selected, order[4].selected], [true, false]);
  // Deterministic.
  assert.deepEqual(T.rankAll(D, () => [], NOW), ranked);
  assert.deepEqual(JSON.stringify(T.rankAll(T.normalise(RAW, { now: NOW }), () => [], NOW)), JSON.stringify(ranked));
  // At most 30 a page.
  const many = Array.from({ length: 40 }, (_, i) => ({ ...story('es-9000001'), id: `es-m${i}` }));
  assert.equal(T.rank(page('p-gridiron'), many, { now: NOW }).length, 30);
});

// ── 8. Grounding ────────────────────────────────────────────────────────────
await test('grounding', () => {
  const picks = D.picks['p-gridiron'];
  const good = picks.find(p => p.id === 'es-9000007');
  assert.deepEqual([good.grounded, good.issues, good.from], [true, [], 'api']);
  const bad = picks.find(p => p.id === 'es-9000001');
  assert.equal(bad.grounded, false);
  assert.ok(bad.issues.includes("5 isn't in the story"), bad.issues.join(' | '));
  assert.ok(bad.issues.some(i => /^The quote "We were never worried" isn't in the story$/.test(i)), bad.issues.join(' | '));
  const s1 = story('es-9000001');
  assert.equal(T.grounded({ headline: 'Hale Throws 4 TDs in 31-27 Win', dek: '"We kept believing in each other all night"' }, s1), true, 'numbers and a quote from the story pass');
  assert.equal(T.grounded({ headline: 'Hale Throws for 312 Yards' }, s1), true);
  assert.equal(T.grounded({ headline: 'Hale Throws for 1,312 Yards' }, s1), false);
  assert.equal(T.grounded({ headline: 'Shocking Hale Comeback' }, s1), false, 'clickbait');
  assert.ok(T.corpusOf(s1).includes('Hale rallies Ravens past Steelers'), 'coverage titles are in the corpus');
});

// ── 4/5/6. GET: reply, secrets, cache, headers ──────────────────────────────
await test('get + cache + headers', async () => {
  const clock = fresh();
  let r = await call();
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'private, max-age=60');
  const body = r.json;
  assert.deepEqual([body.ok, body.configured, body.admin, body.edition, body.windowHours], [true, true, true, '2026-12-01T12:00:00.000Z', 36]);
  assert.deepEqual(body.counts, { stories: 7, sources: 3, pages: 6, orphanPicks: 2 });
  assert.deepEqual(body.publish, { connected: false });
  assert.deepEqual(body.ranked['p-gridiron'].map(x => x.id), ['es-9000007', 'es-9000001']);
  assert.ok(body.picks['p-gridiron'].every(p => p.from === 'api'));
  assert.equal(upstreamCalls.length, 1);
  // Upstream gets the key in ONE header (Bearer), no redirects, the FrameUp UA; the key goes nowhere else.
  const sent = upstreamCalls[0];
  assert.equal(sent.href, FEED_URL);
  assert.equal(sent.options.headers.Authorization, `Bearer ${KEY_SENTINEL}`);
  assert.equal(sent.options.headers['X-API-Key'], undefined, 'one auth header by default');
  assert.equal(sent.options.headers['User-Agent'], 'FrameUpNewsroom/1.0');
  assert.equal(sent.options.redirect, 'error');
  assert.ok(sent.options.signal, 'a timeout signal');
  // A second GET does not refetch; fresh=1 under 60 s does not either.
  r = await call();
  assert.equal(upstreamCalls.length, 1);
  r = await call({ query: { fresh: '1' } });
  assert.equal(upstreamCalls.length, 1);
  assert.equal(r.headers['Cache-Control'], 'private, max-age=60');
  // fresh=1 over 60 s refetches.
  clock.tick(61 * 1000);
  r = await call({ query: { fresh: '1' } });
  assert.equal(upstreamCalls.length, 2);
  // 10 min old: served at once, one background rebuild.
  T.setCacheAge(10 * 60 * 1000);
  r = await call();
  assert.equal(r.json.revalidating, true);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(upstreamCalls.length, 3);
  // Over 30 min old and upstream down: the old copy, marked stale.
  T.setCacheAge(40 * 60 * 1000);
  upstream = () => new Response('oops', { status: 500 });
  r = await call();
  assert.deepEqual([r.statusCode, r.json.stale, r.headers['Cache-Control']], [200, true, 'private, max-age=60']);
  assert.ok(r.json.stories.length);
});

await test('upstream failures', async () => {
  const cases = [
    [() => new Response('oops', { status: 500 }), 'upstream', 'http-500'],
    [() => new Response('{"foo":1}', { status: 200 }), 'bad-shape', 'bad-shape'],
    [() => new Response('not json', { status: 200 }), 'bad-shape', 'bad-json'],
    [() => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); }, 'timeout', 'timeout'],
    [() => { throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') }); }, 'upstream', 'redirect'],
    [() => new Response('{}', { status: 200, headers: { 'content-length': String(9 * 1024 * 1024) } }), 'upstream', 'too-large'],
  ];
  for (const [reply, reason, code] of cases) {
    fresh();
    upstream = reply;
    const r = await call();
    assert.deepEqual([r.statusCode, r.json.ok, r.json.configured, r.json.reason], [502, false, true, reason], code);
    assert.equal(r.json.error, "The ES newspaper feed didn't answer. Try again in a minute.");
    assert.equal(r.headers['Cache-Control'], 'no-store');
    upstream = reply;
    const d = await call({ query: { diag: '1' } });
    assert.equal(d.json.diag.lastFetch.error, code, `diag code ${code}`);
  }
});

await test('not configured + diag', async () => {
  fresh({ env: { NEWS_API_KEY: 'x', WIRE_THING: 'y' } });
  let r = await call();
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.deepEqual(r.json, { ok: true, configured: false, admin: true, reason: 'not-configured', message: "Newsroom isn't connected yet.", stories: [], pages: [], picks: {}, ranked: {}, publish: { connected: false } });
  fresh({ env: { NEWSPAPER_APi: 'only-a-key' } });
  r = await call();
  assert.deepEqual([r.json.configured, r.json.reason], [false, 'url-missing']);
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: 'e' } });
  assert.equal(r.json.configured, false, 'the AI editor is calm when not configured');
  assert.equal(upstreamCalls.length, 0);
  // Diag: names and forms only (NEWSLETTER_* names are not listed).
  fresh({ env: { ...ENV, NEWSLETTER_BEEHIIV_KEY: 'nl-secret', NEWSLETTER_LIST: 'x' } });
  r = await call({ query: { diag: '1' } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  const d = r.json.diag;
  // The host IS shown to admins on purpose (the spec asks for it); never the key or the full URL.
  assert.deepEqual([d.configured, d.urlVar, d.keyVar, d.form, d.host, d.auth, d.pathAppended, d.keyBlocked], [true, 'NEWSPAPER_API_URL', 'NEWSPAPER_APi', 'key', 'newspaper.example.com', 'bearer', false, false]);
  assert.deepEqual(d.matched, { name: 'NEWSPAPER_APi', form: 'key' });
  assert.deepEqual(d.matchingEnvNames, ['NEWSPAPER_API_URL', 'NEWSPAPER_APi', 'NEWS_API_KEY']);
  assert.deepEqual(d.sources[0], { primary: 'NEWSPAPER_APi', url: 'NEWSPAPER_API_URL', key: 'NEWSPAPER_API_KEY' });
  assert.ok(!JSON.stringify(d).includes('nl-secret'));
  assert.equal(d.lastFetch.status, 200, 'diag runs a test fetch');
  assert.equal(d.lastFetch.shapeOk, true);
  assert.ok(d.lastFetch.bytes > 1000);
  assert.deepEqual(d.cache, { hasData: true, ageSec: 0, edition: '2026-12-01T12:00:00.000Z', stories: 7 });
  assert.deepEqual(d.aiEditor, { gateway: true, switchedOff: false, cachedPages: 0 });
});

await test('secrets', () => {
  for (const body of bodies) {
    for (const secret of [URL_SENTINEL, KEY_SENTINEL, 'sig=', 'newsapi-org-key', 'newspaper.example.com/feed', 'only-a-key']) {
      assert.ok(!body.includes(secret), `a reply leaked ${secret}: ${body.slice(0, 200)}`);
    }
  }
});

// ── 9. AI editor ────────────────────────────────────────────────────────────
const GOOD_HOSTILE = { id: 'w-hostile01', bucket: 'REPORT', hook: 'PRIDE', angle: 'Fans love a big scoring night.', why: 'His biggest night of the week.', card: { kicker: 'Overtime Hero', headline: 'Dawson Scores 40 in OT', highlight: '40', dek: 'Ray Dawson scored 40 points as the Hawks won in overtime.' } };
const BAD_INJURY = { id: 'es-9000004', bucket: 'QUOTE', hook: 'UPDATE', angle: 'Out 3 weeks, fans worry.', why: 'Injury news.', card: { kicker: 'Injury', headline: 'Dawson Out 3 Weeks', highlight: '3 Weeks', dek: 'Coach: "He will be back soon"' } };
const FIXED_INJURY = { id: 'es-9000004', bucket: 'QUOTE', hook: 'UPDATE', angle: 'A calm update for worried fans.', why: 'Fans need the news.', card: { kicker: 'Injury Update', headline: 'Dawson Out Two Weeks', highlight: 'Two Weeks', dek: '"We will be careful with him," the Hawks coach said.' } };
const EDITION = '2026-12-01T12:00:00.000Z';

await test('ai editor: validate, repair, cache, merge', async () => {
  fresh();
  // Fewer than half usable (0 of 2): one repair turn, so at most 2 calls a click.
  aiReplies = [{ picks: [BAD_INJURY] }, { picks: [GOOD_HOSTILE, FIXED_INJURY] }];
  let r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-hoops-king', edition: EDITION } });
  assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.ok, r.json.ai, r.json.cached, r.json.calls, r.json.page, r.json.edition], [true, true, false, 2, 'p-hoops-king', EDITION]);
  assert.equal(aiCalls.length, 2, 'one call plus one repair turn');
  assert.match(aiCalls[1].messages.at(-1).content, /3 isn't in the story/);
  assert.match(aiCalls[1].messages.at(-1).content, /The quote "He will be back soon" isn't in the story/);
  const opts = aiCalls[0];
  assert.deepEqual([opts.feature, opts.tier, opts.fallbackTier, opts.maxTokens, opts.timeoutMs, opts.json, opts.context], ['newsroom-editor', 'fast', 'light', 1800, 25000, true, false]);
  assert.match(opts.system, /FRAMEUP TOOL BRIEF/);
  assert.match(opts.system, /Newsroom is the ES desk/);
  assert.match(opts.messages[0].content, /Page topic rule: Ray Dawson only\./);
  assert.ok(!/<|onerror/.test(opts.messages[0].content), 'the prompt carries sanitised text');
  assert.deepEqual(r.json.picks.map(p => [p.id, p.from, p.grounded, p.card.headline]), [['w-hostile01', 'ai', true, 'Dawson Scores 40 in OT'], ['es-9000004', 'ai', true, 'Dawson Out Two Weeks']]);
  assert.ok(r.json.picks.every(p => p.score > 0), 'the ranker score rides along');
  // Merged into GET on this instance (in the ranker's order).
  let g = await call();
  assert.deepEqual(g.json.ranked['p-hoops-king'].map(x => [x.id, x.from]), [['es-9000004', 'ai'], ['w-hostile01', 'ai']]);
  assert.ok(g.json.picks['p-hoops-king'].every(p => p.from === 'ai'));
  // Second click: cached, no AI call.
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-hoops-king', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.cached, r.json.calls], [200, true, 0]);
  assert.equal(aiCalls.length, 2);
  // Edition changed: 409 with the current edition.
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-hoops-king', edition: '2026-11-30T00:00:00.000Z' } });
  assert.deepEqual([r.statusCode, r.json.reason, r.json.edition], [409, 'edition-changed', EDITION]);
  // Bad requests.
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-nope', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.reason], [400, 'unknown-page']);
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-gridiron', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.reason], [400, 'no-stories'], 'every story there already has an API pick');
  r = await call({ method: 'POST', body: { mode: 'editor', page: '<x>', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.reason], [400, 'bad-request']);
  r = await call({ method: 'POST', body: { mode: 'other' } });
  assert.deepEqual([r.statusCode, r.json.reason], [400, 'bad-request']);
  assert.equal(aiCalls.length, 2);
});

await test('ai editor: invented copy dropped, failure is 502', async () => {
  fresh();
  // Half usable (1 of 2): kept as is, no repair turn (one call).
  aiReplies = [{ picks: [GOOD_HOSTILE, BAD_INJURY] }];
  let r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-hoops-king', edition: EDITION } });
  assert.deepEqual([r.json.picks.map(p => p.id), r.json.calls, aiCalls.length], [['w-hostile01'], 1, 1]);
  // None usable and the repair fails too -> 502.
  // Nothing valid -> 502.
  fresh();
  aiReplies = [{ picks: [BAD_INJURY] }, 'not json at all'];
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-hoops-king', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.reason, r.json.error], [502, 'ai-failed', "The AI editor couldn't answer. Try again."]);
  // The model call throws -> 502.
  fresh();
  T.setDeps({ toolCall: async () => { throw new Error('boom'); } });
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-hoops-king', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.reason], [502, 'ai-failed']);
});

await test('ai editor: concurrent clicks share one call; the key is page + edition', async () => {
  fresh();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  T.setDeps({ toolCall: async () => { calls += 1; await gate; return { text: JSON.stringify({ picks: [GOOD_HOSTILE, FIXED_INJURY] }), cost: 0.01 }; } });
  await call(); // load the feed first
  const body = { mode: 'editor', page: 'p-hoops-king', edition: EDITION };
  const both = Promise.all([call({ method: 'POST', body }), call({ method: 'POST', body })]);
  await new Promise(resolve => setTimeout(resolve, 20));
  release();
  const [a, b] = await both;
  assert.equal(calls, 1, 'two tabs at once pay for one call');
  assert.deepEqual([a.json.ok, b.json.ok, a.json.picks.length, b.json.picks.length], [true, true, 2, 2]);
  assert.ok([a.json.cached, b.json.cached].includes(true));
  // Later in the same edition (the ranker's recency drifts): still cached.
  T.setDeps({ now: () => NOW + 3 * 3600000 });
  const later = await call({ method: 'POST', body });
  assert.deepEqual([later.json.cached, calls], [true, 1]);
});

await test('ai editor: parseEditor rules', () => {
  const byId = new Map(D.stories.map(s => [s.id, s]));
  const ids = ['w-hostile01', 'es-9000004', 'es-9000003'];
  const one = (entry, allowed = ids) => T.parseEditor({ picks: [entry] }, byId, allowed);
  assert.equal(one(GOOD_HOSTILE).picks.length, 1);
  assert.match(one({ ...GOOD_HOSTILE, id: 'es-9000001' }).errors[0], /not one of the stories given/);
  assert.match(one({ ...GOOD_HOSTILE, bucket: 'CLICKBAIT' }).errors[0], /bucket must be one of/);
  assert.match(one({ ...GOOD_HOSTILE, hook: 'RAGE' }).errors[0], /hook must be one of/);
  assert.match(one({ ...GOOD_HOSTILE, bucket: 'QUOTE' }).errors[0], /QUOTE needs a story with a quote/);
  assert.match(one({ ...GOOD_HOSTILE, bucket: 'STATS' }).errors[0], /STATS needs/);
  assert.match(one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, highlight: 'Hawks' } }).errors[0], /highlight "Hawks" is not in the headline/);
  assert.match(one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, headline: 'Ray Dawson Scores Forty Big Points in Overtime Win' } }).errors[0], /over 48 characters or 7 words/);
  assert.match(one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, kicker: 'An Overtime Hero For The Ages' } }).errors[0], /kicker/);
  assert.match(one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, dek: 'x'.repeat(141) } }).errors[0], /dek is over 140/);
  assert.match(one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, headline: 'Dawson Scores 41 in OT', highlight: '41' } }).errors[0], /41 isn't in the story/);
  assert.match(one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, dek: 'Dawson: "I was on fire tonight"' } }).errors[0], /The quote "I was on fire tonight" isn't in the story/);
  assert.match(one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, kicker: 'Shocking' } }).errors[0], /clickbait/);
  assert.match(one({ ...GOOD_HOSTILE, card: { kicker: 'x' } }).errors[0], /headline is missing/);
  // Hashtags and emojis are stripped; ideas with invented numbers or quotes are blanked, not trusted.
  const cleaned = one({ ...GOOD_HOSTILE, card: { ...GOOD_HOSTILE.card, kicker: '#Overtime Hero 🔥' }, angle: 'He scored 55 points.', why: 'Fans said "wow"' }).picks[0];
  assert.equal(cleaned.card.kicker, 'Overtime Hero');
  assert.deepEqual([cleaned.angle, cleaned.why], ['', '']);
  assert.match(T.parseEditor({ nope: 1 }, byId, ids).errors[0], /needs \{"picks"/);
});

await test('ai editor: limits', async () => {
  // Switched off.
  fresh();
  process.env.AI_DISABLE = 'newsroom-editor';
  let r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.ai, r.json.limited], [200, false, 'off']);
  assert.match(r.json.message, /The Newsroom AI editor is switched off/);
  delete process.env.AI_DISABLE;
  // No gateway.
  fresh();
  delete process.env.AI_GATEWAY_API_KEY;
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: EDITION } });
  assert.deepEqual([r.json.ai, r.json.limited], [false, 'no-gateway']);
  assert.ok(r.json.message);
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  // Weekly budget used: free mode.
  fresh();
  weeklyUsd = 999;
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: EDITION } });
  assert.deepEqual([r.statusCode, r.json.ai, r.json.limited, r.json.mode], [200, false, 'free', 'free']);
  assert.ok(r.json.message);
  // Hourly cap.
  fresh();
  hourlyCount = 100000;
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: EDITION } });
  assert.deepEqual([r.json.ai, r.json.limited], [false, 'hourly']);
  assert.equal(aiCalls.length, 0, 'no AI call when limited');
  // A cached answer is served even when limited (it costs nothing).
  fresh();
  aiReplies = [{ picks: [{ id: 'es-9000003', bucket: 'THROWBACK', hook: 'NOSTALGIA', angle: 'A legend gives back.', why: 'Retro page.', card: { kicker: 'Where Are They Now', headline: 'Leo Brandt Opens a Youth Camp', highlight: 'Youth Camp', dek: 'Leo Brandt opened a youth basketball camp in his home town.' } }] }];
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: EDITION } });
  assert.equal(r.json.calls, 1, JSON.stringify(r.json));
  hourlyCount = 100000;
  r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-retro', edition: EDITION } });
  assert.deepEqual([r.json.cached, r.json.calls], [true, 0]);
});

await test('ai editor: only the top 6 stories without a pick', async () => {
  fresh();
  const extra = Array.from({ length: 9 }, (_, i) => ({
    ...RAW.news.stories[0], id: `es-81000${i}`, title: `Ravens Quarterback Marcus Hale Story Number ${i}`, date: `2026-12-01T0${i}:30:00Z`, pages: ['p-gridiron'],
  }));
  const raw = { ...RAW, news: { ...RAW.news, stories: [...RAW.news.stories, ...extra] } };
  upstream = () => new Response(JSON.stringify(raw), { status: 200 });
  aiReplies = [{ picks: [] }, { picks: [] }];
  const r = await call({ method: 'POST', body: { mode: 'editor', page: 'p-gridiron', edition: EDITION } });
  assert.equal(r.statusCode, 502);
  const ids = [...aiCalls[0].messages[0].content.matchAll(/^id: (\S+)$/gm)].map(m => m[1]);
  assert.equal(ids.length, 6);
  assert.ok(!ids.includes('es-9000007') && !ids.includes('es-9000001'), 'stories with an API pick are not sent');
  assert.deepEqual(ids, ['es-810008', 'es-810007', 'es-810006', 'es-810005', 'es-810004', 'es-810003'], 'the ranker order (newest first here)');
});

// ── 10. Caption ─────────────────────────────────────────────────────────────
await test('caption', () => {
  const Caption = require(path.join(root, 'newsroom-caption.js'));
  const s1 = story('es-9000001');
  assert.equal(T.captionFor(s1, page('p-gridiron')), 'Ravens Quarterback Marcus Hale Throws Four Touchdowns in Comeback Win\n\nMarcus Hale threw four touchdown passes in a 31-27 win over the Steelers.\n\nFull story in the first comment.\n\n#NFL #NFLNews');
  // Another outlet's story with no checked facts and no ES link: no caption we
  // can stand behind (never the outlet's headline, never the first-comment line).
  assert.equal(T.captionFor(story('w-hostile01'), page('p-retro')), '');
  assert.equal(T.captionFor(story('w-9000005'), page('p-racing')), '');
  assert.equal(Caption.linkFor(story('w-9000005')), '', 'no ES link to share');
  // An unchecked ES story: the title only (no summary teaser as a "fact").
  assert.equal(T.captionFor(story('es-9000007'), page('p-gridiron')), 'Bears Defense Holds Lions to 10 Points in Divisional Win\n\nFull story in the first comment.\n\n#NFL #NFLNews');
  // A wire story with checked facts and an ES article in its coverage: facts lead, the ES link goes in the comment.
  const wire = { ...story('w-9000005'), ed: { facts: ['Kai Moreno took pole by a tenth of a second in the desert.', 'It is his third pole of the season.'], quote: null, checked: true, issues: [] }, esLink: 'https://www.essentiallysports.com/f1-sample/' };
  assert.equal(T.captionFor(wire, page('p-racing')), 'Kai Moreno took pole by a tenth of a second in the desert.\n\nIt is his third pole of the season.\n\nFull story in the first comment.\n\n#F1 #Racing');
  // A fact that repeats the title is skipped for the next one.
  const rep = { id: 'x', isEs: true, title: 'Ray Dawson Scores 40 in Overtime Thriller', link: 'https://www.essentiallysports.com/x/', ed: { checked: true, facts: ['Ray Dawson scored 40 points as the Hawks won in overtime.', 'The Hawks have won five straight games.'] } };
  assert.equal(Caption.captionFor(rep, { tags: [] }), 'Ray Dawson Scores 40 in Overtime Thriller\n\nThe Hawks have won five straight games.\n\nFull story in the first comment.');
  // opts.lead (grounded card copy) replaces the headline line.
  assert.match(Caption.captionFor(rep, {}, { lead: 'Dawson Drops 40 in OT' }), /^Dawson Drops 40 in OT\n\n/);
  // Abbreviations never cut a sentence; a cut-off or teaser summary is never a fact line.
  assert.equal(Caption.firstSentence('The No. 3 Texas Longhorns lost 34-17 to Georgia. More text.'), 'The No. 3 Texas Longhorns lost 34-17 to Georgia.');
  assert.equal(Caption.firstSentence('Dr. J recalled the 1983 title. More.'), 'Dr. J recalled the 1983 title.');
  assert.equal(Caption.firstSentence('The St. Louis Blues won again. More.'), 'The St. Louis Blues won again.');
  assert.equal(Caption.firstSentence('He won the U.S. Open in 2019. More.'), 'He won the U.S. Open in 2019.');
  assert.equal(Caption.firstSentence('Leo Brandt opened a camp. He was a champion.'), 'Leo Brandt opened a camp.');
  const cut = 'The No. 3 Texas Longhorns were taken to the wood shed on Saturday after losing 34-17 in the SEC Championship Game against the No.';
  assert.equal(Caption.goodSentence(Caption.firstSentence(cut)), false, 'a summary cut at "the No." is not a lead');
  for (const teaser of ['Here are the options available to McLaren.', 'Jayden Daniels might need to be a little more careful around his own teammates.', 'Is this the end for the Saints?', 'The No.']) {
    assert.equal(Caption.goodSentence(teaser), false, teaser);
  }
  const checkedTeaser = { isEs: true, title: 'Saints Fans Protest', link: 'https://www.essentiallysports.com/x/', summary: 'Here are the options available to McLaren. More.', ed: { checked: true, facts: [] } };
  assert.equal(Caption.factLine(checkedTeaser), '');
  // 8 hashtags kept (page and server use the same cap).
  assert.equal(Caption.hashtags({ tags: ['A1', 'B2', 'C3', 'D4', 'E5', 'F6', 'G7', 'H8', 'I9'] }).length, 8);
  assert.deepEqual(Caption.hashtags({ tags: '#NFL #NFLNews <b>' }), ['#NFL', '#NFLNews']);
  // Every number in the caption is in the story's own text.
  const corpus = new Set(T.numbersIn(T.corpusOf(s1)));
  T.numbersIn(T.captionFor(s1, page('p-gridiron'))).forEach(n => assert.ok(corpus.has(n), n));
  assert.equal(Caption.LINK_REMINDER, 'Post the story link as the first comment.');
});

// ── 10b. Fact checks, sensitivity, topic rules from the real page list ──────
await test('fact checks + sensitivity + topic rules', () => {
  // Fact-check notes pass through, sanitised and capped.
  const raw = { ...RAW.news.stories[0], id: 'es-check1', ed: { ...RAW.news.stories[0].ed, check: { status: 'ok', issues: ['The article does not say firings are imminent.', '<b>x</b>', ...Array(9).fill('Another note here.')] } } };
  const n = T.normalise({ stories: [raw] }, { now: NOW }).stories[0];
  assert.equal(n.ed.checked, true);
  assert.equal(n.ed.issues[0], 'The article does not say firings are imminent.');
  assert.ok(n.ed.issues.length <= 4 && n.ed.issues.every(i => !/</.test(i)));
  // No ed: likely-sensitive titles are flagged and demoted.
  const cart = T.normalise({ stories: [{ id: 'es-cart', source: 'EssentiallySports', title: 'Major Blow as the Quarterback Is Carted Off Against the Titans', link: 'https://www.essentiallysports.com/x/', date: RAW.news.generated_at, pages: ['p1'] }], pages: [{ id: 'p1', name: 'P' }] }, { now: NOW });
  assert.equal(cart.stories[0].sensitive, 'possible');
  const got = T.scoreStory(cart.pages[0], cart.stories[0], { now: NOW });
  assert.ok(got.reasons.includes('sensitive') && got.reasons.includes('unchecked'));
  // ES link: the story's own, else an ES article in coverage, else none.
  assert.equal(story('es-9000001').esLink, 'https://www.essentiallysports.com/nfl-sample-marcus-hale-four-touchdowns/');
  assert.equal(story('w-9000005').esLink, '');
  // Topic rules: the real ES page rules (page brand data), matched as whole words and phrases.
  const P = (dna, tags = []) => ({ id: 'p', name: 'Page', tags, dna });
  const S = (title, extra = {}) => ({ id: 's', title, summary: '', sport: 'NBA', date: RAW.news.generated_at, pages: ['p'], cats: [], cast: [], images: [], outlets: 1, isEs: true, esLink: 'https://www.essentiallysports.com/x/', ed: null, sensitive: 'none', sig: null, ...extra });
  const fits = (dna, title, extra) => { const r = T.scoreStory(P(dna), S(title, extra), { now: NOW }); return r && !r.offRule; };
  const MJ = 'Michael Jordan only.';
  assert.deepEqual(T.parseDna(MJ).terms, ['michael jordan']);
  assert.equal(fits(MJ, 'Michael Jordan Recalls the 1998 Finals'), true);
  assert.equal(fits(MJ, 'Jordan Love Throws Three Touchdowns'), false, 'any Jordan is not Michael Jordan');
  assert.equal(fits(MJ, 'Michael Penix Starts for the Falcons'), false);
  const KOBE = 'Kobe legacy only.';
  assert.equal(fits(KOBE, 'Lakers Face a Legal Fight Over the Arena'), false, 'legacy never matches legal');
  assert.equal(fits(KOBE, 'Vanessa Bryant Honors Kobe at the Arena'), true);
  const RETRO = 'Retro and nostalgia ONLY: legends, throwbacks, where-are-they-now. No current NBA news.';
  assert.deepEqual([T.parseDna(RETRO).retro, T.parseDna(RETRO).only, T.parseDna(RETRO).noCurrent], [true, true, true]);
  assert.equal(fits(RETRO, 'Where Are They Now: Champion Guard Leo Brandt Opens a Youth Camp'), true);
  assert.equal(fits(RETRO, 'Ray Dawson Out Two Weeks With Ankle Sprain'), false, 'current injury news misses the rule');
  assert.equal(fits(RETRO, 'Hall of Famer Recalls His Rookie Year'), true);
  const LEBRON = 'LeBron only. Anti-LeBron takes go to an NBA news page.';
  assert.deepEqual(T.parseDna(LEBRON).terms, ['lebron']);
  assert.equal(fits(LEBRON, 'LeBron James Passes Another Milestone'), true);
  assert.equal(fits(LEBRON, 'Steph Curry Hits Nine Threes'), false);
  const WRECK = 'Incident-triggered only: crashes, wrecks, penalties, on-track flashpoints.';
  assert.equal(fits(WRECK, 'Big Crash Ends the Race Early'), true, 'crash ~ crashes');
  assert.equal(fits(WRECK, 'Driver Hit With a Penalty After Talladega'), true, 'penalty ~ penalties');
  assert.equal(fits(WRECK, 'Team Announces a New Sponsor'), false);
  const GOLDEN = 'Golden-era NASCAR only.';
  assert.deepEqual([T.parseDna(GOLDEN).retro, T.parseDna(GOLDEN).terms], [true, []], '"NASCAR" alone is not a topic hit');
  assert.equal(fits(GOLDEN, 'Kyle Larson Wins at Phoenix'), false, 'every NASCAR story is not golden era');
  assert.equal(fits(GOLDEN, 'Legend Richard Petty Remembers 1979'), true);
  const CLUB = 'Golf legends and golf history first; current tour news when it involves the legends.';
  assert.equal(T.parseDna(CLUB).only, false, 'a preference, not an ONLY rule');
  assert.equal(fits(CLUB, 'Rookie Wins His First Tour Event'), true, 'not demoted');
  assert.ok(T.scoreStory(P(CLUB), S('Legend Tiger Woods Returns'), { now: NOW }).reasons.includes('dna-hit'));
  const CELEB = "Athletes' lives off the field: partners, weddings, families, net worth, celebrity crossovers.";
  assert.ok(T.scoreStory(P(CELEB), S('Star Guard Announces His Wedding Date'), { now: NOW }).reasons.includes('dna-hit'));
  assert.deepEqual(T.parseDna('No delivered posts yet, so the topic is unknown. Pick stories by hand.').terms, []);
  // Cats and the hero count as rule hits.
  assert.equal(fits(MJ, 'A Night to Remember in Chicago', { hero: { name: 'Michael Jordan' } }), true);
});

// ── 11. Adapter, vercel.json, routing ───────────────────────────────────────
await test('adapter + routing', async () => {
  fresh();
  const adapter = require(path.join(root, 'api/newsroom.js'));
  const res = () => ({ headers: {}, statusCode: 0, payload: null, setHeader(n, v) { this.headers[n.toLowerCase()] = v; }, status(c) { this.statusCode = c; return this; }, send(p) { this.payload = p; return this; }, json(p) { this.payload = p; return this; } });
  let out = res();
  await adapter({ method: 'GET', headers: {}, query: {} }, out);
  assert.equal(out.statusCode, 401);
  out = res();
  await adapter({ method: 'GET', headers: { authorization: 'Bearer admin-tok' }, query: { diag: '1' } }, out);
  assert.equal(out.statusCode, 200);
  assert.ok(JSON.parse(out.payload).diag, 'query passed through');
  out = res();
  await adapter({ method: 'POST', headers: { authorization: 'Bearer admin-tok' }, query: {}, body: { mode: 'editor', page: 'p-nope', edition: EDITION } }, out);
  assert.equal(JSON.parse(out.payload).reason, 'unknown-page', 'body passed through');
  assert.equal(out.headers['cache-control'], 'no-store');
  const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.deepEqual(vercel.functions['api/newsroom.js'], { maxDuration: 60 });
  const gw = require(path.join(fnDir, '_ai-gateway.js'));
  const route = gw.FEATURE_ROUTES.find(x => x.feature === 'newsroom-editor');
  assert.deepEqual([route.tier, route.timeoutMs], ['fast', 25000]);
  assert.equal(gw.routeFor({ feature: 'newsroom-editor' }).tier, 'fast');
  assert.match(gw.featureOffMessage('newsroom-editor'), /^The Newsroom AI editor is switched off/);
  assert.ok(require(path.join(fnDir, '_ai-tools-context.js')).TOOLS.newsroom);
});

// ── 12. Outbox migration: draft, RLS, no anon, not applied ──────────────────
await test('migration', () => {
  const file = 'supabase/migrations/20261207120000_frameup_newsroom_outbox.sql';
  assert.ok(existsSync(path.join(root, file)));
  const sql = readFileSync(path.join(root, file), 'utf8');
  assert.match(sql, /DRAFT - NOT APPLIED/);
  assert.match(sql, /alter table public\.frameup_newsroom_outbox enable row level security;/);
  assert.match(sql, /status in \('queued', 'by-hand', 'posted', 'removed'\)/);
  assert.equal(sql.match(/using \(public\.is_es_designer_admin\(\)\)/g).length, 2);
  assert.ok(!/grant[^;]*\bto\s+anon\b/i.test(sql), 'no anon grant');
  assert.ok(!/for\s+delete/i.test(sql), 'no delete policy');
  assert.match(sql, /grant update \(status, caption, card_path\) on public\.frameup_newsroom_outbox to authenticated;/, 'update is a column grant');
  assert.ok(!/grant select, insert, update on/i.test(sql), 'no table-wide update grant');
  const refs = execSync('git grep -l "20261207120000" -- . || true', { cwd: root }).toString().trim().split('\n').filter(Boolean);
  const outside = refs.filter(f => !['scripts/test-newsroom-server.mjs', file, 'project-docs/ai-edit-log.md'].includes(f));
  assert.deepEqual(outside, [], 'nothing applies the migration');
});

assert.deepEqual(unexpected, [], 'no unexpected network calls');
console.log(`newsroom server: ${passed} groups passed`);
