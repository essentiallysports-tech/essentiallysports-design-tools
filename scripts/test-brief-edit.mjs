#!/usr/bin/env node
// Edit with AI: the shared core (frameup-brief-edit-core.js), the server
// (netlify/functions/_brief-edit.js through brief-design.js mode 'edit', AI
// mocked) and the eval bank (scripts/brief-edit-eval-cases.mjs).
//   1. core: copy modes, routing, local intents, patch validation, the copy
//      rule, applying ops, the ai-layout hook, suggestions, history labels
//   2. server: local edits ($0), one AI call on the right tier, checked text
//      ops, the copy rule (a style ask never rewords), invented numbers
//      refused after one repair, the template-switch fallback (offer), photo
//      requests through the ES Image Pool (verified only), carousels, free
//      mode, budget, validation, the route and usage name
//   3. eval: ~12 instruction -> expected patch type cases
// Every network call is mocked: no AI, no Supabase, no image search.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES, DESIGNS, BRIEF } from './brief-edit-eval-cases.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const E = require('../frameup-brief-edit-core.js');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };
const TEAMS = require('../brand-kit.js').filter(e => e.team && !/^(?:neutral|tennis|golf)$/i.test(e.sport)).map(e => ({ sport: e.sport, team: e.team }));
const design = key => ({ workspace: 'instagram', ...JSON.parse(JSON.stringify(DESIGNS[key])) });

// ─── 1. Core ───────────────────────────────────────────────────────────────
{
  // What the instruction allows (the copy rule).
  const modes = {
    'make the headline bigger': 'none', 'try a darker background': 'none', 'switch to the Chiefs colours': 'none', 'move the text to the top': 'none',
    'use the table version instead': 'none', 'make it a carousel of 3': 'none', 'change the headline colour': 'none', 'use a celebration photo': 'none',
    'shorten the headline': 'edit', 'fix the typo in the name': 'edit', 'rewrite it punchier': 'edit', 'change the headline to Lakers Win': 'edit', 'remove the subline': 'edit',
    'add the 4th stat': 'add', 'add his rebounds': 'add', 'include the opponent': 'add',
  };
  Object.entries(modes).forEach(([text, mode]) => eq(E.copyMode(text), mode, `copyMode: "${text}"`));
  // Routing: structural on reason, small on fast.
  eq(E.classify('use the table version instead'), 'reason', 'classify: another template is structural');
  eq(E.classify('make it a carousel of 3'), 'reason', 'classify: a carousel is structural');
  eq(E.classify('add the 4th stat'), 'reason', 'classify: new content is structural');
  eq(E.classify('shorten the headline'), 'fast', 'classify: a copy tweak is small');
  eq(E.classify('make it feel more dramatic'), 'fast', 'classify: a style ask is small');
}

{
  // Local intents: the owner's examples that need no AI.
  const cover = design('cover');
  const local = text => E.localPatch(text, cover, { teams: TEAMS });
  let p = local('make the headline bigger');
  ok(p.ops.length === 0 && /already at the biggest/.test(p.reply), 'bigger headline: lines that print full size are said to be at the biggest size');
  const long = { ...cover, fields: { pills: ['LeBron James Drops 41', 'On The Suns Tonight'] }, lines: ['LeBron James Drops 41', 'On The Suns Tonight'] };
  p = E.localPatch('make the headline bigger', long, {});
  eq(p.ops[0].op, 'reflow', 'bigger headline: re-split lines');
  eq(p.ops[0].lines.join(' '), long.fields.pills.join(' '), 'bigger headline: the same words, word for word');
  ok(p.ops[0].lines.every(l => l.length <= 14) && p.ops[0].lines.length <= 4, `bigger headline: full-size lines (${p.ops[0].lines})`);
  // The page measures the real pill width.
  p = E.localPatch('make the headline bigger', long, { pillFits: lines => lines.every(l => l.length <= 18) });
  ok(p.ops[0].lines.every(l => l.length <= 18) && p.ops[0].lines.length === 3, `bigger headline: the page's measure decides (${p.ops[0].lines})`);
  p = local('switch to the Chiefs colours');
  eq(p.ops, [{ op: 'team', sport: 'NFL', team: 'CHIEFS' }], 'team colours: the brand kit team');
  ok(/Chiefs/.test(p.reply) && !/CHIEFS/.test(p.reply), 'team colours: the reply names the team in title case');
  eq(local('try a darker background').ops, [{ op: 'palette', pick: 'darker' }], 'darker: a palette pick');
  eq(local('lighter background please').ops, [{ op: 'palette', pick: 'lighter' }], 'lighter');
  eq(local('team colours').ops, [{ op: 'team', sport: 'NBA', team: 'LAKERS' }], 'team colours: the design\'s own team');
  eq(local('move the text to the top').ops, [{ op: 'position', at: 'top' }], 'text to the top');
  eq(local('move it to the bottom').ops, [{ op: 'position', at: 'bottom' }], 'text to the bottom');
  eq(local('use a celebration photo').ops, [{ op: 'photo', query: 'celebration' }], 'a described photo: one ES Image Pool search');
  eq(local('different photo').ops, [{ op: 'photo', next: true }], 'another photo: the next checked one');
  eq(local('line them up').ops, [{ op: 'layout', layout: 'aligned' }], 'layout words');
  eq(local('undo').ops, [{ op: 'undo' }], 'undo');
  eq(local('shorten the headline'), null, 'a copy change goes to the AI');
  eq(local('make it a carousel of 3'), null, 'a carousel goes to the AI');
  // What a template can't do, said plainly (no AI call, no change).
  const stats = design('stats');
  p = E.localPatch('make the headline bigger', stats, {});
  ok(p.ops.length === 0 && /Player Stats sets its own text size/.test(p.reply), 'bigger headline on Player Stats: not possible, said plainly');
  p = E.localPatch('move the text to the top', stats, {});
  ok(p.ops.length === 0 && /can't move/.test(p.reply), 'text position on Player Stats: not possible');
  eq(E.localPatch('move the text to the top', design('quote'), {}).ops, [{ op: 'layout', layout: 'logo-top' }], 'quote: "to the top" moves the logo');
  ok(/Newsletter/.test(E.localPatch('darker', { workspace: 'newsletter', template: 'tag-fi', fields: { tag: 'NBA' } }, {}).reply), 'newsletter colours are fixed');
  // Another of this brief's options.
  p = E.localPatch('use the table version instead', design('ranked'), { options: [{ template: 'listicle-type-2', label: 'Ranked List' }, { template: 'listicle-type-1', label: 'Rankings Table' }], current: 0 });
  eq(p.ops, [{ op: 'option', index: 1 }], 'table version: the brief\'s own Rankings Table option');
  eq(E.localPatch('use the table version instead', design('ranked'), { options: [{ template: 'listicle-type-2' }], current: 0 }), null, 'no such option: the AI builds it');
  // Nothing to re-split.
  ok(/already/.test(E.localPatch('bigger headline', { ...design('cover'), fields: { pills: ['Go'] }, lines: ['Go'] }, {}).reply), 'bigger: already at the biggest size');
  ok(/too long/.test(E.localPatch('bigger headline', { ...design('cover'), fields: { pills: ['Supercalifragilisticexpialidocious'] } }, {}).reply), 'bigger: a word too long for any line');
  eq(E.localPatch('smaller text', long, {}).ops.length, 0, 'smaller: already on its fewest lines');
}

{
  // The copy rule.
  const cover = design('cover');
  eq(E.copyCheck({ before: cover, after: { ...cover, layout: 'aligned' } }).ok, true, 'copy: a style change keeps the words');
  const reworded = { ...cover, fields: { pills: ['King James', 'Torches Phoenix'] }, lines: ['King James', 'Torches Phoenix'] };
  let res = E.copyCheck({ before: cover, after: reworded, mode: 'none' });
  ok(!res.ok && res.missing.includes('LeBron James'), 'copy: a reworded design is caught on a style ask');
  eq(E.copyCheck({ before: cover, after: reworded, mode: 'edit' }).ok, true, 'copy: an explicit copy ask may reword');
  eq(E.copyCheck({ before: cover, after: { ...cover, lines: ['LeBron James Drops', '41 On The Suns'], fields: { pills: ['LeBron James Drops', '41 On The Suns'] } } }).ok, true, 'copy: new line breaks, same words');
  eq(E.copyCheck({ before: cover, after: { ...cover, lines: ['LEBRON JAMES', 'DROPS 41', 'ON THE SUNS'] } }).ok, true, 'copy: casing may change');
  const stats = design('stats');
  const added = { ...stats, lines: [...stats.lines, '3 | STL'] };
  eq(E.copyCheck({ before: stats, after: added, mode: 'add' }).ok, true, 'copy: an addition keeps every word');
  ok(!E.copyCheck({ before: stats, after: { ...stats, lines: ['LeBron James', '41 | PTS', '9 | REB', '3 | STL'] }, mode: 'add' }).ok, 'copy: an "add" that drops a stat is caught');
  // A template switch: the person's own words carry over.
  const toRecord = { workspace: 'instagram', template: 'team-record', lines: ['120-112', 'LAKERS BEAT THE SUNS'] };
  eq(E.copyCheck({ before: cover, after: toRecord, mode: 'none' }).ok, true, 'copy: a switch may leave the AI\'s own Cover words behind');
  eq(E.copyCheck({ before: cover, after: toRecord, mode: 'none', own: ['LeBron James Drops 41'] }).ok, false, 'copy: a switch that drops the brief\'s own headline is caught');
  eq(E.copyCheck({ before: cover, after: toRecord, mode: 'none', fromCanvas: true }).missing.length, 3, 'copy: a canvas design\'s words (all the person\'s) must carry over');
  const toCard = { workspace: 'instagram', template: 'asap-template-1', fields: { title: 'LeBron James Drops 41 On The Suns', rows: ['12 assists', '9 rebounds'] }, lines: ['LeBron James Drops 41 On The Suns', '12 assists', '9 rebounds'] };
  eq(E.copyCheck({ before: cover, after: toCard, mode: 'none', fromCanvas: true }).ok, true, 'copy: carried over whole onto another template');
  eq(E.personWords(cover, { own: ['Lakers win big'] }), [], 'copy: brief words that are not on the design are not checked');
  eq(E.personWords(cover, { fromCanvas: true }).length, 3, 'copy: on a canvas design every word is the person\'s');
}

{
  // Patch validation.
  const cover = design('cover');
  let n = E.normalizeOps([{ op: 'text', fields: { pills: ['X'] } }, { op: 'layout', layout: 'aligned' }], cover, { mode: 'none' });
  eq(n.ops, [{ op: 'layout', layout: 'aligned' }], 'validate: a text op is dropped when the words were not asked about');
  ok(n.dropped.some(d => /did not ask/.test(d)), 'validate: and says why');
  eq(E.normalizeOps([{ op: 'text', fields: { pills: ['X'] } }], cover, { mode: 'edit' }).ops.length, 1, 'validate: kept on a copy ask');
  eq(E.normalizeOps([{ op: 'reflow', lines: ['LeBron', 'James Drops 41', 'On The Suns'] }], cover).ops.length, 1, 'validate: a reflow with the same words');
  eq(E.normalizeOps([{ op: 'reflow', lines: ['LeBron Drops 50'] }], cover).ops.length, 0, 'validate: a reflow that changes words is dropped');
  eq(E.normalizeOps([{ op: 'position', at: 'top' }], design('stats')).ops.length, 0, 'validate: no position on a template that can\'t move');
  eq(E.normalizeOps([{ op: 'template', template: 'nope' }], cover).ops.length, 0, 'validate: unknown template');
  eq(E.normalizeOps([{ op: 'layout', layout: 'diagonal' }], cover).ops.length, 0, 'validate: unknown layout');
  eq(E.normalizeOps([{ op: 'palette', pick: 'purple' }], cover).ops.length, 0, 'validate: palette picks only');
  eq(E.normalizeOps([{ op: 'palette', pick: 'darker' }], { workspace: 'newsletter', template: 'tag-fi' }).ops.length, 0, 'validate: newsletter colours are fixed');
  eq(E.normalizeOps([{ op: 'slides', count: 9, slides: [] }], { workspace: 'youtube', template: 'variation-1' }).ops.length, 0, 'validate: carousels only on Social');
  eq(E.normalizeOps([{ op: 'paint', x: 1 }, null, 'x'], cover).ops.length, 0, 'validate: junk is dropped');
  eq(E.normalizeOps([{ op: 'photo', query: 'celebration <script>' }], cover).ops[0].query, 'celebration  script', 'validate: a photo query is plain words');
}

{
  // Applying ops (pure).
  const cover = design('cover');
  let d = E.applyOps(cover, [{ op: 'palette', pick: 'darker' }]);
  eq(d.palettePick, 'darker', 'apply: a pick waits for the page');
  d = E.applyOps(cover, [{ op: 'palette', pick: 'darker' }], { palette: () => 2 });
  ok(d.palette === 2 && !d.palettePick, 'apply: a pick the page resolves');
  d = E.applyOps(cover, [{ op: 'team', sport: 'NFL', team: 'CHIEFS' }]);
  ok(d.team === 'CHIEFS' && d.teamLocked && d.palette === 0, 'apply: team colours are locked in (the brief never overrides them)');
  d = E.applyOps(cover, [{ op: 'position', at: 'top' }, { op: 'layout', layout: 'aligned' }]);
  ok(d.style.position === 'top' && d.layout === 'aligned', 'apply: position and layout');
  eq(cover.style, undefined, 'apply: the input design is not changed');
  d = E.applyOps(d, [{ op: 'template', template: 'team-record', fields: { record: '120-112', subline: '' }, lines: ['120-112'] }]);
  ok(d.template === 'team-record' && d.label === 'Team Record / Score' && !d.style.position, 'apply: a template switch drops a position its template can\'t hold');
  d = E.applyOps(cover, [{ op: 'reflow', lines: ['LeBron James Drops', '41 On The Suns'] }]);
  eq(d.fields.pills, ['LeBron James Drops', '41 On The Suns'], 'apply: reflow');
  // The ai-layout hook (LAYOUT-AI lane): its own applier, no changes here.
  E.registerApplier('ai-layout', (scene, ops) => ({ ...scene, applied: ops.map(op => op.op) }));
  eq(E.applyEditPatch('ai-layout', { template: 'ai-layout', layers: [] }, { ops: [{ op: 'palette', pick: 'darker' }] }).applied, ['palette'], 'hook: applyEditPatch hands ai-layout patches to its applier');
  eq(E.applyEditPatch('cover', cover, [{ op: 'layout', layout: 'aligned' }]).layout, 'aligned', 'hook: other templates use applyOps');
  // Kinds and labels.
  eq(E.kindOf([{ op: 'reflow', lines: [] }]), 'style', 'kind: line breaks are style');
  eq(E.kindOf([{ op: 'text', fields: {} }, { op: 'layout' }]), 'copy', 'kind: copy');
  eq(E.kindOf([{ op: 'slides' }]), 'slides', 'kind: slides');
  eq(E.kindOf([]), 'none', 'kind: none');
  eq(E.summary([{ op: 'palette' }], 'try a darker background'), 'try a darker background', 'summary: the person\'s words');
  ok(E.summary([], 'x'.repeat(80)).length <= 48, 'summary: short');
  // Chips.
  const chips = E.suggestions(cover, { photos: 2, options: 3 });
  ok(chips.includes('Bigger headline') && chips.includes('Different photo') && chips.includes('Team colours') && chips.length <= 5, `chips: the Cover's (${chips})`);
  ok(!E.suggestions(design('stats')).includes('Bigger headline') && E.suggestions(design('stats')).includes('Use the stat line'), 'chips: Player Stats has its own');
  ok(E.suggestions(design('ranked')).includes('Use the table version'), 'chips: the ranked list offers the table');
  ok(!E.suggestions({ workspace: 'newsletter', template: 'tag-fi' }).includes('Darker'), 'chips: no colour chips on Newsletter');
}

// ─── 2. Server (mocked) ────────────────────────────────────────────────────
for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'SLACK_AI_ALERTS_WEBHOOK_URL']) delete process.env[name];
process.env.AI_GATEWAY_API_KEY = 'gw-test';
let mySpend = 0;
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async url => {
  const href = String(url);
  if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: mySpend, by_feature: {}, calls: 1 }]);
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
const Brief = require('../netlify/functions/brief-design.js');
const T = Brief._test;
const GW = require('../netlify/functions/_ai-gateway.js');
const call = async body => {
  const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
let aiQueue = [];
let aiCalls = [];
T.deps.aiEdit = async args => {
  aiCalls.push(args);
  const next = aiQueue.shift();
  if (!next) throw new Error('no mock reply left');
  if (next instanceof Error) throw next;
  return { text: typeof next === 'string' ? next : JSON.stringify(next), cost: args.tier === 'reason' ? 0.018 : 0.006, model: args.tier === 'reason' ? 'anthropic/claude-opus-5.5' : 'anthropic/claude-sonnet-5.5' };
};
let photoCalls = [];
let photoReply = null;
T.deps.findPhotos = async (args, ctx) => {
  photoCalls.push({ args, captionOnly: Boolean(ctx?.deps && ctx.deps.vision === null) });
  return photoReply || { ok: true, cost: 0.002, photos: [
    { url: '/api/es-image-search?image=c1', sourceUrl: 'https://image-cdn.essentiallysports.com/c1.jpg', title: 'LeBron James celebrates', verified: true, kind: 'action' },
    { url: '/api/es-image-search?image=c2', sourceUrl: 'https://image-cdn.essentiallysports.com/c2.jpg', title: 'Not him', verified: false, kind: 'action' },
    { url: '/api/es-image-search?image=c3', sourceUrl: 'https://image-cdn.essentiallysports.com/c3.jpg', title: 'A graphic', verified: true, graphic: true },
  ] };
};
T.deps.esCoverage = async () => ({ articles: [] });
const reset = () => { aiQueue = []; aiCalls = []; photoCalls = []; photoReply = null; mySpend = 0; };
const edit = (key, instruction, extra = {}) => call({ mode: 'edit', workspace: 'instagram', brief: BRIEF, design: design(key), instruction, ...extra });

{
  // Route and usage name.
  eq(GW.routeFor({ feature: 'brief-design-edit' }).route.feature, 'brief-design-edit', 'route: its own row');
  eq(GW.routeFor({ feature: 'brief-design-edit' }).tier, 'reason', 'route: reason by default (small edits pass tier fast)');
  ok(/Edit with AI/.test(GW.featureOffMessage ? GW.featureOffMessage('brief-design-edit') : 'Edit with AI'), 'usage name: "Edit with AI"');
}

{
  // A local edit: no AI call, $0.
  reset();
  const { status, body } = await edit('cover', 'try a darker background');
  eq(status, 200, 'local: 200');
  eq(aiCalls.length, 0, 'local: no AI call');
  eq(body.ops, [{ op: 'palette', pick: 'darker' }], 'local: the patch');
  ok(body.engine === 'rules' && body.costUsd === 0, 'local: rules, $0');
}

{
  // A copy edit: the fast tier, the checked fields come back.
  reset();
  aiQueue.push({ reply: 'Shorter headline.', ops: [{ op: 'text', fields: { pills: ['LeBron Drops 41'] } }] });
  const { body } = await edit('cover', 'shorten the headline');
  eq(aiCalls.length, 1, 'copy edit: ONE AI call');
  eq(aiCalls[0].tier, 'fast', 'copy edit: the fast tier (Sonnet 5.5)');
  eq(aiCalls[0].track.feature, 'brief-design-edit', 'copy edit: logged as brief-design-edit');
  ok(aiCalls[0].maxTokens <= 800, 'copy edit: a small reply budget (fast)');
  ok(/player-stat-line/.test(aiCalls[0].system) && /"op":"template"/.test(aiCalls[0].system), 'prompt: the template shapes and the ops');
  ok(/change only the text they named/.test(aiCalls[0].messages[0].content), 'prompt: the copy line for an explicit copy ask');
  ok(/LeBron James drops 41/.test(aiCalls[0].messages[0].content) && /"pills"/.test(aiCalls[0].messages[0].content), 'prompt: the brief and the current fields');
  eq(body.ops, [{ op: 'text', fields: { pills: ['LeBron Drops 41'] }, lines: ['LeBron Drops 41'], listicle: null }], 'copy edit: checked fields with their lines');
  ok(body.kind === 'copy' && body.copy === 'edit' && body.costUsd > 0, 'copy edit: kind, copy mode, cost');
}

{
  // Copy rule: a style ask that comes back reworded is refused (after one repair).
  reset();
  const bad = { reply: 'More drama.', ops: [{ op: 'text', fields: { pills: ['King James', 'Torches Phoenix'] } }] };
  aiQueue.push(bad, bad);
  const { body } = await edit('cover', 'make it feel more dramatic');
  ok(/did NOT ask to change the words/.test(aiCalls[0].messages[0].content), 'copy rule: the prompt says the words stay');
  eq(body.ops, [], 'copy rule: no text op on a style ask');
  ok(/words stay as they are/i.test(body.notes.join(' ')), 'copy rule: says the words stay');
  ok(!/drama/i.test(body.reply), `copy rule: the model's claim is not shown (${body.reply})`);
}

{
  // Copy rule on "add": the stat added, every other word kept.
  reset();
  aiQueue.push({ reply: 'Added steals.', ops: [{ op: 'text', fields: { stats: [{ value: '41', label: 'PTS' }, { value: '9', label: 'REB' }, { value: '3', label: 'STL' }] } }] }, { reply: 'Still no.', ops: [] });
  const { body } = await call({ mode: 'edit', workspace: 'instagram', brief: 'LeBron James 41 PTS 12 AST 9 REB 3 STL', design: design('stats'), instruction: 'add his steals' });
  ok(aiCalls.length === 2 && /12 \| AST|AST/.test(aiCalls[1].messages[0].content) && /broke a rule/.test(aiCalls[1].messages[0].content), 'add: dropping a stat is sent back once with the reason');
  eq(body.ops, [], 'add: a patch that drops "12 AST" never applies');
}

{
  // An invented number: repaired once, then refused.
  reset();
  const invented = { reply: 'Added blocks.', ops: [{ op: 'text', fields: { pills: ['LeBron James', 'Drops 41 With', '6 Blocks'] } }] };
  aiQueue.push(invented, invented);
  const { body } = await edit('cover', 'shorten the headline and add his blocks');
  eq(aiCalls.length, 2, 'invented: one repair turn');
  ok(/not in the brief|invent/i.test(aiCalls[1].messages[0].content), 'invented: the repair names the problem');
  eq(body.ops, [], 'invented: the number never ships');
  ok(/rule|limit/i.test(body.reply), `invented: said plainly (${body.reply})`);
}

{
  // The template-switch fallback: Player Stats holds 3 stats; the 4th is offered on the stat line.
  reset();
  aiQueue.push({ reply: 'Added steals.', ops: [{ op: 'text', fields: { stats: [{ value: '41', label: 'PTS' }, { value: '12', label: 'AST' }, { value: '9', label: 'REB' }, { value: '3', label: 'STL' }] } }] });
  const { body } = await call({ mode: 'edit', workspace: 'instagram', brief: 'LeBron James 41 PTS 12 AST 9 REB 3 STL as the Lakers beat the Suns', design: design('stats'), instruction: 'add the 4th stat' });
  eq(aiCalls[0].tier, 'reason', 'fallback: an "add" runs on reason (Opus 5.5)');
  eq(body.ops, [], 'fallback: Player Stats is not changed');
  eq(body.offer?.ops?.[0]?.template, 'player-stat-line', 'fallback: Player Stat Line is offered');
  eq(body.offer.ops[0].fields.stats.map(s => s.value), ['41', '12', '9', '3'], 'fallback: with all four stats');
  eq([body.offer.ops[0].fields.firstName, body.offer.ops[0].fields.lastName], ['LeBron', 'James'], 'fallback: the headline split into the name');
  ok(/Player Stats can't hold that\. Player Stat Line can: switch\?/.test(body.reply), `fallback: said plainly (${body.reply})`);
  eq(aiCalls.length, 1, 'fallback: no repair needed when there is an offer');
}

{
  // The model's own offer is checked too.
  reset();
  aiQueue.push({ reply: 'The Cover cannot show the score.', ops: [], offer: { template: 'team-record', fields: { record: '120-112', subline: 'LAKERS BEAT THE SUNS' }, why: 'Shows the final score' } });
  const { body } = await edit('cover', 'show the final score big');
  ok(body.offer?.ops[0].template === 'team-record' && body.offer.label === 'Switch to Team Record / Score', 'offer: the model\'s offer, checked');
  reset();
  aiQueue.push({ reply: 'Here.', ops: [], offer: { template: 'team-record', fields: { record: '99-1', subline: '' } } });
  ok(!(await edit('cover', 'show the final score big')).body.offer, 'offer: an offer with an invented score is dropped');
}

{
  // Photo requests: the ES Image Pool, verified only, never the current photo.
  reset();
  const d = { ...design('cover'), photo: { title: 'LeBron James', sourceUrl: 'https://image-cdn.essentiallysports.com/old.jpg' } };
  const { body } = await call({ mode: 'edit', workspace: 'instagram', brief: BRIEF, design: d, instruction: 'use a celebration photo' });
  eq(aiCalls.length, 0, 'photo: no AI call for a described photo');
  ok(photoCalls.length === 2 && photoCalls.every(c => c.args.person === 'LeBron James' && c.args.query === 'celebration'), 'photo: the subject + the description');
  ok(photoCalls.some(c => c.captionOnly) && photoCalls.some(c => !c.captionOnly), 'photo: the caption search and the vision check side by side');
  ok(photoCalls.every(c => c.args.exclude.includes('https://image-cdn.essentiallysports.com/old.jpg')), 'photo: never the current photo');
  eq(body.ops[0].op, 'photo', 'photo: a photo op');
  eq(body.ops[0].photo.sourceUrl, 'https://image-cdn.essentiallysports.com/c1.jpg', 'photo: only the verified one (no unverified, no graphic)');
  ok(/celebration photo of LeBron James/.test(body.reply), 'photo: says what it used');
  reset();
  photoReply = { ok: true, photos: [], cost: 0 };
  const none = await edit('cover', 'use a celebration photo');
  ok(none.body.ops.length === 0 && /stays as it is/.test(none.body.reply), 'photo: none found, said plainly, nothing changes');
  reset();
  const noSlot = await edit('ranked', 'use a celebration photo');
  ok(/has no photo/.test(noSlot.body.reply) && photoCalls.length === 0, 'photo: a template with no photo says so');
}

{
  // A carousel of 3: each new slide checked like an option.
  reset();
  const c = CASES.find(x => x.id === 'carousel-3');
  aiQueue.push(c.model);
  const { body } = await edit('cover', c.instruction);
  eq(aiCalls[0].tier, 'reason', 'carousel: reason');
  ok(aiCalls[0].maxTokens >= 2000, 'carousel: room for the slides');
  eq(body.ops[0].op, 'slides', 'carousel: a slides op');
  eq(body.ops[0].slides.map(s => s.option.template), ['player-stat-line', 'team-record'], 'carousel: slides 2 and 3');
  ok(body.ops[0].slides.every(s => Array.isArray(s.option.lines) && s.option.label), 'carousel: checked options with lines and labels');
  reset();
  aiQueue.push({ reply: 'Carousel.', ops: [{ op: 'slides', count: 2, slides: [{ n: 2, template: 'team-record', fields: { record: '130-90', subline: '' } }] }] }, { reply: 'No.', ops: [] });
  eq((await edit('cover', c.instruction)).body.ops, [], 'carousel: a slide with an invented score is dropped');
}

{
  // The server keeps up to 9 later slides (the carousel holds 10, 2026-12-05): an 8-slide op keeps all 7.
  const SE = require('../netlify/functions/_brief-edit.js');
  const stub = (ws, option) => ({ option: { ...option, lines: [], label: option.template } });
  const slides = Array.from({ length: 7 }, (_, i) => ({ n: i + 2, template: 'cover', fields: { pills: [`Rower ${i + 2} Sets A Pace`] } }));
  const eight = SE.checkSlides({ op: 'slides', count: 8, slides }, { design: design('cover'), brief: BRIEF, ctx: {}, intent: null, checkOption: stub });
  eq(eight.slides.length, 7, 'carousel: an 8-slide op from the AI keeps all 7 later slides');
  const many = SE.checkSlides({ op: 'slides', count: 14, slides: Array.from({ length: 13 }, (_, i) => ({ n: i + 2, template: 'cover', fields: { pills: [`Lap ${i}`] } })) }, { design: design('cover'), brief: BRIEF, ctx: {}, intent: null, checkOption: stub });
  eq(many.slides.length, 9, 'carousel: more than 10 slides from the AI is held to 9 later slides');
  ok(/carousel of N \(2-10,/.test(String(SE.systemPrompt('instagram'))), 'carousel: the prompt says 2-10 slides');
}

{
  // A design opened from the canvas (no brief): the edit still works; its numbers are the facts.
  reset();
  aiQueue.push({ reply: 'Shorter.', ops: [{ op: 'text', fields: { pills: ['LeBron Drops 41'] } }] });
  const { status, body } = await call({ mode: 'edit', workspace: 'instagram', brief: '', design: design('cover'), instruction: 'shorten the headline', fromCanvas: true });
  eq(status, 200, 'canvas: no brief needed');
  ok(/not made from a brief/.test(aiCalls[0].messages[0].content), 'canvas: the prompt says every word is the person\'s');
  eq(body.ops[0].lines, ['LeBron Drops 41'], 'canvas: the patch');
}

{
  // Team names the model gives are held to the brand kit.
  reset();
  aiQueue.push({ reply: 'Team colours.', ops: [{ op: 'team', sport: 'NFL', team: 'Kansas City Chiefs' }] });
  let { body } = await edit('cover', 'give it the KC colours');
  eq(body.ops, [{ op: 'team', sport: 'NFL', team: 'CHIEFS' }], 'team: spelled the brand kit\'s way');
  reset();
  aiQueue.push({ reply: 'Team colours.', ops: [{ op: 'team', sport: 'NFL', team: 'Gotham Rogues' }] }, { reply: 'That team is not in the kit.', ops: [] });
  ({ body } = await edit('cover', 'use the Gotham Rogues colours'));
  ok(body.ops.length === 0 && /not in the kit/.test(body.reply), 'team: an unknown team changes nothing');
}

{
  // Validation, free mode, budget.
  reset();
  eq((await call({ mode: 'edit', workspace: 'instagram', brief: BRIEF, design: design('cover'), instruction: '' })).status, 400, 'validate: an empty instruction');
  eq((await call({ mode: 'edit', workspace: 'instagram', brief: BRIEF, design: { template: 'nope' }, instruction: 'darker' })).status, 400, 'validate: an unknown template');
  // Free mode (the weekly budget is used up): local edits still work, AI edits are paused.
  mySpend = 999;
  let res = await edit('cover', 'try a darker background');
  ok(res.status === 200 && res.body.ops.length === 1, 'free mode: a local edit still works');
  res = await edit('cover', 'shorten the headline');
  ok(((res.status === 503 && res.body.reason === 'free') || (res.body.skipped === true && res.body.mode === 'free')) && aiCalls.length === 0, `free mode: AI edits are paused (the standard free-mode reply), no AI call (${res.status})`);
  mySpend = 0;
  reset();
  aiQueue.push(Object.assign(new Error('budget'), { code: 'free-mode', status: 429, free: 'user-limit' }));
  res = await edit('cover', 'shorten the headline');
  ok((res.status >= 500 || res.body.skipped === true) && !/TypeError|stack/i.test(JSON.stringify(res.body)) && !(res.body.ops || []).length, `a budget error mid-edit is a calm reply, nothing applied (${res.status})`);
  reset();
  aiQueue.push(new Error('socket hang up'));
  res = await edit('cover', 'shorten the headline');
  ok(res.status === 502 && /didn’t answer/.test(res.body.error), 'an AI failure is a plain message');
  ok(res.body.reason === 'ai-upstream' && res.body.retryable === true, `an upstream AI failure says why: reason ai-upstream, retryable (${res.body.reason})`);
  // An AI timeout (the 3 Dec grid edit: the fast call ran out of time) says so.
  for (const [what, error] of [
    ['AbortSignal.timeout', Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })],
    ['the gateway chain', Object.assign(new Error('The AI ran out of time.'), { code: 'timeout' })],
    ['every model timed out', Object.assign(new Error('AI request failed: 500'), { attempts: [{ model: 'a', error: 'This operation was aborted' }, { model: 'b', error: 'timeout after 9000 ms' }] })],
  ]) {
    reset();
    aiQueue.push(error);
    res = await edit('cover', 'shorten the headline');
    ok(res.status === 502 && res.body.reason === 'ai-timeout' && res.body.retryable === true && /took too long/.test(res.body.error) && !/TimeoutError|aborted/i.test(res.body.error), `an AI timeout (${what}) says it took too long: reason ai-timeout, plain words`);
  }
  eq(T.EDITS.aiFailure(Object.assign(new Error('AI request failed: 503'), { status: 503 })), 'ai-upstream', 'aiFailure: an upstream 5xx is ai-upstream');
  eq(T.EDITS.aiFailure(Object.assign(new Error('x'), { attempts: [{ error: 'timeout' }, { error: 'AI request failed: 500' }] })), 'ai-upstream', 'aiFailure: a mix of timeout and error is ai-upstream');
  // Rewrite (Shorter / Punchier / More formal): the same reasons.
  const realText = T.deps.aiText;
  try {
    for (const [error, reason] of [[Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }), 'ai-timeout'], [new Error('socket hang up'), 'ai-upstream']]) {
      reset();
      T.deps.aiText = async () => { throw error; };
      res = await call({ mode: 'rewrite', workspace: 'instagram', brief: BRIEF, how: 'shorter', option: design('cover') });
      ok(res.status === 502 && res.body.reason === reason && res.body.retryable === true && !/TimeoutError|socket/i.test(res.body.error), `rewrite: ${reason} is a 502 with its reason and plain words (${res.status} ${res.body.reason})`);
    }
  } finally { T.deps.aiText = realText; }
  // The page shows these words (not "The design service had a problem").
  const briefJs = fs.readFileSync(path.join(root, 'frameup-brief.js'), 'utf8');
  ok(/if \(AI_FAILED\[data\?\.reason\]\) return text && !RAW\.test\(text\)/.test(briefJs), 'page: an ai-timeout / ai-upstream reply shows the server\'s plain sentence');
  const editJs = fs.readFileSync(path.join(root, 'frameup-brief-edit.js'), 'utf8');
  ok(/error\.retryable === true/.test(editJs) && /data-edit="retry"/.test(editJs) && /action === 'retry' && status\.retry\) run\(status\.retry\)/.test(editJs), 'page: Edit with AI offers Try again after an AI timeout or failure');
}

// ─── 3. Eval bank: instruction -> expected patch type ──────────────────────
{
  let cases = 0;
  for (const c of CASES) {
    reset();
    const d = design(c.design);
    eq(E.copyMode(c.instruction), c.expect.copy, `eval ${c.id}: copy mode`);
    const local = E.localPatch(c.instruction, d, { teams: TEAMS });
    const route = local ? 'local' : E.classify(c.instruction);
    eq(route, c.expect.route, `eval ${c.id}: route`);
    if (c.model === 'bad') { aiQueue.push(c.reply, c.reply); } else if (c.model) aiQueue.push(c.model);
    const { body } = await call({ mode: 'edit', workspace: 'instagram', brief: c.brief || BRIEF, design: d, instruction: c.instruction });
    const kind = local && local.ops.some(op => op.op === 'photo') ? (body.ops.length ? 'photo' : 'none') : body.kind;
    eq(kind, c.expect.kind, `eval ${c.id}: patch kind (${JSON.stringify(body).slice(0, 200)})`);
    if (c.expect.offer) eq(body.offer?.ops?.[0]?.template, c.expect.offer, `eval ${c.id}: offer`);
    // The copy rule holds on every case.
    if (c.expect.copy === 'none') ok(!body.ops.some(op => op.op === 'text'), `eval ${c.id}: no text op on a non-copy ask`);
    cases += 1;
  }
  ok(cases >= 10, `eval: ${cases} cases (keep 10+)`);
}

// ─── 4. Wiring ─────────────────────────────────────────────────────────────
{
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const briefJs = fs.readFileSync(path.join(root, 'frameup-brief.js'), 'utf8');
  ok(/frameup-brief\.js\?v=/.test(html), 'wiring: index.html loads frameup-brief.js with a cache key');
  ok(/const EDIT_LIBS = \{ 'frameup-brief-edit-core\.js': 'FrameUpBriefEditCore', 'frameup-brief-edit\.js': 'FrameUpBriefEdit' \}/.test(briefJs) && briefJs.includes('attempt(`${BASE}${name}?v=${VERSION}`, true)'), 'wiring: frameup-brief.js loads the edit files with its own key');
  ok(/class="fu-brief__edit"/.test(briefJs) && /fu-brief__edit-launch/.test(briefJs), 'wiring: the edit box and the strip entry');
  const editJs = fs.readFileSync(path.join(root, 'frameup-brief-edit.js'), 'utf8');
  ok(/copyCheck\(/.test(editJs), 'wiring: the page checks the copy rule before applying');
}

// ─── 5. Power Rankings Grid: top N, carousel split, chips, Edit options ───
{
  const names = ['Bills', 'Bears', 'Lions', 'Eagles', 'Chiefs', 'Rams', 'Ravens', 'Seahawks', 'Packers', 'Broncos', '49ers', 'Buccaneers', 'Steelers', 'Chargers', 'Commanders', 'Texans', 'Colts', 'Vikings', 'Falcons', 'Jaguars', 'Cardinals', 'Bengals', 'Cowboys', 'Dolphins', 'Saints', 'Panthers', 'Jets', 'Patriots', 'Raiders', 'Browns', 'Giants', 'Titans'];
  const grid = { workspace: 'instagram', template: 'power-rankings', fields: { title: 'NFL WEEK 9 POWER RANKINGS', league: 'nfl', rows: names.map((team, i) => ({ rank: i + 1, team, change: '-' })) } };
  const rowsOf = p => p.ops.find(op => op.op === 'template')?.fields.rows.map(r => r.team);
  for (const [text, n, end] of [['keep 10 boxes only', 10, 'top'], ['top 10', 10, 'top'], ['Keep the top 10', 10, 'top'], ['only the first 12 teams', 12, 'top'], ['bottom 5', 5, 'bottom']]) {
    const p = E.localPatch(text, grid, {});
    ok(p && p.engine === 'rules', `grid: "${text}" is a local edit (no AI)`);
    eq(rowsOf(p), end === 'top' ? names.slice(0, n) : names.slice(-n), `grid: "${text}" keeps the ${end} ${n}`);
    const after = E.applyEditPatch('power-rankings', grid, p.ops);
    eq(after.fields.title, grid.fields.title, `grid: "${text}" keeps the title as written`);
    ok(E.copyCheck({ before: grid, after, mode: E.copyMode(text), fromCanvas: true, own: [], sameTemplate: true }).ok, `grid: "${text}" passes the copy rule`);
  }
  ok(!E.localPatch('keep 3 teams', grid, {}).ops.length, 'grid: fewer than 4 teams is refused, with a reason');
  ok(!E.localPatch('keep 40 boxes', grid, {}).ops.length, 'grid: more teams than it has is a no-op');
  const split = E.localPatch('Make it a carousel of 3', grid, {});
  eq(split.ops.map(op => op.op), ['template', 'slides'], 'grid: a carousel splits this slide and fills the rest');
  const slides = split.ops[1].slides.map(sl => sl.option.fields.rows.map(r => r.team));
  eq([rowsOf(split), ...slides].flat(), names, 'grid: the split keeps every team, in order, once');
  ok([rowsOf(split), ...slides].every(list => list.length >= 4), 'grid: each slide has at least 4 teams');
  eq(E.normalizeOps(split.ops, grid, {}).dropped, [], 'grid: the split passes patch validation');
  eq(E.localPatch('split into 4 slides', grid, {}).ops[1].slides.length, 3, 'grid: "4 slides" -> 3 more slides');
  const chips = E.suggestions(grid, { options: 1, hasBrief: false });
  ok(chips.includes('Keep the top 10') && chips.includes('Split into a carousel of 3') && !chips.includes('Make it a carousel of 3'), 'grid: chips are the grid\'s own');
  chips.forEach(chip => { const p = E.localPatch(chip, grid, {}); ok(!/carousel|top/i.test(chip) || (p && p.ops.length), `grid: the chip "${chip}" works locally`); });
  ok(!E.suggestions({ workspace: 'instagram', template: 'cover', fields: { pills: ['A'] } }, { options: 1, hasBrief: false }).includes('Make it a carousel of 3'), 'chips: no carousel chip without a brief to fill it');
  ok(E.suggestions({ workspace: 'instagram', template: 'cover', fields: { pills: ['A'] } }, { options: 1, hasBrief: true }).includes('Make it a carousel of 3'), 'chips: the carousel chip stays with a brief');
  const briefJs = fs.readFileSync(path.join(root, 'frameup-brief.js'), 'utf8');
  ok(/data-brief="fields"[^>]*>[\s\S]{0,120}Edit by hand/.test(briefJs) && /case 'fields': openFields\(\)/.test(briefJs), 'wiring: the Edit by hand button opens the template fields');
  ok(/const swapOff = !hasPhoto \|\|/.test(briefJs) && /els\.swap\.hidden = swapOff/.test(briefJs), 'wiring: no Swap photo on a template without a photo (or with no other photo)');
}

console.error = quiet.error;
console.warn = quiet.warn;
console.log(`brief edit tests: ${passed} passed`);
