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
  T.deps.aiEdit = async () => { aiCalls += 1; throw new Error('no AI in this test'); };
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
  ok(/els\.swapWrap\.hidden = !hasPhoto/.test(brief), 'page: the whole Swap photo cell goes when there is no photo');
  ok(/data-swap-menu/.test(brief) && /role="menuitem" data-side=/.test(brief) && /if \(button\.dataset\.side\) \{ closeMenu\(\); swapPhoto\(button\.dataset\.side\)/.test(brief), 'page: two photos -> a side menu (Top / Bottom)');
  ok(/if \(kind === 'slots'\) \{ openSlotPicker\(option\); return; \}/.test(brief) && /data-tpl4-pool="\$\{index\}"/.test(brief), 'page: slots -> the row / panel ES Image Pool picker');
  ok(/kind === 'backdrop'/.test(brief) && /await Apply\(\)\.setPhoto\(null\)/.test(brief), 'page: backdrop -> each photo, then none');
  ok(/swap: side => swapPhoto\(side\)/.test(brief), 'page: Edit with AI can open Swap photo');
  ok(/photoKind\?\.\(s\.ws, design\.template\) === 'slots' && Brief\(\)\?\.swap/.test(edit), 'edit: a photo ask on a slot template opens the picker (no search)');
  ok(/state\.entityPhoto2 = img;\s*state\.entityPhotoName2 = /.test(apply), 'apply: side b is the second entity photo (the editor\'s own name key)');
  ok(/swapPhoto\(workspace, option, ctx\.photo, \{ who: ctx\.photoWho, topic: ctx\.photoTopic \}\)/.test(apply), 'apply: an Edit with AI photo goes to the side naming its person');
  ok(/<script src="frameup-brief\.js\?v=20261204-photos1"><\/script>/.test(read('index.html')) && /frameup-brief\.css\?v=20261204-photos1/.test(read('index.html')), 'index.html: cache keys 20261204-photos1');
}

console.log(`brief photo slots: ${passed} checks passed`);
