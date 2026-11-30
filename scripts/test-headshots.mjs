// Player headshot library: matching, the league index, the sync, the read API, the image proxy,
// the browser helper and the editor wiring. Fetch and Supabase are mocked with small fixtures
// cut from real public responses (scripts/fixtures/headshots, captured 2026-11-30). No network.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

// The suite exercises every source; the default (ESPN only) is checked below.
process.env.HEADSHOT_SOURCES = 'espn,mlb,nhl';
const require = createRequire(import.meta.url);
const H = require('../netlify/functions/_headshots.js');
const sync = require('../netlify/functions/headshots-sync.js');
const api = require('../netlify/functions/headshots.js');
const browser = require('../frameup-headshots.js');
const FX = name => JSON.parse(readFileSync(new URL(`./fixtures/headshots/${name}`, import.meta.url), 'utf8'));
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed += 1; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); passed += 1; };

// ── Mock network: fixtures by URL; every call recorded ──────────────────────
const ROUTES = [
  [/site\.api\.espn\.com\/.*\/basketball\/nba\/teams\?limit=1000$/, 'espn-nba-teams.json'],
  [/basketball\/nba\/teams\/9\/roster$/, 'espn-nba-roster-9.json'],
  [/basketball\/nba\/teams\/25\/roster$/, 'espn-nba-roster-25.json'],
  [/hockey\/nhl\/teams\?limit=1000$/, { sports: [{ leagues: [{ teams: [{ team: { id: '21', displayName: 'Toronto Maple Leafs', abbreviation: 'TOR', color: '00205b', alternateColor: 'ffffff' } }] }] }] }],
  [/hockey\/nhl\/teams\/21\/roster$/, 'espn-nhl-roster-21.json'],
  [/api-web\.nhle\.com\/v1\/standings\/now$/, 'nhl-standings.json'],
  [/api-web\.nhle\.com\/v1\/roster\/TOR\/current$/, 'nhl-roster-tor.json'],
  [/baseball\/mlb\/teams\?limit=1000$/, { sports: [{ leagues: [{ teams: [{ team: { id: '19', displayName: 'Los Angeles Dodgers', abbreviation: 'LAD', color: '005a9c', alternateColor: 'ffffff' } }] }] }] }],
  [/baseball\/mlb\/teams\/19\/roster$/, 'espn-mlb-roster-19.json'],
  [/statsapi\.mlb\.com\/api\/v1\/teams\?sportId=1$/, 'mlb-teams.json'],
  [/statsapi\.mlb\.com\/api\/v1\/teams\/119\/roster\?rosterType=40Man$/, 'mlb-roster-119.json'],
  [/tennis\/atp\/rankings$/, 'espn-atp-rankings.json'],
  [/football\/nfl\/teams\/12\/roster$/, 'espn-nfl-roster.json'],
  [/common\/v3\/search\?query=steph%20curry&/, 'espn-search-steph-curry.json'],
  [/common\/v3\/search\?query=stephen%20curry&/, 'espn-search-steph-curry.json'],
  [/common\/v3\/search\?query=shai%20gilgeous%20alexander&/, 'espn-search-sga.json'],
  [/common\/v3\/search\?query=scottie%20scheffler&/, 'espn-search-scottie-scheffler.json'],
  [/common\/v3\/search\?query=/, { items: [] }],
];
let calls = [];
let failWith = null;
async function fakeFetch(url, init = {}) {
  calls.push({ url: String(url), init });
  if (failWith) return failWith(String(url));
  const route = ROUTES.find(([re]) => re.test(String(url)));
  if (!route) return new Response('not found', { status: 404 });
  const body = typeof route[1] === 'string' ? FX(route[1]) : route[1];
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

// ── 1. Names, aliases, query parsing ─────────────────────────────────────────
eq(H.norm('Luka Dončić'), 'luka doncic', 'accents dropped');
eq(H.norm("Jaren Jackson Jr."), 'jaren jackson', 'suffix dropped');
ok(H.aliasesFor('Stephen Curry', 'S. Curry').includes('steph curry'), 'Stephen -> steph alias');
ok(H.aliasesFor('Shai Gilgeous-Alexander').includes('sga'), 'SGA initials alias');
eq(H.parseQuery("Warriors' Steph Curry"), { name: 'steph curry', expanded: '', team: 'Golden State Warriors', league: 'nba' }, 'possessive team prefix');
eq(H.parseQuery('Steph Curry (GSW)').team, 'Golden State Warriors', 'team in brackets');
eq(H.parseQuery('Steph Curry, Warriors').name, 'steph curry', 'team after a comma');
eq(H.parseQuery('Golden State Warriors Stephen Curry').name, 'stephen curry', 'leading team name');
eq(H.parseQuery('Jazz Chisholm Jr.').team, '', 'a name with a team word stays whole');
eq(H.parseQuery('SGA').expanded, 'shai gilgeous alexander', 'nickname expanded');
eq(H.parseQuery('NBA: Steph Curry').league, 'nba', 'league prefix');
ok(H.resolveTeam('Warriors')?.name === 'Golden State Warriors' && H.resolveTeam('GSW')?.name === 'Golden State Warriors', 'team hints resolve');

// ── 2. Rows from real response shapes ───────────────────────────────────────
const gsw = H.rowsFromEspnRoster('nba', FX('espn-nba-roster-9.json'), { id: '9', name: 'Golden State Warriors', abbr: 'GS', colors: ['#FDB927', '#1D428A'] }, Date.parse('2026-11-30T00:00:00Z'));
const curry = gsw.find(r => r.name === 'Stephen Curry');
ok(curry && curry.id === 'nba:3975' && curry.espn_id === '3975', 'ESPN id row');
eq(curry.headshots[0], { source: 'espn', url: 'https://a.espncdn.com/i/headshots/nba/players/full/3975.png', credit: 'ESPN', cors: true, transparent: true }, 'headshot with source + credit');
eq(curry.team_colors, ['#FDB927', '#1D428A'], 'team colours kept for the backdrop');
ok(curry.jersey === '30' && curry.position === 'G' && curry.last_seen.startsWith('2026-11-30'), 'jersey, position, last_seen');
const okc = H.rowsFromEspnRoster('nba', FX('espn-nba-roster-25.json'), { name: 'Oklahoma City Thunder' });
ok(okc.some(r => r.name === 'Shai Gilgeous-Alexander' && r.aliases.includes('sga')), 'SGA row carries the sga alias');
const nfl = H.rowsFromEspnRoster('nfl', FX('espn-nfl-roster.json'));
ok(nfl.length === 4 && nfl.every(r => /\/i\/headshots\/nfl\/players\/full\/\d+\.png$/.test(r.headshots[0].url)), 'grouped NFL roster (position groups) flattened');
const atp = H.rowsFromEspnRankings('atp', FX('espn-atp-rankings.json'));
ok(atp.length === 3 && atp[0].name === 'Alexander Zverev' && atp[0].headshots[0].url.includes('/headshots/tennis/'), 'ATP rankings rows');
const live = H.rowsFromEspnSearch(FX('espn-search-sga.json'));
ok(live.length === 1 && live[0].league === 'nba', 'search: our leagues only (soccer results dropped)');
assert.throws(() => H.rowsFromEspnRoster('nba', { nope: 1 }), /shape changed/); passed += 1;

// Alternates: official NHL and MLB headshots matched by name.
const tor = H.rowsFromEspnRoster('nhl', FX('espn-nhl-roster-21.json'), { name: 'Toronto Maple Leafs' });
const addedNhl = H.mergeNhl(tor, FX('nhl-roster-tor.json'));
ok(addedNhl === tor.length && tor.every(r => r.headshots[1]?.source === 'nhl' && /^https:\/\/assets\.nhle\.com\/mugs\/nhl\/\d{8}\/TOR\/\d+\.png$/.test(r.headshots[1].url)), 'NHL alternates added');
const lad = H.rowsFromEspnRoster('mlb', FX('espn-mlb-roster-19.json'), { name: 'Los Angeles Dodgers' });
ok(H.mergeMlb(lad, FX('mlb-roster-119.json')) === lad.length && lad.every(r => r.headshots.some(h => h.source === 'mlb' && /\/headshot\/silo\/current$/.test(h.url))), 'MLB silo (transparent) alternates added');

// ── 3. Matching / scoring ────────────────────────────────────────────────────
const rows = [...gsw, ...okc, ...tor, { ...curry, id: 'nba:1', name: 'Seth Curry', name_norm: 'seth curry', aliases: ['curry'], team: 'Charlotte Hornets' }];
const top = (q, hints) => H._test.rank(rows, H.parseQuery(q, hints), Date.now())[0]?.row.name;
eq(top('Steph Curry'), 'Stephen Curry', 'Steph -> Stephen Curry');
eq(top('stephen curry'), 'Stephen Curry', 'full name');
eq(top('SGA'), 'Shai Gilgeous-Alexander', 'SGA');
eq(top("Warriors' Steph Curry"), 'Stephen Curry', "Warriors' Steph Curry");
eq(top('Curry', { team: 'Hornets' }), 'Seth Curry', 'team hint picks the right Curry');
eq(top('Curry', { team: 'Warriors' }), 'Stephen Curry', 'team hint, other Curry');
eq(top('Shai Gilgeous Alexandr'), 'Shai Gilgeous-Alexander', 'typo tolerated');
eq(top('Steph Curry', { league: 'nhl' }), undefined, 'league filter: no NHL Curry');
eq(top('Zzz Nobody'), undefined, 'no false match');

// ── 4. League index + public endpoints only ──────────────────────────────────
for (const key of ['nba', 'wnba', 'nfl', 'mlb', 'nhl', 'cfb', 'mcbb', 'wcbb', 'atp', 'wta', 'pga']) ok(H.LEAGUES[key], `league ${key} indexed`);
ok(H.teamsFromLogos('cfb').length > 100 && H.teamsFromLogos('cbb').length > 300, 'college team lists from the repo logo library (no ESPN call)');
ok(H.teamsFromLogos('cbb').every(t => /^\d+$/.test(t.id) && t.colors.length), 'college teams have ESPN ids + colours');
for (const good of [
  'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams?limit=1000',
  'https://site.api.espn.com/apis/site/v2/sports/football/college-football/teams/333/roster',
  'https://site.api.espn.com/apis/site/v2/sports/tennis/wta/rankings',
  'https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard',
  'https://site.web.api.espn.com/apis/common/v3/search?query=steph%20curry&limit=10&type=player',
  'https://api-web.nhle.com/v1/roster/TOR/current',
  'https://statsapi.mlb.com/api/v1/teams/119/roster?rosterType=40Man',
]) ok(H.isDataUrl(good), `public endpoint allowed: ${good}`);
for (const bad of [
  'https://www.espn.com/nba/player/_/id/3975/stephen-curry', // HTML pages: never scraped
  'https://cdn.nba.com/static/json/staticData/playerIndex.json', // refused by NBA (403): not worked around
  'https://stats.nba.com/stats/commonallplayers',
  'https://sports.core.api.espn.com/v2/sports/golf/leagues/pga/athletes?limit=1000',
  'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/9/roster?apikey=x',
  'http://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams',
  'https://fantasy.espn.com/apis/v3/games/ffl/seasons/2026/players',
]) ok(!H.isDataUrl(bad), `refused: ${bad}`);
calls = [];
await assert.rejects(H.getJson('https://www.espn.com/nba/player/_/id/3975/stephen-curry', { fetchImpl: fakeFetch }), /Not an allowed/); passed += 1;
ok(calls.length === 0, 'a refused URL never reaches the network');
for (const img of ['https://a.espncdn.com/i/headshots/nba/players/full/3975.png', 'https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/3975.png&w=350&h=254', H.mlbHeadshot(660271), 'https://assets.nhle.com/mugs/nhl/20262027/TOR/8476927.png']) ok(H.imageSourceOf(img), `image source: ${img}`);
for (const img of ['https://a.espncdn.com/i/teamlogos/nba/500/gs.png', 'https://evil.example/i/headshots/nba/players/full/1.png', 'https://a.espncdn.com/i/headshots/nba/players/full/1.png?x=1', 'https://assets.nhle.com/mugs/nhl/default-skater.png', 'https://cdn.nba.com/headshots/nba/latest/1040x760/201939.png']) ok(!H.imageSourceOf(img), `not a headshot source: ${img}`);

// ── 5. Lookup: index first, live ESPN fallback without the table ─────────────
const notInstalled = async () => { throw Object.assign(new Error('missing'), { code: 'not_installed', status: 503 }); };
H._test.LIVE.clear();
calls = [];
let r = await H.findHeadshot('Steph Curry', { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: notInstalled } });
ok(r.ok && r.source === 'espn-live' && r.best.name === 'Stephen Curry', 'no table: live ESPN search answers');
ok(calls.length === 1 && /site\.web\.api\.espn\.com\/apis\/common\/v3\/search\?query=steph%20curry/.test(calls[0].url), 'one public search GET');
const sent = calls[0].init.headers || {};
ok(sent['User-Agent'] === 'FrameUp-Headshots/1.0' && !/@|https?:/.test(sent['User-Agent']), 'generic User-Agent, no email / URL');
ok(!('Authorization' in sent) && !('Cookie' in sent) && calls[0].init.credentials === 'omit', 'unauthenticated GET: no auth, no cookies');
eq(r.best.url, 'https://a.espncdn.com/i/headshots/nba/players/full/3975.png', 'ESPN (CORS *) linked directly: no FrameUp egress');
ok(r.best.thumbUrl.startsWith('https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/3975.png&w=350'), 'small ESPN thumbnail for the picker');
ok(r.best.credit === 'Headshot: ESPN' && r.credit === 'Headshot: ESPN', 'credit returned');
eq(r.best.teamColors, ['#FDB927', '#1D428A'], 'team colours from the search result');
calls = [];
r = await H.findHeadshot("Warriors' Steph Curry", { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: notInstalled } });
ok(r.ok && r.best.name === 'Stephen Curry', "live: Warriors' Steph Curry");
ok(calls.length === 1 && /search\?query=steph%20curry&limit=10&type=player&sport=basketball&league=nba$/.test(calls[0].url), 'team prefix scoped the search to the NBA');
calls = [];
r = await H.findHeadshot('Steph Curry', { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: notInstalled } });
ok(r.ok && r.cached && calls.length === 0, 'live answers cached per instance');
r = await H.findHeadshot('SGA', { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: notInstalled } });
ok(r.ok && r.best.name === 'Shai Gilgeous-Alexander', 'live: SGA');
r = await H.findHeadshot('Zzzq Nobody', { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: notInstalled } });
ok(!r.ok && r.reason === 'not-found', 'not found is a clean miss');

// With the table: candidates come from Supabase (user's token, RLS), no ESPN call.
let restCalls = [];
const tableRest = async (path, opts) => { restCalls.push({ path, opts }); return [...tor, ...lad, curry, ...okc]; };
calls = [];
r = await H.findHeadshot('Steph Curry', { token: 'user-jwt', ctx: { fetchImpl: fakeFetch, restRequest: tableRest } });
ok(r.ok && r.source === 'index' && r.best.id === 'nba:3975' && calls.length === 0, 'index answers without ESPN');
ok(restCalls[0].opts.token === 'user-jwt' && !restCalls[0].opts.service, "read with the person's session (RLS), not the service role");
ok(/^frameup_headshots\?select=.*&or=\(/.test(restCalls[0].path) && decodeURIComponent(restCalls[0].path).includes('name_norm.ilike.*curry*') && decodeURIComponent(restCalls[0].path).includes('aliases.cs.{"steph curry"}'), 'name + alias filters');
r = await H.findHeadshot(tor[0].name, { token: 'user-jwt', ctx: { fetchImpl: fakeFetch, restRequest: tableRest } });
ok(r.ok && r.best.source === 'espn' && r.best.otherSources[0].source === 'nhl' && r.best.otherSources[0].url.startsWith('/api/headshots?img='), 'NHL alternate (no CORS) goes through the cached proxy');
const shoh = H.present({ ...lad[0], headshots: lad[0].headshots.filter(h => h.source === 'mlb') });
ok(shoh.source === 'mlb' && shoh.url.startsWith('https://img.mlbstatic.com/') && shoh.credit === 'Headshot: MLB', 'MLB (CORS *) linked directly when it is the only source');
const emptyRest = async () => [];
H._test.LIVE.clear();
calls = [];
r = await H.findHeadshot('Steph Curry', { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: emptyRest } });
ok(r.ok && r.source === 'espn-live-topup' && calls.length === 1, 'table without the player: live top-up');
const composed = H.toComposeHeadshot(r.best);
ok(composed.src === r.best.url && composed.person === 'Stephen Curry' && composed.cutout === true && composed.teamColors[0] === '#FDB927', 'composer shape (cut-out + team colours)');
const many = await H.findHeadshots([{ name: 'SGA' }, { name: 'Steph Curry', team: 'Warriors' }], { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: notInstalled } });
ok(many.length === 2 && many.every(m => m.ok), 'findHeadshots for grids / stat tables');
failWith = () => new Response('busy', { status: 503 });
H._test.LIVE.clear();
r = await H.findHeadshot('Steph Curry', { token: 't', ctx: { fetchImpl: fakeFetch, restRequest: notInstalled } });
ok(!r.ok && r.reason === 'source-unavailable', 'ESPN down: soft failure, never throws');
failWith = null;

// ── 6. Read API: auth, cache headers, image proxy ────────────────────────────
const verifyOk = async () => ({ ok: true, user: { email: 'a@essentiallysports.com' } });
const get = (q, ctx = {}, headers = { authorization: 'Bearer t' }) => api._test.handle({ httpMethod: 'GET', headers, queryStringParameters: q }, { fetchImpl: fakeFetch, restRequest: notInstalled, verifyEsUser: verifyOk, ...ctx });
let res = await api._test.handle({ httpMethod: 'GET', headers: {}, queryStringParameters: { name: 'Steph Curry' } }, { verifyEsUser: async () => ({ ok: false, statusCode: 401, error: 'Authentication required.' }) });
ok(res.statusCode === 401 && res.headers['Cache-Control'] === 'no-store', 'lookups need an ES session');
H._test.LIVE.clear();
res = await get({ name: 'Steph Curry' });
let body = JSON.parse(res.body);
ok(res.statusCode === 200 && body.best.name === 'Stephen Curry', 'GET /api/headshots?name=');
ok(res.headers['Cache-Control'] === 'private, max-age=3600' && /Authorization/.test(res.headers.Vary), 'lookup: browser cache only (behind a login), varies by session');
ok(!res.headers['CDN-Cache-Control'] && !res.headers['Vercel-CDN-Cache-Control'], 'lookup never cached at the shared edge');
res = await get({ name: 'Zzzq Nobody' });
ok(res.statusCode === 404 && res.headers['Cache-Control'] === 'private, max-age=600', 'a miss is cached briefly');
res = await get({ name: '' });
ok(res.statusCode === 400, 'empty name');
api._test.HITS.clear();
for (let i = 0; i < 60; i += 1) await get({ name: 'Steph Curry' });
res = await get({ name: 'Steph Curry' });
ok(res.statusCode === 429, 'per-person limit (60 a minute)');
api._test.HITS.clear();

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const nhlImg = 'https://assets.nhle.com/mugs/nhl/20262027/TOR/8476927.png';
calls = [];
res = await get({ img: nhlImg }, { fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } }); } }, {});
ok(res.statusCode === 200 && res.isBase64Encoded && Buffer.from(res.body, 'base64').equals(PNG), 'image proxy serves the bytes without a session (img tags)');
eq([res.headers['Cache-Control'], res.headers['CDN-Cache-Control'], res.headers['Vercel-CDN-Cache-Control']], ['public, max-age=86400, stale-while-revalidate=604800', 'public, max-age=2592000, stale-while-revalidate=604800', 'public, max-age=2592000, stale-while-revalidate=604800'], 'image: 1 day in the browser, 30 days at the edge');
ok(res.headers['Access-Control-Allow-Origin'] === '*' && /sandbox/.test(res.headers['Content-Security-Policy']) && res.headers['X-Content-Type-Options'] === 'nosniff', 'image: CORS for canvas, can never act as a page');
ok(calls[0].init.redirect === 'manual' && calls[0].init.credentials === 'omit' && calls[0].init.headers['User-Agent'] === 'FrameUp-Headshots/1.0', 'proxy: plain GET, redirects not followed');
res = await get({ img: nhlImg }, { fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://assets.nhle.com/mugs/nhl/default-skater.png' } }) }, {});
ok(res.statusCode === 404 && res.headers['Cache-Control'] === 'public, max-age=86400', 'generic silhouette redirect = no headshot');
calls = [];
for (const bad of ['https://evil.example/x.png', 'https://a.espncdn.com/i/teamlogos/nba/500/gs.png', 'http://assets.nhle.com/mugs/nhl/20262027/TOR/1.png', '']) {
  res = await get({ img: bad }, { fetchImpl: async (url) => { calls.push(url); return new Response(PNG); } }, {});
  ok(res.statusCode === 404, `proxy refuses ${bad || '(empty)'}`);
}
ok(calls.length === 0, 'refused image URLs never fetched (not an open proxy)');
res = await get({ img: nhlImg }, { fetchImpl: async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }) }, {});
ok(res.statusCode === 404, 'non-image answer refused');
res = await get({ img: nhlImg }, { fetchImpl: async () => new Response('x', { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(5 * 1024 * 1024) } }) }, {});
ok(res.statusCode === 413, 'size cap');

// ── 7. Sync: weekly, incremental, time-bounded, polite ──────────────────────
function fakeDb() {
  const db = { state: {}, rows: {}, writes: 0, deletes: [] };
  db.rest = async (path, opts = {}) => {
    ok(opts.service === true, 'sync writes with the service role');
    const [table] = path.split('?');
    if ((opts.method || 'GET') === 'GET' && table === 'frameup_headshots_sync') return Object.values(db.state).map(s => ({ ...s }));
    if (opts.method === 'POST' && table === 'frameup_headshots_sync') { for (const row of opts.body) db.state[row.league] = { ...(db.state[row.league] || {}), ...row }; return null; }
    if (opts.method === 'POST' && table === 'frameup_headshots') { db.writes += 1; for (const row of opts.body) db.rows[row.id] = row; return null; }
    if (opts.method === 'DELETE') { db.deletes.push(path); return null; }
    throw new Error(`unexpected ${opts.method} ${path}`);
  };
  return db;
}
// Only nba + nhl + mlb + atp in this run; fake clock advances 1 s per request.
let clock = Date.parse('2026-11-30T13:00:00Z');
const ctxFor = db => ({ fetchImpl: async (url, init) => { clock += 1000; return fakeFetch(url, init); }, now: () => clock, sleep: async () => {}, restRequest: db.rest });
let db = fakeDb();
calls = [];
let out = await sync._test.runSync({ league: 'nba', ctx: ctxFor(db), budgetMs: 50000 });
ok(out.ok && out.leagues[0].done && out.leagues[0].teams === 2, 'NBA: team list + every roster in one run');
ok(db.rows['nba:3975'] && db.rows['nba:3975'].team === 'Golden State Warriors' && db.rows['nba:3975'].team_colors[0] === '#FDB927', 'Curry indexed with team colours');
ok(db.state.nba.finished_at && db.state.nba.cursor === 0 && db.state.nba.teams === null, 'league pass recorded');
ok(calls.every(c => H.isDataUrl(c.url)) && calls.every(c => !c.init.headers.Authorization), 'sync: only public allow-listed GETs, no auth');
ok(db.deletes.length === 1 && /league=eq\.nba&last_seen=lt\./.test(db.deletes[0]), 'players gone for 180 days drop out');
// Weekly guard: run again the next day -> nothing due, no ESPN call.
clock += 86400000;
calls = [];
out = await sync._test.runSync({ league: 'nba', ctx: ctxFor(db) });
ok(out.ok && out.leagues.length === 0 && calls.length === 0, 'weekly guard: synced yesterday -> no calls');
clock += 7 * 86400000;
calls = [];
out = await sync._test.runSync({ league: 'nba', ctx: ctxFor(db), budgetMs: 50000 });
ok(out.leagues[0]?.done && calls.length === 3, 'a week later it syncs again');
// Time-bounded + resumable: a budget that only fits the team list and one roster.
db = fakeDb();
calls = [];
out = await sync._test.runSync({ league: 'nba', ctx: ctxFor(db), budgetMs: 4500 });
ok(out.stopped === 'budget' && db.state.nba.cursor === 1 && Array.isArray(db.state.nba.teams), 'stops on budget, cursor saved');
calls = [];
out = await sync._test.runSync({ league: 'nba', ctx: ctxFor(db), budgetMs: 50000 });
ok(out.leagues[0].done && calls.length === 1 && /teams\/25\/roster$/.test(calls[0].url), 'next run resumes at the saved team');
// NHL + MLB: official alternates fetched once per league pass + per team.
db = fakeDb();
calls = [];
out = await sync._test.runSync({ league: 'nhl', ctx: ctxFor(db), budgetMs: 50000 });
ok(out.leagues[0].alternates === 3 && Object.values(db.rows).every(row => row.headshots.some(h => h.source === 'nhl')), 'NHL alternates stored');
out = await sync._test.runSync({ league: 'mlb', ctx: ctxFor(db), budgetMs: 50000 });
ok(out.leagues[0].alternates === 3, 'MLB alternates stored');
out = await sync._test.runSync({ league: 'atp', ctx: ctxFor(db), budgetMs: 50000 });
ok(out.leagues[0].rows === 3 && db.state.atp.finished_at, 'tennis rankings in one GET');
// Polite: a pause between requests.
db = fakeDb();
const pauses = [];
await sync._test.runSync({ league: 'nba', ctx: { ...ctxFor(db), sleep: async ms => { pauses.push(ms); } }, budgetMs: 50000 });
ok(pauses.length === 2 && pauses.every(ms => ms >= 300), 'one request at a time with a 300 ms pause');
// Errors: five in a row stop the run and keep the cursor.
db = fakeDb();
db.state.nba = { league: 'nba', cursor: 0, teams: null };
const failing = { ...ctxFor(db), fetchImpl: async url => { calls.push({ url, init: {} }); return /roster$/.test(url) ? new Response('limit', { status: 429 }) : fakeFetch(url, {}); } };
H.LEAGUES.zz = { path: 'basketball/nba', kind: 'roster', teams: 'espn', days: 7 };
const before = ROUTES.length;
ROUTES.unshift([/basketball\/nba\/teams\?limit=1000$/, { sports: [{ leagues: [{ teams: Array.from({ length: 8 }, (_, i) => ({ team: { id: String(100 + i), displayName: `T${i}` } })) }] }] }]);
out = await sync._test.runSync({ league: 'nba', ctx: failing, budgetMs: 50000 });
ok(out.stopped === 'errors' && db.state.nba.cursor === 4 && !db.state.nba.finished_at, 'five errors in a row: stop, keep the cursor');
ROUTES.shift();
delete H.LEAGUES.zz;
ok(ROUTES.length === before, 'routes restored');
// Before the migration: no ESPN calls at all.
calls = [];
out = await sync._test.runSync({ ctx: { ...ctxFor(db), restRequest: notInstalled } });
ok(!out.ok && out.reason === 'not_installed' && calls.length === 0, 'no table: the sync does nothing');
// Handler: CRON_SECRET like the budget watch.
const oldSecret = process.env.CRON_SECRET;
delete process.env.CRON_SECRET;
ok((await sync.handler({ httpMethod: 'GET', headers: {} })).statusCode === 503, 'sync off without CRON_SECRET');
process.env.CRON_SECRET = 'test-secret';
ok((await sync.handler({ httpMethod: 'GET', headers: { authorization: 'Bearer nope' } })).statusCode === 401, 'wrong secret refused');
ok(sync._test.cronAuthorized({ authorization: 'Bearer test-secret' }), 'right secret accepted');
if (oldSecret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = oldSecret;

// ── 8. Wiring: cron piggyback, adapters, vercel.json, migration ──────────────
const watch = read('netlify/functions/ai-budget-watch.js');
ok(/require\('\.\/headshots-sync\.js'\)\.runSync\(\{ budgetMs: Math\.min\(45000/.test(watch), 'rides the daily ai-budget-watch cron, time-bounded');
const vercel = JSON.parse(read('vercel.json'));
ok(vercel.crons.length === 3 && !vercel.crons.some(c => /headshots/.test(c.path)), 'no new cron');
ok(vercel.functions['api/headshots.js'].maxDuration === 15 && vercel.functions['api/headshots-sync.js'].maxDuration === 60, 'function limits');
ok(/netlify\/functions\/headshots\.js/.test(read('api/headshots.js')) && /netlify\/functions\/headshots-sync\.js/.test(read('api/headshots-sync.js')), 'Vercel adapters');
const sql = read('supabase/migrations/20261201000000_frameup_headshots.sql');
ok(/NOT APPLIED/.test(sql) && /enable row level security/.test(sql) && /is_es_designer_domain_user\(\)/.test(sql), 'migration: RLS, ES staff read, not applied');
ok(/gin \(name_norm (?:extensions\.)?gin_trgm_ops\)/.test(sql) && /gin \(aliases\)/.test(sql) && /\(league, last_seen desc\)/.test(sql), 'indexes on name, alias, league');
ok(!/storage\.objects|storage\.buckets/.test(sql) && !/bytea/.test(sql), 'no Storage, no image bytes');
ok(!/insert|update|delete/i.test(sql.match(/create policy[\s\S]*?;/g).join(' ').replace(/for select/g, '')), 'only a read policy (service role writes)');

// ── 9. Browser helper + editor picker ────────────────────────────────────────
eq(browser.backdrop(['#FDB927', '#1D428A']).base, '#FDB927', 'team primary as the tile');
eq(browser.backdrop(['#FFFFFF', '#00205B']).base, '#00205B', 'near-white primary -> secondary');
ok(browser.backdrop([]).base === '#1A1A2E', 'no colours -> neutral navy (never transparent)');
eq(browser.creditLine({ credit: 'Headshot: ESPN' }), 'Headshot: ESPN', 'credit line');
const fetched = [];
globalThis.ESAuth = undefined;
const fakeRoot = { ESAuth: { fetchWithAuth: async url => { fetched.push(url); return new Response(JSON.stringify({ ok: true, best: { name: 'Stephen Curry', url: 'https://a.espncdn.com/i/headshots/nba/players/full/3975.png' }, alternates: [] }), { status: 200 }); } } };
// The UMD factory reads `self`; run the browser module against a fake window.
const vm = await import('node:vm');
const sandbox = { self: fakeRoot, URLSearchParams, Response, Map, Promise };
vm.runInNewContext(read('frameup-headshots.js'), sandbox);
const found = await fakeRoot.FrameUpHeadshots.search('Steph Curry', { team: 'Warriors' });
ok(found.ok && found.results[0].name === 'Stephen Curry' && fetched[0] === '/api/headshots?name=Steph+Curry&team=Warriors', 'browser search goes through the signed-in fetch');
await fakeRoot.FrameUpHeadshots.search('Steph Curry', { team: 'Warriors' });
ok(fetched.length === 1, 'browser caches per page session');
const html = read('index.html');
ok(/<script src="frameup-headshots\.js\?v=20261130-hs1"><\/script>/.test(html), 'script tag with cache key');
ok(/data-image-search-source="headshots"/.test(html) && /data-image-search-source="pool"/.test(html), 'Headshots source next to the ES Image Pool');
ok(/FrameUpHeadshots\.toPhoto\(result/.test(html) && /ai-image-picker-credit/.test(html), 'picker places it on team colour and shows the credit');

console.log(`test-headshots: ${passed} checks passed`);

{
  // Owner decision 2026-11-30: ESPN only by default.
  const saved = process.env.HEADSHOT_SOURCES;
  delete process.env.HEADSHOT_SOURCES;
  assert.deepEqual([...H.enabledSources()], ['espn'], 'default sources: ESPN only');
  assert.deepEqual([...H.enabledSources({ HEADSHOT_SOURCES: 'espn,mlb' })].sort(), ['espn', 'mlb'], 'HEADSHOT_SOURCES turns a source on');
  const src = read('netlify/functions/headshots-sync.js');
  assert.ok(/enabledSources\(\)\.has\(H\.LEAGUES\[key\]\.alt\)/.test(src), 'the sync skips MLB / NHL rosters unless enabled');
  const res = await api.handler({ httpMethod: 'GET', queryStringParameters: { img: 'https://assets.nhle.com/mugs/nhl/20252026/EDM/8478402.png' }, headers: {} });
  assert.equal(res.statusCode, 404, 'the proxy refuses a disabled source');
  process.env.HEADSHOT_SOURCES = saved;
  console.log('headshots: ESPN-only default ok');
}
