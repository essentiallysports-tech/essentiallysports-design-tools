#!/usr/bin/env node
// Lists across carousel slides (owner bug 2026-12-04) and Ranked List
// headshots. Every network call is mocked: no AI, no Supabase, no ESPN.
//
// The bug: a 10-row Ranked List ("NBA's All-Time 3-Point Leaders"), "split it
// into 2 slides" -> slide 1 kept all 10 rows and slide 2 became a Cover on
// Klay Thompson. Meant: ranks 1-5 on slide 1, 6-10 on slide 2, same template
// and title. Owner rule: a list slide shows at most 5 entries.
//   1. core: the 5-a-slide rule (frameup-rules.js LIST), splitSizes,
//      splitList, paginate, es-guidelines + the guide doc
//   2. "training" bank: edit phrasings -> the expected patch (local, $0)
//   3. the AI path's guard (splitCheck): keep-slide-1-full + a Cover is refused
//   4. server: Edit with AI through brief-design.js (local split, $0; an AI
//      patch with 10 rows on one slide refused), Design from a brief makes a
//      long list a carousel of 5 + 5 with a plain note
//   5. headshots: rowHeadshots (strict match, retired players, team rows,
//      "Ray Allen III" never stands in), the page's slot rule, wiring
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const E = require('../frameup-brief-edit-core.js');
const C = require('../frameup-brief-core.js');
const RULES = require('../frameup-rules.js');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

// The owner's brief, as a Ranked List (the row highlighted green in the source: Klay).
const PLAYERS = [
  ['Stephen Curry', 'Golden State Warriors', '4,291'], ['James Harden', 'Cleveland Cavaliers', '3,444'], ['Klay Thompson', 'Miami Heat', '2,975'],
  ['Ray Allen', 'Retired', '2,973'], ['Damian Lillard', 'Portland Trail Blazers', '2,860'], ['LeBron James', 'Philadelphia 76ers', '2,659'],
  ['Reggie Miller', 'Retired', '2,560'], ['Paul George', 'Boston Celtics', '2,507'], ['Kyle Korver', 'Retired', '2,450'], ['Kevin Durant', 'Houston Rockets', '2,414'],
];
const TITLE = "NBA's All-Time\n3-Point Leaders";
const ranked = (n = 10) => {
  const listicle = { title: TITLE, rows: PLAYERS.slice(0, n).map(([entity, team], i) => ({ rank: String(i + 1), entity, subtitle: team, team: team === 'Retired' ? '' : team })) };
  return { workspace: 'instagram', template: 'listicle-type-2', label: 'Ranked List', fields: listicle, listicle, lines: [], sport: 'NBA', layout: 'default' };
};
const table = (n = 10) => {
  const listicle = { title: TITLE, entityHeader: 'Player', metric1Header: 'Team', metric2Header: '3PM', rows: PLAYERS.slice(0, n).map(([entity, team, v], i) => ({ rank: String(i + 1), entity, metric1: team.split(' ').pop(), metric2: v, team: team === 'Retired' ? '' : team })) };
  return { workspace: 'instagram', template: 'listicle-type-1', label: 'Rankings Table', fields: listicle, listicle, lines: [], sport: 'NBA', layout: 'default' };
};
const statTable = () => ({ workspace: 'instagram', template: 'stat-table', label: 'Stat Table', layout: 'default', lines: [], fields: { title: 'Sixers stat leaders', league: 'nba', team: '', columns: ['PTS', 'REB'], rows: [['Tyrese Maxey', '31', '5'], ['Joel Embiid', '28', '11'], ['Paul George', '20', '6'], ['VJ Edgecombe', '18', '4'], ['Kelly Oubre Jr.', '12', '7']].map(([name, a, b]) => ({ name, team: '', stats: [a, b] })) } });
const grid = () => ({ workspace: 'instagram', template: 'power-rankings', label: 'Power Rankings Grid', layout: 'default', lines: ['NFL WEEK 9 POWER RANKINGS'], fields: { title: 'NFL WEEK 9 POWER RANKINGS', league: 'nfl', rows: Array.from({ length: 32 }, (_, i) => ({ rank: i + 1, team: `Team ${i + 1}`, change: '-' })) } });
const rowsOf = design => C.listRowsOf(design) || [];
const names = design => rowsOf(design).map(r => r.entity || r.name || r.team);
// A patch -> the rows on each slide, in order ([this slide, slide 2, ...]).
const slidesOf = patch => {
  const own = patch.ops.find(op => op.op === 'template');
  const later = patch.ops.find(op => op.op === 'slides');
  return [own, ...(later ? later.slides.map(s => s.option) : [])].filter(Boolean).map(part => names(part));
};

// ─── 1. Core ───────────────────────────────────────────────────────────────
{
  eq(RULES.LIST.perSlide, 5, 'rules: at most 5 entries a slide');
  eq([...RULES.LIST.templates], ['listicle-type-1', 'listicle-type-2', 'stat-table'], 'rules: the capped list templates');
  eq([...RULES.LIST.uncapped], ['power-rankings'], 'rules: the grid is the deliberate exception');
  eq(C.listLimits('listicle-type-2').max, 5, 'core: Ranked List cap from the rules');
  eq(C.listLimits('power-rankings').max, Infinity, 'core: the grid is not capped');
  eq(C.listLimits('cover'), null, 'core: a Cover is not a list');
  eq(C.splitSizes(10, 2), [5, 5], 'sizes: 10 -> 5 + 5');
  eq(C.splitSizes(7, 2), [4, 3], 'sizes: 7 -> 4 + 3');
  eq(C.splitSizes(10, 3), [4, 3, 3], 'sizes: 10 over 3 -> 4 + 3 + 3');
  eq(C.splitSizes(32, 3), [11, 11, 10], 'sizes: the grid 32 over 3 -> 11 + 11 + 10');
  eq(C.slidesFor(ranked(10)), 2, 'slidesFor: 10 rows need 2 slides');
  eq(C.slidesFor(ranked(5)), 1, 'slidesFor: 5 rows fit one');
  eq(C.slidesFor(ranked(6)), 2, 'slidesFor: 6 rows need 2');
  eq(C.slidesFor(grid()), 1, 'slidesFor: the grid is one slide');
  const twelve = { ...ranked(10), listicle: { ...ranked(10).listicle, rows: [...ranked(10).listicle.rows, { rank: '11', entity: 'Jason Terry', subtitle: 'Retired', team: '' }, { rank: '12', entity: 'Jamal Crawford', subtitle: 'Retired', team: '' }] } };
  twelve.fields = twelve.listicle;
  const raised = C.splitList(twelve, 2);
  ok(raised.ok && raised.raised && raised.parts.length === 3, 'splitList: 2 slides of 12 rows would hold 6: raised to 3');
  eq(raised.sizes, [4, 4, 4], 'splitList: 12 -> 4 + 4 + 4');
  const s = C.splitList(ranked(10), 2);
  eq(s.parts.map(names), [PLAYERS.slice(0, 5).map(p => p[0]), PLAYERS.slice(5).map(p => p[0])], 'splitList: rows in order, every row once');
  ok(s.parts.every(p => p.template === 'listicle-type-2' && p.listicle.title === TITLE && p.fields === p.listicle || p.fields.title === TITLE), 'splitList: same template and title on each part');
  eq(s.parts[1].listicle.rows.map(r => r.rank), ['6', '7', '8', '9', '10'], 'splitList: slide 2 keeps ranks 6-10 (not renumbered)');
  eq(C.splitList(ranked(3), 2).reason, 'too-few', 'splitList: 3 rows over 2 slides is too few (2 a slide minimum)');
  // paginate: Design from a brief's carousel for a long list.
  const page = C.paginate({ ...ranked(10), id: 'o1', source: 'rules' }, 'instagram');
  eq(rowsOf(page).length, 5, 'paginate: slide 1 holds 5');
  eq(page.carousel.length, 1, 'paginate: one more slide');
  eq(page.carousel[0].slot, 1, 'paginate: it fills the second slide');
  eq(names(page.carousel[0].option), PLAYERS.slice(5).map(p => p[0]), 'paginate: slide 2 = ranks 6-10');
  eq(C.paginate(ranked(5), 'instagram').carousel, undefined, 'paginate: 5 rows stay one slide');
  eq(C.paginate(ranked(10), 'newsletter').carousel, undefined, 'paginate: Social only');
  eq(C.paginate(grid(), 'instagram').carousel, undefined, 'paginate: the grid stays whole');
  const pagedTable = C.paginate(table(7), 'instagram');
  eq([rowsOf(pagedTable).length, rowsOf(pagedTable.carousel[0].option).length], [4, 3], 'paginate: a 7-row Rankings Table -> 4 + 3');
  eq(pagedTable.carousel[0].option.listicle.metric2Header, '3PM', 'paginate: table headers on every slide');
  eq(C.rankSpan(rowsOf(page.carousel[0].option)), '6-10', 'rankSpan: "6-10"');
  // Guidelines the AI reads.
  const G = require('../es-guidelines.js');
  const rule = G.RULES.find(r => r.id === 'list-rows-per-slide');
  ok(rule && rule.level === 'must' && /at most 5 entries a slide/.test(rule.rule) && /never keeps slide 1 full/.test(rule.rule), 'guidelines: the 5-a-slide rule, split meaning');
  ok(/at most 5 entries a slide/i.test(read('project-docs/es-designer-brand-design-guide.md')), 'guide doc: the rule is written down');
}

// ─── 2. Training bank: phrasings -> the expected patch ─────────────────────
// Each case: instruction, design, expected slides (row counts per slide, in
// order) or 'ai' (goes to the AI: a new slide) or a refusal (no ops).
const R5 = PLAYERS.slice(0, 5).map(p => p[0]);
const R10 = PLAYERS.map(p => p[0]);
const BANK = [
  ['split it into 2 slides', ranked, [5, 5]],
  ['Split it into 2 slides', ranked, [5, 5]],
  ['make this a carousel', ranked, [5, 5]],
  ['make it a carousel', ranked, [5, 5]],
  ['2 slides please', ranked, [5, 5]],
  ['two slides', ranked, [5, 5]],
  ['break into two posts', ranked, [5, 5]],
  ['break it up', ranked, [5, 5]],
  ['split it in half', ranked, [5, 5]],
  ['spread it across 2 slides', ranked, [5, 5]],
  ['can you split this into two pages', ranked, [5, 5]],
  ['Split into 2 slides', ranked, [5, 5]],
  ['split into 3', ranked, [4, 3, 3]],
  ['make it a carousel of 3', ranked, [4, 3, 3]],
  ['split into 4 slides', ranked, [3, 3, 2, 2]],
  ['top 5 only', ranked, [5]],
  ['keep the top 5', ranked, [5]],
  ['Keep the top 5', ranked, [5]],
  ['only the first 5', ranked, [5]],
  ['drop the last 5', ranked, [5]],
  ['bottom 3', ranked, [3]],
  ['keep the top 8', ranked, [4, 4]],
  ['split it into 2 slides', table, [5, 5]],
  ['top 5 only', table, [5]],
  ['split it into 2 slides', statTable, [3, 2]],
  ['make it a carousel of 3', grid, [11, 11, 10]],
  ['keep 10 boxes only', grid, [10]],
];
for (const [said, make, want] of BANK) {
  const design = make();
  const patch = E.localPatch(said, design, {});
  ok(patch && patch.engine === 'rules', `bank: "${said}" (${design.template}) is handled locally, $0`);
  const slides = slidesOf(patch);
  eq(slides.map(s => s.length), want, `bank: "${said}" (${design.template}) -> ${want.join(' + ')}`);
  const all = names(design);
  const flat = slides.flat();
  if (/top|keep|first|only|drop/.test(said)) eq(flat, all.slice(0, flat.length), `bank: "${said}" keeps the top rows, in order`);
  else if (/bottom/.test(said)) eq(flat, all.slice(-flat.length), `bank: "${said}" keeps the bottom rows, in order`);
  else eq(flat, all, `bank: "${said}" keeps every row once, in order`);
  const parts = [patch.ops.find(op => op.op === 'template'), ...(patch.ops.find(op => op.op === 'slides')?.slides || []).map(s => s.option)];
  ok(parts.every(p => p.template === design.template), `bank: "${said}" keeps the ${design.template} template on every slide`);
  ok(parts.every(p => (p.listicle || p.fields).title === (design.listicle || design.fields).title), `bank: "${said}" keeps the title on every slide`);
  if (design.template !== 'power-rankings') ok(slides.every(s => s.length <= 5), `bank: "${said}" puts at most 5 on a slide`);
  eq(E.normalizeOps(patch.ops, design, {}).dropped, [], `bank: "${said}" passes patch validation`);
  if (slides.length > 1) eq(E.kindOf(patch.ops), 'slides', `bank: "${said}" is a carousel patch`);
}
{
  // The exact owner case, word for word.
  const p = E.localPatch('split it into 2 slides', ranked(), {});
  eq(slidesOf(p), [R5, R10.slice(5)], 'owner case: ranks 1-5 here, 6-10 on slide 2');
  ok(!p.ops.some(op => op.op === 'slides' && op.slides.some(s => s.option.template === 'cover')), 'owner case: no Cover');
  ok(/1-5 on this slide, 6-10 on slide 2/.test(p.reply) && !/klay|cover/i.test(p.reply), `owner case: the reply says what happened (${p.reply})`);
  eq(p.ops[1].slides[0].option.sport, 'NBA', 'owner case: slide 2 keeps the sport (team logos)');
  // Asked for more than a slide holds: raised, said plainly.
  const twelve = ranked(10);
  twelve.listicle.rows.push({ rank: '11', entity: 'Jason Terry', subtitle: 'Retired', team: '' }, { rank: '12', entity: 'Jamal Crawford', subtitle: 'Retired', team: '' });
  const r = E.localPatch('split into 2 slides', twelve, {});
  eq(slidesOf(r).map(s => s.length), [4, 4, 4], '12 rows, "2 slides": 3 slides of 4');
  ok(/at most 5 entries, so it's 3 slides, not 2/.test(r.reply), `12 rows: the reply says why (${r.reply})`);
  // Refusals and hand-offs.
  ok(E.localPatch('split into 6', ranked(), {}).ops.length === 0 && /too few/.test(E.localPatch('split into 6', ranked(), {}).reply), 'refused: 10 rows over 6 slides is too few a slide');
  eq(E.localPatch('top 5 only', ranked(5), {}).ops, [], 'refused: 5 rows already');
  ok(/already shows 5/.test(E.localPatch('top 5 only', ranked(5), {}).reply), 'refused: says the list already shows 5');
  eq(E.localPatch('add a cover slide on Klay', ranked(), {}), null, 'AI: "add a cover slide on Klay" is a new slide (asked for), not a split');
  eq(E.localPatch('make a cover for it', ranked(), {}), null, 'AI: a cover ask');
  eq(E.localPatch('split the headline into two lines', ranked(), {}), null, 'not a split: the headline, not the rows');
  eq(E.localPatch('add the other five players', ranked(5), {}), null, 'not a trim: an ask for more rows (AI)');
  eq(E.localPatch('make it darker', ranked(), {}).ops, [{ op: 'palette', pick: 'darker' }], 'other asks still work on a list');
  ok(E.localPatch('top 5 only', ranked(), {}).trim === true, 'trim: marked, so the page lets the dropped rows go');
  eq(E.localPatch('split it into 2 slides', { ...ranked(), workspace: 'newsletter' }, {}).reply, 'Only Social Media posts can be carousels.', 'not Social: said plainly, nothing changes');
  // Chips: a long list offers the split and the top 5.
  const chips = E.suggestions(ranked(10), { hasBrief: true });
  ok(chips.includes('Split into 2 slides') && chips.includes('Keep the top 5'), `chips: a 10-row list (${chips.join(' | ')})`);
  chips.filter(c => /slides|top/.test(c)).forEach(chip => ok(E.localPatch(chip, ranked(10), {})?.ops.length, `chips: "${chip}" works locally`));
  ok(!E.suggestions(ranked(5), { hasBrief: true }).some(c => /Split into|Keep the top/.test(c)), 'chips: none on a 5-row list');
  ok(E.suggestions(grid(), {}).includes('Split into a carousel of 3'), 'chips: the grid keeps its own');
}

// ─── 3. The AI path's guard ────────────────────────────────────────────────
{
  const design = ranked();
  const opt = rows => ({ template: 'listicle-type-2', fields: { title: TITLE, rows }, listicle: { title: TITLE, rows } });
  const rows = design.listicle.rows;
  // The live bug: slide 1 untouched (all 10), slide 2 a Cover about Klay.
  const bug = [{ op: 'slides', count: 2, slides: [{ n: 2, option: { template: 'cover', fields: { pills: ['KLAY PASSES', 'RAY ALLEN'] } } }] }];
  ok(/divide its 10 rows/.test(E.splitCheck('split it into 2 slides', design, bug)), 'guard: keep-slide-1-full + a Cover is refused');
  const good = [{ op: 'template', ...opt(rows.slice(0, 5)) }, { op: 'slides', count: 2, slides: [{ n: 2, option: opt(rows.slice(5)) }] }];
  eq(E.splitCheck('split it into 2 slides', design, good), '', 'guard: the row split passes');
  const shuffled = [{ op: 'template', ...opt(rows.slice(0, 5)) }, { op: 'slides', count: 2, slides: [{ n: 2, option: opt([...rows.slice(6), rows[5]]) }] }];
  ok(E.splitCheck('make it a carousel', design, shuffled), 'guard: rows out of order are refused');
  const dropped = [{ op: 'template', ...opt(rows.slice(0, 5)) }, { op: 'slides', count: 2, slides: [{ n: 2, option: opt(rows.slice(5, 9)) }] }];
  ok(E.splitCheck('2 slides please', design, dropped), 'guard: a dropped row is refused');
  ok(/at most 5 entries/.test(E.splitCheck('add the next five players', ranked(5), [{ op: 'text', fields: { rows } }])), 'guard: 10 rows on one list slide is refused');
  eq(E.splitCheck('add a cover slide on Klay', design, bug), '', 'guard: an asked-for cover passes');
  eq(E.splitAsk('split it into 2 slides'), { split: true, newSlide: false }, 'splitAsk: a split');
  eq(E.splitAsk('add a cover slide on Klay'), { split: true, newSlide: true }, 'splitAsk: a new slide');
}

// ─── 4. Server (mocked) ────────────────────────────────────────────────────
for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'HEADSHOT_SOURCES']) delete process.env[name];
process.env.AI_GATEWAY_API_KEY = 'gw-test';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fetched = [];
let espn = {};
globalThis.fetch = async url => {
  const href = String(url);
  fetched.push(href);
  if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: 0, by_feature: {}, calls: 1 }]);
  if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
  if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
  if (href.includes('/rest/v1/rpc/')) return reply(200, null);
  if (href.includes('/rest/v1/frameup_headshots')) return reply(404, { code: 'not_installed' });
  if (href.includes('/wp-json/wp/v2/')) return reply(200, []);
  // ESPN's public search, mocked (section 5).
  if (href.startsWith('https://site.web.api.espn.com/apis/common/v3/search')) {
    const q = decodeURIComponent((href.match(/query=([^&]+)/) || [])[1] || '').toLowerCase();
    return reply(200, { items: espn[q] || [] });
  }
  if (href.startsWith('https://ai-gateway.vercel.sh/')) throw new Error('stop: a real AI call was attempted');
  throw new Error(`offline in tests: ${href}`);
};
const authPath = path.join(root, 'netlify/functions/_supabase-auth.js');
const realAuth = require(authPath);
require.cache[authPath].exports = { ...realAuth, authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }), verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }) };
const quiet = { error: console.error, warn: console.warn };
console.error = () => {};
console.warn = () => {};
const Brief = require('../netlify/functions/brief-design.js');
const T = Brief._test;
const call = async body => {
  const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
let aiQueue = [];
let aiCalls = [];
const mockAi = async args => {
  aiCalls.push(args);
  const next = aiQueue.shift();
  if (!next) throw new Error('no mock reply left');
  return { text: typeof next === 'string' ? next : JSON.stringify(next), cost: 0.01, model: 'mock' };
};
T.deps.aiEdit = mockAi;
T.deps.findPhotos = async () => ({ ok: true, cost: 0, photos: [] });
T.deps.esCoverage = async () => ({ articles: [] });
const BRIEF = [
  "NBA's All-Time 3-Point Leaders",
  'Rank | Player | Team | Career 3PM',
  '1 | Stephen Curry | Golden State Warriors | 4,291',
  '2 | James Harden | Cleveland Cavaliers | 3,444',
  '3 | Klay Thompson | Miami Heat | 2,975',
  '4 | Ray Allen | Retired | 2,973',
  '5 | Damian Lillard | Portland Trail Blazers | 2,860',
  '6 | LeBron James | Philadelphia 76ers | 2,659',
  '7 | Reggie Miller | Retired | 2,560',
  '8 | Paul George | Boston Celtics | 2,507',
  '9 | Kyle Korver | Retired | 2,450',
  '10 | Kevin Durant | Houston Rockets | 2,414',
  'KLAY THOMPSON HAS PASSED RAY ALLEN FOR NO. 3',
].join('\n');

{
  // Edit with AI on the server: the split is local, no AI call, $0.
  aiQueue = []; aiCalls = [];
  const { status, body } = await call({ mode: 'edit', workspace: 'instagram', brief: BRIEF, design: ranked(), instruction: 'split it into 2 slides' });
  eq(status, 200, 'server split: 200');
  eq(aiCalls.length, 0, 'server split: no AI call');
  ok(body.engine === 'rules' && body.costUsd === 0, 'server split: rules, $0');
  eq(slidesOf(body), [R5, R10.slice(5)], 'server split: 1-5 here, 6-10 on slide 2');
  const trim = await call({ mode: 'edit', workspace: 'instagram', brief: BRIEF, design: ranked(), instruction: 'top 5 only' });
  ok(trim.body.trim === true && slidesOf(trim.body)[0].length === 5, 'server trim: marked trim, 5 rows');
}
{
  // The AI path: a patch with 10 rows on one list slide is refused, the
  // repair turn gets the reason; a second bad answer -> nothing applied.
  aiQueue = [
    { reply: 'Added ranks 6-10.', ops: [{ op: 'text', fields: { title: TITLE, rows: ranked(10).listicle.rows } }] },
    { reply: 'Added a cover.', ops: [{ op: 'text', fields: { title: TITLE, rows: ranked(10).listicle.rows } }] },
  ];
  aiCalls = [];
  const { body } = await call({ mode: 'edit', workspace: 'instagram', brief: BRIEF, design: ranked(5), instruction: 'add the other five players' });
  eq(aiCalls.length, 2, 'AI guard: one call and one repair turn');
  ok(/at most 5 entries/.test(aiCalls[1].messages[0].content), 'AI guard: the repair turn is told the 5-a-slide rule');
  eq(body.ops, [], 'AI guard: 10 rows on one slide never applies');
  const system = aiCalls[0].system;
  ok(/a split divides THOSE rows/.test(system) && /WRONG for "split it into 2 slides"/.test(system), 'AI prompt: the split rule and the wrong example');
  ok(/at most 5 entries/.test(system), 'AI prompt: the 5-a-slide rule');
}
{
  // Design from a brief: the owner's 10-row brief -> a carousel of 5 + 5.
  T.deps.aiText = async () => { throw new Error('no AI in this test'); };
  T.deps.aiPlan = async () => { throw new Error('no AI in this test'); };
  T.deps.aiLight = async () => ({ text: '{}', cost: 0 });
  T.deps.aiWebResearch = async () => { throw new Error('no web'); };
  T.deps.aiLayout = async () => { throw new Error('no layouts'); };
  T.deps.esTags = async () => [];
  T.deps.findHeadshot = async () => ({ ok: false, reason: 'not-found' });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: BRIEF, layouts: false });
  eq(status, 200, 'brief: 200');
  const lists = body.options.filter(o => /^listicle-type-/.test(o.template));
  ok(lists.length >= 1, `brief: a list option (${body.options.map(o => o.template).join(', ')})`);
  for (const o of lists) {
    eq(rowsOf(o).length, 5, `brief: ${o.template} slide 1 holds 5`);
    eq(o.carousel?.length, 1, `brief: ${o.template} has one more slide`);
    eq([...names(o), ...names(o.carousel[0].option)], R10, `brief: ${o.template} every row once, in order, over the 2 slides`);
    eq(o.carousel[0].option.template, o.template, `brief: ${o.template} slide 2 is the same template`);
  }
  ok(body.notes.some(n => /at most 5 entries, so your 10 are a carousel of 2: 1-5 on slide 1, 6-10 on slide 2/.test(n)), `brief: a plain note (${body.notes.join(' / ')})`);
  ok(!body.options.some(o => o.template === 'cover' && (o.carousel || []).length), 'brief: no Cover carousel');
  // Live 2026-12-04: the AI plan spread the pasted 10 rows over 2 slides of
  // its own; both failed the list checks and two AI layouts ("1 | NAME |
  // TEAM" rows) replaced the Ranked List. A pasted list the plan splits is
  // built by code and paginated: same 5 + 5 carousel, no layouts.
  const half = (from, to) => ({ template: 'listicle-type-2', fields: { title: TITLE, rows: ranked(10).listicle.rows.slice(from, to) } });
  T.deps.aiPlan = async () => ({ text: JSON.stringify({ structure: 'list', posts: 1, post: 1, subject: '', sport: 'NBA', team: '', copy: [{ slide: 1, role: 'title', text: TITLE }, { slide: 2, role: 'title', text: TITLE }], instructions: [], photos: [], research: [], slides: [{ n: 1, shape: 'list', fit: 'partial', designs: [half(0, 5)] }, { n: 2, shape: 'list', fit: 'partial', designs: [half(5, 10)] }], notes: ['Ten rows split into two slides of five.'] }), cost: 0, model: 'mock' });
  let layoutCalls = 0;
  T.deps.aiLayout = async () => { layoutCalls += 1; throw new Error('no layouts'); };
  const split = await call({ mode: 'design', workspace: 'instagram', brief: `${BRIEF} `, layouts: true });
  eq(split.status, 200, 'plan split: 200');
  eq(split.body.debug?.planSkip, 'pasted-list-split', 'plan split: the plan is set aside for the pasted list');
  ok(!split.body.options.some(o => o.template === 'ai-layout'), `plan split: no AI layout replaces the list (${split.body.options.map(o => o.template).join(', ')})`);
  const listed = split.body.options.filter(o => /^listicle-type-/.test(o.template));
  ok(listed.length >= 1 && listed.every(o => rowsOf(o).length === 5 && o.carousel?.length === 1), 'plan split: list options are 5 + 5 carousels');
  eq(layoutCalls, 0, 'plan split: no layout AI call');
}

// ─── 5. Headshots ──────────────────────────────────────────────────────────
{
  const INTENT = require('../netlify/functions/_brief-intent.js');
  const H = require('../netlify/functions/_headshots.js');
  eq(INTENT.personRow({ entity: 'Ray Allen' }), 'Ray Allen', 'person row: a name');
  eq(INTENT.personRow({ entity: 'Kelly Oubre Jr.' }), 'Kelly Oubre Jr.', 'person row: a suffix');
  eq(INTENT.personRow({ entity: 'Defense is elite' }), '', 'person row: not a sentence');
  eq(INTENT.personRow({ entity: 'Tom Brady & Bill Belichick' }), '', 'person row: not a pair');
  eq(INTENT.personRow({ entity: 'Golden State Warriors' }, name => Boolean(H.resolveTeam(name))), '', 'person row: not a team');
  eq(INTENT.personRow({ entity: 'Curry' }), '', 'person row: one word is too thin to look up');
  // The real lookup (_headshots.js findHeadshot, ESPN search mocked): what
  // ESPN's public search actually returns for these names (checked by hand
  // 2026-12-04): current players are found; Ray Allen / Reggie Miller / Kyle
  // Korver are not (retired players are not in the search), and "ray allen"
  // finds only Ray Allen III, a college player.
  const item = (id, name, league, team) => ({ id, displayName: name, shortName: name, type: 'player', league, headshot: { href: `https://a.espncdn.com/i/headshots/${league}/players/full/${id}.png` }, teamRelationships: team ? [{ displayName: team, core: { displayName: team, abbreviation: 'X', id: '1', color: '1D428A', alternateColor: 'FFC72C' } }] : [] });
  espn = {
    'stephen curry': [item('3975', 'Stephen Curry', 'nba', 'Golden State Warriors')],
    'james harden': [item('3992', 'James Harden', 'nba', 'LA Clippers')],
    'klay thompson': [item('6475', 'Klay Thompson', 'nba', 'Dallas Mavericks')],
    'ray allen': [item('5174625', 'Ray Allen III', 'mens-college-basketball', 'Somewhere')],
    'reggie miller': [], 'kyle korver': [],
    'damian lillard': [item('6606', 'Damian Lillard', 'nba', 'Portland Trail Blazers')],
  };
  H._test.LIVE.clear();
  const rows = ranked(10).listicle.rows.slice(0, 7);
  fetched.length = 0;
  const res = await INTENT.rowHeadshots(rows, { findHeadshot: (name, opts) => H.findHeadshot(name, { ...opts, ctx: { restRequest: async () => { const e = new Error('no table'); e.code = 'not_installed'; throw e; } } }), league: 'NBA', token: 'tok', budgetMs: 3000, isTeam: name => Boolean(H.resolveTeam(name)) });
  const by = Object.fromEntries(res.rows.map(r => [r.entity, r.headshot?.url || '']));
  ok(/\/3975\.png$/.test(by['Stephen Curry']), 'headshot: Stephen Curry found (ESPN)');
  ok(/\/3992\.png$/.test(by['James Harden']), 'headshot: James Harden found though the brief\'s team differs (name match)');
  eq(by['Ray Allen'], '', 'headshot: Ray Allen III (college) never stands in for Ray Allen');
  eq(by['Reggie Miller'], '', 'headshot: a retired player ESPN search lacks -> none (initials stay)');
  ok(res.rows.find(r => r.entity === 'Stephen Curry').headshot.credit === 'Headshot: ESPN', 'headshot: the ESPN credit travels with it');
  ok(fetched.every(u => u.startsWith('https://site.web.api.espn.com/apis/common/v3/search?query=')), 'headshot: only the allow-listed ESPN search was called (mocked)');
  ok(!fetched.some(u => /retired/i.test(u)), 'headshot: "Retired" is never sent as a team');
  ok(fetched.every(u => /&sport=basketball&league=nba$/.test(u)), 'headshot: the lookup is held to the list\'s league');
  // A slow source never holds the design up.
  const slow = await INTENT.rowHeadshots(rows, { findHeadshot: () => new Promise(r => setTimeout(() => r({ ok: false }), 500)), league: 'nba', budgetMs: 50 });
  ok(slow.late && slow.found === 0, 'headshot: over budget -> rows as they were');
  eq((await INTENT.rowHeadshots(rows, {})).rows, rows, 'headshot: no lookup -> rows unchanged');
  // brief-design passes headshots through to Ranked List rows.
  T.deps.findHeadshot = async name => (name === 'Stephen Curry' ? { ok: true, best: { name: 'Stephen Curry', league: 'nba', url: 'https://a.espncdn.com/i/headshots/nba/players/full/3975.png', score: 100, credit: 'Headshot: ESPN', source: 'espn', teamColors: ['#1D428A'] } } : { ok: false });
  // A names-only ranking: the rules build a Ranked List without AI.
  const namesBrief = ["NBA's All-Time 3-Point Leaders", ...PLAYERS.map(([name], i) => `${i + 1}. ${name}`)].join('\n');
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: namesBrief, layouts: false });
  const list = body.options.find(o => o.template === 'listicle-type-2');
  // (One headshot among the rows is uneven: a list shows one kind of image or none.)
  ok(list && !list.listicle.rows.some(r => r.headshot), 'brief: a headshot found for only one row is not shown (one kind of image a list, or none)');
  T.deps.findHeadshot = async name => ({ ok: true, best: { name, league: 'nba', url: `https://a.espncdn.com/i/headshots/nba/players/full/${name.length}.png`, score: 100, credit: 'Headshot: ESPN', source: 'espn' } });
  const every = (await call({ mode: 'design', workspace: 'instagram', brief: namesBrief, layouts: false })).body.options.find(o => o.template === 'listicle-type-2');
  ok(every && every.listicle.rows.every(r => r.headshot?.url), 'brief: every row with its headshot -> the Ranked List rows carry them');
  // The page's slot rule (frameup-spec.js): ES photo, else headshot in the player slot; no team logo -> the ring.
  const spec = read('frameup-spec.js');
  ok(/const ring = !logo && head\?\.ring \? head\.ring : ''/.test(spec) && /const player = esPhoto \|\| \(!ring && head\?\.cut \? head\.cut : ''\)/.test(spec), 'page: headshot slot rule (no face twice)');
  ok(/logoSrc: logo\?\.src \|\| ring/.test(spec), 'page: a row with no team logo shows the headshot ring, not initials');
}
// ─── Wiring ────────────────────────────────────────────────────────────────
{
  const brief = read('frameup-brief.js');
  ok(/Core\(\)\.paginate\(option, ws\)/.test(brief) && /listCarouselFor\(index\)/.test(brief), 'page: options are paginated and the carousel follows the picked option');
  const editPage = read('frameup-brief-edit.js');
  ok(/function wholeList\(design\)/.test(editPage) && /Core\(\)\.listEdit\(instruction, whole\)/.test(editPage), 'page: a split works on the whole list across the carousel');
  ok(/patch\.trim && patch\.engine === 'rules' \? 'edit'/.test(editPage), 'page: a rules trim may drop rows');
}
// ─── Social audit handover (2026-12-04) ───────────────────────────────────
{
  // Chips: no colour chips where the colour card is hidden, no headline chip
  // on headline-less templates, Head-to-Head <-> Stat Table.
  const chips = d => E.suggestions({ workspace: 'instagram', team: 'Lakers', ...d }, { options: 1 });
  for (const t of ['listicle-type-2', 'listicle-type-1', 'stat-table', 'stats-double-ent', 'quote', 'double-entity-quote', 'power-rankings']) {
    ok(!chips({ template: t, fields: { rows: [] } }).some(c => c === 'Darker' || c === 'Team colours'), `chips: no colour chips on ${t}`);
  }
  ok(chips({ template: 'cover', fields: {} }).includes('Darker') && chips({ template: 'cover', fields: {} }).includes('Team colours'), 'chips: the Cover keeps its colour chips');
  for (const t of ['player-stat-line', 'team-record', 'double-entity-quote']) ok(!chips({ template: t, fields: {} }).includes('Shorten the headline'), `chips: no headline chip on ${t}`);
  ok(chips({ template: 'quote', fields: {} }).includes('Shorten the headline'), 'chips: a Quote keeps the headline chip');
  ok(chips({ template: 'stats-double-ent', fields: {} }).includes('Use the stat table'), 'chips: Head-to-Head offers the Stat Table');
  ok(chips({ template: 'stat-table', fields: { rows: [{ name: 'A' }, { name: 'B' }] } }).includes('Use the head-to-head'), 'chips: a two-player Stat Table offers the Head-to-Head');
  ok(!chips({ template: 'stat-table', fields: { rows: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] } }).includes('Use the head-to-head'), 'chips: three players are not a head-to-head');

  // Contrast on the light list look: the editor's own helpers, run here.
  const html = read('index.html');
  const fn = name => html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))?.[0] || '';
  const src = ['hexToRgb', 'channelToLinear', 'luminance', 'contrastRatio', 'hexToRgbTuple', 'mixHex', 'listicleOnAccent', 'listicleInk'].map(fn);
  ok(src.every(Boolean), 'contrast: helpers found in index.html');
  const lib = new Function(`${src.join('\n')}; return { contrastRatio, listicleOnAccent, listicleInk };`)();
  ok(lib.listicleOnAccent('#FDB927') === '#08090A' && lib.listicleOnAccent('#FFA300') === '#08090A', 'contrast: Lakers / Rams gold rank boxes get a black number');
  ok(lib.listicleOnAccent('#552583') === '#FFFFFF' && lib.listicleOnAccent('#CE1141') === '#FFFFFF', 'contrast: dark team colours keep the white number (unchanged)');
  const gold = lib.listicleInk('#FDB927');
  ok(gold !== '#FDB927' && lib.contrastRatio(gold, '#E9E9E9') >= 4.5, `contrast: Lakers gold subtitle darkened to ${gold} (>= 4.5:1)`);
  ok(lib.listicleInk('#1D428A') === '#1D428A', 'contrast: a dark team colour subtitle is unchanged');
  ok(/fillStyle = listicleInk\(row\.accent\);/.test(html) && (html.match(/fillStyle = listicleOnAccent\(accent\);/g) || []).length === 2, 'contrast: Ranked List + Rankings Table use the helpers');

  // Edit with AI opens on Quote of the Day (its header, quote, who said it).
  const editPage = read('frameup-brief-edit.js');
  ok(/asset === 'ig-quote-of-the-day'/.test(editPage) && /quote: String\(values\.quote\)\.trim\(\)/.test(editPage), 'page: Quote of the Day is read from the canvas');
}

// ─── Back on one slide (2026-12-05: merge asks used to split AGAIN) ───────
{
  const rows = Array.from({ length: 10 }, (_, i) => ({ rank: String(i + 1), entity: `Player ${i + 1}`, subtitle: 'x', team: '' }));
  const list = { workspace: 'instagram', template: 'listicle-type-2', fields: { title: 'TOP 10', rows }, listicle: { title: 'TOP 10', rows }, lines: [] };
  const grid = { workspace: 'instagram', template: 'power-rankings', fields: { title: 'NFL POWER RANKINGS', league: 'nfl', rows: Array.from({ length: 11 }, (_, i) => ({ rank: i + 1, team: `T${i}`, change: '-' })) } };
  const merges = ['put it back on one slide', 'merge the slides', 'undo the split', 'combine them into one post', 'unsplit', 'join the slides back together', 'go back to one slide', 'all on one slide', 'make it one slide again', 'no more carousel', 'Merge The Slides'];
  for (const d of [list, grid]) {
    for (const text of merges) {
      const p = E.localPatch(text, d, {});
      ok(p && p.ops.length === 1 && p.ops[0].op === 'undo' && p.ops[0].what === 'slides', `merge (${d.template}): "${text}" undoes the split, never splits again`);
      ok(!E.splitCheck(text, d, p.ops), `merge (${d.template}): "${text}" is not held to the split rule`);
    }
  }
  ok(E.normalizeOps([{ op: 'undo', what: 'slides' }], list, {}).ops[0].what === 'slides', 'merge: the undo target survives patch validation');
  ok(!E.localPatch('combine the PTS and REB columns', list, {})?.ops?.some(op => op.op === 'undo'), 'merge: "combine" with no slide word is not a merge');
  for (const text of ['split into 2 slides', 'make it a carousel of 3', 'split it in half', 'spread it across 2 slides']) ok(E.localPatch(text, list, {}).ops.some(op => op.op === 'slides'), `merge words do not catch a split: "${text}"`);
  const big = { ...grid, fields: { ...grid.fields, rows: Array.from({ length: 32 }, (_, i) => ({ rank: i + 1, team: `T${i}`, change: '-' })) } };
  // The carousel holds 10 slides (2026-12-05, was 5): 6 slides of a 32-team grid is fine now.
  const six = E.localPatch('6 slides', big, {});
  ok(six.ops.find(op => op.op === 'slides')?.count === 6 && !/carousel holds/.test(six.reply), 'grid: 6 slides of 32 teams is 6 slides (the carousel holds 10)');
  const huge = { ...grid, fields: { ...grid.fields, rows: Array.from({ length: 48 }, (_, i) => ({ rank: i + 1, team: `T${i}`, change: '-' })) } };
  ok(/^A carousel holds 10 slides, so it's 10, not 12\./.test(E.localPatch('12 slides', huge, {}).reply), 'grid: asking for 12 slides says why it is 10');
  ok(/^Each slide needs at least 4 teams, so it's 2 slides, not 5\./.test(E.localPatch('split into 5 slides', grid, {}).reply), 'grid: too few teams for the asked count says why');
  const page = read('frameup-brief-edit.js');
  ok(/op\.what === 'slides'/.test(page) && /filter\(e => e\.slidesBefore\)\.pop\(\)/.test(page), 'page: a merge undoes the last split, wherever it is in the list');
}

// ─── The carousel holds 10 slides (owner, 2026-12-05) ──────────────────────
{
  const C = require('../frameup-brief-core.js');
  const R = require('../frameup-rules.js');
  eq([R.LIST.maxSlides, C.LIST_DEFAULT.maxSlides, C.listLimits('stat-table').maxSlides], [10, 10, 10], 'ten: rules, core default and list limits agree on 10 slides');
  const mk = n => Array.from({ length: n }, (_, i) => ({ rank: String(i + 1), entity: `Skater ${String.fromCharCode(65 + (i % 26))}${i}`, subtitle: 'goals', team: '' }));
  const ranked = n => ({ workspace: 'instagram', template: 'listicle-type-1', fields: { title: 'MOST GOALS', rows: mk(n) }, listicle: { title: 'MOST GOALS', rows: mk(n) }, lines: [] });
  // 34 rows -> 7 slides (5,5,5,5,5,5,4), every row once, in order.
  const paged = C.paginate(ranked(34));
  eq(paged.carousel.length, 6, 'ten: 34 rows paginate to 7 slides (slide 1 + 6 more)');
  eq(paged.carousel.map(c => c.slot), [1, 2, 3, 4, 5, 6], 'ten: the later slides fill slots 1-6 in order');
  const all = [...rowsOf(paged), ...paged.carousel.flatMap(c => rowsOf(c.option))].map(r => r.entity);
  eq(all, mk(34).map(r => r.entity), 'ten: every row once, in order, across 7 slides');
  // 50 rows fill exactly 10 slides; 51 rows would need 11 (left on one option, as before).
  eq(C.paginate(ranked(50)).carousel.length, 9, 'ten: 50 rows fill all 10 slides');
  ok(!C.paginate(ranked(51)).carousel, 'ten: 51 rows need 11 slides, more than the carousel holds: not paginated');
  // Edit with AI: "split it into 8 slides" on a 40-row list.
  const eight = E.localPatch('split it into 8 slides', ranked(40), {});
  eq(eight.ops.find(op => op.op === 'slides')?.count, 8, 'ten: "split it into 8 slides" makes 8 slides');
  eq(eight.ops.find(op => op.op === 'slides')?.slides.length, 7, 'ten: slides 2-8 come with the patch');
  // 60 rows at 5 a slide need 12: the reply names the real limit.
  ok(/the carousel holds 10\./.test(E.localPatch('split it into 12 slides', ranked(60), {}).reply), 'ten: 60 rows say the carousel holds 10');
  // Asked for more slides than the carousel holds, but the rows fit: capped at 10, with why.
  const capped = E.localPatch('Split Into Twelve Slides!', ranked(30), {});
  eq(capped.ops.find(op => op.op === 'slides')?.count, 10, 'ten: "twelve slides" on 30 rows is capped at 10 slides');
  ok(/^A carousel holds 10 slides, so it's 10, not 12:/.test(capped.reply), 'ten: the capped reply says the carousel holds 10');
  const fifteen = E.localPatch('split it into 15 slides', ranked(40), {});
  eq(fifteen.ops.find(op => op.op === 'slides')?.count, 10, 'ten: "15 slides" on 40 rows is capped at 10 slides');
  // Rows that truly need more than 10 slides: the reply gives the real count, not the asked one.
  ok(/60 \S+ at 5 a slide need 12 slides/.test(E.localPatch('split it into 20 slides', ranked(60), {}).reply), 'ten: 60 rows asked for 20 say they need 12 slides');
  // The server side of Edit with AI uses the same limit (prompt and later-slide cap).
  const server = read('netlify/functions/_brief-edit.js');
  ok(!/Math\.min\(4,/.test(server) && /maxSlides - 1/.test(server) && /2-\$\{CORE\.listRules\(\)\.maxSlides\}/.test(server), 'ten: the Edit with AI server keeps up to 9 later slides and tells the AI 2-10');
  ok(!/CAROUSEL_SLIDES = 5/.test(read('generate.html')) && /FrameUpRules\?\.LIST\?\.maxSlides/.test(read('generate.html')), 'ten: Generate opens up to the shared slide limit as a carousel');
  // Pasted stat lines: every player kept (no cut to 5), so a long table can go over slides.
  const goalies = ['Ana Ruiz', 'Bea Chen', 'Cleo Park', 'Dana Moss', 'Eva Lind', 'Fay Ortiz', 'Gia Hale', 'Hana Ito'];
  const statAsk = C.readAsk(`hockey goalie STAT LINES...\n${goalies.map((name, i) => `${name}: ${20 + i} saves, ${2 + i} goals`).join('\n')}`);
  eq(statAsk.statRows?.rows.map(r => r.name), goalies, 'ten: 8 pasted stat lines keep all 8 players, in order');
  // Patch validation keeps up to 9 later slides and a count of up to 10.
  const opt = n => ({ template: 'cover', fields: { pills: [`Slide ${n}`] } });
  const norm = E.normalizeOps([{ op: 'slides', count: 14, slides: Array.from({ length: 12 }, (_, i) => ({ n: i + 2, ...opt(i + 2) })) }], { workspace: 'instagram', template: 'cover', fields: { pills: ['x'] } }, {});
  eq([norm.ops[0].count, norm.ops[0].slides.length], [10, 9], 'ten: a slides op is held to 10 slides (9 after this one)');
  // No 5-slide caps left in the page code this lane owns.
  const page = read('index.html');
  ok(/const MAX_INSTAGRAM_SLIDES = 10;/.test(page) && /length: MAX_INSTAGRAM_SLIDES/.test(page), 'ten: the editor makes MAX_INSTAGRAM_SLIDES slide states');
  ok(!/data-carousel-slide="[1-9]"/.test(page), 'ten: slide buttons 2-10 are made from the slide states, not written in the markup');
  ok(!/Math\.min\(5,/.test(read('frameup-brief.js')) && !/: 5\) - 1/.test(read('frameup-brief-apply.js')) && !/Math\.min\(5,/.test(read('frameup-brief-edit-core.js')), 'ten: no Math.min(5, …) slide caps in brief, apply or edit-core');
}

console.error = quiet.error;
console.warn = quiet.warn;
console.log(`brief split tests: ${passed} passed`);
