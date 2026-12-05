#!/usr/bin/env node
// Brief intelligence (netlify/functions/_brief-intent.js) in Generate and
// Design from a brief. Owner, 2026-11-28: "make a listicle of 7 people top 7
// nfl players currently" came back as a Cover with an empty black photo and a
// note saying "swap in the list once…". This covers the whole class:
//   1. reading the ask: format, N, sport, subjects, timeframe, family lock
//   2. research: one web check (mocked), cached, its facts in the prompt and
//      the fact-check corpus, cost reported
//   3. the self-check: wrong template, wrong N, placeholder / "swap in" text,
//      empty photo slots; the design rebuilt from research when the writer
//      misses the ask; the cheap critic
//   4. a verified photo per list row (caption check, no paid vision)
//   5. Design from a brief end to end (mocked) for the owner's prompt and six
//      more briefs; Generate end to end (mocked) for the owner's prompt
// Every network call is mocked: no AI, no Supabase, no ES, no web.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fnDir = path.join(root, 'netlify/functions');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

const OWNER = 'make a listicle of 7 people top 7 nfl players currently';
const NOW = new Date('2026-11-28T15:00:00Z');
const NFL7 = [
  ['Lamar Jackson', 'Baltimore Ravens', '3,120 YDS, 27 TD'],
  ['Josh Allen', 'Buffalo Bills', '2,980 YDS, 25 TD'],
  ['Saquon Barkley', 'Philadelphia Eagles', '1,210 RUSH YDS'],
  ["Ja'Marr Chase", 'Cincinnati Bengals', '1,104 REC YDS'],
  ['Patrick Mahomes', 'Kansas City Chiefs', '2,870 YDS, 22 TD'],
  ['Myles Garrett', 'Cleveland Browns', '12.5 SACKS'],
  ['Justin Jefferson', 'Minnesota Vikings', '1,050 REC YDS'],
];
const RESEARCH_LIST = n => ({
  confidence: 'high', asOf: '2026-11-27', title: 'Top NFL Players',
  items: NFL7.slice(0, n).map(([name, team, value], i) => ({ rank: i + 1, name, team, value })),
  sources: [{ url: 'https://www.nfl.com/news/power-rankings-week-13', title: 'Power rankings' }],
});
const QBS = [['Lamar Jackson', 'Baltimore Ravens', '3,120 YDS'], ['Josh Allen', 'Buffalo Bills', '2,980 YDS'], ['Patrick Mahomes', 'Kansas City Chiefs', '2,870 YDS'], ['Joe Burrow', 'Cincinnati Bengals', '2,800 YDS'], ['Jalen Hurts', 'Philadelphia Eagles', '2,600 YDS']];
const H2H = {
  confidence: 'high', asOf: '2026-11-27',
  players: [
    { name: 'Patrick Mahomes', team: 'Kansas City Chiefs', stats: [{ value: '2,870', label: 'YDS' }, { value: '22', label: 'TD' }, { value: '6', label: 'INT' }, { value: '101.2', label: 'RTG' }] },
    { name: 'Josh Allen', team: 'Buffalo Bills', stats: [{ value: '2,980', label: 'YDS' }, { value: '25', label: 'TD' }, { value: '5', label: 'INT' }, { value: '104.8', label: 'RTG' }] },
  ],
  sources: [{ url: 'https://www.espn.com/nfl/stats', title: 'NFL stats' }],
};
const KELCE_QUOTE = 'I still love this game, and I am not ready to walk away from it yet';
const QUOTE = { confidence: 'high', asOf: '2026-11-20', quote: { text: KELCE_QUOTE, speaker: 'Travis Kelce', date: '2026-11-20', url: 'https://www.espn.com/nfl/story/kelce' }, sources: [{ url: 'https://www.espn.com/nfl/story/kelce', title: 'Kelce on retirement' }] };

// Signed-in test user (before any function module loads and keeps its import).
const authPath = path.join(fnDir, '_supabase-auth.js');
const realAuth = require(authPath);
require.cache[authPath].exports = {
  ...realAuth,
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }),
};

// ─── 1. Reading the ask ────────────────────────────────────────────────────
const I = require(path.join(fnDir, '_brief-intent.js'));
{
  const read = brief => I.readIntent(brief, { now: NOW });
  const owner = read(OWNER);
  eq([owner.format, owner.locked, owner.n, owner.sport, owner.timeframe, owner.season], ['listicle', true, 7, 'NFL', 'current', '2026'], 'owner prompt: a locked listicle of 7, NFL, this season');
  ok(owner.needs.includes('items') && owner.subjects.length === 0, 'owner prompt: the list needs research; no single person');
  eq(owner.esQuery, 'nfl', 'owner prompt: ES search looks for the topic, not the instruction words ("listicle top" before)');
  eq(I.lockTypes(owner, []), ['listicle-type-2', 'listicle-type-1'], 'owner prompt: the family is locked to the two list templates');
  ok(!I.lockTypes(owner, []).includes('cover'), 'owner prompt: never a Cover');
  const qbs = read('top 5 QBs this season');
  eq([qbs.format, qbs.n, qbs.sport, qbs.position, qbs.timeframe], ['listicle', 5, 'NFL', 'QB', 'current'], 'top 5 QBs: a list of 5 NFL quarterbacks');
  eq(I.listTitle(qbs), 'Top 5 NFL QBs\nRight Now', 'top 5 QBs: the title');
  const h2h = read('Mahomes vs Allen');
  eq([h2h.format, h2h.locked, h2h.subjects], ['comparison', true, ['Mahomes', 'Allen']], 'Mahomes vs Allen: a comparison of two');
  ok(h2h.needs.includes('h2h-stats'), 'Mahomes vs Allen: needs both stat lines');
  const quote = read('a quote from Kelce on retirement');
  eq([quote.format, quote.locked, quote.subjects], ['quote', true, ['Kelce']], 'Kelce quote: a quote family');
  ok(quote.needs.includes('quote'), 'Kelce quote: needs the exact words');
  const result = read('Chiefs 31-28 win');
  eq([result.format, result.locked, result.needs], ['result', true, []], 'Chiefs 31-28: a result, no research needed');
  ok(/chiefs/i.test(result.team) && result.sport === 'NFL', 'Chiefs 31-28: the team and league');
  const news = read('Travis Kelce announces his retirement from the NFL');
  eq([news.format, news.locked, I.family(news).primary], ['announcement', false, ['cover']], 'announcement: Cover is the right answer');
  const pasted = read('Top rushers so far\n1. Saquon Barkley - 1,210 YDS\n2. Derrick Henry - 1,100 YDS\n3. Jahmyr Gibbs - 1,050 YDS\n4. Bijan Robinson - 990 YDS');
  eq([pasted.format, pasted.locked, pasted.n, pasted.needs], ['listicle', true, 4, []], 'pasted ranking: a list of its own 4 rows, nothing to research');
  eq(pasted.pasted.rows.map(r => r.cells[0]), ['Saquon Barkley', 'Derrick Henry', 'Jahmyr Gibbs', 'Bijan Robinson'], 'pasted ranking: names kept in order');
  eq(read('Angel Reese 30 PTS 16 REB 3 AST in the Dream win').sport, 'WNBA', 'a person\'s first name is never read as a team (Angel Reese is not the Angels)');
  eq(read('Caitlin Clark is changing the WNBA forever').locked, false, 'a plain headline locks nothing');
  eq(I.seasonFor('NBA', NOW), '2026-27', 'NBA season label');
  eq(I.seasonFor('NFL', new Date('2027-01-10T00:00:00Z')), '2026', 'NFL playoffs still count as the 2026 season');
  eq(I.lockTypes(owner, ['cover', 'listicle-type-1']), ['listicle-type-1'], 'the editor\'s own picks win where they overlap the family');
  eq(I.lockTypes(owner, ['cover']), ['cover'], 'the editor\'s picks stand when they do not overlap');
}

// ─── 2. Research (web, mocked) ─────────────────────────────────────────────
{
  I._test.RESEARCH_CACHE.clear();
  const intent = I.readIntent(OWNER, { now: NOW });
  const calls = [];
  const aiWebResearch = async args => { calls.push(args); return { text: `Here you go:\n${JSON.stringify(RESEARCH_LIST(7))}`, urls: [{ url: 'https://www.espn.com/nfl/rankings', title: 'ESPN' }], searches: 2, model: 'anthropic/claude-haiku-5.5', cost: 0.023 }; };
  const web = await I.researchGaps(intent, { aiWebResearch, track: { feature: 'design-research' }, now: NOW });
  eq(calls.length, 1, 'research: one web call');
  eq(calls[0].tier, 'best', 'research: the best Claude tier with web search (owner directive 2026-11-29)');
  ok(calls[0].maxCostUsd <= 0.25 && calls[0].maxUses <= 3, 'research: capped per call');
  ok(/top 7 NFL players/i.test(calls[0].prompt) && /2026 season/.test(calls[0].prompt), 'research: asks for the current top 7');
  eq(web.items.map(i => i.name), NFL7.map(r => r[0]), 'research: seven real names, in order');
  ok(web.sources.some(s => /nfl\.com/.test(s.url)) && web.useful && web.cost === 0.023, 'research: sources, useful, cost');
  const again = await I.researchGaps(intent, { aiWebResearch, now: NOW });
  ok(calls.length === 1 && again.cached && again.cost === 0, 'research: the same brief is cached ($0)');
  const text = I.researchText(web, intent);
  ok(/1\. Lamar Jackson \(Baltimore Ravens\) - 3,120 YDS, 27 TD/.test(text.digest) && /Season: 2026/.test(text.corpus), 'research: facts for the prompt and the fact check');
  ok(/nfl\.com/.test(I.researchNote(intent, web)), 'research: the note cites where the facts came from');
  const failed = await I.researchGaps({ ...intent, n: 6 }, { aiWebResearch: async () => { throw new Error('timeout'); }, now: NOW });
  ok(failed.failed && failed.cost === 0, 'research: a failed web call never throws');
  ok(/did not answer/.test(I.researchNote(intent, failed)), 'research: a failed check says so');
  eq(await I.researchGaps(I.readIntent('Chiefs 31-28 win', { now: NOW }), { aiWebResearch, now: NOW }), null, 'research: nothing to look up for a result the brief states');
}

// ─── 3. Building and checking ──────────────────────────────────────────────
{
  const intent = I.readIntent(OWNER, { now: NOW });
  const web = { ...I.normaliseResearch(RESEARCH_LIST(7)), useful: true };
  const built = I.buildFromResearch(intent, web);
  eq(built.postType, 'listicle-type-2', 'build: a Ranked List');
  eq(built.fields.rows.length, 7, 'build: exactly 7 rows');
  eq(built.fields.title, 'Top 7 NFL Players\nRight Now', 'build: the title');
  ok(built.fields.rows.every(r => r.entity && r.team && r.subtitle && r.subtitle.length <= 28 && r.entity.length <= 26), 'build: every row filled within limits');
  const GEN = require(path.join(fnDir, 'es-generate.js'))._test;
  ok(!GEN.checkFields(built.postType, built.fields).error, 'build: passes the template limits');
  const cover = { postType: 'cover', fields: { pills: ["NFL'S BEST", '7 RIGHT NOW'] }, why: 'Swap in the list once the names are confirmed', photo: null };
  const check = I.checkDesigns([cover], intent, { photoOf: d => Boolean(d.photo) });
  const codes = check.problems.map(p => p.code).sort();
  eq(codes, ['empty-photo', 'family', 'first'], 'check: the owner\'s Cover fails three ways (template, first, empty photo)');
  ok(I.isPunt(cover.why) && I.cleanWhy(cover.why, 'cover') === 'A headline over a photo', 'check: its "swap in" note is a punt and is replaced');
  const short = { postType: 'listicle-type-2', fields: { title: 'Top 7', rows: built.fields.rows.slice(0, 5) }, listicle: { rows: built.fields.rows.slice(0, 5) } };
  ok(I.checkDesigns([short], intent).problems.some(p => p.code === 'count'), 'check: 5 rows for a top 7 fails');
  ok(I.checkDesigns([built], intent).ok, 'check: the built list passes');
  for (const bad of ['TBD', 'Player 1', 'Add the list here', '[NAME]', 'Lorem ipsum', 'swap out later']) {
    ok(!I.checkDesigns([{ postType: 'cover', fields: { pills: [bad] }, photo: {} }], { format: 'open' }).ok, `check: "${bad}" is a placeholder`);
  }
  ok(I.checkDesigns([{ postType: 'cover', fields: { pills: ['Can Anyone', 'Stop Him?'] }, photo: {} }], { format: 'open' }).ok, 'check: a real hook passes');
  ok(I.checkDesigns([], intent, { notes: ['Swap in the list once it is ready'] }).problems.some(p => p.code === 'note'), 'check: a note that hands work back is caught');
  eq(I.orderByIntent([cover, built], intent).map(d => d.postType), ['listicle-type-2'], 'order: a locked ask drops off-family designs');
  const h2h = I.buildFromResearch(I.readIntent('Mahomes vs Allen', { now: NOW }), I.normaliseResearch(H2H));
  ok(h2h.postType === 'stats-double-ent' && !GEN.checkFields(h2h.postType, h2h.fields).error, 'build: Head-to-Head from research passes the limits');
  const q = I.buildFromResearch(I.readIntent('a quote from Kelce on retirement', { now: NOW }), I.normaliseResearch(QUOTE));
  ok(q.postType === 'long-quote' && q.fields.text === KELCE_QUOTE, 'build: the exact quote');
  const paste = I.buildFromResearch(I.readIntent('Top rushers\n1. Saquon Barkley - 1,210 YDS\n2. Derrick Henry - 1,100 YDS\n3. Jahmyr Gibbs - 1,050 YDS', { now: NOW }), null);
  eq(paste.postType, 'listicle-type-1', 'build: a pasted list with values is a Rankings Table');
  eq(paste.fields.rows.map(r => r.metric2), ['1,210 YDS', '1,100 YDS', '1,050 YDS'], 'build: a pasted list keeps its values');
  // Critic (light tier, mocked).
  const seen = [];
  const verdict = await I.critic(OWNER, cover, intent, { aiText: async args => { seen.push(args); return { text: '{"ok": false, "problem": "a Cover, not a list of 7"}', cost: 0.00004 }; } });
  ok(!verdict.ok && seen[0].tier === 'light' && /7 items/.test(seen[0].messages[0].content), 'critic: the light tier flags the Cover');
  ok((await I.critic(OWNER, built, intent, { aiText: async () => { throw new Error('down'); } })).ok, 'critic: a failed critic never blocks (code checks stand)');
  // Row photos: caption-checked ES photos or stored cut-outs, never paid vision.
  const asked = [];
  const findPhotos = async (args, ctx) => {
    asked.push({ args, ctx });
    if (/Garrett/.test(args.person)) return { ok: true, photos: [{ url: '/api/es-image-search?image=x', sourceUrl: 'https://image-cdn.essentiallysports.com/x.jpg', verified: false, kind: 'action' }] };
    if (/Mahomes/.test(args.person)) return { ok: true, photos: [], cutouts: [{ url: 'https://store.example.com/cutouts/mahomes.png' }] };
    return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${encodeURIComponent(args.person)}`, sourceUrl: 'https://image-cdn.essentiallysports.com/p.jpg', verified: true, kind: 'portrait', title: args.person }] };
  };
  const rows = await I.rowPhotos(built.fields.rows, { findPhotos, sport: 'NFL' });
  eq(asked.length, 7, 'row photos: one lookup per row');
  ok(asked.every(a => a.ctx.deps.verify === null && a.ctx.deps.vision === null), 'row photos: the paid vision check is skipped');
  ok(asked.every(a => a.args.teams.length === 1), 'row photos: each with the row\'s team (right-person evidence)');
  eq(rows.found, 6, 'row photos: six verified, the unverified one left empty');
  ok(rows.rows.find(r => /Mahomes/.test(r.entity)).photo.cutout, 'row photos: a stored cut-out wins');
  ok(!rows.rows.find(r => /Garrett/.test(r.entity)).photo, 'row photos: an unverified photo is never used');
}

// ─── 4. Design from a brief, end to end (mocked) ───────────────────────────
for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'ES_MCP_ACCESS_TOKEN', 'ES_MCP_REFRESH_TOKEN', 'ES_MCP_CLIENT_ID', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'GENERATE_AI']) delete process.env[name];
process.env.AI_GATEWAY_API_KEY = 'gw-test';
let mySpend = 0;
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
// Generate's Gateway calls (section 5) are answered by `gateway`; the brief
// server's AI goes through its deps (mocked below).
let gateway = null;
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: mySpend, by_feature: {}, calls: 1 }]);
  if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
  if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
  if (href.includes('/rest/v1/')) return reply(200, []);
  if (href.includes('/wp-json/wp/v2/')) return reply(200, []);
  if (href.startsWith('https://ai-gateway.vercel.sh/') && gateway) return gateway(href, options);
  if (href.startsWith('https://ai-gateway.vercel.sh/')) throw new Error('stop: a real AI call was attempted');
  throw new Error(`offline in tests: ${href}`);
};
const quiet = { error: console.error, warn: console.warn };
console.error = () => {};
console.warn = () => {};
const Brief = require(path.join(fnDir, 'brief-design.js'));
const T = Brief._test;
const call = async body => {
  const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
let aiQueue = [];
let aiCalls = [];
let lightCalls = [];
let webCalls = [];
let webReply = null;
let photoCalls = [];
T.deps.aiText = async args => {
  aiCalls.push(args);
  const next = aiQueue.shift();
  if (!next) throw new Error('no mock reply left');
  return { text: JSON.stringify(next), cost: 0.0012, model: 'anthropic/claude-haiku-5.5' };
};
T.deps.aiLight = async args => { lightCalls.push(args); return { text: '{"ok": true, "problem": ""}', cost: 0.00003 }; };
T.deps.aiWebResearch = async args => { webCalls.push(args); if (!webReply) throw new Error('no web reply'); return { text: JSON.stringify(webReply), urls: [], searches: 2, model: 'anthropic/claude-haiku-5.5', cost: 0.022 }; };
T.deps.esCoverage = async () => ({ articles: [] });
T.deps.findHeadshot = async () => ({ ok: false, reason: 'not-found' }); // headshots stay offline in tests
T.deps.findPhotos = async (args, ctx) => {
  photoCalls.push({ args, ctx });
  const who = args.person || args.team || args.query || '';
  return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${encodeURIComponent(who)}`, sourceUrl: `https://image-cdn.essentiallysports.com/${encodeURIComponent(who)}.jpg`, title: who, verified: true, kind: 'portrait' }], cutouts: [] };
};
const reset = () => { aiQueue = []; aiCalls = []; lightCalls = []; webCalls = []; webReply = null; photoCalls = []; mySpend = 0; I._test.RESEARCH_CACHE.clear(); };
const OWNER_COVER = { template: 'cover', why: 'Swap in the list once the names are confirmed', layout: 'stagger', fields: { pills: ["NFL'S BEST", '7 RIGHT NOW'] } };
const allRows = o => [...(o?.listicle?.rows || []), ...(o?.carousel || []).flatMap(c => c.option?.listicle?.rows || [])];
const allText = body => JSON.stringify(body.options) + JSON.stringify(body.notes);
const listOf = (n, rows = NFL7) => ({ template: 'listicle-type-2', why: `The top ${n} right now`, fields: { title: `Top ${n} NFL Players\nRight Now`, rows: rows.slice(0, n).map(([name, team, value], i) => ({ rank: String(i + 1), entity: name, subtitle: value, team })) } });

{
  // The owner's exact prompt, and the writer repeats the old mistake (a Cover
  // with a "swap in" note): the self-check drops it and builds the list.
  reset();
  webReply = RESEARCH_LIST(7);
  aiQueue.push({ subject: '', sport: 'NFL', team: '', options: [OWNER_COVER] });
  aiQueue.push({ options: [OWNER_COVER] }); // the repair round (if it runs) repeats it
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: OWNER });
  eq(status, 200, 'owner: 200');
  eq(webCalls.length, 1, 'owner: one web check');
  eq(webCalls[0].track.feature, 'design-research', 'owner: logged under its own feature name');
  // Speed (2026-11-29): the writer runs beside the web check, not after it; the
  // list is then built from the research (the writer is the fallback).
  ok(!/Ranking \(7, in order/.test(aiCalls[0].messages[0].content), 'owner: the writer runs beside the web check (it does not wait for it)');
  ok(/listicle of exactly 7 items/.test(aiCalls[0].messages[0].content), 'owner: the writer is told the ask');
  ok(/never the answer to a list/.test(aiCalls[0].system), 'owner: the system rules forbid a Cover for a list');
  const first = body.options[0];
  ok(['listicle-type-1', 'listicle-type-2'].includes(first.template), 'owner: a listicle leads');
  // 2026-12-04: at most 5 entries a slide, so the seven are a carousel of 4 + 3.
  const all = [...first.listicle.rows, ...(first.carousel || []).flatMap(c => c.option.listicle.rows)];
  eq(first.listicle.rows.length, 4, 'owner: 4 rows on slide 1 (max 5 a slide)');
  eq(first.carousel?.length, 1, 'owner: the rest on slide 2');
  eq(all.map(r => r.entity), NFL7.map(r => r[0]), 'owner: the real seven, in order');
  ok(all.every(r => r.team), 'owner: every row has its team (team colours)');
  ok(!body.options.some(o => o.template === 'cover'), 'owner: no Cover');
  ok(!I.PLACEHOLDER_RE.test(allText(body)), 'owner: no placeholder or "swap in" text anywhere');
  eq(photoCalls.filter(c => c.ctx?.deps?.verify === null).length, 7, 'owner: a photo looked up for each of the 7 rows');
  ok(all.every(r => r.photo?.url), 'owner: every row carries its verified photo');
  eq(first.rowPhotos, { rows: 7, found: 7, headshots: 0 }, 'owner: row photo count');
  ok(body.intent.format === 'listicle' && body.intent.locked && body.intent.rebuilt, 'owner: the reply says what was read and that the list was rebuilt');
  ok(body.notes.some(n => /checked on the web/.test(n)), 'owner: the note says the facts were checked, not "swap in"');
  ok(body.costUsd > 0.02 && body.costUsd < 0.03, `owner: cost per run reported (${body.costUsd})`);
}

{
  // The writer gets it right: its listicle is kept (no rebuild).
  reset();
  webReply = RESEARCH_LIST(7);
  aiQueue.push({ subject: '', sport: 'NFL', options: [listOf(7)] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: OWNER });
  ok(body.options[0].source === 'ai' && !body.intent.rebuilt && allRows(body.options[0]).length === 7, 'owner: a right answer from the writer is kept as written');
  ok(lightCalls.some(c => /check one planned sports social post/.test(c.system)), 'owner: the cheap critic looked at it');
}

{
  // The web check fails: the writer's own list still ships (complete, no
  // numbers it can't source), with a note to confirm the names.
  reset();
  aiQueue.push({ subject: '', sport: 'NFL', options: [{ template: 'listicle-type-2', why: 'Top 7 now', fields: { title: 'Top 7 NFL Players\nRight Now', rows: NFL7.map(([name, team], i) => ({ rank: String(i + 1), entity: name, subtitle: team, team })) } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: OWNER });
  eq(allRows(body.options[0]).length, 7, 'no web: still a complete list of 7');
  ok(body.notes.some(n => /confirm|Check the names/i.test(n)), 'no web: low confidence is said in the note');
}

{
  // The BRIEF-UI screenshot: a good list whose note punts ("swap in the list
  // once the editors confirm the final order"). The design stays, the note
  // is replaced; every option says how sure it is; long briefs are kept.
  reset();
  webReply = RESEARCH_LIST(7);
  aiQueue.push({ subject: '', sport: 'NFL', options: [{ ...listOf(7), why: 'Top 7 for now; swap in the list once the editors confirm the final order' }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: OWNER });
  eq(allRows(body.options[0]).length, 7, 'punt note: the list itself is kept');
  ok(!I.isPunt(body.options[0].why) && !/swap in|editors confirm/i.test(JSON.stringify(body)), 'punt note: the "swap in ... once the editors confirm" note never ships');
  ok(body.options.every(o => ['high', 'medium', 'low'].includes(o.confidence)), 'every option carries a confidence');
  ok(I.isPunt('Use this once the lineup is set') && !I.isPunt('Check the names before posting.'), 'punt gate: hand-backs caught, real advice kept');
  // (Raised to 12,000 so a multi-post doc fits; the box allows 12,000 too.)
  eq(T.cleanBrief('x'.repeat(12500)).length, 12000, 'briefs are kept up to 12,000 characters (the box allows 12,000)');
}

{
  // "top 5 QBs this season".
  reset();
  webReply = { confidence: 'high', asOf: '2026-11-27', items: QBS.map(([name, team, value], i) => ({ rank: i + 1, name, team, value })), sources: [{ url: 'https://www.espn.com/nfl/qbr', title: 'QBR' }] };
  aiQueue.push({ subject: '', sport: 'NFL', options: [listOf(5, QBS)] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: 'top 5 QBs this season' });
  ok(/top 5 NFL quarterbacks/i.test(webCalls[0].prompt), 'QBs: research asks for quarterbacks');
  eq(body.options[0].listicle.rows.map(r => r.entity), QBS.map(q => q[0]), 'QBs: five quarterbacks in order');
  ok(!body.options.some(o => o.template === 'cover'), 'QBs: no Cover');
}

{
  // "Mahomes vs Allen": the writer only offers a Cover; Head-to-Head is built
  // from this season's numbers and leads.
  reset();
  webReply = H2H;
  aiQueue.push({ subject: 'Patrick Mahomes', sport: 'NFL', team: 'Kansas City Chiefs', options: [{ template: 'cover', why: 'A rivalry hook', fields: { pills: ['Mahomes Or Allen?'] } }] });
  aiQueue.push({ options: [] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: 'Mahomes vs Allen' });
  eq(body.options[0].template, 'stats-double-ent', 'vs: Head-to-Head leads');
  eq(body.options[0].fields.a.stats.map(s => s.label), ['YDS', 'TD', 'INT', 'RTG'], 'vs: the same four labels');
  eq(body.options[0].fields.b.stats.map(s => s.value), ['2,980', '25', '5', '104.8'], 'vs: Allen\'s real numbers');
  ok(body.options.slice(1).every(o => ['stats-double-ent', 'double-entity-quote', 'cover'].includes(o.template)), 'vs: only the comparison family');
}

{
  // "a quote from Kelce on retirement": only his exact words.
  reset();
  webReply = QUOTE;
  aiQueue.push({ subject: 'Travis Kelce', sport: 'NFL', team: 'Kansas City Chiefs', options: [{ template: 'long-quote', why: 'His own words', fields: { text: KELCE_QUOTE } }, { template: 'cover', why: 'Headline', fields: { pills: ['Kelce Speaks'] } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: 'a quote from Kelce on retirement' });
  eq(body.options[0].template, 'long-quote', 'quote: a quote leads');
  eq(body.options[0].fields.text, KELCE_QUOTE, 'quote: the exact words');
  ok(body.options[0].template !== 'cover', 'quote: a Cover never leads a quote brief (it may follow as a second option in the brief box)');
  ok(photoCalls.some(c => /Kelce/.test(c.args.person || '')), 'quote: a photo of Kelce is looked up');
  ok(body.photos.length > 0, 'quote: the photo slot is filled');
}

{
  // "Chiefs 31-28 win": the score card leads; no web check (the brief says it).
  reset();
  aiQueue.push({ subject: 'Kansas City Chiefs', sport: 'NFL', team: 'Kansas City Chiefs', options: [{ template: 'cover', why: 'Headline', fields: { pills: ['Chiefs Survive'] } }, { template: 'team-record', why: 'The score', fields: { record: '31-28', subline: 'FINAL' } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: 'Chiefs 31-28 win' });
  eq(webCalls.length, 0, 'result: no web check needed');
  eq(body.options[0].template, 'team-record', 'result: Team Record / Score leads');
  eq(body.options[0].fields.record, '31-28', 'result: the score as written');
  ok(body.photos.length > 0, 'result: the photo slot is filled (team photo)');
}

{
  // An announcement: a Cover is the right answer.
  reset();
  aiQueue.push({ subject: 'Travis Kelce', sport: 'NFL', team: 'Kansas City Chiefs', options: [{ template: 'cover', why: 'Big news', fields: { pills: ['Travis Kelce', 'Retires'] } }, { template: 'cover', why: 'A question', fields: { pills: ['End Of An Era?'] } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: 'Travis Kelce announces his retirement from the NFL' });
  eq(body.options[0].template, 'cover', 'announcement: a Cover leads');
  eq(webCalls.length, 0, 'announcement: nothing to research');
  ok(body.photos.length > 0 && photoCalls[0].args.person === 'Travis Kelce', 'announcement: his verified photo');
}

{
  // A pasted ranking, even in free mode: the list exactly as pasted.
  reset();
  mySpend = 55;
  const brief = 'Top rushers so far\n1. Saquon Barkley - 1,210 YDS\n2. Derrick Henry - 1,100 YDS\n3. Jahmyr Gibbs - 1,050 YDS\n4. Bijan Robinson - 990 YDS';
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief });
  eq(status, 200, 'pasted: 200 in free mode');
  eq(aiCalls.length + webCalls.length, 0, 'pasted: no AI at all');
  eq(body.options[0].template, 'listicle-type-1', 'pasted: a Rankings Table');
  eq(body.options[0].listicle.rows.map(r => `${r.entity} | ${r.metric2}`), ['Saquon Barkley | 1,210 YDS', 'Derrick Henry | 1,100 YDS', 'Jahmyr Gibbs | 1,050 YDS', 'Bijan Robinson | 990 YDS'], 'pasted: names and values as pasted');
  ok(!body.options.some(o => o.template === 'cover'), 'pasted: no Cover');
}

{
  // A photo template with no photo and no team graphic gives way.
  reset();
  const realFind = T.deps.findPhotos;
  T.deps.findPhotos = async () => ({ ok: true, photos: [] });
  aiQueue.push({ subject: '', sport: '', team: '', options: [{ template: 'cover', why: 'Headline', fields: { pills: ['What A Night'] } }, { template: 'double-entity-quote', why: 'Both sides', fields: { a: { quote: 'We were ready', name: 'Coach A', context: '' }, b: { quote: 'They earned it', name: 'Coach B', context: '' } } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: 'what a night it was "We were ready" "They earned it"' });
  T.deps.findPhotos = realFind;
  ok(!body.options.some(o => o.template === 'cover'), 'empty slot: the photo-less Cover is dropped while another option exists');
}

// ─── 4b. Google Doc slides, a headline with bullets (gen-iq2) ─────────────
// Owner, 2026-11-29: the Azzi Fudd brief came back as three Covers with a
// rewritten headline and an empty black photo.
const AZZI = [
  'SLIDE 1 - AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS',
  '• When Azzi was a toddler, she was adopted by Tim Fudd, who was married to Katie Smrcka-Duffy.',
  "• Tim's mother, Georgia Hecker, regularly fostered children at her home outside Atlanta.",
  '• Before passing away from lung cancer in 2011, she was fostering two boys, Jon and Jose.',
  '• Tim and Katie eventually brought the boys, then aged 7 and 5, into their family through the foster care system.',
].join('\n');
const AZZI_HEAD = 'Azzi Went From Being an Only Child to Having Two Brothers';
const CORE_ASK_BULLETS = () => require(path.join(root, 'frameup-brief-core.js')).readAsk(AZZI).bullets;
{
  const CORE = require(path.join(root, 'frameup-brief-core.js'));
  const ask = CORE.readAsk(AZZI);
  eq([ask.format, ask.locked, ask.needsResearch], ['bullets', true, false], 'azzi: a headline with bullets, locked, nothing to research');
  eq(ask.headline, 'AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS', 'azzi: the slide title (without "SLIDE 1 -") is the headline');
  eq(ask.bullets.length, 4, 'azzi: four bullets');
  eq(ask.sections.length, 1, 'azzi: one slide section');
  eq(CORE.askTemplates(ask), ['asap-template-1', 'cover'], 'azzi: the bullet card, then a Cover');
  ok(!ask.subjects.some(n => /\.|AZZI WENT/.test(n)), 'azzi: names never cross a sentence or an ALL-CAPS line');
  eq(CORE.shortlist(AZZI)[0].value, 'asap-template-1', 'azzi: the shortlist leads with the bullet card');
  eq(CORE.rulesFill('instagram', 'asap-template-1', AZZI).rows, ask.bullets, 'azzi: the rules fill puts the bullets on the card word for word');
  const intent = I.readIntent(AZZI, { now: NOW });
  eq(intent.subject, 'Azzi Fudd', 'azzi: "Azzi" + "adopted by Tim Fudd" -> Azzi Fudd');
  eq(intent.esQuery, 'Azzi Fudd', 'azzi: ES research looks for her');
  ok(/^Azzi Fudd /.test(intent.topic) && /adopted|brothers/.test(intent.topic), `azzi: topic from the resolved name (${intent.topic})`);
  const lebron = I.readIntent('LeBron passes Kareem Abdul-Jabbar for the scoring record', { now: NOW });
  ok(lebron.subject !== 'LeBron Abdul-Jabbar', 'a second person\'s surname is never borrowed without a family cue');
  eq(I._test.pickTag('Wemby', [{ name: 'San Antonio Spurs', count: 900 }, { name: 'Victor Wembanyama', count: 400 }]), 'Victor Wembanyama', 'nickname -> ES tag');
  eq(I._test.pickTag('Azzi', [{ name: 'Azzi Fudd', count: 60 }]), 'Azzi Fudd', 'first name -> ES tag');
  const fields = { pills: ['From Only Child', 'To Two Brothers'] };
  ok(I.keepHeadline('cover', fields, intent) && fields.pills.join(' ') === AZZI_HEAD, 'a rewritten Cover headline is put back word for word');
  const card = { title: 'Azzi gained two brothers', rows: ['a b c d e f'] };
  ok(I.keepHeadline('asap-template-1', card, intent) && card.title === AZZI_HEAD, 'the bullet card title is the brief\'s headline');
  const multi = CORE.readAsk(`${AZZI}\nSLIDE 2 - IN HER OWN WORDS\n"They are the reason I play this game," Azzi Fudd said.`);
  eq([multi.format, multi.sections.length, multi.quotes.length], ['bullets', 2, 0], 'carousel: slide 1 decides the format; slide 2\'s quote is its own');
  eq(CORE.readAsk('Caitlin Clark is changing the WNBA forever').format, 'open', 'a one-line headline is not a bullets brief');
}
{
  // End to end: the live reply (three Covers, its own headline).
  reset();
  T.deps.esTags = async () => [];
  const covers = [['From Only Child', 'To Two Brothers'], ['Azzi Fudd', 'Gained Two', 'Brothers'], ['The Fudd Family', 'Added Two Boys']];
  aiQueue.push({ subject: 'Azzi Fudd', sport: 'WNBA', team: 'UConn Huskies', options: covers.map(pills => ({ template: 'cover', why: 'Headline', fields: { pills } })) });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: AZZI });
  eq(status, 200, 'azzi e2e: 200');
  eq(body.options[0].template, 'asap-template-1', 'azzi e2e: the bullet card leads');
  ok(new Set(body.options.map(o => o.template)).size >= 2, 'azzi e2e: options use different templates');
  eq(body.options[0].fields.title, AZZI_HEAD, 'azzi e2e: the card keeps the headline');
  eq(body.options[0].fields.rows, CORE_ASK_BULLETS(), 'azzi e2e: the four bullets word for word (owner: "it shouldn\'t change the copy")');
  ok(body.options.filter(o => o.template === 'cover').every(o => o.fields.pills.join(' ') === AZZI_HEAD), 'azzi e2e: every Cover says the headline word for word');
  eq(photoCalls[0]?.args.person, 'Azzi Fudd', 'azzi e2e: the ES Image Pool is searched for Azzi Fudd');
  ok(body.photos[0]?.verified && body.photos[0]?.person === 'Azzi Fudd', 'azzi e2e: a verified pool photo of her');
  eq([body.subject, body.intent.subject, body.intent.format], ['Azzi Fudd', 'Azzi Fudd', 'bullets'], 'azzi e2e: the reply reports who and what');
  ok(/headline/.test(aiCalls[0].messages[0].content) && /AZZI WENT FROM BEING/.test(aiCalls[0].messages[0].content), 'azzi e2e: the writer is told to keep the headline');
}
{
  // No photo anywhere, the AI names a team the editor has no graphic for:
  // the Covers never ship black; the bullet card stays with a note.
  reset();
  const realFind = T.deps.findPhotos;
  T.deps.findPhotos = async args => { photoCalls.push({ args }); return { ok: true, photos: [] }; };
  aiQueue.push({ subject: 'Azzi Fudd', sport: 'WNBA', team: 'UConn Huskies', options: [0, 1, 2].map(i => ({ template: 'cover', why: 'Headline', fields: { pills: ['Azzi Fudd', `Take ${i + 1}`] } })) });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: AZZI });
  T.deps.findPhotos = realFind;
  eq(status, 200, 'no photo: still a design');
  ok(!body.options.some(o => o.template === 'cover'), 'no photo: no Cover with an empty slot (an AI-named team is not a graphic)');
  // Live 2026-11-30 (QA-EDITOR): the bullet card on an empty black photo shipped. Never again:
  // FrameUp's own no-photo layouts of the same words take its place.
  ok(body.options.length && body.options.every(o => o.template === 'ai-layout' && !(o.scene?.layers || []).some(l => l.type === 'photo')), `no photo: no empty photo slot ships; no-photo layouts instead (${body.options.map(o => o.template)})`);
  ok(body.options.every(o => JSON.stringify(o.scene).includes(AZZI_HEAD.toUpperCase()) || JSON.stringify(o.scene).toLowerCase().includes(AZZI_HEAD.toLowerCase())), 'no photo: the layouts carry the headline');
  ok(body.notes.some(n => /No ES photo of Azzi Fudd/.test(n)), 'no photo: the note says so');
}
{
  // A plain news Cover with no photo at all: an honest 422, never a black slot.
  reset();
  const realFind = T.deps.findPhotos;
  T.deps.findPhotos = async () => ({ ok: true, photos: [] });
  aiQueue.push({ subject: 'Someone New', sport: '', team: '', options: [{ template: 'cover', why: 'Headline', fields: { pills: ['Someone New', 'Signs Today'] } }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: 'Someone New signs today' });
  T.deps.findPhotos = realFind;
  eq([status, body.reason], [422, 'no-photo'], 'no photo, Covers only: 422 asking for a photo');
}
{
  // Carousel: slide 2 (bullets) and slide 3 (a quote) each get their own design.
  reset();
  const brief = `${AZZI}\nSLIDE 2 - THE BROTHERS ARE HER BIGGEST FANS\n• Jon and Jose travel to most of her UConn games.\n• They sat courtside when UConn won the national title.\nSLIDE 3 - IN HER OWN WORDS\n"They are the reason I play this game," Azzi Fudd said.`;
  aiQueue.push({ subject: 'Azzi Fudd', sport: 'WNBA', team: '', options: [{ template: 'asap-template-1', why: 'Bullets', fields: { title: AZZI_HEAD, rows: ['Adopted by Tim Fudd as a toddler', 'Two foster brothers, Jon and Jose'] } }],
    slides: [{ n: 2, template: 'asap-template-1', fields: { title: 'Her biggest fans', rows: ['Jon and Jose travel to her UConn games', 'Courtside for the national title'] } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief });
  eq(body.slideCount, 3, 'carousel: three sections');
  eq(body.slides.map(s => [s.n, s.option.template]), [[2, 'asap-template-1'], [3, 'quote']], 'carousel: slide 2 the bullet card, slide 3 the quote');
  eq(body.slides[0].option.fields.title, 'The Brothers Are Her Biggest Fans', 'carousel: the AI\'s slide keeps the slide title word for word');
  ok(/"slides"/.test(aiCalls[0].messages[0].content), 'carousel: the writer is asked for the later slides in the same call');
  reset();
  // (The carousel holds 10 slides since 2026-12-05: an 11-section brief loses only slide 11, and says so.)
  const eleven = Array.from({ length: 11 }, (_, i) => `SLIDE ${i + 1} - SIMONE BILES MOMENT NUMBER ${i + 1}\n• Simone Biles won gold in event ${i + 1}.\n• It was her medal number ${i + 1} at the Games.`).join('\n');
  mySpend = 25;
  const over = await call({ mode: 'design', workspace: 'instagram', brief: eleven });
  eq(over.body.slides.length, 9, 'carousel: slides 2-10 only (10 in all)');
  ok(over.body.notes.some(n => /carousel holds 10 slides, so slide 11\b/.test(n)), `carousel: says slide 11 was left out (${over.body.notes.join(' / ')})`);
}

{
  // Live QA 2026-11-30 (QA-EDITOR lane): a 3-slide brief whose last slide is
  // a title with ONE dash line. Slides 1-2 came out word for word; slide 3
  // showed "OUR CALL" and dropped "Indiana wins the East". Owner: the
  // person's text is used word for word and no line is ever dropped.
  const CORE = require(path.join(root, 'frameup-brief-core.js'));
  const FEVER = [
    "SLIDE 1 - Caitlin Clark's Fever are rebuilding around her",
    '- Indiana kept its young core together this summer',
    '- Every move this offseason was made with Clark in mind',
    'SLIDE 2 - The pieces around her',
    '- Aliyah Boston anchors the paint',
    '- Kelsey Mitchell stays in the backcourt',
    'SLIDE 3 - Our call',
    '- Indiana wins the East',
  ].join('\n');
  const sec = CORE.readAsk(FEVER).sections;
  eq(sec.map(x => [x.n, x.title, x.bullets]), [[1, "Caitlin Clark's Fever are rebuilding around her", ['Indiana kept its young core together this summer', 'Every move this offseason was made with Clark in mind']], [2, 'The pieces around her', ['Aliyah Boston anchors the paint', 'Kelsey Mitchell stays in the backcourt']], [3, 'Our call', ['Indiana wins the East']]], 'one-line slide: the reader keeps the dash line as the slide\'s bullet');
  const one = I.readIntent('SLIDE 3 - Our call\n• Indiana wins the East', { now: NOW });
  eq([one.format, one.headline, one.bullets], ['bullets', 'Our call', ['Indiana wins the East']], 'one-line slide: a title with one line is a headline with its facts');
  eq(I.missingLines({ pills: ['Our Call'] }, one), ['Indiana wins the East'], 'one-line slide: a Cover with the title alone is missing the line');
  eq(I.missingLines({ pills: ['Our Call', 'Indiana Wins the', 'East'] }, one), [], 'one-line slide: title + line across pills holds every word');
  eq(I.allLinePills('Our call', ['Indiana wins the East']), ['Our call', 'Indiana wins the', 'East'], 'one-line slide: each line starts its own pill');
  const keep = { pills: ['Our call', 'Indiana wins the', 'East'] };
  eq(I.keepHeadline('cover', keep, one), false, 'one-line slide: keepHeadline leaves the title + line Cover alone (never cut back to the title)');
  const built = I.buildFromBrief(one);
  ok(built.some(spec => spec.postType === 'asap-template-1' && spec.fields.title === 'Our call' && spec.fields.rows.join() === 'Indiana wins the East'), 'one-line slide: the rules build the bullet card with the short title and its one line');
  // The main brief's single-slide read is unchanged: two lines are still needed outside slides.
  eq(CORE.readAsk('Our call\n- Indiana wins the East').format, 'open', 'outside a SLIDE header, a title + one dash line is not a bullets brief');

  // End to end: the writer drops the line on slide 3 (the live failure).
  const slideOf = (n, title, rows) => ({ n, template: 'asap-template-1', fields: { title, rows } });
  reset();
  aiQueue.push({ subject: 'Caitlin Clark', sport: 'WNBA', team: 'Indiana Fever', options: [{ template: 'asap-template-1', why: 'Bullets', fields: { title: "Caitlin Clark's Fever are rebuilding around her", rows: sec[0].bullets } }],
    slides: [slideOf(2, 'The pieces around her', sec[1].bullets), { n: 3, template: 'cover', fields: { pills: ['OUR CALL'] } }] });
  let res = await call({ mode: 'design', workspace: 'instagram', brief: FEVER });
  eq(res.status, 200, 'fever e2e: 200');
  eq(res.body.slideCount, 3, 'fever e2e: three slides');
  eq(res.body.slides.map(x => [x.n, x.slot]), [[2, 1], [3, 2]], 'fever e2e: every later slide is designed, each with its carousel slot');
  const s3 = JSON.stringify(res.body.slides[1].option.fields);
  ok(/Our call/i.test(s3) && /Indiana wins the/i.test(s3) && /East/.test(s3), `fever e2e: slide 3 says "Our call" AND "Indiana wins the East" (${s3})`);
  eq(res.body.slides[1].option.source, 'rules', 'fever e2e: the writer\'s line-dropping Cover is not used');
  eq(res.body.slides[0].option.fields.rows, sec[1].bullets, 'fever e2e: slide 2 word for word');
  ok(/every line under it used word for word/.test(aiCalls[0].messages[0].content), 'fever e2e: the writer is told never to drop a slide line');
  // No photo anywhere: the Cover can't ship, the bullet card still carries both lines.
  reset();
  const realFind = T.deps.findPhotos;
  T.deps.findPhotos = async () => ({ ok: true, photos: [] });
  aiQueue.push({ subject: 'Caitlin Clark', sport: 'WNBA', team: '', options: [{ template: 'asap-template-1', why: 'Bullets', fields: { title: "Caitlin Clark's Fever are rebuilding around her", rows: sec[0].bullets } }], slides: [] });
  res = await call({ mode: 'design', workspace: 'instagram', brief: FEVER });
  T.deps.findPhotos = realFind;
  const last = res.body.slides?.find(x => x.n === 3)?.option;
  ok(last && last.template === 'asap-template-1' && last.fields.title === 'Our call' && last.fields.rows.filter(Boolean).join() === 'Indiana wins the East', `fever e2e, no photo: slide 3 is the bullet card with both lines (${JSON.stringify(last?.fields)})`);
}

{
  // The ES Image Pool as it answered live (2026-11-29): "Azzi Fudd" gives
  // generic event shots first and her own captioned photo further down;
  // "Azzi Fudd UConn" has it near the top. The real findPhotos runs (caption
  // evidence, ranking); only the pool search and the vision check are stubbed.
  const A = require(path.join(fnDir, '_asset-service.js'));
  const GENERIC = ['Social Impact Summit RED CARPET', 'Dallas Wings V Connecticut Sun', 'WNBA: Dallas Wings at Golden State Valkyries', 'NCAA Womens Basketball: Final Four', 'Big East Tournament', 'Media Day', 'Fans at Gampel Pavilion', 'WNBA Draft 2026', 'Basketball practice', 'Team huddle', 'Arena view', 'Press conference', 'Sideline'];
  const item = (id, title, caption) => ({ id, sourceUrl: `https://image-cdn.essentiallysports.com/wp-content/uploads/2025/11/${id}.jpg`, title, caption, width: 2000, height: 1400 });
  const HER = item('azzi-fudd-uconn', 'NCAA Womens Basketball: Butler at UConn', 'STORRS, CT - NOVEMBER 14: UConn Huskies guard Azzi Fudd (35) in action during the game against Butler.');
  const generic = GENERIC.map((t, i) => item(`generic-${i}`, t, `${t}. Photo by agency.`));
  const realFind = T.deps.findPhotos;
  const LIM = { ...T.LIMITS };
  const poolWith = pickFor => {
    const queries = [];
    T.deps.findPhotos = (args, ctx) => {
      photoCalls.push({ args, ctx });
      return A.findPhotos(args, { ...ctx, deps: {
        agency: async (q, n) => { queries.push([q, n]); return pickFor(q).slice(0, n); },
        media: async () => [], articles: async () => [], allowed: () => true, gate: null, storageHas: null, tags: async () => [],
        // Vision is slower than the photo step allows (the live failure).
        verify: ctx?.deps?.verify === null ? null : () => new Promise(resolve => { const t = setTimeout(() => resolve({ verdicts: new Map(), cost: 0.02, called: true }), 1500); t.unref?.(); }),
        vision: null,
      } });
    };
    return queries;
  };
  const run = async aiTeam => {
    reset();
    A._test.PHOTO_CACHE.clear();
    aiQueue.push({ subject: 'Azzi Fudd', sport: 'WNBA', team: aiTeam, options: [{ template: 'asap-template-1', why: 'Bullets', fields: { title: AZZI_HEAD, rows: ['Adopted by Tim Fudd as a toddler', 'Two foster brothers, Jon and Jose'] } }, { template: 'cover', why: 'Headline', fields: { pills: ['From Only Child', 'To Two Brothers'] } }] });
    return call({ mode: 'design', workspace: 'instagram', brief: AZZI });
  };
  T.LIMITS.photoMs = 400;
  // Her photo is 14th for "Azzi Fudd": the whole first page is read, by caption.
  let queries = poolWith(() => [...generic, HER, ...generic.slice(0, 5)]);
  let { body } = await run('');
  ok(queries.some(([q, n]) => q === 'Azzi Fudd' && n >= 25), `pool: a person search reads the whole first page (${JSON.stringify(queries[0])})`);
  ok(String(body.photos[0]?.sourceUrl).startsWith(HER.sourceUrl), 'pool: her captioned photo is found below the generic ones, with vision too slow');
  ok(body.photos[0]?.verified && !body.photos.some(p => /Red Carpet|Wings/i.test(p.title)), 'pool: verified by its caption; the generic shots are not used');
  ok(body.options.some(o => o.template === 'cover') && !body.notes.some(n => /No ES photo/.test(n)), 'pool: the Cover comes back (she has a photo)');
  // Not under "Azzi Fudd" at all, only "Azzi Fudd UConn": the writer's team is tried.
  queries = poolWith(q => (/uconn/i.test(q) ? [generic[0], HER] : generic));
  ({ body } = await run('UConn Huskies'));
  ok(queries.some(([q]) => /Azzi Fudd UConn/.test(q)), `pool: the team variant is searched (${queries.map(x => x[0]).join(' | ')})`);
  ok(String(body.photos[0]?.sourceUrl).startsWith(HER.sourceUrl), 'pool: found with the team in the query');
  // Nowhere in the pool: a team photo, labelled as not her.
  queries = poolWith(q => (/^UConn Huskies$/i.test(q) ? [item('uconn-team', 'UConn Huskies celebrate', 'The UConn Huskies celebrate the national title.')] : generic));
  ({ body } = await run('UConn Huskies'));
  ok(body.photos.length && body.photos.every(p => p.topic && /not Azzi Fudd/.test(p.title)), `pool: a team photo is labelled "not Azzi Fudd" (${body.photos.map(p => p.title).join(' | ')})`);
  ok(body.notes.some(n => /not Azzi Fudd/.test(n)), 'pool: the note says the photo is not her');
  T.deps.findPhotos = realFind;
  Object.assign(T.LIMITS, LIM);
}

{
  // The live web reply shape (prose, cited blocks joined with line breaks, a
  // break inside a name): before, it parsed to nothing and the list came from
  // memory with "found nothing it could confirm".
  const FIX = JSON.parse(require('node:fs').readFileSync(path.join(root, 'scripts/fixtures/gen-iq/web-research-top7-reply.json'), 'utf8'));
  const text = FIX.text_blocks.join('\n');
  const parsed = I._test.extractJson(text);
  eq(parsed?.items?.length, 7, 'web reply: the JSON is read through prose and line breaks');
  eq(parsed.items[0].name, 'Brock Purdy', 'web reply: a name split across blocks is whole');
  const cut = text.slice(0, text.indexOf('{"rank": 6'));
  ok(!I._test.extractJson(cut)?.items && I._test.salvageItems(cut).length === 5, 'web reply cut off: the whole rows are salvaged');
  I._test.RESEARCH_CACHE.clear();
  const intent = I.readIntent(OWNER, { now: NOW });
  const calls = [];
  const web = await I.researchGaps(intent, { aiWebResearch: async args => { calls.push(args); return { text, urls: FIX.urls, searches: 3, model: 'anthropic/claude-sonnet-5.5', cost: 0.11 }; }, now: NOW });
  ok(web.useful && web.items.length === 7 && web.items[0].name === 'Brock Purdy', 'web research: the researched top 7 is used');
  eq(calls[0].tier, I.RESEARCH_TIER, 'web research: the research tier constant');
  eq(I.RESEARCH_TIER, 'best', 'web research: the best tier (owner directive)');
  ok(/nfl\.com/.test(I.researchNote(intent, web)), 'web research: the note cites nfl.com');
  // Design from a brief end to end: the writer's list from memory gives way.
  reset();
  I._test.RESEARCH_CACHE.clear();
  const realWeb = T.deps.aiWebResearch;
  T.deps.aiWebResearch = async args => { webCalls.push(args); return { text, urls: FIX.urls, searches: 3, model: 'anthropic/claude-sonnet-5.5', cost: 0.11 }; };
  const MEMORY = [['Patrick Mahomes', 'Kansas City Chiefs'], ['Josh Allen', 'Buffalo Bills'], ['Lamar Jackson', 'Baltimore Ravens'], ['Joe Burrow', 'Cincinnati Bengals'], ['Saquon Barkley', 'Philadelphia Eagles'], ["Ja'Marr Chase", 'Cincinnati Bengals'], ['Justin Jefferson', 'Minnesota Vikings']];
  aiQueue.push({ subject: '', sport: 'NFL', team: '', options: [{ template: 'listicle-type-2', why: 'The top 7', fields: { title: 'Top 7 NFL Players\nRight Now', rows: MEMORY.map(([name, team], i) => ({ rank: String(i + 1), entity: name, subtitle: team, team })) } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: OWNER });
  T.deps.aiWebResearch = realWeb;
  const list = (body.options || []).find(o => o.listicle);
  eq(list?.listicle.rows[0].entity, 'Brock Purdy', 'brief: the list is the researched ranking (Purdy first), not the writer\'s memory');
  ok(body.notes.some(n => /nfl\.com/.test(n)) && !body.notes.some(n => /without a live check|found nothing/.test(n)), `brief: the note cites the source (${body.notes.join(' | ')})`);
  ok(body.intent.web.useful && body.intent.dropped.some(d => /not-researched/.test(d)), `brief: the memory list is reported as dropped (${JSON.stringify(body.intent.dropped)}, rebuilt ${body.intent.rebuilt})`);
  ok(list.listicle.rows.every(r => r.photo?.url), 'brief: every row gets a photo');
  // The bullet card keeps every bullet when the writer drops one.
  reset();
  aiQueue.push({ subject: 'Azzi Fudd', sport: 'WNBA', team: '', options: [{ template: 'asap-template-1', why: 'Bullets', fields: { title: AZZI_HEAD, rows: ['Adopted by Tim Fudd as a toddler', 'Grandmother Georgia Hecker fostered children', 'Tim and Katie adopted Jon and Jose'] } }] });
  const bullets = await call({ mode: 'design', workspace: 'instagram', brief: AZZI });
  eq(bullets.body.options[0].fields.rows, CORE_ASK_BULLETS(), 'bullets: the writer\'s three reworded rows give way to the four bullets as written');
}

{
  // Live 2026-11-29: options 1 and 2 were the same Ranked List, and the
  // Rankings Table's second column was bare numbers under an unclear header.
  reset();
  webReply = RESEARCH_LIST(7);
  const tds = { 'Lamar Jackson': '27', 'Josh Allen': '25', 'Patrick Mahomes': '22' };
  const table = { template: 'listicle-type-1', why: 'The table', fields: { title: 'Top 7 NFL Players\nRight Now', entityHeader: 'Player', metric1Header: 'Team', metric2Header: 'Value', rows: NFL7.map(([name, team], i) => ({ rank: String(i + 1), entity: name, metric1: team.split(' ').pop(), metric2: tds[name] || '-', team })) } };
  aiQueue.push({ subject: '', sport: 'NFL', options: [listOf(7), { ...listOf(7), why: 'Again' }, table] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: OWNER });
  eq(body.options.filter(o => o.template === 'listicle-type-2').length, 1, 'lists: the same Ranked List is offered once');
  const t = body.options.find(o => o.template === 'listicle-type-1');
  eq(t?.listicle.metric2Header, 'TD', 'lists: a bare-number column takes its stat label from the research ("27 TD" -> TD)');
  ok(T.clearTableHeaders({ template: 'listicle-type-1', listicle: { metric1Header: 'Stat', metric2Header: 'TD', rows: [{ entity: 'A B', metric1: '12', metric2: '3' }] } }, { items: [] }) === false, 'lists: a bare-number column nobody can name is not shipped');
  eq(T.clearTableHeaders({ template: 'listicle-type-1', listicle: { metric1Header: 'YDS', metric2Header: 'TD', rows: [{ entity: 'A B', metric1: '12', metric2: '3' }] } }, null), true, 'lists: clear headers stay as they are');
}

{
  // Live 2026-11-29 after AI-CORE: the top-7 web check "did not answer in
  // time" (routed to Opus + search). The brief's research goes through aiCall
  // pinned to Sonnet + web search, with the time it needs (realistic latency
  // model: _ai-gateway.js expectedMs + ~3 s a search).
  const GW = require(path.join(fnDir, '_ai-gateway.js'));
  const FIX = JSON.parse(require('node:fs').readFileSync(path.join(root, 'scripts/fixtures/gen-iq/web-research-top7-reply.json'), 'utf8'));
  const seen = [];
  gateway = async (href, options) => {
    const body = JSON.parse(options.body || '{}');
    seen.push({ model: body.model, tools: (body.tools || []).map(t => t.type), system: body.system });
    return reply(200, { content: [{ type: 'web_search_tool_result', content: FIX.urls }, ...FIX.text_blocks.map(text => ({ type: 'text', text }))], stop_reason: 'end_turn', usage: { input_tokens: 30000, output_tokens: 900, server_tool_use: { web_search_requests: 3 } } });
  };
  I._test.RESEARCH_CACHE.clear();
  const intent = I.readIntent(OWNER, { now: NOW });
  const web = await I.researchGaps(intent, { aiWebResearch: T.callResearch, track: { feature: 'design-research' }, timeoutMs: T.LIMITS.webSideMs, now: NOW });
  gateway = null;
  eq(seen.map(x => x.model), ['anthropic/claude-sonnet-5.5'], 'research route: Sonnet 5.5 only (never Opus + search, which timed out live)');
  ok(seen[0].tools.includes('web_search_20250305'), 'research route: with web search');
  ok(web.useful && web.items[0].name === 'Brock Purdy', 'research route: the researched rows come back through aiCall');
  const need = GW.expectedMs('anthropic/claude-sonnet-5.5', 2000) + 3 * 3000;
  ok(need <= T.LIMITS.webSideMs - 10000, `latency: Sonnet + 3 searches (~${Math.round(need / 1000)} s expected) fits the ranking's ${T.LIMITS.webSideMs / 1000} s with room`);
  ok(T.LIMITS.intentMs + T.LIMITS.webSideMs + T.LIMITS.rowPhotoMs <= T.LIMITS.doneBy, 'latency: the read, the research and the row photos fit the run budget');
  // The writer: Opus fits its slice of the 30 s (runChain keeps time for Sonnet behind it).
  const opus = GW.expectedMs('anthropic/claude-opus-5.5', 1800);
  const sonnet = GW.expectedMs('anthropic/claude-sonnet-5.5', 1800);
  ok(Math.min(22000, T.LIMITS.aiMs - Math.max(sonnet, 0.25 * T.LIMITS.aiMs)) >= opus, `latency: the writer's ${T.LIMITS.aiMs / 1000} s fits Opus (${Math.round(opus / 1000)} s) with Sonnet kept behind it`);
  // The writer through aiCall: the FrameUp context pack leads the system prompt.
  const sent = [];
  gateway = async (href, options) => { const body = JSON.parse(options.body || '{}'); sent.push(body); return reply(200, { content: [{ type: 'text', text: '{"options": []}' }], stop_reason: 'end_turn', usage: { input_tokens: 9000, output_tokens: 40 } }); };
  const out = await T.callAi({ tier: 'best', system: 'BRIEF SYSTEM', messages: [{ role: 'user', content: 'brief' }], maxTokens: 1800, timeoutMs: T.LIMITS.aiMs, track: { feature: 'brief-design' }, workspace: 'instagram' });
  gateway = null;
  eq(sent[0]?.model, 'anthropic/claude-opus-5.5', 'writer route: Opus 5.5 first');
  ok(Array.isArray(sent[0].system) && sent[0].system.length >= 2 && /BRIEF SYSTEM/.test(JSON.stringify(sent[0].system.slice(-1))), 'writer route: the context pack, then the brief prompt');
  ok(out.context?.sections?.length > 0, 'writer route: aiCall reports the context slices used');
}

{
  // Owner, 2026-11-29 (live Azzi): "it is changing the copy, it shouldn't do
  // that". The person's words are used as written, everywhere.
  const intent = I.readIntent(AZZI, { now: NOW });
  const live = { title: 'Azzi went from only child to two brothers', rows: ['ADOPTED AS A TODDLER BY TIM FUDD, MARRIED TO KATIE SMRCKA-DUFFY', "TIM'S MOTHER, GEORGIA HECKER, FOSTERED KIDS OUTSIDE ATLANTA", 'SHE FOSTERED JON AND JOSE BEFORE PASSING IN 2011', 'TIM AND KATIE TOOK IN THE BOYS, THEN 7 AND 5'] };
  ok(I.keepUserText('asap-template-1', live, intent), 'verbatim: the card can hold the full text');
  eq(live.rows, intent.bullets, 'verbatim: the reworded rows (live screenshot) are put back word for word');
  eq(live.title, AZZI_HEAD, 'verbatim: the headline too (casing only)');
  const said = 'I still love this game, and I am not ready to walk away from it yet';
  const q = I.readIntent(`Travis Kelce on retirement: "${said}"`, { now: NOW });
  const trimmed = { text: 'I still love this game' };
  ok(I.keepQuotes('long-quote', trimmed, q) === 'fixed' && trimmed.text === said, 'verbatim: a trimmed quote is put back in full');
  eq(I.keepQuotes('quote', { lines: ['Still Love', 'This Game'] }, q), 'unfit', 'verbatim: a quote too long for the short Quote card leaves that card out (never trimmed)');
  const long = I.readIntent('SLIDE 1 - THIS HEADLINE IS FAR TOO LONG TO FIT INTO FOUR SHORT COVER PILLS WITHOUT CUTTING WORDS\n• one fact here\n• another fact', { now: NOW });
  eq(I.keepHeadline('cover', { pills: ['Too Long', 'Cut Down'] }, long), 'unfit', 'verbatim: a headline a Cover cannot hold whole leaves the Cover out');
  reset();
  aiQueue.push({ subject: 'Azzi Fudd', sport: 'WNBA', team: '', options: [{ template: 'asap-template-1', why: 'Bullets', fields: live }, { template: 'cover', why: 'Headline', fields: { pills: ['From Only Child', 'To Two Brothers'] } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: AZZI });
  const card = body.options.find(o => o.template === 'asap-template-1');
  eq(card.fields.rows, intent.bullets, 'verbatim e2e: the card shows the four bullets as written');
  ok(body.options.filter(o => o.template === 'cover').every(o => o.fields.pills.join(' ') === AZZI_HEAD), 'verbatim e2e: the Cover shows the headline as written');
}

{
  // Live QA 2026-11-30 (AI Studio, the composer path).
  const Comp = require(path.join(fnDir, '_composer.js'));
  // 1. A vague ask: the instruction is not the headline; the judge caps an echo.
  const vague = 'something on the Aaron Rodgers situation';
  ok(Comp.isInstruction(vague) && !Comp.isInstruction('Aaron Rodgers retires after 21 seasons'), 'vague: an instruction is told apart from a headline');
  const read = Comp.readCreative(vague, { articles: [{ title: 'Aaron Rodgers weighs retirement after the Steelers season ends', url: 'https://www.essentiallysports.com/x/', excerpt: 'Rodgers said he will take time before deciding.' }] });
  const plan = Comp.planDeterministic(read, {}, { want: 3 });
  const heads = (plan.directions || plan).map(d => d.headline);
  ok(heads.length && heads.every(h => !Comp.echoesInstruction(h, read)), `vague: no headline repeats the request (${heads.join(' | ')})`);
  ok(Comp.echoesInstruction('SOMETHING ON THE AARON RODGERS SITUATION', read), 'vague: the live headline is caught as an echo');
  const capped = Comp.capEchoes({ directions: [{ id: 'd1', scores: { a: { total: 4.4 } } }] }, [{ direction: 'd1', headline: 'SOMETHING ON THE AARON RODGERS SITUATION' }], vague);
  ok(capped.directions[0].scores.a.total <= 2 && capped.directions[0].echo, 'vague: the art director\'s 4.4 for the echo is capped at 2');
  const vi = I.readIntent(vague, { now: NOW });
  const echoCover = { pills: ['Something on the', 'Aaron Rodgers', 'Situation'] };
  ok(I.deEcho('cover', echoCover, vi, [{ title: 'Aaron Rodgers weighs his future' }]) && !/something/i.test(echoCover.pills.join(' ')), `vague (templates): an echo Cover takes the ES headline (${echoCover.pills.join(' / ')})`);
  eq(vi.esQuery, 'Aaron Rodgers', 'vague: ES research looks for the subject');
  // 2. An inline ranking: the ranked table, its rows and title as written.
  const mvp = 'Top 5 NBA MVP candidates: 1. Nikola Jokic 2. Shai Gilgeous-Alexander 3. Giannis Antetokounmpo 4. Luka Doncic 5. Jayson Tatum';
  const rr = Comp.readCreative(mvp, {});
  eq(rr.ranking?.rows.map(r => r.name), ['Nikola Jokic', 'Shai Gilgeous-Alexander', 'Giannis Antetokounmpo', 'Luka Doncic', 'Jayson Tatum'], 'ranking: the five rows, in order');
  const rpRaw = Comp.planDeterministic(rr, {}, { want: 3 });
  const rp = rpRaw.directions || rpRaw;
  const table = rp.find(d => d.archetype === 'ranked-table');
  ok(table && rp[0] === table, `ranking: the ranked table leads (${rp.map(d => d.archetype).join(', ')})`);
  const tin = Comp.inputsFor(table, rr, {});
  ok(tin.rows.length === 5 && tin.headline === 'Top 5 NBA MVP candidates', 'ranking: the table gets the rows and the title as written');
  eq(require(path.join(root, 'frameup-brief-core.js')).readAsk(mvp).table?.rows.length, 5, 'ranking (templates): the shared reader sees the inline list too');
  // 3. A quote with two sentences: kept whole; the stats stay.
  const qb = 'Jalen Brunson 44 PTS 9 AST 5 REB vs the Celtics. After the game: "We play for each other. This city deserves it."';
  const qr = Comp.readCreative(qb, {});
  eq(qr.quotes.map(q => q.text), ['We play for each other. This city deserves it.'], 'quote: both sentences kept (was cut to the first)');
  ok(qr.facts.some(f => /44/.test(f.text)), 'quote: the stats are still facts');
  // 4. Notes describe what was built.
  const d = { archetype: 'cover-boxes', noteFor: 'headshot-grid', note: 'Four equal headshots under the headline.', input: {}, story: 's1', factIds: [] };
  Comp.honestNote(d, qr);
  ok(!/headshot/i.test(d.note), `notes: a note for another layout is replaced (${d.note})`);
  // 5. Learning events: the creative page's names are filed, not refused.
  const M = require(path.join(fnDir, '_direction-memory.js'));
  ok(M.normalizeEvent({ type: 'generate_run', payload: {} }).row?.type === 'directions_shown', 'events: generate_run is filed as directions_shown');
  ok(M.normalizeEvent({ type: 'direction_more', payload: {} }).row?.type === 'more_like_this', 'events: direction_more is filed as more_like_this');
  ok(M.normalizeEvent({ type: 'design_exported', postType: 'creative:stat-stack', payload: {} }).row, 'events: a creative look as postType is moved to the payload');
}

// ─── 5. Generate end to end (mocked Gateway) ───────────────────────────────
{
  const composer = require(path.join(fnDir, '_composer.js'));
  const rowAsks = [];
  composer.setAssetService({
    findPhotos: async (args, ctx) => {
      rowAsks.push({ args, ctx });
      return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${encodeURIComponent(args.person || args.query || '')}`, sourceUrl: 'https://image-cdn.essentiallysports.com/p.jpg', title: args.person || '', verified: true, kind: 'portrait' }], cutouts: [] };
    },
  });
  reset();
  const genPath = path.join(fnDir, 'es-generate.js');
  const gen = require(genPath);
  const seenModels = [];
  let writer = null;
  gateway = async (href, options) => {
    const body = JSON.parse(options.body || '{}');
    seenModels.push(body.model);
    const text = JSON.stringify(body);
    if (body.tools?.some(t => t.type === 'web_search_20250305')) {
      return reply(200, { content: [{ type: 'text', text: JSON.stringify(RESEARCH_LIST(7)) }], usage: { input_tokens: 9000, output_tokens: 700, server_tool_use: { web_search_requests: 2 } }, stop_reason: 'end_turn' });
    }
    if (/Plan distinct Instagram post designs/.test(text)) {
      writer = text;
      // The old failure: a Cover with a "swap in" note.
      return reply(200, { content: [{ type: 'text', text: JSON.stringify({ designs: [{ postType: 'cover', sport: 'NFL', fields: { pills: ["NFL'S BEST", '7 RIGHT NOW'] }, why: 'Swap in the list once the names are confirmed' }] }) }], usage: { input_tokens: 6000, output_tokens: 400 } });
    }
    if (/check one planned sports social post/.test(text)) return reply(200, { choices: [{ message: { content: '{"ok": true}' } }], usage: { prompt_tokens: 300, completion_tokens: 10 } });
    return reply(500, { error: { message: 'not mocked in this test' } });
  };
  const res = await gen.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify({ brief: OWNER, directions: false }) });
  const out = JSON.parse(res.body);
  if (res.statusCode !== 200 || process.env.DBG) console.log(res.statusCode, JSON.stringify(out).slice(0, 2500));
  eq(res.statusCode, 200, 'generate: 200');
  ok(writer && /listicle of exactly 7 items/.test(writer) && /Ranking \(7, in order/.test(writer), 'generate: the writer sees the ask and the researched list');
  ok(/Use ONLY these templates[^"]*listicle-type-2/.test(writer), 'generate: the template family is locked for the writer');
  const first = out.designs[0];
  ok(first && ['listicle-type-1', 'listicle-type-2'].includes(first.postType), 'generate: a listicle leads');
  eq(first.listicle.rows.length, 7, 'generate: 7 rows');
  ok(!out.designs.some(d => d.postType === 'cover'), 'generate: no Cover');
  ok(!I.PLACEHOLDER_RE.test(JSON.stringify(out.designs) + JSON.stringify(out.notes)), 'generate: no placeholder text');
  eq(rowAsks.filter(a => a.ctx?.deps?.verify === null).length, 7, 'generate: a photo per row requested');
  ok(first.listicle.rows.every(r => r.photo?.url), 'generate: rows carry their photos');
  ok(first.webSources?.some(s => /nfl\.com/.test(s.url)), 'generate: the web source is cited');
  ok(out.intent.format === 'listicle' && out.intent.rebuilt && out.intent.web.useful, 'generate: the reply reports the ask, the research and the rebuild');
  // The writer is Opus 5.5 through aiCall (owner, 2026-11-29): more than the old Haiku run.
  ok(out.meta.costUsd > 0.02 && out.meta.costUsd < 0.15, `generate: cost includes the web check and the Opus writer (${out.meta.costUsd})`);
  composer.setAssetService(null);
  gateway = null;
}

// ─── 5b. Generate on the plan (QA-EDITOR lane) ─────────────────────────────
// The same understand step as Design from a brief: the writer is told the
// person's copy and the instructions; a design that prints an instruction or
// rewords the brief's headline goes to repair (never rebuilt from raw lines).
{
  const PLAN = require(path.join(fnDir, '_brief-plan.js'));
  const WAG = 'Slide 2: (pic left: Keaton Wagler on 2026 draft night) (pic right: Yaxel Lendeborg on 2026 draft night)\nHeadline: June 2026\nLeft:\n• Pick No. 5, Clippers\n• Age 19\n• Cost them Ivica Zubac\nRight:\n• Pick No. 11, Warriors\n• Age 23\n• Oldest first-rounder in the draft';
  const copy = [['June 2026', 'headline'], ['Pick No. 5, Clippers', 'left'], ['Age 19', 'left'], ['Cost them Ivica Zubac', 'left'], ['Pick No. 11, Warriors', 'right'], ['Age 23', 'right'], ['Oldest first-rounder in the draft', 'right']].map(([text, role], i) => ({ id: `c${i + 1}`, slide: 1, role, text }));
  const planReply = { structure: 'comparison', subject: 'Keaton Wagler', copy, instructions: [{ text: '(pic left: Keaton Wagler on 2026 draft night)', kind: 'photo' }, { text: '(pic right: Yaxel Lendeborg on 2026 draft night)', kind: 'photo' }, { text: 'Headline:', kind: 'label' }, { text: 'Left:', kind: 'label' }, { text: 'Right:', kind: 'label' }], photos: [{ slide: 1, slot: 'left', who: 'Keaton Wagler' }, { slide: 1, slot: 'right', who: 'Yaxel Lendeborg' }], research: [], slides: [{ n: 1, fit: 'none', designs: [] }] };
  const plan = PLAN.normalisePlan(planReply, WAG);
  ok(/never printed on a design: "\(pic left: Keaton Wagler/.test(PLAN.writerBlock(plan)) && /"June 2026" \(headline\)/.test(PLAN.writerBlock(plan)), 'generate plan: the writer block lists copy and instructions');
  ok(PLAN.generateProblems('cover', { pills: ['HEADLINE:', 'JUNE 2026'] }, plan, { headlineHere: true }).some(p => /label/.test(p.msg)), 'generate plan: a printed label is a problem');
  ok(PLAN.generateProblems('cover', { pills: ['Draft Night', 'Duo'] }, plan, { headlineHere: true }).some(p => /headline word for word/.test(p.msg)), 'generate plan: a reworded headline on the first Cover is a problem');
  eq(PLAN.generateProblems('cover', { pills: ['June 2026'] }, plan, { headlineHere: true }), [], 'generate plan: the headline as written is fine');
  ok(PLAN.generateProblems('double-entity-quote', { a: { quote: 'Pick No. 5, Clippers', name: 'Keaton Wagler' }, b: { quote: 'Pick No. 11, Warriors', name: 'Yaxel Lendeborg' } }, plan).some(p => p.code === 'role'), 'generate plan: a fact in a quote slot is a problem');

  const composer = require(path.join(fnDir, '_composer.js'));
  const asked = [];
  composer.setAssetService({ findPhotos: async args => { asked.push(args.person || args.query || ''); return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${encodeURIComponent(args.person || '')}`, sourceUrl: 'https://image-cdn.essentiallysports.com/p.jpg', title: args.person || '', verified: true, kind: 'portrait' }], cutouts: [] }; } });
  reset();
  const gen = require(path.join(fnDir, 'es-generate.js'));
  const planCalls = [];
  const realPlan = gen._test.intentDeps.aiPlan;
  gen._test.intentDeps.aiPlan = async args => { planCalls.push(args); return { text: JSON.stringify(planReply), cost: 0.03, model: 'anthropic/claude-opus-5.5' }; };
  let writer = null;
  gateway = async (href, options) => {
    const body = JSON.parse(options.body || '{}');
    const text = JSON.stringify(body);
    if (/Plan distinct Instagram post designs/.test(text) && !writer) {
      writer = text;
      return reply(200, { content: [{ type: 'text', text: JSON.stringify({ designs: [
        { postType: 'asap-template-1', sport: 'NBA', fields: { title: '(PIC LEFT: KEATON WAGLER ON 2026 DRAFT NIGHT)', rows: ['HEADLINE: JUNE 2026', 'Pick No. 5, Clippers'] }, why: 'Bullets' },
        { postType: 'cover', sport: 'NBA', fields: { pills: ['June 2026'] }, why: 'The headline over a photo' },
      ] }) }], usage: { input_tokens: 6000, output_tokens: 400 } });
    }
    if (/check one planned sports social post/.test(text)) return reply(200, { choices: [{ message: { content: '{"ok": true}' } }], usage: { prompt_tokens: 300, completion_tokens: 10 } });
    return reply(500, { error: { message: 'not mocked in this test' } });
  };
  const res = await gen.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify({ brief: WAG, directions: false }) });
  const out = JSON.parse(res.body);
  gen._test.intentDeps.aiPlan = realPlan;
  composer.setAssetService(null);
  gateway = null;
  if (res.statusCode !== 200 || process.env.DBG) console.log(res.statusCode, JSON.stringify(out).slice(0, 2500));
  eq(res.statusCode, 200, 'generate plan: 200');
  eq(planCalls[0]?.track?.feature, 'generate-plan', 'generate plan: the understand step ran (its own feature)');
  ok(writer && /The brief, read by the planner/.test(writer) && /never printed on a design/.test(writer), 'generate plan: the writer is told the copy and the instructions');
  ok(out.designs.length && !out.designs.map(d => JSON.stringify([d.fields, d.lines, d.listicle])).join(' ').match(/PIC LEFT|HEADLINE:/i), 'generate plan: no design prints a photo note or a label');
  ok(out.designs.some(d => d.postType === 'cover' && (d.fields.pills || []).join(' ') === 'June 2026'), 'generate plan: the Cover keeps "June 2026" as written');
  eq(out.photo?.person, 'Keaton Wagler', 'generate plan: the photo follows the plan\'s photo note');
  ok(out.intent.plan?.used && out.intent.plan.structure === 'comparison' && out.intent.plan.attempts[0].ok, 'generate plan: the reply reports the plan');
}

console.error = quiet.error;
console.warn = quiet.warn;
console.log(`gen-iq tests: ${passed} passed`);
