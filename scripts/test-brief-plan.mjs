#!/usr/bin/env node
// Design from a brief, AI-first (netlify/functions/_brief-plan.js + the plan
// path in brief-design.js). Owner, 2026-11-30, on the Wagler / Lendeborg
// brief: "this looks so foolish" (the labels, the photo notes and the raw
// lines were put back on a bullet card by the code's verbatim restorers).
// Then: "Every brief will be different; we need to adapt it through AI."
//   1. the plan reader: copy must be an exact substring of the brief; roles,
//      instructions, photos and slides are kept; junk replies are not plans
//   2. the validator (hard constraints only): copy word for word, nothing
//      dropped, no instruction or "Label:" printed, the bullet card fits
//   3. end to end (mocked): the Wagler Left/Right brief (a failed first plan,
//      ONE repair turn, photos per the directives), the Azzi Google Doc
//      ("Post 2 / Cover: … / SLIDE 1 - … / SLIDE 2 - …": cover on slide 1,
//      then the slides in order), the code never restores raw lines over the
//      AI's mapping, a plan that asks for research takes the research path,
//      and no plan (AI down) falls back to the old path.
// Every network call is mocked: no AI, no Supabase, no ES, no web.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fnDir = path.join(root, 'netlify/functions');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };
// Signed-in test user (before any function module loads and keeps its import).
const authPath = path.join(fnDir, '_supabase-auth.js');
const realAuth = require(authPath);
require.cache[authPath].exports = {
  ...realAuth,
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }),
};
const PLAN = require(path.join(fnDir, '_brief-plan.js'));

// ─── The owner's briefs ─────────────────────────────────────────────────────
const WAGLER = [
  'Slide 2: (pic left: Keaton Wagler on 2026 draft night) (pic right: Yaxel Lendeborg on 2026 draft night)',
  'Headline: June 2026',
  'Left:',
  '• Pick No. 5, Clippers',
  '• Age 19',
  '• Cost them Ivica Zubac',
  'Right:',
  '• Pick No. 11, Warriors',
  '• Age 23',
  '• Oldest first-rounder in the draft',
].join('\n');
const AZZI_B1 = [
  'When Azzi was a toddler, she was adopted by Tim Fudd, who was married to Katie Smrcka-Duffy.',
  "Tim's mother, Georgia Hecker, regularly fostered children at her home outside Atlanta.",
  'Before passing away from lung cancer in 2011, she was fostering two boys, Jon and Jose.',
  'Tim and Katie eventually brought the boys, then aged 7 and 5, into their family through the foster care system.',
];
const AZZI_B2 = [
  'Jon and Jose played pickup with her in the driveway every night.',
  'They taught her to finish through contact against bigger kids.',
];
const AZZI_DOC = [
  'Post 2',
  "Cover: HOW FOSTER CARE CHANGED AZZI FUDD'S LIFE FOREVER",
  'SLIDE 1 - AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS',
  ...AZZI_B1.map(b => `• ${b}`),
  "SLIDE 2 - THEY DIDN'T JUST BECOME HER BROTHERS. THEY HELPED BUILD HER GAME.",
  ...AZZI_B2.map(b => `• ${b}`),
].join('\n');

const WAGLER_COPY = [
  { id: 'c1', slide: 1, role: 'headline', text: 'June 2026' },
  { id: 'c2', slide: 1, role: 'left', text: 'Pick No. 5, Clippers' },
  { id: 'c3', slide: 1, role: 'left', text: 'Age 19' },
  { id: 'c4', slide: 1, role: 'left', text: 'Cost them Ivica Zubac' },
  { id: 'c5', slide: 1, role: 'right', text: 'Pick No. 11, Warriors' },
  { id: 'c6', slide: 1, role: 'right', text: 'Age 23' },
  { id: 'c7', slide: 1, role: 'right', text: 'Oldest first-rounder in the draft' },
];
const WAGLER_INSTRUCTIONS = [
  { text: 'Slide 2:', kind: 'label' },
  { text: '(pic left: Keaton Wagler on 2026 draft night)', kind: 'photo' },
  { text: '(pic right: Yaxel Lendeborg on 2026 draft night)', kind: 'photo' },
  { text: 'Headline:', kind: 'label' },
  { text: 'Left:', kind: 'label' },
  { text: 'Right:', kind: 'label' },
];
const WAGLER_PHOTOS = [{ slide: 1, slot: 'left', who: 'Keaton Wagler', moment: '2026 draft night' }, { slide: 1, slot: 'right', who: 'Yaxel Lendeborg', moment: '2026 draft night' }];
// The live failure, as a design: the raw lines on one card.
const RAW_CARD = { template: 'asap-template-1', uses: ['c1'], why: 'Bullets', fields: { title: '(PIC LEFT: KEATON WAGLER ON 2026 DRAFT NIGHT) (PIC RIGHT: YAXEL LENDEBORG ON 2026 DRAFT NIGHT)', rows: ['HEADLINE: JUNE 2026', 'LEFT:', 'PICK NO. 5, CLIPPERS', 'AGE 19', 'COST THEM IVICA ZUBAC', 'RIGHT:'] } };
// A Head-to-Head that squeezes the lines into stats (drops words).
const SQUEEZED_H2H = { template: 'stats-double-ent', uses: ['c1', 'c3', 'c6'], why: 'Two players side by side', fields: { headline: 'June 2026', a: { name: 'Keaton Wagler', stats: [{ value: 'No. 5', label: 'PICK' }, { value: '19', label: 'AGE' }, { value: 'LAC', label: 'TEAM' }, { value: '1', label: 'TRADE' }] }, b: { name: 'Yaxel Lendeborg', stats: [{ value: 'No. 11', label: 'PICK' }, { value: '23', label: 'AGE' }, { value: 'GSW', label: 'TEAM' }, { value: '0', label: 'TRADE' }] } } };
// What a good model gives once it is told what broke.
const NAMED_CARD = { template: 'asap-template-1', uses: WAGLER_COPY.map(c => c.id), why: 'No template shows two players with bullets side by side, so each player\'s lines carry his name', fields: { title: 'June 2026', rows: ['Keaton Wagler: Pick No. 5, Clippers', 'Age 19', 'Cost them Ivica Zubac', 'Yaxel Lendeborg: Pick No. 11, Warriors', 'Age 23', 'Oldest first-rounder in the draft'] } };

// ─── 1. The plan reader ─────────────────────────────────────────────────────
{
  const plan = PLAN.normalisePlan({
    structure: 'comparison', subject: 'Keaton Wagler', sport: 'NBA',
    copy: [...WAGLER_COPY, { id: 'c8', slide: 1, role: 'headline', text: 'Draft Night Duo' }, { id: 'c9', slide: 1, role: 'bullet', text: 'pick  no. 5,   clippers' }],
    instructions: WAGLER_INSTRUCTIONS, photos: WAGLER_PHOTOS, research: [],
    slides: [{ n: 1, shape: 'comparison', designs: [NAMED_CARD, { template: 'cover' }] }],
  }, WAGLER);
  eq(plan.copy.length, 8, 'reader: copy that is in the brief is kept (spacing and case may differ)');
  eq(plan.notCopy.map(c => c.text), ['Draft Night Duo'], 'reader: "copy" the brief never says is not copy');
  eq(plan.instructions.length, 6, 'reader: the instructions are kept (labels, photo notes)');
  eq(plan.photos.map(p => [p.slot, p.who]), [['left', 'Keaton Wagler'], ['right', 'Yaxel Lendeborg']], 'reader: who each photo slot shows');
  eq(plan.slides[0].designs.length, 1, 'reader: a design without fields is not a design');
  eq(PLAN.normalisePlan({ options: [] }, WAGLER), null, 'reader: the writer\'s old reply shape is not a plan');
  eq(PLAN.normalisePlan(null, WAGLER), null, 'reader: no reply, no plan');
  ok(/COPY from INSTRUCTIONS/.test(PLAN.systemPrompt('instagram', require(path.join(fnDir, 'es-generate.js')).briefKit.TEMPLATES)) && /"asap-template-1"/.test(PLAN.systemPrompt('instagram', {})), 'prompt: copy vs instructions, with the template catalogue');
  ok(/Headline: June 2026/.test(PLAN.userPrompt({ brief: WAGLER })), 'prompt: the brief as written');
}

// ─── 2. The validator ───────────────────────────────────────────────────────
{
  const plan = PLAN.normalisePlan({ copy: WAGLER_COPY, instructions: WAGLER_INSTRUCTIONS, photos: WAGLER_PHOTOS, slides: [{ n: 1, designs: [RAW_CARD, SQUEEZED_H2H, NAMED_CARD] }] }, WAGLER);
  const raw = PLAN.designProblems(plan.slides[0].designs[0], plan, 1);
  ok(raw.some(p => p.code === 'instruction' && /pic left/i.test(p.msg)), 'validator: a printed photo note is refused');
  ok(raw.some(p => p.code === 'instruction' && /HEADLINE/i.test(p.msg)), 'validator: a printed "Headline:" label is refused');
  ok(raw.some(p => p.code === 'dropped' && /Oldest first-rounder/.test(p.msg)), 'validator: a dropped line is refused');
  const squeezed = PLAN.designProblems(plan.slides[0].designs[1], plan, 1);
  ok(squeezed.some(p => p.code === 'dropped' && /Cost them Ivica Zubac/.test(p.msg)), 'validator: stats that drop the person\'s words are refused');
  ok(!squeezed.some(p => /"Age 19"/.test(p.msg)), 'validator: "Age 19" split into 19 | AGE holds the line');
  eq(PLAN.designProblems(plan.slides[0].designs[2], plan, 1), [], 'validator: the named card holds every line and prints no instruction');
  const long = { template: 'asap-template-1', uses: [], fields: { title: 'A'.repeat(100), rows: Array(6).fill('B'.repeat(100)) } };
  ok(PLAN.designProblems(long, { copy: [], instructions: [] }, 1).some(p => p.code === 'overflow'), 'validator: a card that would overflow is refused');
  ok(PLAN.holds('19 AGE', { text: 'Age 19', role: 'stat' }) && !PLAN.holds('19 AGE', { text: 'Age 19', role: 'bullet' }), 'validator: only a stat / side slot may split a line');
}

// ─── 3. End to end (mocked) ─────────────────────────────────────────────────
for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'ES_MCP_ACCESS_TOKEN', 'ES_MCP_REFRESH_TOKEN', 'ES_MCP_CLIENT_ID', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'GENERATE_AI']) delete process.env[name];
process.env.AI_GATEWAY_API_KEY = 'gw-test';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async url => {
  const href = String(url);
  if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: 0, by_feature: {}, calls: 1 }]);
  if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
  if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
  if (href.includes('/rest/v1/') || href.includes('/wp-json/wp/v2/')) return reply(200, []);
  throw new Error(`offline in tests: ${href}`);
};
console.error = () => {};
console.warn = () => {};
const Brief = require(path.join(fnDir, 'brief-design.js'));
const T = Brief._test;
const call = async body => {
  const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
let planQueue = [];
let planCalls = [];
let writerCalls = [];
let writerQueue = [];
let photoCalls = [];
let noPhotos = false;
T.deps.aiPlan = async args => {
  planCalls.push(args);
  const next = planQueue.shift();
  if (!next) throw new Error('no plan reply left');
  return { text: JSON.stringify(next), cost: 0.03, model: 'anthropic/claude-opus-5.5' };
};
T.deps.aiText = async args => {
  writerCalls.push(args);
  const next = writerQueue.shift();
  if (!next) throw new Error('no writer reply left');
  return { text: JSON.stringify(next), cost: 0.002 };
};
T.deps.aiLight = async () => ({ text: '{"ok": true, "problem": "", "name": ""}', cost: 0.00003 });
T.deps.aiWebResearch = async () => { throw new Error('no web in tests'); };
T.deps.esCoverage = async () => ({ articles: [] });
T.deps.esTags = async () => [];
T.deps.findHeadshot = async () => ({ ok: false, reason: 'not-found' }); // headshots stay offline in tests
T.deps.findPhotos = async args => {
  photoCalls.push(args);
  const who = args.person || args.team || args.query || '';
  if (noPhotos) return { ok: true, photos: [] };
  return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${encodeURIComponent(who)}`, sourceUrl: `https://image-cdn.essentiallysports.com/${encodeURIComponent(who)}.jpg`, title: who, verified: true, kind: 'portrait', source: 'es-agency' }], cutouts: [] };
};
const reset = () => { planQueue = []; planCalls = []; writerCalls = []; writerQueue = []; photoCalls = []; noPhotos = false; T.STATS.at = 0; T.STATS.ttl = 0; };
const textOf = option => JSON.stringify(option.fields);
const PRINTED = /pic left|pic right|headline:|left:|right:|slide \d+:|post 2|cover:|slide 1 -/i;

{
  // Wagler / Lendeborg (layouts switched off): the first plan has the live
  // failure (raw card) and a squeezed Head-to-Head; ONE repair turn gives the
  // named card.
  reset();
  planQueue.push({ structure: 'comparison', posts: 1, post: 1, subject: 'Keaton Wagler', sport: 'NBA', team: '', copy: WAGLER_COPY, instructions: WAGLER_INSTRUCTIONS, photos: WAGLER_PHOTOS, research: [], slides: [{ n: 1, shape: 'comparison', designs: [RAW_CARD, SQUEEZED_H2H] }], notes: [] });
  planQueue.push({ slides: [{ n: 1, designs: [NAMED_CARD] }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER, layouts: false });
  eq(status, 200, 'wagler: 200');
  eq(planCalls.length, 2, 'wagler: one understand call and ONE repair turn');
  eq(planCalls[0].track.feature, 'brief-design-plan', 'wagler: the understand call is its own feature (reason tier)');
  ok(/Pick No\. 5/.test(planCalls[1].messages[0].content) && /Problems:/.test(planCalls[1].messages[0].content) && /pic left/i.test(planCalls[1].messages[0].content), 'wagler: the repair gets the exact problems');
  eq(writerCalls.length, 0, 'wagler: no second writer call (the plan holds the designs)');
  eq(body.options.length, 1, 'wagler, layouts off: one option (nothing else holds two players\' bullets)');
  const card = body.options[0];
  eq([card.template, card.fields.title], ['asap-template-1', 'June 2026'], 'wagler: "Headline: June 2026" -> the headline is "June 2026"');
  ok(WAGLER_COPY.every(c => card.fields.rows.join('\n').includes(c.text) || card.fields.title === c.text), 'wagler: every line word for word');
  ok(!body.options.some(o => PRINTED.test(textOf(o))), 'wagler: no label or photo note printed');
  ok(card.fields.title.length + card.fields.rows.join('').length <= PLAN.CARD_FIT_CHARS, 'wagler: it fits the card');
  ok(photoCalls.some(a => a.person === 'Keaton Wagler'), 'wagler: the main photo is Keaton Wagler (pic left)');
  eq(body.sidePhotos?.[0]?.who, 'Yaxel Lendeborg', 'wagler: the right-hand photo is Yaxel Lendeborg, verified');
  ok(!photoCalls.some(a => /pic left|draft night/i.test(a.person || '')), 'wagler: the photo note is never a search term as a person');
  eq(body.intent.plan.structure, 'comparison', 'wagler: the reply says how it was read');
  ok(body.intent.plan.used && body.intent.plan.repaired, 'wagler: plan used, repaired once');
  eq(body.intent.headline, 'June 2026', 'wagler: Edit with AI keeps "June 2026" as the headline');
}
{
  // The repair fails too: the bad designs are left out, never rebuilt from
  // the raw lines (no keepBullets / headline restore over the AI's mapping).
  reset();
  planQueue.push({ structure: 'comparison', copy: WAGLER_COPY, instructions: WAGLER_INSTRUCTIONS, photos: WAGLER_PHOTOS, research: [], slides: [{ n: 1, designs: [RAW_CARD, NAMED_CARD] }] });
  planQueue.push({ slides: [{ n: 1, designs: [RAW_CARD] }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER, layouts: false });
  eq(body.options.map(o => o.template), ['asap-template-1'], 'no override: the good design stays, the bad one is dropped');
  ok(!body.options.some(o => PRINTED.test(textOf(o))), 'no override: the raw lines never come back');
  eq(body.options[0].fields.rows, NAMED_CARD.fields.rows, 'no override: the AI\'s rows are kept as it mapped them');
}
// The live answer (2026-11-30, main 9ac8cc8): a bullet card that lost which
// facts are whose, and a Two-Person Quote printing "Pick No. 5, Clippers" as
// a quote. Now: a fact in a quote slot is refused, and the NEW layout leads.
const QUOTE_MISUSE = { template: 'double-entity-quote', uses: ['c2', 'c5'], why: 'Two players side by side', fields: { a: { quote: 'Pick No. 5, Clippers', name: 'Keaton Wagler', context: 'Age 19' }, b: { quote: 'Pick No. 11, Warriors', name: 'Yaxel Lendeborg', context: 'Age 23' } } };
const WAGLER_PLAN = { structure: 'comparison', posts: 1, post: 1, subject: 'Keaton Wagler', sport: 'NBA', team: '', copy: WAGLER_COPY, instructions: WAGLER_INSTRUCTIONS, photos: WAGLER_PHOTOS, research: [], slides: [{ n: 1, shape: 'comparison', fit: 'partial', designs: [NAMED_CARD, QUOTE_MISUSE] }], notes: [] };
const sceneTexts = option => (option.scene?.layers || []).filter(l => l.text).map(l => ({ text: String(l.text), x: l.x, y: l.y, slot: l.slot || '' }));
const has = (texts, want) => texts.find(t => t.text.toLowerCase() === want.toLowerCase());
{
  const plan = PLAN.normalisePlan(WAGLER_PLAN, WAGLER);
  const roles = PLAN.roleProblems(plan.slides[0].designs[1], plan);
  ok(roles.some(p => /Pick No\. 5, Clippers/.test(p.msg) && /quote/.test(p.msg)), 'role check: a fact in a quote slot is refused');
  eq(PLAN.roleProblems(plan.slides[0].designs[0], plan), [], 'role check: the card\'s rows take facts');
  const input = PLAN.layoutInput(plan, 1);
  eq([input.ask.headline, input.versus.a.name, input.versus.b.name, input.versus.a.facts.length, input.versus.b.facts.length], ['June 2026', 'Keaton Wagler', 'Yaxel Lendeborg', 3, 3], 'layout input: the headline, each side\'s name (from its photo note) and its own facts');
  ok(PLAN.needsLayout(plan, [{ n: 1, option: { template: 'asap-template-1' } }], 1), 'a Left / Right slide with only a one-list design needs a new layout');
  ok(!PLAN.needsLayout({ ...plan, slides: [{ n: 1, fit: 'good', designs: [] }] }, [{ n: 1, option: { template: 'stats-double-ent' } }], 1), 'a two-sided design that fits needs no new layout');
}
{
  // Layouts on (the default): the designer can't answer (code version stands in).
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  planQueue.push(WAGLER_PLAN);
  planQueue.push({ slides: [{ n: 1, designs: [NAMED_CARD] }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  eq(status, 200, 'wagler layout: 200');
  ok(/only takes quote/.test(planCalls[1]?.messages?.[0]?.content || ''), 'wagler layout: the repair is told a fact can\'t be a quote');
  const lead = body.options[0];
  eq([lead.template, lead.serverLayout, lead.isNewLayout], ['ai-layout', true, true], 'wagler layout: a NEW layout leads');
  ok(body.options.every(o => o.template === 'ai-layout'), `wagler layout: no one-list card or fake quote next to it (${body.options.map(o => o.template)})`);
  const texts = sceneTexts(lead);
  ok(has(texts, 'June 2026'), 'wagler layout: the headline "June 2026"');
  const wag = has(texts, 'Keaton Wagler');
  const len = has(texts, 'Yaxel Lendeborg');
  ok(wag && len, 'wagler layout: both players named');
  const side = name => (lead.structure === 'split-facts' ? (t => (name === 'a' ? t.x < 540 : t.x >= 540)) : (t => (name === 'a' ? t.y < len.y : t.y > len.y)));
  ok(WAGLER_COPY.filter(c => c.role === 'left').every(c => { const t = has(texts, c.text); return t && side('a')(t); }), 'wagler layout: Wagler\'s three facts word for word, on his side');
  ok(WAGLER_COPY.filter(c => c.role === 'right').every(c => { const t = has(texts, c.text); return t && side('b')(t); }), 'wagler layout: Lendeborg\'s three facts word for word, on his side');
  ok(!texts.some(t => PRINTED.test(t.text)), 'wagler layout: no label or photo note printed');
  const photos = (lead.scene.layers || []).filter(l => l.type === 'photo').sort((a, b) => a.x - b.x || a.y - b.y);
  eq(photos.length, 2, 'wagler layout: two photos');
  ok(/Keaton%20Wagler/.test(photos[0].src) && /Yaxel%20Lendeborg/.test(photos[1].src), 'wagler layout: Wagler\'s verified photo on his side, Lendeborg\'s on his');
  eq(lead.layoutSource, 'code-fallback', 'wagler layout: the code\'s version stood in for the designer');
  ok(lead.layoutData?.versus?.a?.facts?.length === 3, 'wagler layout: the option carries its data (the AI Layout panel edits it)');
  eq(body.subject, 'Keaton Wagler', 'wagler layout: the subject');
}
{
  // The designer answers: its spec is checked and used.
  reset();
  const LAYOUT = require(path.join(root, 'frameup-layout-ai-core.js'));
  T.deps.aiLayout = async args => {
    const content = [].concat(args.messages?.[0]?.content || '').map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n'); // text parts (reference images follow)
    if (!/Your structure: split-facts/.test(content)) throw new Error('only one');
    ok(/versus\.a\.name: "Keaton Wagler" \(left\)/.test(content) && /factsB\.2: text="Oldest first-rounder in the draft"/.test(content), 'designer: told the two sides and each side\'s facts');
    const d = LAYOUT.dataFrom({ brief: WAGLER, ask: { headline: 'June 2026' }, versus: { a: { name: 'Keaton Wagler', facts: ['x'] }, b: { name: 'Yaxel Lendeborg', facts: ['y'] } }, photos: [{ url: 'u1' }, { url: 'u2' }] });
    return { text: JSON.stringify({ ...LAYOUT.fallbackSpec('split-facts', { ...d, versus: { a: { name: 'Keaton Wagler', facts: [1, 2, 3].map(() => ({ text: 'x' })) }, b: { name: 'Yaxel Lendeborg', facts: [1, 2, 3].map(() => ({ text: 'y' })) } } }), name: 'Draft night' }), cost: 0.05 };
  };
  planQueue.push(WAGLER_PLAN);
  planQueue.push({ slides: [{ n: 1, designs: [NAMED_CARD] }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  const ai = body.options.find(o => o.layoutSource === 'ai');
  ok(ai && ai.structure === 'split-facts' && /Draft night/.test(ai.label), `designer: its layout is an option (${body.options.map(o => `${o.structure}:${o.layoutSource}`)})`);
}
{
  // Lendeborg not in the pool: his side has no photo (never someone else's), and the note says so.
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  const realFind = T.deps.findPhotos;
  T.deps.findPhotos = async args => (/Lendeborg/.test(args.person || '') ? { ok: true, photos: [] } : realFind(args));
  planQueue.push(WAGLER_PLAN);
  planQueue.push({ slides: [{ n: 1, designs: [NAMED_CARD] }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  T.deps.findPhotos = realFind;
  const photos = (body.options[0].scene?.layers || []).filter(l => l.type === 'photo');
  ok(photos.length === 1 && /Keaton%20Wagler/.test(photos[0].src), 'no right photo: only Wagler\'s photo, on the left');
  ok(body.notes.some(n => /No ES photo of Yaxel Lendeborg/.test(n)), 'no right photo: the note says so');
}
{
  // A college player the pool only knows with his school: the plan's team
  // hint for that photo finds him (caption evidence).
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  const realFind = T.deps.findPhotos;
  T.deps.findPhotos = async (args, ctx) => (/Lendeborg/.test(args.person || '') && args.team !== 'Michigan Wolverines' ? { ok: true, photos: [] } : realFind(args, ctx));
  planQueue.push({ ...WAGLER_PLAN, photos: [WAGLER_PHOTOS[0], { ...WAGLER_PHOTOS[1], team: 'Michigan Wolverines' }] });
  planQueue.push({ slides: [{ n: 1, designs: [NAMED_CARD] }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  T.deps.findPhotos = realFind;
  ok(photoCalls.some(a => /Lendeborg/.test(a.person) && a.team === 'Michigan Wolverines'), 'side photo: searched again with his school');
  const photos = (body.options[0].scene?.layers || []).filter(l => l.type === 'photo').sort((a, b) => a.x - b.x || a.y - b.y);
  ok(photos.length === 2 && /Yaxel%20Lendeborg/.test(photos[1].src), 'side photo: found with the school, on his side');
  eq(body.sidePhotos?.[0]?.who, 'Yaxel Lendeborg', 'side photo: returned as sidePhotos');
}
{
  // The plan says no template fits and gives no designs at all: the new
  // layout is the answer (not the writer).
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  planQueue.push({ ...WAGLER_PLAN, slides: [{ n: 1, shape: 'comparison', fit: 'none', designs: [] }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  eq([status, writerCalls.length, body.options[0]?.template], [200, 0, 'ai-layout'], 'fit none, no designs: the new layout, no writer call');
}
// ─── Robustness (live 2026-11-30: the UI run fell back to the regex path) ───
{
  // Opus times out -> the same plan on Sonnet; the path is logged.
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  const tiers = [];
  const realPlan = T.deps.aiPlan;
  T.deps.aiPlan = async args => { tiers.push(args.tier || 'reason'); planCalls.push(args); if (!args.tier) throw new Error('The operation was aborted due to timeout'); return { text: JSON.stringify(WAGLER_PLAN), cost: 0.01, model: 'anthropic/claude-sonnet-5.5' }; };
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  T.deps.aiPlan = realPlan;
  eq(tiers.slice(0, 2), ['reason', 'fast'], 'retry: Opus failed, the plan was asked of Sonnet');
  eq(planCalls[1].track.feature, 'brief-design-plan-fast', 'retry: its own feature name');
  eq(body.debug.path, 'plan-fast', 'retry: debug says the Sonnet plan designed it');
  ok(body.intent.plan.attempts.length >= 2 && !body.intent.plan.attempts[0].ok && /timeout/.test(body.intent.plan.attempts[0].error) && body.intent.plan.attempts[1].ok, 'retry: both attempts logged in intent.plan');
  eq(body.options[0].template, 'ai-layout', 'retry: the new layout leads');
}
{
  // Opus is slow: Sonnet starts after planHedgeMs and the first good plan wins.
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  const realPlan = T.deps.aiPlan;
  const hedge = T.LIMITS.planHedgeMs;
  T.LIMITS.planHedgeMs = 40;
  T.deps.aiPlan = async args => { planCalls.push(args); if (!args.tier) await new Promise(r => setTimeout(r, 400)); return { text: JSON.stringify(WAGLER_PLAN), cost: 0.01 }; };
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  T.deps.aiPlan = realPlan;
  T.LIMITS.planHedgeMs = hedge;
  eq(body.debug.path, 'plan-fast', 'hedge: Sonnet answered first while Opus was still thinking');
}
{
  // Both attempts fail: the code's own two-sided read (the safety net): the
  // side-by-side layout leads, one photo search per player, no writer.
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  const realPlan = T.deps.aiPlan;
  T.deps.aiPlan = async args => { planCalls.push(args); throw new Error('gateway 529'); };
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  T.deps.aiPlan = realPlan;
  eq(status, 200, 'fallback: 200');
  eq(planCalls.length, 2, 'fallback: Opus and Sonnet were both tried');
  eq(body.debug.path, 'fallback-versus', 'fallback: the code read the two sides');
  eq(writerCalls.length, 0, 'fallback: no single-list writer');
  const lead = body.options[0];
  eq([lead.template, lead.structure], ['ai-layout', 'split-facts'], 'fallback: the side-by-side layout leads');
  const texts = sceneTexts(lead);
  ok(['June 2026', 'Keaton Wagler', 'Yaxel Lendeborg', ...WAGLER_COPY.map(c => c.text)].every(t => has(texts, t)), 'fallback: headline, both names, every fact word for word');
  ok(!texts.some(t => PRINTED.test(t.text)), 'fallback: no label or photo note printed');
  ok(photoCalls.some(a => a.person === 'Keaton Wagler') && photoCalls.some(a => a.person === 'Yaxel Lendeborg'), 'fallback: a photo search per player');
  ok(!photoCalls.some(a => / and /.test(a.person || '')), 'fallback: never "X and Y" as one person');
  eq((lead.scene.layers || []).filter(l => l.type === 'photo').length, 2, 'fallback: two photos');
  ok(!body.options.some(o => o.template === 'asap-template-1'), 'fallback: no one-list bullet card');
  ok(body.intent.plan.used && body.intent.plan.path === 'fallback-versus', 'fallback: intent.plan tells the page (its layouts use the sides)');
}
{
  // The writer names two people as one subject: the photo search takes one person.
  reset();
  const realPlan = T.deps.aiPlan;
  T.deps.aiPlan = async () => { throw new Error('down'); };
  writerQueue.push({ subject: 'LeBron James and Anthony Davis', sport: 'NBA', team: '', options: [{ template: 'cover', why: 'Headline', fields: { pills: ['Lakers Duo', 'Shines'] } }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: 'Lakers duo shines in the win over the Suns' });
  T.deps.aiPlan = realPlan;
  eq(body.subject, 'LeBron James', 'subject: "X and Y" is two people; the first leads');
}
{
  // No photo anywhere: a design with an empty (black) photo slot never ships.
  reset();
  noPhotos = true;
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  const AZ = 'SLIDE 1 - AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS\n' + AZZI_B1.map(b => `• ${b}`).join('\n');
  const copy = [{ id: 'c1', slide: 1, role: 'headline', text: 'AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS' }, ...AZZI_B1.map((text, i) => ({ id: `c${i + 2}`, slide: 1, role: 'bullet', text }))];
  planQueue.push({ structure: 'single', copy, instructions: [{ text: 'SLIDE 1 -', kind: 'label' }], photos: [{ slide: 1, slot: 'main', who: 'Azzi Fudd' }], research: [], slides: [{ n: 1, fit: 'good', designs: [{ template: 'asap-template-1', uses: copy.map(c => c.id), why: 'Bullets', fields: { title: 'Azzi Went From Being an Only Child to Having Two Brothers', rows: AZZI_B1 } }] }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: AZ });
  ok(status === 422 || !body.options.some(o => o.template === 'asap-template-1' || o.template === 'cover'), `no photo: no bullet card or Cover on an empty slot (${(body.options || []).map(o => o.template)})`);
  ok((body.options || []).every(o => o.template !== 'ai-layout' || !(o.scene?.layers || []).some(l => l.type === 'photo')), 'no photo: the stand-in layouts have no photo slot');
}
{
  // The page's own layout run (mode 'layout') on a two-sided brief: the sides,
  // from the plan it sends or, with none, from the code's two-sided read.
  for (const withPlan of [true, false]) {
    reset();
    const body = { mode: 'layout', workspace: 'instagram', brief: WAGLER, ...(withPlan ? { plan: { structure: 'comparison', copy: WAGLER_COPY, photos: WAGLER_PHOTOS } } : {}) };
    const { status, body: res } = await call(body);
    eq(status, 200, `page layouts (${withPlan ? 'plan' : 'no plan'}): 200`);
    ok(res.dataModel?.versus?.a?.name === 'Keaton Wagler' && res.dataModel.versus.b.facts.length === 3 && !res.dataModel.bullets.length, `page layouts (${withPlan ? 'plan' : 'no plan'}): two sides, not one list`);
    ok(res.structures?.[0] === 'split-facts', `page layouts (${withPlan ? 'plan' : 'no plan'}): a two-sided structure (${res.structures})`);
  }
}
{
  // A later carousel slide no template holds gets its own new layout (not a note).
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  const brief = `SLIDE 1 - THE 2026 DRAFT'S TWO SURPRISES\n• Two picks nobody saw coming.\n• Both went in the top 11.\nSLIDE 2 - ${WAGLER}`;
  const copy = [
    { id: 'h1', slide: 1, role: 'headline', text: "THE 2026 DRAFT'S TWO SURPRISES" }, { id: 'b1', slide: 1, role: 'bullet', text: 'Two picks nobody saw coming.' }, { id: 'b2', slide: 1, role: 'bullet', text: 'Both went in the top 11.' },
    ...WAGLER_COPY.map(c => ({ ...c, id: `w${c.id}`, slide: 2 })),
  ];
  planQueue.push({ structure: 'carousel', copy, instructions: WAGLER_INSTRUCTIONS, photos: [{ slide: 1, slot: 'main', who: 'Keaton Wagler' }, ...WAGLER_PHOTOS.map(p => ({ ...p, slide: 2 }))], research: [], slides: [
    { n: 1, fit: 'good', designs: [{ template: 'asap-template-1', uses: ['h1', 'b1', 'b2'], why: 'Bullets', fields: { title: "The 2026 Draft's Two Surprises", rows: ['Two picks nobody saw coming.', 'Both went in the top 11.'] } }] },
    { n: 2, fit: 'none', designs: [] },
  ] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief });
  eq(body.options[0].template, 'asap-template-1', 'later slide: slide 1 keeps its fitting bullet card');
  const s2 = body.slides.find(x => x.n === 2);
  ok(s2 && s2.slot === 1 && s2.option.template === 'ai-layout' && s2.option.structure === 'split-facts', `later slide: slide 2 (Left / Right) is a new side-by-side layout (${JSON.stringify(body.slides.map(x => [x.n, x.option.template, x.option.structure]))})`);
  ok(!body.notes.some(n => /Slide 2 couldn't be designed/.test(n)), 'later slide: no "couldn\'t be designed" note');
  const texts = sceneTexts(s2.option);
  ok(['Keaton Wagler', 'Yaxel Lendeborg', ...WAGLER_COPY.map(c => c.text)].every(t => has(texts, t)), 'later slide: both players and every fact word for word');
  ok(photoCalls.some(a => a.person === 'Yaxel Lendeborg'), 'later slide: the right-hand player\'s photo searched');
  eq(body.slideCount, 2, 'later slide: two carousel slides');
}
{
  // Head-to-Head: the second player's verified photo comes back as sidePhotos
  // (the page puts each photo on the side that names its person).
  reset();
  const H2H = 'Mahomes vs Allen this season\nPatrick Mahomes: 320 YDS, 3 TD, 1 INT, 110 RTG\nJosh Allen: 290 YDS, 2 TD, 0 INT, 105 RTG';
  const st = (v, l) => ({ value: v, label: l });
  const copy = [{ id: 'c1', slide: 1, role: 'headline', text: 'Mahomes vs Allen' }, ...['320 YDS', '3 TD', '1 INT', '110 RTG'].map((t, i) => ({ id: `a${i}`, slide: 1, role: 'stat', text: t })), ...['290 YDS', '2 TD', '0 INT', '105 RTG'].map((t, i) => ({ id: `b${i}`, slide: 1, role: 'stat', text: t }))];
  const fields = { headline: 'Mahomes vs Allen', a: { name: 'Patrick Mahomes', stats: [st('320', 'YDS'), st('3', 'TD'), st('1', 'INT'), st('110', 'RTG')] }, b: { name: 'Josh Allen', stats: [st('290', 'YDS'), st('2', 'TD'), st('0', 'INT'), st('105', 'RTG')] } };
  planQueue.push({ structure: 'comparison', subject: 'Patrick Mahomes', sport: 'NFL', copy, instructions: [], photos: [{ slide: 1, slot: 'main', who: 'Patrick Mahomes' }], research: [], slides: [{ n: 1, fit: 'good', designs: [{ template: 'stats-double-ent', uses: copy.map(c => c.id), why: 'Both players, the same four stats', fields }] }] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: H2H });
  eq(body.options[0].template, 'stats-double-ent', 'two photos: the Head-to-Head fits, so it leads (no new layout)');
  eq(body.sidePhotos?.[0]?.who, 'Josh Allen', 'two photos: Allen\'s verified photo for the second slot');
  ok(photoCalls.some(a => a.person === 'Patrick Mahomes') && photoCalls.some(a => a.person === 'Josh Allen'), 'two photos: one search per player');
}
{
  // The Azzi Google Doc: "Post 2 / Cover: … / SLIDE 1 - … / SLIDE 2 - …".
  reset();
  const cover = "HOW FOSTER CARE CHANGED AZZI FUDD'S LIFE FOREVER";
  const s1 = 'AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS';
  const s2 = "THEY DIDN'T JUST BECOME HER BROTHERS. THEY HELPED BUILD HER GAME.";
  const copy = [
    { id: 'c1', slide: 1, role: 'headline', text: cover },
    { id: 'c2', slide: 2, role: 'headline', text: s1 }, ...AZZI_B1.map((text, i) => ({ id: `c${3 + i}`, slide: 2, role: 'bullet', text })),
    { id: 'c7', slide: 3, role: 'headline', text: s2 }, ...AZZI_B2.map((text, i) => ({ id: `c${8 + i}`, slide: 3, role: 'bullet', text })),
  ];
  const recase = t => t.toLowerCase().replace(/(^|\s)([a-z])/g, (m, a, b) => a + b.toUpperCase());
  planQueue.push({
    structure: 'carousel', posts: 1, post: 1, subject: 'Azzi Fudd', sport: 'WNBA', team: '',
    copy, instructions: [{ text: 'Post 2', kind: 'label' }, { text: 'Cover:', kind: 'label' }, { text: 'SLIDE 1 -', kind: 'label' }, { text: 'SLIDE 2 -', kind: 'label' }],
    photos: [{ slide: 1, slot: 'main', who: 'Azzi Fudd', moment: '' }], research: [],
    slides: [
      { n: 1, shape: 'headline', designs: [{ template: 'cover', uses: ['c1'], why: 'The cover headline over her photo', layout: 'stagger', fields: { pills: ['How Foster Care', "Changed Azzi Fudd's", 'Life Forever'] } }, { template: 'cover', uses: ['c1'], why: 'Aligned', layout: 'aligned', fields: { pills: ['How Foster Care', "Changed Azzi Fudd's", 'Life Forever'] } }] },
      { n: 2, shape: 'headline+bullets', designs: [{ template: 'asap-template-1', uses: ['c2', 'c3', 'c4', 'c5', 'c6'], why: 'The headline with its facts', fields: { title: recase(s1), rows: AZZI_B1 } }] },
      { n: 3, shape: 'headline+bullets', designs: [{ template: 'asap-template-1', uses: ['c7', 'c8', 'c9'], why: 'The headline with its facts', fields: { title: recase(s2), rows: AZZI_B2 } }] },
    ],
    notes: [],
  });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: AZZI_DOC });
  eq(status, 200, 'azzi doc: 200');
  eq(body.options[0].template, 'cover', 'azzi doc: the cover is slide 1');
  eq(body.options[0].fields.pills.join(' ').toLowerCase(), cover.toLowerCase(), 'azzi doc: the cover headline word for word');
  eq(body.slideCount, 3, 'azzi doc: three carousel slides (cover + SLIDE 1 + SLIDE 2)');
  eq(body.slides.map(s => [s.n, s.slot, s.option.template]), [[2, 1, 'asap-template-1'], [3, 2, 'asap-template-1']], 'azzi doc: SLIDE 1 -> carousel slide 2, SLIDE 2 -> slide 3, in order');
  eq(body.slides[0].option.fields.rows, AZZI_B1, 'azzi doc: SLIDE 1\'s four bullets word for word');
  eq(body.slides[1].option.fields.rows, AZZI_B2, 'azzi doc: SLIDE 2\'s bullets word for word');
  ok(![...body.options, ...body.slides.map(s => s.option)].some(o => PRINTED.test(textOf(o))), 'azzi doc: "Post 2", "Cover:", "SLIDE 1 -" are never printed');
  ok(photoCalls.some(a => a.person === 'Azzi Fudd'), 'azzi doc: her photo from the pool');
}
{
  // A plan that asks for research takes the research path (the writer runs).
  reset();
  planQueue.push({ structure: 'list', copy: [], instructions: [], photos: [], research: ['the current top 5 NBA scorers'], slides: [], notes: [] });
  writerQueue.push({ subject: '', sport: 'NBA', team: '', options: [{ template: 'cover', why: 'Headline', fields: { pills: ['NBA Scoring', 'Leaders'] } }] });
  await call({ mode: 'design', workspace: 'instagram', brief: 'who are the top scorers in the nba this season' });
  eq([planCalls.length, writerCalls.length], [1, 1], 'research: the plan says look it up, the writer path runs');
}
{
  // No plan (the model failed): the old path, unchanged.
  reset();
  writerQueue.push({ subject: 'LeBron James', sport: 'NBA', team: 'Los Angeles Lakers', options: [{ template: 'cover', why: 'Headline', fields: { pills: ['LeBron James', 'Drops 41'] } }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: 'LeBron James drops 41 on the Suns' });
  eq([status, writerCalls.length, body.intent.plan], [200, 1, undefined], 'no plan: the writer path designs it');
}
{
  // The AI fails on the Wagler brief (no plan, no writer): the rules fallback
  // still never prints a photo note or a bare "Left:" / "Headline:" label.
  reset();
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: WAGLER });
  eq(status, 200, 'wagler, AI down: still a design');
  ok(body.options.length && !body.options.some(o => PRINTED.test(textOf(o))), `wagler, AI down: no label or photo note printed (${body.options.map(textOf).join(' | ').slice(0, 300)})`);
  ok(body.options.filter(o => o.template === 'asap-template-1').every(o => o.fields.title === 'June 2026'), 'wagler, AI down: the card\'s title is "June 2026"');
}
{
  // Free mode: no AI call at all.
  reset();
  delete process.env.AI_GATEWAY_API_KEY;
  const { status } = await call({ mode: 'design', workspace: 'instagram', brief: 'LeBron James drops 41 on the Suns' });
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  eq([status, planCalls.length], [200, 0], 'no AI: no plan call, the rules design it');
}

{
  // Live zoo 2026-11-30 (36/42): two-sided briefs with other side labels were
  // read as stats or a list, and side labels stayed in the copy. The plan's
  // own reading is checked (planProblems), never re-read by regex.
  const CORE = require(path.join(root, 'frameup-brief-core.js'));
  const mk = (brief, parsed) => PLAN.normalisePlan({ instructions: [], research: [], slides: [{ n: 1, shape: parsed.structure, fit: 'none', designs: [] }], ...parsed }, brief);
  const AB = "Headline: Best WR in the league?\nPlayer A: Ja'Marr Chase - 1,708 yards\nPlayer B: Justin Jefferson - 1,533 yards";
  const leaked = mk(AB, { structure: 'list', copy: [{ id: 'c1', role: 'headline', text: 'Best WR in the league?' }, { id: 'c2', role: 'bullet', text: "Player A: Ja'Marr Chase - 1,708 yards" }, { id: 'c3', role: 'bullet', text: 'Player B: Justin Jefferson - 1,533 yards' }], photos: [] });
  const lp = PLAN.planProblems(leaked);
  eq(lp.map(p => p.code), ['side-label', 'side-label'], 'live player-ab: "Player A:" / "Player B:" left in the copy are side labels');
  ok(!PLAN.planProblems(leaked).some(p => p.id === 'c1'), 'live player-ab: the headline is fine');
  eq(PLAN.stripLabels(leaked).copy.map(c => c.text), ['Best WR in the league?', "Ja'Marr Chase - 1,708 yards", 'Justin Jefferson - 1,533 yards'], 'last resort: the label is cut, the rest stays verbatim');
  const VS = 'Jokic vs Embiid this season\nJokic: 26.4 PPG, 12.4 RPG\nEmbiid: 34.7 PPG, 11.0 RPG';
  const named = mk(VS, { structure: 'list', copy: [{ id: 'c1', role: 'bullet', text: 'Jokic: 26.4 PPG, 12.4 RPG' }, { id: 'c2', role: 'bullet', text: 'Embiid: 34.7 PPG, 11.0 RPG' }], photos: [{ slot: 'main', who: 'Nikola Jokic' }] });
  ok(PLAN.planProblems(named).some(p => p.code === 'side-label' && p.id === 'c1'), 'live versus-colon: "Jokic:" leading a fact line is a side label');
  const styled = mk('Embiid: the MVP case\n- 34.7 PPG', { structure: 'single', copy: [{ id: 'c1', role: 'headline', text: 'Embiid: the MVP case' }, { id: 'c2', role: 'bullet', text: '34.7 PPG' }], photos: [{ slot: 'main', who: 'Joel Embiid' }] });
  eq(PLAN.planProblems(styled), [], 'a headline may use a name + colon as style');
  const LR = 'Left: Patrick Mahomes\n- 320 YDS\n- 3 TD\nRight: Josh Allen\n- 290 YDS\n- 2 TD';
  const statsRead = mk(LR, { structure: 'comparison', copy: ['320 YDS', '3 TD', '290 YDS', '2 TD'].map((text, i) => ({ id: `c${i}`, role: 'stat', text })), photos: [{ slot: 'right', who: 'Josh Allen' }] });
  eq(PLAN.planProblems(statsRead).map(p => p.code), ['sides'], 'live left-right-stats: a comparison with no left / right copy is a problem');
  const h2h = mk(LR, { structure: 'comparison', copy: [{ id: 'c1', role: 'stat', text: '320 YDS' }], photos: [] });
  h2h.slides[0].designs = [{ template: 'stats-double-ent', uses: [], fields: {} }];
  eq(PLAN.planProblems(h2h), [], 'a comparison planned on a two-person template already keeps both sides');
  // Sides: names from the brief only; a state is not a person.
  const BA = "Headline: Azzi's new family\nBefore: an only child\nAfter: two brothers";
  const states = mk(BA, { structure: 'comparison', copy: [{ id: 'c1', role: 'headline', text: "Azzi's new family" }, { id: 'c2', role: 'left', text: 'an only child' }, { id: 'c3', role: 'right', text: 'two brothers' }], photos: [], sides: [{ side: 'left', name: 'Before', person: false }, { side: 'right', name: 'After', person: false }, { side: 'left', name: 'Twice' }] });
  eq(states.sides.map(x => x.name), ['Before', 'After'], 'sides: one per side');
  eq(mk(BA, { structure: 'comparison', copy: [], photos: [], sides: [{ side: 'left', name: 'Zion Williamson' }] }).sides, [], 'sides: a name not in the brief is dropped');
  const si = PLAN.layoutInput(states, 1);
  ok(!si.versus && si.ask.sides?.length === 2 && si.ask.sides[0].label === 'Before' && !si.ask.bullets.length && !si.photos.length, 'Before / After: two states for the layout, no photo search for "Before"');
  const people = mk(VS, { structure: 'comparison', copy: [{ id: 'c1', role: 'left', text: '26.4 PPG, 12.4 RPG' }, { id: 'c2', role: 'right', text: '34.7 PPG, 11.0 RPG' }], photos: [{ slot: 'left', who: 'Nikola Jokic' }], sides: [{ side: 'left', name: 'Jokic' }, { side: 'right', name: 'Embiid' }] });
  const pi = PLAN.layoutInput(people, 1);
  eq([pi.versus.a.name, pi.versus.b.name, pi.sideWho.left, pi.sideWho.right], ['Jokic', 'Embiid', 'Nikola Jokic', 'Embiid'], 'two people: side names as the brief has them, one photo search per side');
  ok(PLAN.sidedOption({ template: 'ai-layout', structure: 'before-after', layoutData: { sides: [{}, {}] } }) && !PLAN.sidedOption({ template: 'ai-layout', structure: 'hero-stat', layoutData: {} }), 'a hero stat is not a two-sided design');
  // The no-AI safety net reads the other side labels too.
  const v = brief => CORE.readVersus(brief);
  eq([v(AB).a.name, v(AB).a.facts, v(AB).b.name], ["Ja'Marr Chase", ['1,708 yards'], 'Justin Jefferson'], 'readVersus: Player A / Player B with "Name - fact"');
  eq([v(VS).a.name, v(VS).b.facts, v(VS).headline], ['Jokic', ['34.7 PPG, 11.0 RPG'], 'Jokic vs Embiid this season'], 'readVersus: "X vs Y" then a "Name:" line each');
  ok(v(BA).a.state && v(BA).b.facts[0] === 'two brothers', 'readVersus: Before / After are states');
  ok(v('Layout: split screen\nLeft side: Shai Gilgeous-Alexander\n- 32.7 PPG\nRight side: Luka Doncic\n- 28.2 PPG').b.name === 'Luka Doncic', 'readVersus: Left side / Right side');
  eq(v('Lakers vs Celtics tonight\nTipoff: 7:30 PM ET'), null, 'readVersus: a matchup line with no per-side lines is not two sides');
  const fb = PLAN.planFromVersus(v(BA), BA);
  ok(fb.photos.length === 0 && fb.sides.every(x => !x.person), 'planFromVersus: no photo search for a state');
}

{
  // Live round 2 (2026-11-30, 37/42): side photos. Names as captions spell
  // them, a surname side finds the plan's full-name photo, and a side with no
  // photo keeps its slot (the other side's photo is never dropped or moved).
  const ASSETS = require(path.join(fnDir, '_asset-service.js'));
  const queries = [];
  const rec = q => { queries.push(q); return []; };
  await ASSETS.findPhotos({ person: 'Nikola Jokić', count: 3 }, { deps: { agency: async q => rec(q), media: async q => rec(q), articles: async q => rec(q), verify: null, vision: null, gate: null, storageHas: null, allowed: () => true } });
  ok(queries.includes('Nikola Jokić'), `photo search keeps accented letters (searched ${JSON.stringify([...new Set(queries)])})`);
  ok(queries.includes('Nikola Jokic'), 'photo search also tries the name without accents');
  queries.length = 0;
  await ASSETS.findPhotos({ person: 'Ja’Marr Chase', count: 3 }, { deps: { agency: async q => rec(q), media: async q => rec(q), articles: async q => rec(q), verify: null, vision: null, gate: null, storageHas: null, allowed: () => true } });
  ok(queries.includes("Ja'Marr Chase"), `a curly apostrophe is searched straight too (${JSON.stringify([...new Set(queries)])})`);
  const VS = 'Jokic vs Embiid this season\nJokic: 26.4 PPG, 12.4 RPG\nEmbiid: 34.7 PPG, 11.0 RPG';
  const p = PLAN.normalisePlan({ structure: 'comparison', copy: [{ id: 'c1', role: 'left', text: '26.4 PPG, 12.4 RPG' }, { id: 'c2', role: 'right', text: '34.7 PPG, 11.0 RPG' }], photos: [{ slot: 'main', who: 'Nikola Jokic' }, { slot: 'main', who: 'Joel Embiid' }], sides: [{ side: 'left', name: 'Jokic' }, { side: 'right', name: 'Embiid' }], instructions: [], research: [], slides: [] }, VS);
  const li = PLAN.layoutInput(p, 1);
  eq([li.versus.a.name, li.sideWho.left, li.sideWho.right], ['Jokic', 'Nikola Jokic', 'Joel Embiid'], 'a surname side searches the full name the plan gave (photo without a side slot)');
  ok(/full name as the ES Image Pool captions it/.test(PLAN.systemPrompt('instagram')), 'the plan prompt asks for full names for photos');
  const LC = require(path.join(root, 'frameup-layout-ai-core.js'));
  const versus = { a: { name: "Ja'Marr Chase", facts: ['1,708 yards'] }, b: { name: 'Justin Jefferson', facts: ['1,533 yards'] } };
  const right = { url: 'https://x/jefferson.jpg', title: 'Justin Jefferson', person: 'Justin Jefferson', verified: true };
  const d = LC.dataFrom({ brief: 'x', ask: { headline: 'Best WR in the league?' }, versus, photos: [{ missing: true, person: "Ja'Marr Chase" }, right] });
  eq([d.photos.length, d.photos[0].url, d.photos[1].url], [2, '', right.url], 'dataFrom: the left hole keeps the right photo on subject.1');
  const built = LC.fallbackSpec ? LC.fallbackSpec('split-facts', d) : null;
  if (built) {
    const compiled = LC.compile(built, d);
    const photosOn = (compiled.scene?.layers || []).filter(l => l.type === 'photo').map(l => `${l.photoSlot}=${l.src}`);
    eq(photosOn, [`subject.1=${right.url}`], 'split-facts: the right photo on the right half, the left half a colour field');
  }
  eq(LC.dataFrom({ brief: 'x', ask: { headline: 'h' }, photos: [{ missing: true }, right] }).photos.map(x => x.url), [right.url], 'dataFrom: no two sides, no hole');
  eq(LC.dataFrom({ brief: 'x', ask: { headline: 'h' }, versus, photos: [{ url: 'https://x/chase.jpg', verified: true }, { missing: true }] }).photos.length, 1, 'dataFrom: a trailing hole goes');
}

{
  // Live zoo 2026-12-01 (versus-colon): "Jokic vs Embiid" with a "Name:" line
  // each. The plan read a list (the bullet card) and named only "Nikola Jokić"
  // (accented) for the photo. The side-label check compared "jokić" squashed
  // to "joki" with "Jokic:", so it saw no label: no repair, no comparison, no
  // Embiid search, Jokić alone on the card. The page's layout panel then got
  // the reply's photos (all Jokić) as slots: Jokić on both sides.
  const VS = 'Jokic vs Embiid this season\nJokic: 26.4 PPG, 12.4 RPG\nEmbiid: 34.7 PPG, 11.0 RPG';
  const LIVE = { structure: 'list', posts: 1, post: 1, subject: 'Nikola Jokić', sport: 'NBA', team: '', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Jokic vs Embiid this season' }, { id: 'c2', slide: 1, role: 'bullet', text: 'Jokic: 26.4 PPG, 12.4 RPG' }, { id: 'c3', slide: 1, role: 'bullet', text: 'Embiid: 34.7 PPG, 11.0 RPG' }], instructions: [], photos: [{ slide: 1, slot: 'main', who: 'Nikola Jokić' }], sides: [], research: [], slides: [{ n: 1, shape: 'list', fit: 'good', designs: [{ template: 'asap-template-1', uses: ['c1', 'c2', 'c3'], why: 'The headline with its facts', fields: { title: 'Jokic vs Embiid this season', rows: ['Jokic: 26.4 PPG, 12.4 RPG', 'Embiid: 34.7 PPG, 11.0 RPG'] } }] }], notes: [] };
  const live = PLAN.normalisePlan(LIVE, VS);
  ok(PLAN.planProblems(live).some(p => p.code === 'side-label' && p.id === 'c2'), 'versus-colon live: "Nikola Jokić" (accented) names the "Jokic:" line as a side label');
  eq(PLAN.planProblems(live, VS).filter(p => p.code === 'side-label').map(p => p.id), ['c2', 'c3'], 'versus-colon live: with the brief, "Embiid:" is a side label too (the brief sets the two against each other)');
  eq(PLAN.stripLabels(live, VS).copy.map(c => c.text), ['Jokic vs Embiid this season', '26.4 PPG, 12.4 RPG', '34.7 PPG, 11.0 RPG'], 'versus-colon: a cut label leaves the rest verbatim');
  eq(PLAN.labelLead({ role: 'bullet', slide: 1, text: 'Jokić: 26.4 PPG' }, { photos: [{ slide: 1, who: 'Nikola Jokic' }], sides: [] }), 'Jokić: ', 'an accented label is cut as written');
  const sided = PLAN.normalisePlan({ ...LIVE, structure: 'comparison', copy: [{ id: 'c2', role: 'left', text: '26.4 PPG, 12.4 RPG' }, { id: 'c3', role: 'right', text: '34.7 PPG, 11.0 RPG' }], sides: [{ side: 'left', name: 'Jokić' }, { side: 'right', name: 'Embiid' }], photos: [{ slot: 'main', who: 'Nikola Jokić' }, { slot: 'main', who: 'Joel Embiid' }], slides: [] }, VS);
  eq(sided.sides.map(x => x.name), ['Jokić', 'Embiid'], 'an accented side name is still a name from the brief');
  const si = PLAN.layoutInput(sided, 1);
  eq([si.sideWho.left, si.sideWho.right], ['Nikola Jokić', 'Joel Embiid'], 'each side searches its own full name (accents folded when matching)');
  // End to end: the live plan, and a repair that comes back just as wrong.
  reset();
  T.deps.aiLayout = async () => { throw new Error('designer down'); };
  planQueue.push(LIVE, LIVE);
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: VS });
  eq(status, 200, 'versus-colon live: 200');
  eq(planCalls.length, 2, 'versus-colon live: the side labels go back to the model once');
  eq(body.debug?.planFix, 'fallback-versus', 'versus-colon live: still a list after the repair -> the code\'s read of the two sides');
  const lead = body.options[0];
  const layer = slot => (lead.scene?.layers || []).find(l => l.type === 'photo' && l.photoSlot === slot);
  ok(PLAN.sidedOption(lead), `versus-colon live: a two-sided design leads (${lead.template}:${lead.structure || ''})`);
  ok(layer('subject') && /Joki/.test(decodeURIComponent(layer('subject').src)), 'versus-colon live: Jokić on the left');
  ok(layer('subject.1') && /Embiid/.test(decodeURIComponent(layer('subject.1').src)), `versus-colon live: Embiid on the right (${(lead.scene?.layers || []).filter(l => l.type === 'photo').map(l => `${l.photoSlot}=${l.src}`)})`);
  ok(photoCalls.some(a => /Embiid/.test(a.person || '')) && (body.sidePhotos || []).some(sp => /Embiid/.test(sp.who)), 'versus-colon live: Embiid searched and in the reply');
  ok(photoCalls.filter(a => a.person).every(a => !/Embiid/.test(a.person) || !/Joki/.test(a.person)), 'one person per search');
  // The page's layout panel (layout mode) with the reply's photos: alternates of ONE person.
  reset();
  const jok = n => ({ url: `/api/es-image-search?image=jokic-${n}`, title: `Nikola Jokic #15 of the Denver Nuggets (${n})`, verified: true });
  const lay = await call({ mode: 'layout', workspace: 'instagram', brief: VS, subject: 'Nikola Jokic', photos: [jok(1), jok(2), jok(3)] });
  const shown = (lay.body.layouts || []).flatMap(l => (l.scene?.layers || []).filter(x => x.type === 'photo').map(x => `${x.photoSlot}=${x.src}`));
  ok(lay.body.layouts?.length && shown.length, 'layout mode: two-sided layouts made');
  ok(!shown.some(x => x.startsWith('subject.1=')), `layout mode: Jokić's second photo never fills Embiid's side (${shown})`);
  const emb = { url: '/api/es-image-search?image=embiid-1', title: 'Joel Embiid #21 of the Philadelphia 76ers', verified: true };
  eq(T.sidePhotoSlots([jok(1), emb], PLAN.layoutInput(PLAN.planFromVersus(require(path.join(root, 'frameup-brief-core.js')).readVersus(VS), VS), 1), 'Nikola Jokic').map(p => p.url), [jok(1).url, emb.url], 'layout mode: the page\'s [main, side] pair keeps one person per side');
  eq(T.sidePhotoSlots([emb, jok(1)], { versus: { a: { name: 'Jokic' }, b: { name: 'Embiid' } }, sideWho: { left: 'Jokic', right: 'Embiid' } }, 'Joel Embiid').map(p => p.url), [jok(1).url, emb.url], 'layout mode: each photo on the side its caption names');
  eq(T.sidePhotoSlots([{ missing: true }, emb], { versus: { a: { name: 'Jokic' }, b: { name: 'Embiid' } }, sideWho: { left: 'Jokic', right: 'Embiid' } }, 'Jokic').map(p => p.url || 'hole'), ['hole', emb.url], 'layout mode: a left hole keeps the right photo right');
  // The page tags its [main, side] pair: a side photo whose caption names
  // neither person, or both, still lands on the right (review, 2026-12-01).
  const two = { versus: { a: { name: 'Jokic' }, b: { name: 'Embiid' } }, sideWho: { left: 'Nikola Jokić', right: 'Joel Embiid' } };
  const mainP = { url: '/api/es-image-search?image=j', title: 'USATSI_123', person: 'Nikola Jokić' };
  [{ title: 'imago1004' }, { title: 'NBA: Boston Celtics at Philadelphia 76ers' }, { title: 'Joel Embiid #21 drives past Nikola Jokic #15' }, { title: '' }].forEach(t => {
    const sideP = { url: '/api/es-image-search?image=e', ...t, person: 'Joel Embiid', side: 1 };
    eq(T.sidePhotoSlots([mainP, sideP], two, 'Nikola Jokić').map(p => p.url), [mainP.url, sideP.url], `layout mode: the tagged side photo stays right (caption "${t.title}")`);
    eq(T.sidePhotoSlots([mainP, { ...sideP, person: '' }], two, 'Nikola Jokić').map(p => p.url), [mainP.url, sideP.url], `layout mode: the page's side mark alone keeps it right (caption "${t.title}")`);
  });
  // Tagged alternates of one person never fill the other side.
  eq(T.sidePhotoSlots([mainP, { ...mainP, url: '/api/es-image-search?image=j2', title: 'imago9' }], two, 'Nikola Jokić').map(p => p.url), [mainP.url], 'layout mode: a tagged second Jokić photo never fills Embiid\'s side');
  // The page sends the tags (frameup-layout-ai.js).
  const pageJs = fs.readFileSync(path.join(root, 'frameup-layout-ai.js'), 'utf8');
  ok(/person: reply\.sidePhotos\[0\]\.who \|\| '', side: 1/.test(pageJs) && /person: reply\.subject \|\| ''/.test(pageJs), 'layout page: photos sent with person tags and the side mark');
}

console.log(`brief plan tests: ${passed} passed`);
