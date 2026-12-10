#!/usr/bin/env node
// Swap photo / "Different photo" on templates that draw photos without one
// main photo (audit X3, project-docs/template-audit-social.md):
//   1. catalog: photos 'two' (Two-Person Quote, Head-to-Head), 'slots' (Stat
//      Table, Three-Up), 'backdrop' (Multiple Tweets); photo: true still means
//      one main photo (brief-design.js needsPhoto), so these stay photo: false;
//      photoKind for every kind
//   2. chips: "Different photo" / "Celebration photo" on 'two', "Different
//      photo" on 'slots' and on a backdrop with a photo; nothing on the grid
//   3. server (_brief-edit.js through brief-design.js mode 'edit', mocked): a
//      photo ask on a two-person design searches the ES Image Pool for the
//      subject; on a Stat Table / Three-Up it says to use Swap photo (no search)
//   4. page wiring (frameup-brief.js / -apply.js / -edit.js, read as text)
//   5. frameup-brief-apply.js swapPhoto / applyInPlace in a vm (review fixes
//      2026-12-10: a person on neither side, suffixes, failed loads)
// Section 3 also covers the review fixes: on a two-person design an ask for
// the other player's photo or the top / bottom photo runs no paid search.
// The page itself is checked in headless Chrome by check-brief-photo-slots.mjs.
// Every network call is mocked: no AI, no Supabase, no image search.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const Core = require('../frameup-brief-core.js');
const E = require('../frameup-brief-edit-core.js');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

// ─── 1. Catalog ────────────────────────────────────────────────────────────
{
  const IG = Core.TEMPLATES.instagram;
  eq(IG['double-entity-quote'].photos, 'two', 'catalog: Two-Person Quote draws a photo per person');
  eq(IG['stats-double-ent'].photos, 'two', 'catalog: Head-to-Head draws a photo per person');
  eq(IG['stat-table'].photos, 'slots', 'catalog: Stat Table has a photo per row');
  eq(IG['three-up'].photos, 'slots', 'catalog: Three-Up has a photo per panel');
  eq(IG['twitter-multi'].photos, 'backdrop', 'catalog: Multiple Tweets has an optional backdrop');
  ok(['double-entity-quote', 'stats-double-ent', 'stat-table', 'three-up', 'twitter-multi'].every(id => IG[id].photo === false), 'catalog: photo stays false on them (one main photo that must not be blank)');
  ok(Object.entries(IG).every(([, t]) => !(t.photo && t.photos)), 'catalog: no template is both');
  const kinds = { cover: 'one', 'stats-single-ent': 'one', 'bullets-photo': 'one', 'double-entity-quote': 'two', 'stats-double-ent': 'two', 'stat-table': 'slots', 'three-up': 'slots', 'twitter-multi': 'backdrop', 'power-rankings': '', 'listicle-type-1': '', 'listicle-type-2': '' };
  Object.entries(kinds).forEach(([id, kind]) => eq(Core.photoKind('instagram', id), kind, `photoKind: ${id} -> ${kind || '(none)'}`));
  eq(Core.photoKind('newsletter', 'tag-fi'), 'one', 'photoKind: a newsletter FI keeps its one photo');
  eq(Core.photoKind('newsletter', 'section-header'), '', 'photoKind: a section header has none');
  eq(Core.photoKind('instagram', 'nope'), '', 'photoKind: an unknown template has none');
}

// ─── 2. Chips ──────────────────────────────────────────────────────────────
{
  const two = { workspace: 'instagram', template: 'stats-double-ent', fields: { headline: 'A vs B', a: { name: 'Patrick Mahomes' }, b: { name: 'Josh Allen' } } };
  ok(E.suggestions(two, { photos: 2, options: 1 }).includes('Different photo'), 'chips: Head-to-Head with 2 checked photos offers "Different photo"');
  ok(E.suggestions(two, { photos: 1, options: 1 }).includes('Celebration photo'), 'chips: Head-to-Head with 1 photo offers a search');
  const quote = { workspace: 'instagram', template: 'double-entity-quote', fields: { a: { quote: 'x', name: 'A' }, b: { quote: 'y', name: 'B' } } };
  ok(E.suggestions(quote, { photos: 3, options: 1 }).includes('Different photo'), 'chips: Two-Person Quote offers "Different photo"');
  const table = { workspace: 'instagram', template: 'stat-table', fields: { title: 'T', columns: ['PTS'], rows: [{ name: 'A', stats: ['1'] }, { name: 'B', stats: ['2'] }, { name: 'C', stats: ['3'] }] } };
  const tableChips = E.suggestions(table, { photos: 0, options: 1 });
  ok(tableChips.includes('Different photo') && !tableChips.includes('Celebration photo'), `chips: Stat Table offers "Different photo" (its slot picker), no search (${tableChips})`);
  ok(E.suggestions({ workspace: 'instagram', template: 'three-up', fields: { title: 'T', panels: [] } }, { photos: 0 }).includes('Different photo'), 'chips: Three-Up offers "Different photo"');
  const tweets = { workspace: 'instagram', template: 'twitter-multi', fields: { headline: '' } };
  ok(E.suggestions(tweets, { photos: 2 }).includes('Different photo'), 'chips: a Multiple Tweets backdrop with checked photos');
  ok(!E.suggestions(tweets, { photos: 0 }).some(c => /photo/i.test(c)), 'chips: no photo chip on Multiple Tweets with no photos');
  // One checked photo: the chip would be a paid search (Swap photo clears the backdrop instead).
  ok(!E.suggestions(tweets, { photos: 1 }).some(c => /photo/i.test(c)), 'chips: no photo chip on Multiple Tweets with one photo (no paid search)');
  ok(!E.suggestions({ workspace: 'instagram', template: 'power-rankings', fields: { rows: [] } }, { photos: 3 }).some(c => /photo/i.test(c)), 'chips: the grid still has no photo chip');
  ok(E.suggestions({ workspace: 'instagram', template: 'cover', fields: { pills: ['A'] } }, { photos: 2 }).includes('Different photo'), 'chips: the Cover is unchanged');
  // The chip reads as a local "next photo" (Stat Table / Three-Up: the page opens the slot picker).
  eq(E.localPatch('Different photo', two, {}).ops, [{ op: 'photo', next: true }], 'chip: "Different photo" is the next checked photo, no AI');
  eq(E.localPatch('Different photo', table, {}).ops, [{ op: 'photo', next: true }], 'chip: on a Stat Table too (the page turns it into the picker)');
}

// ─── 3. Server (mocked) ────────────────────────────────────────────────────
for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'SLACK_AI_ALERTS_WEBHOOK_URL']) delete process.env[name];
process.env.AI_GATEWAY_API_KEY = 'gw-test';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async url => {
  const href = String(url);
  if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: 0, by_feature: {}, calls: 1 }]);
  if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
  if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
  if (href.includes('/rest/v1/rpc/')) return reply(200, null);
  if (href.includes('/wp-json/wp/v2/')) return reply(200, []);
  if (href.startsWith('https://ai-gateway.vercel.sh/')) throw new Error('stop: a real AI call was attempted');
  throw new Error(`offline in tests: ${href}`);
};
const authPath = path.join(root, 'netlify/functions/_supabase-auth.js');
const realAuth = require(authPath);
require.cache[authPath].exports = { ...realAuth, authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }), verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }) };
const quiet = { error: console.error, warn: console.warn };
console.error = () => {};
console.warn = () => {};
try {
  const Brief = require('../netlify/functions/brief-design.js');
  const T = Brief._test;
  let aiCalls = 0;
  // No AI unless a test queues a mocked reply.
  let aiQueue = [];
  T.deps.aiEdit = async () => {
    const next = aiQueue.shift();
    if (!next) { aiCalls += 1; throw new Error('no AI in this test'); }
    return { text: JSON.stringify(next), cost: 0.006, model: 'mock' };
  };
  let photoCalls = [];
  T.deps.findPhotos = async args => {
    photoCalls.push(args);
    return { ok: true, cost: 0.002, photos: [{ url: '/api/es-image-search?image=c1', sourceUrl: 'https://image-cdn.essentiallysports.com/c1.jpg', title: 'Josh Allen celebrates', verified: true, kind: 'action' }] };
  };
  T.deps.esCoverage = async () => ({ articles: [] });
  const call = async body => {
    const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const h2h = { workspace: 'instagram', template: 'stats-double-ent', label: 'Head-to-Head Stats', layout: 'default', subject: 'Josh Allen', sport: 'NFL', fields: { headline: 'Allen vs Mahomes', a: { name: 'Josh Allen', stats: [{ value: '1', label: 'TD' }, { value: '2', label: 'INT' }, { value: '3', label: 'YDS' }, { value: '4', label: 'RTG' }] }, b: { name: 'Patrick Mahomes', stats: [{ value: '5', label: 'TD' }, { value: '6', label: 'INT' }, { value: '7', label: 'YDS' }, { value: '8', label: 'RTG' }] } }, photo: { title: 'Josh Allen', sourceUrl: 'https://image-cdn.essentiallysports.com/old.jpg' } };
  photoCalls = [];
  const a = await call({ mode: 'edit', workspace: 'instagram', brief: 'Allen vs Mahomes', design: h2h, instruction: 'use a celebration photo' });
  eq(a.status, 200, 'server two: 200');
  ok(photoCalls.length > 0 && photoCalls.every(c => c.person === 'Josh Allen' && c.query === 'celebration'), 'server two: one ES Image Pool search for the subject (was "has no photo")');
  ok(photoCalls.every(c => c.exclude.includes('https://image-cdn.essentiallysports.com/old.jpg')), 'server two: never the photo already on the design');
  eq(a.body.ops[0]?.op, 'photo', `server two: a photo op comes back (${a.body.reply})`);
  ok(a.body.engine === 'rules' && aiCalls === 0, 'server two: no AI call');

  // The other person's photo, or the top / bottom photo: no paid search (it
  // would have searched the subject and changed the subject's side), the
  // reply points at Swap photo → that side (review 2026-12-10, problem 1).
  const noSearch = async (design, instruction, pattern, what) => {
    photoCalls = [];
    const r = await call({ mode: 'edit', workspace: 'instagram', brief: 'Allen vs Mahomes', design, instruction });
    eq(r.status, 200, `${what}: 200`);
    eq(r.body.ops, [], `${what}: no photo op`);
    ok(photoCalls.length === 0 && aiCalls === 0 && r.body.costUsd === 0, `${what}: no search, no AI, no cost`);
    ok(pattern.test(r.body.reply), `${what}: ${r.body.reply}`);
  };
  await noSearch(h2h, 'use a photo of Mahomes', /^To change Patrick Mahomes's photo, use Swap photo → Bottom: Patrick Mahomes\.$/, 'server two: "use a photo of <other player>"');
  await noSearch(h2h, 'change Mahomes photo', /Swap photo → Bottom: Patrick Mahomes/, 'server two: "change <other player> photo"');
  await noSearch(h2h, 'swap the bottom photo', /^To change the bottom photo \(Patrick Mahomes\), use Swap photo → Bottom: Patrick Mahomes\.$/, 'server two: "swap the bottom photo"');
  await noSearch(h2h, 'different photo for the bottom', /Swap photo → Bottom: Patrick Mahomes/, 'server two: "different photo for the bottom"');
  await noSearch(h2h, 'swap the top photo', /^To change the top photo \(Josh Allen\), use Swap photo → Top: Josh Allen\.$/, 'server two: "swap the top photo" (even the subject\'s side)');
  // The surname rule leaves a suffix off (jr / sr / ii / iii / iv / v).
  const h2hII = { ...h2h, fields: { ...h2h.fields, b: { ...h2h.fields.b, name: 'Patrick Mahomes II' } } };
  await noSearch(h2hII, 'use a photo of Mahomes', /Swap photo → Bottom: Patrick Mahomes II/, 'server two: side b "Patrick Mahomes II" is Mahomes');
  const quote2 = { workspace: 'instagram', template: 'double-entity-quote', label: 'Two-Person Quote', layout: 'default', subject: 'Josh Allen', sport: 'NFL', fields: { a: { quote: 'We keep going', name: 'Josh Allen' }, b: { quote: 'Respect to him', name: 'Marvin Harrison Jr.' } } };
  await noSearch(quote2, 'use a photo of Harrison', /Swap photo → Bottom: Marvin Harrison Jr\./, 'server two: "Marvin Harrison Jr." is Harrison');
  // Accents are folded first (review 2026-12-10): "Ronald Acuña Jr." is acuna,
  // never the fragment "a", so an ordinary word does not name him.
  const mlb = { workspace: 'instagram', template: 'stats-double-ent', label: 'Head-to-Head Stats', layout: 'default', subject: 'Aaron Judge', sport: 'MLB', fields: { headline: 'Judge vs Acuña', a: { name: 'Aaron Judge', stats: h2h.fields.a.stats }, b: { name: 'Ronald Acuña Jr.', stats: h2h.fields.b.stats } } };
  photoCalls = [];
  // (The AI path, as the review found it: the AI's photo query names the subject.)
  aiQueue.push({ ops: [{ op: 'photo', query: 'Aaron Judge hitting a home run' }], reply: 'Swapped.' });
  const judge = await call({ mode: 'edit', workspace: 'instagram', brief: 'Judge vs Acuña', design: mlb, instruction: 'show the big man from the Bronx hitting a home run in the playoff game please' });
  aiQueue = [];
  ok(photoCalls.length > 0 && photoCalls.every(c => c.person === 'Aaron Judge'), `server two: "hitting a home run" is not Acuña's photo (${judge.body.reply})`);
  eq(judge.body.ops[0]?.op, 'photo', 'server two: ...a photo for the subject\'s side');
  aiQueue.push({ ops: [{ op: 'photo', query: 'Ronald Acuña Jr. trophy' }], reply: 'Swapped.' });
  photoCalls = [];
  const acunaAi = await call({ mode: 'edit', workspace: 'instagram', brief: 'Judge vs Acuña', design: mlb, instruction: 'show the Braves star lifting the trophy after the big win please' });
  aiQueue = [];
  ok(photoCalls.length === 0 && /Swap photo → Bottom: Ronald Acuña Jr\./.test([acunaAi.body.reply, ...(acunaAi.body.notes || [])].join(' ')), `server two (AI): an accented other player is not searched (${acunaAi.body.reply})`);
  await noSearch(mlb, 'use a photo of Acuna', /Swap photo → Bottom: Ronald Acuña Jr\./, 'server two: "Acuna" (no accent) is "Ronald Acuña Jr."');
  await noSearch(mlb, 'use a photo of Acuña', /Swap photo → Bottom: Ronald Acuña Jr\./, 'server two: "Acuña" is "Ronald Acuña Jr."');
  // An ASCII subject matches the accented side; "is" / "i" are not names.
  const nba = { ...h2h, sport: 'NBA', subject: 'Luka Doncic', fields: { headline: 'Doncic vs Porzingis', a: { name: 'Luka Dončić', stats: h2h.fields.a.stats }, b: { name: 'Kristaps Porziņģis', stats: h2h.fields.b.stats } } };
  photoCalls = [];
  const luka = await call({ mode: 'edit', workspace: 'instagram', brief: 'Doncic vs Porzingis', design: nba, instruction: 'this is the dunk, use a celebration photo' });
  ok(photoCalls.length > 0 && photoCalls.every(c => c.person === 'Luka Doncic'), `server two: subject "Luka Doncic" is side a "Luka Dončić", "this is" names no one (${luka.body.reply})`);
  await noSearch(nba, 'use a photo of Porzingis', /Swap photo → Bottom: Kristaps Porziņģis/, 'server two: "Porzingis" is "Kristaps Porziņģis"');
  await noSearch({ ...nba, subject: 'Kristaps Porzingis' }, 'use a photo of Doncic', /Swap photo → Top: Luka Dončić/, 'server two: "Doncic" is "Luka Dončić"');
  // No subject, or a subject on neither side: the search would change nothing.
  await noSearch({ ...h2h, subject: '' }, 'use a celebration photo', /photo per person: use Swap photo → Top or Bottom/, 'server two: no subject');
  await noSearch({ ...h2h, subject: 'Travis Kelce' }, 'use a celebration photo', /photo per person: use Swap photo → Top or Bottom/, 'server two: a subject on neither side');
  // The subject's own name: a search for the subject, the name not in its words.
  photoCalls = [];
  const own = await call({ mode: 'edit', workspace: 'instagram', brief: 'Allen vs Mahomes', design: h2h, instruction: 'use a photo of Allen' });
  ok(photoCalls.length > 0 && photoCalls.every(c => c.person === 'Josh Allen' && c.query === ''), `server two: "a photo of <subject>" searches the subject (${JSON.stringify(photoCalls.map(c => c.query))})`);
  eq(own.body.ops[0]?.op, 'photo', 'server two: and returns a photo for the subject\'s side');
  // A subject with a suffix still finds its side.
  photoCalls = [];
  await call({ mode: 'edit', workspace: 'instagram', brief: 'Mahomes vs Allen', design: { ...h2hII, subject: 'Patrick Mahomes' }, instruction: 'use a celebration photo' });
  ok(photoCalls.length > 0 && photoCalls.every(c => c.person === 'Patrick Mahomes' && c.query === 'celebration'), 'server two: subject "Patrick Mahomes" is side b "Patrick Mahomes II": one search');
  // The AI path: a photo op naming the other player is not searched either.
  aiQueue.push({ ops: [{ op: 'photo', query: 'Mahomes trophy' }], reply: 'Swapped.' });
  photoCalls = [];
  const viaAi = await call({ mode: 'edit', workspace: 'instagram', brief: 'Allen vs Mahomes', design: h2h, instruction: 'show the guy from Kansas City lifting the trophy after the big win please' });
  ok(photoCalls.length === 0, 'server two (AI): no search for the other player');
  ok(!(viaAi.body.ops || []).some(op => op.op === 'photo'), 'server two (AI): no photo op');
  ok(/Swap photo → Bottom: Patrick Mahomes/.test([viaAi.body.reply, ...(viaAi.body.notes || [])].join(' ')), `server two (AI): says to use Swap photo (${viaAi.body.reply} ${(viaAi.body.notes || []).join(' ')})`);
  aiQueue = [];
  aiCalls = 0;

  const table = { workspace: 'instagram', template: 'stat-table', label: 'Stat Table', layout: 'default', subject: '', fields: { title: 'Leaders', league: 'nba', team: '', columns: ['PTS'], rows: [{ name: 'Jalen Brown', team: '', stats: ['25'] }, { name: 'VJ Edgecombe', team: '', stats: ['21'] }] } };
  photoCalls = [];
  const b = await call({ mode: 'edit', workspace: 'instagram', brief: '', design: table, instruction: 'use a celebration photo' });
  eq(b.body.ops, [], 'server slots: no photo op');
  ok(photoCalls.length === 0 && aiCalls === 0, 'server slots: no search, no AI');
  ok(/photo per row: use Swap photo/.test(b.body.reply), `server slots: says where to pick them (${b.body.reply})`);
  const three = { workspace: 'instagram', template: 'three-up', label: 'Three-Up Panels', layout: 'default', subject: '', fields: { title: 'Injury report', panels: [{ name: 'A B', caption: 'OUT' }, { name: 'C D', caption: 'IN' }] } };
  const c = await call({ mode: 'edit', workspace: 'instagram', brief: '', design: three, instruction: 'use a celebration photo' });
  ok(/photo per panel/.test(c.body.reply) && !c.body.ops.length, `server slots: Three-Up says "per panel" (${c.body.reply})`);
  const grid = { workspace: 'instagram', template: 'power-rankings', label: 'Power Rankings Grid', layout: 'default', subject: '', fields: { title: 'NFL', league: 'nfl', rows: Array.from({ length: 8 }, (_, i) => ({ rank: i + 1, team: ['Bills', 'Chiefs', 'Lions', 'Eagles', 'Ravens', 'Packers', 'Rams', 'Bears'][i], change: '-' })) } };
  const d = await call({ mode: 'edit', workspace: 'instagram', brief: '', design: grid, instruction: 'use a celebration photo' });
  ok(/has no photo/.test(d.body.reply), `server: the grid still has no photo (${d.body.reply})`);
} finally {
  console.error = quiet.error;
  console.warn = quiet.warn;
}

// ─── 4. Page wiring ────────────────────────────────────────────────────────
{
  const brief = read('frameup-brief.js');
  const apply = read('frameup-brief-apply.js');
  const edit = read('frameup-brief-edit.js');
  ok(/const hasPhoto = Boolean\(kind\)/.test(brief) && /photoKindOf\(option\)/.test(brief), 'page: Swap photo shows on every photo kind');
  ok(/const swapOff = !hasPhoto \|\| swap\.off \|\| Boolean\(scope\);/.test(brief) && /els\.swapWrap\.hidden = swapOff;/.test(brief), 'page: the whole Swap photo cell goes when there is no photo, nothing to swap or another slide is open');
  ok(/data-swap-menu/.test(brief) && /role="menuitem" data-side=/.test(brief) && /if \(button\.dataset\.side\) \{ closeMenu\(\); swapPhoto\(button\.dataset\.side\)/.test(brief), 'page: two photos -> a side menu (Top / Bottom)');
  ok(/if \(kind === 'slots'\) \{ openSlotPicker\(option\); return; \}/.test(brief) && /data-tpl4-pool="\$\{index\}"/.test(brief), 'page: slots -> the row / panel ES Image Pool picker');
  ok(/kind === 'backdrop'/.test(brief) && /await Apply\(\)\.setPhoto\(null\)/.test(brief), 'page: backdrop -> each photo, then none');
  ok(/swap: side => swapPhoto\(side\)/.test(brief), 'page: Edit with AI can open Swap photo');
  ok(/photoKind\?\.\(s\.ws, design\.template\) === 'slots'\) \{\s*const opened = Boolean\(Brief\(\)\?\.openSlots\?\.\(design\.template\)\);/.test(edit), 'edit: a photo ask on a slot template opens the picker of the template on screen (no search)');
  ok(/setStatus\('info', opened \? 'Each photo here has its own picker/.test(edit), 'edit: "the first empty one is open" only when the picker opened');
  ok(/openSlots: template => \{\s*if \(!session \|\| running \|\| photoKindOf\(\{ template \}\) !== 'slots' \|\| Apply\(\)\?\.currentTemplate\?\.\(\) !== template/.test(brief) && /openSlotPicker\(\{ template \}\);\s*return true;/.test(brief), 'page: openSlots(template) opens that template\'s picker (only when it is on the canvas and nothing is running), not the brief option\'s');
  ok(/const broken = url =>/.test(brief) && /p\.url && !broken\(p\.url\)/.test(brief) && /&& error\?\.photoUrl\) session\.brokenPhotos = \[\.\.\.\(session\.brokenPhotos \|\| \[\]\), error\.photoUrl\]/.test(brief), 'page: a side / backdrop photo that fails to load (only a failed load) is skipped next time');
  ok(!/if \(photo\) session\.photoIndex = next\.index;/.test(brief) && /\(kind === 'two' \|\| kind === 'backdrop'\) && photo\) \{ const k = session\.photos\.findIndex/.test(brief), 'page: the backdrop index moves only after its photo is on');
  ok(/catch \(error\) \{ session\.photoIndex = photoBefore; throw error; \}/.test(brief), 'page: an Edit with AI photo that did not go on keeps the brief\'s photo');
  ok(/if \(ctx\.missed\.length\) \{ session\.photoIndex = photoBefore; if \(Array\.isArray\(missed\)\) missed\.push\(\.\.\.ctx\.missed\); \}/.test(brief), 'page: mixed with other changes, a photo that did not go on keeps the brief\'s photo too, and says why');
  ok(/applyEdit\(next, \{ photos, photoIndex, reason: `ai-edit-\$\{E\.kindOf\(ops\)\}`, ops, missed \}\)/.test(edit) && /setStatus\(missed\.length \? 'warn' : 'good'/.test(edit), 'edit: the reply adds why the photo did not change (a warning)');
  ok(/state\.entityPhoto2 = img;\s*state\.entityPhotoName2 = /.test(apply), 'apply: side b is the second entity photo (the editor\'s own name key)');
  ok(/swapPhoto\(workspace, option, ctx\.photo, \{ who: ctx\.photoWho, topic: ctx\.photoTopic \}\)/.test(apply), 'apply: an Edit with AI photo goes to the side naming its person');
  // Any later photos key (the next bump does not break this test).
  { const h = read('index.html'); const js = (h.match(/frameup-brief\.js\?v=(202612\d\d-[a-z]+\d+)"/) || [])[1], css = (h.match(/frameup-brief\.css\?v=(202612\d\d-[a-z]+\d+)"/) || [])[1]; ok(js && css && !/^20261210-(table3|err1)$/.test(js) && !/^20261210-(table3|err1)$/.test(css), 'index.html: frameup-brief.js and .css have dated keys newer than the pre-swap-photo ones'); }
}

// ─── 5. frameup-brief-apply.js swapPhoto in a vm (review 2026-12-10) ─────────
{
  const vm = await import('node:vm');
  const makeEditor = (initial = {}, { fail = [] } = {}) => {
    const loaded = [];
    const ctx = {
      console, setTimeout, clearTimeout, Promise, URL,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      FrameUpSpec: { SUPPORTED: [], apply: async () => {}, ready: async () => {} },
      activeWorkspace: 'instagram',
      state: { postType: 'stats-double-ent', photo: null, photoName: '', entityPhoto2: null, entityPhotoName2: null, ...initial },
      loadImageFromUrl: async url => { loaded.push(url); if (fail.includes(url)) throw new Error('404'); return { src: new URL(url, 'http://localhost/').href }; },
      document: { readyState: 'complete', fonts: { ready: Promise.resolve() }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
      addEventListener: () => {},
      render: () => {},
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('frameup-brief-apply.js'), ctx, { filename: 'frameup-brief-apply.js' });
    return { ctx, A: ctx.FrameUpBriefApply, loaded };
  };
  const OLD = { src: 'http://localhost/old.jpg' };
  const KELCE = { url: 'https://photos.example/kelce.jpg', title: 'Kelce' };
  const ALLEN = { url: 'https://photos.example/allen.jpg', title: 'Allen' };
  const BAD = { url: 'https://photos.example/broken.jpg', title: 'Broken' };
  const h2h = { template: 'stats-double-ent', fields: { a: { name: 'Josh Allen' }, b: { name: 'Patrick Mahomes II' } } };

  // A photo whose person is on neither side: placed nowhere (it used to go on side a).
  {
    const { ctx, A, loaded } = makeEditor({ photo: OLD });
    eq(await A.swapPhoto('instagram', h2h, KELCE, { who: 'Travis Kelce' }), false, 'swapPhoto: a person on neither side -> false');
    ok(ctx.state.photo === OLD && ctx.state.entityPhoto2 === null && loaded.length === 0, 'swapPhoto: ...and nothing changes or loads');
    eq(await A.swapPhoto('instagram', h2h, KELCE, { who: '' }), false, 'swapPhoto: no person -> false (not side a)');
    eq(await A.swapPhoto('instagram', h2h, ALLEN, { who: 'Josh Allen', topic: true }), false, 'swapPhoto: a stand-in (topic) photo never goes on a side');
  }
  // A side given: placed there whoever it shows.
  {
    const { ctx, A } = makeEditor();
    eq(await A.swapPhoto('instagram', h2h, KELCE, { side: 'b' }), true, 'swapPhoto: side b given -> placed');
    ok(ctx.state.entityPhoto2?.src === KELCE.url && ctx.state.entityPhotoName2 === 'Kelce' && ctx.state.photo === null, 'swapPhoto: ...on side b only');
    eq(await A.swapPhoto('instagram', h2h, ALLEN, { side: 'a' }), true, 'swapPhoto: side a given -> placed');
    eq(ctx.state.photo?.src, ALLEN.url, 'swapPhoto: ...on side a');
  }
  // The side naming the person, a suffix left off.
  {
    const { ctx, A } = makeEditor();
    eq(await A.swapPhoto('instagram', h2h, KELCE, { who: 'Patrick Mahomes' }), true, 'swapPhoto: "Patrick Mahomes" is side b "Patrick Mahomes II"');
    ok(ctx.state.entityPhoto2?.src === KELCE.url && ctx.state.photo === null, 'swapPhoto: ...placed on side b');
    eq(A.sideIndex(h2h, 'Mahomes'), 1, 'sideIndex: surname rule, suffix left off');
    eq(A.sideIndex({ fields: { a: { name: 'Marvin Harrison Jr.' }, b: { name: 'X Y' } } }, 'Marvin Harrison'), 0, 'sideIndex: "Jr." left off');
    // Accents folded, as the server (review 2026-12-10): no fragments, either spelling.
    const mlb = { fields: { a: { name: 'Aaron Judge' }, b: { name: 'Ronald Acuña Jr.' } } };
    eq(A.sideIndex(mlb, 'Ronald Acuna'), 1, 'sideIndex: "Ronald Acuna" is "Ronald Acuña Jr."');
    eq(A.sideIndex(mlb, 'Ronald Acuña Jr.'), 1, 'sideIndex: the accented name itself');
    eq(A.sideIndex(mlb, 'a'), -1, 'sideIndex: the fragment "a" names no side');
    const nba = { fields: { a: { name: 'Luka Dončić' }, b: { name: 'Kristaps Porziņģis' } } };
    eq(A.sideIndex(nba, 'Luka Doncic'), 0, 'sideIndex: ASCII "Luka Doncic" is "Luka Dončić"');
    eq(A.sideIndex(nba, 'Kristaps Porzingis'), 1, 'sideIndex: ASCII "Kristaps Porzingis" is "Kristaps Porziņģis"');
    eq([A.sideIndex(nba, 'i'), A.sideIndex(nba, 'is')], [-1, -1], 'sideIndex: "i" / "is" name no side');
    eq(A.sideIndex({ fields: { a: { name: 'Luka Doncic' }, b: { name: 'X Y' } } }, 'Luka Dončić'), 0, 'sideIndex: and the other way round');
    // The same rule as setTwoPhotos (suhail/two-side-standin): full name first, then surname.
    const kelces = { fields: { a: { name: 'Jason Kelce' }, b: { name: 'Travis Kelce' } } };
    eq([A.sideIndex(kelces, 'Jason Kelce'), A.sideIndex(kelces, 'Travis Kelce')], [0, 1], 'sideIndex: same surname, each full name its own side');
    eq(A.sideIndex(kelces, 'Donna Kelce'), -1, 'sideIndex: a full name sharing both surnames but naming neither is someone else');
  }
  // A photo that fails to load throws, and the photo already there stays (side a too).
  {
    const { ctx, A } = makeEditor({ photo: OLD, entityPhoto2: OLD }, { fail: [BAD.url] });
    await assert.rejects(() => A.swapPhoto('instagram', h2h, BAD, { side: 'a' }), /could not be loaded/);
    await assert.rejects(() => A.swapPhoto('instagram', h2h, BAD, { side: 'b' }), /could not be loaded/);
    passed += 2;
    ok(ctx.state.photo === OLD && ctx.state.entityPhoto2 === OLD, 'swapPhoto: a failed load leaves both sides as they were (side a is not blanked)');
  }
  // Multiple Tweets backdrop: a failed load throws and keeps the backdrop.
  {
    const { ctx, A } = makeEditor({ postType: 'twitter-multi', photo: OLD }, { fail: [BAD.url] });
    await assert.rejects(() => A.swapPhoto('instagram', { template: 'twitter-multi', fields: {} }, BAD, {}), /could not be loaded/);
    passed += 1;
    ok(ctx.state.photo === OLD, 'swapPhoto: a backdrop that fails to load keeps the one showing');
    eq(await A.swapPhoto('instagram', { template: 'twitter-multi', fields: {} }, ALLEN, {}), true, 'swapPhoto: a backdrop that loads -> true');
    eq(ctx.state.photo?.src, ALLEN.url, 'swapPhoto: ...and shows');
  }
  // Stat Table / Three-Up: nothing here (their own picker).
  {
    const { A } = makeEditor();
    eq(await A.swapPhoto('instagram', { template: 'three-up', fields: {} }, ALLEN, {}), false, 'swapPhoto: Three-Up -> false');
  }
  // Edit with AI (applyInPlace): a photo of someone on neither side says so
  // instead of "swapped"; mixed with another change it does not block it.
  {
    const { ctx, A } = makeEditor({ photo: OLD });
    await assert.rejects(() => A.applyInPlace('instagram', h2h, [{ op: 'photo', next: true }], { photo: KELCE, photoWho: 'Travis Kelce' }), /Neither side here is Travis Kelce/);
    passed += 1;
    ok(ctx.state.photo === OLD, 'applyInPlace: the photos stay');
    await assert.rejects(() => A.applyInPlace('instagram', h2h, [{ op: 'photo', next: true }], { photo: KELCE, photoTopic: true }), /not of either person/);
    passed += 1;
    eq(await A.applyInPlace('instagram', h2h, [{ op: 'photo', next: true }], { photo: ALLEN, photoWho: 'Josh Allen' }), true, 'applyInPlace: the subject\'s photo goes on the subject\'s side');
    eq(ctx.state.photo?.src, ALLEN.url, 'applyInPlace: ...side a');
  }
  // Mixed with another change: that change stays, and ctx.missed says why the photo did not.
  {
    const { ctx, A } = makeEditor({ photo: OLD });
    const run = { photo: KELCE, photoWho: 'Travis Kelce', missed: [] };
    eq(await A.applyInPlace('instagram', h2h, [{ op: 'photo', next: true }, { op: 'layout', layout: 'default' }], run), true, 'applyInPlace (mixed): the other change still applies');
    ok(ctx.state.photo === OLD, 'applyInPlace (mixed): the photos stay');
    ok(run.missed.length === 1 && /Neither side here is Travis Kelce/.test(run.missed[0]), `applyInPlace (mixed): says why the photo did not change (${run.missed[0]})`);
    const fine = { photo: ALLEN, photoWho: 'Josh Allen', missed: [] };
    await A.applyInPlace('instagram', h2h, [{ op: 'photo', next: true }, { op: 'layout', layout: 'default' }], fine);
    eq(fine.missed, [], 'applyInPlace (mixed): nothing said when the photo went on');
  }
  {
    const { A } = makeEditor({ photo: OLD }, { fail: [BAD.url] });
    await assert.rejects(() => A.applyInPlace('instagram', h2h, [{ op: 'photo', next: true }], { photo: BAD, photoWho: 'Josh Allen' }), /could not be loaded/);
    passed += 1;
  }
}

console.log(`brief photo slots: ${passed} checks passed`);
