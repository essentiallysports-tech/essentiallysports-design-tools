#!/usr/bin/env node
// Two-photo Cover (Design from a brief, 2026-12-08). A photo note on slide 1
// that names two people ("IMAGE OF BOTH", "photo of A and B", "both
// players") gives a Cover with a verified ES photo of each, side by side or
// split on a diagonal; without the second person's photo the Cover keeps its
// one photo. Offline: no AI, no network. Every brief is SYNTHETIC (other
// sports, people and wording than any live example): the class is tested.
//   1. reading: group and named photo notes -> two people (never copy);
//      lone "Both." and sentences stay copy
//   2. the plan: twoPhotoCover picks the two-photo Cover (side / diagonal),
//      keeps a two-person lead, and falls back cleanly (no second photo,
//      unverified, not ES, the wrong person, one person, the same photo)
//   3. end to end (mocked brief-design): the reply's Cover carries twoPhoto,
//      the headline word for word; the fallback reply has no twoPhoto and a note
//   4. the page (frameup-brief-apply.js in a vm): the second photo is set for
//      the Cover only, on the side that names its person; nothing without it
//   5. the canvas (index.html) and rules: drawn only while the main photo is
//      unchanged; the face line sits above the headline
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fnDir = path.join(root, 'netlify/functions');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

const authPath = path.join(fnDir, '_supabase-auth.js');
const realAuth = require(authPath);
require.cache[authPath].exports = {
  ...realAuth,
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }),
};
const S = require(path.join(fnDir, '_brief-structure.js'));
const PLAN = require(path.join(fnDir, '_brief-plan.js'));
const RULES = require(path.join(root, 'frameup-rules.js'));

// ─── 1. Reading the photo note ──────────────────────────────────────────────
{
  const photoOf = brief => S.readSkeleton(brief).slides[0].dir.photo;
  const copyOf = brief => { const sk = S.readSkeleton(brief).slides[0]; return [sk.title, ...sk.items].filter(Boolean); };
  eq(photoOf('Ruiz and Okafor Are Done Talking\nIMAGE OF BOTH'), { people: [], mood: '', both: true }, 'read: "IMAGE OF BOTH" means both people');
  eq(photoOf('Ruiz and Okafor Are Done Talking\nPICTURE OF BOTH (GRINNING)').mood, 'GRINNING', 'read: the mood in brackets is kept');
  eq(photoOf('Why Halvorsen Trusts Mbeki\nphoto of Lars Halvorsen and Thabo Mbeki').people, ['Lars Halvorsen', 'Thabo Mbeki'], 'read: "photo of A and B" names both');
  eq(photoOf('Ishikawa and Duarte set up a final\nImage- Mei Ishikawa & Paula Duarte (celebrating)'), { people: ['Mei Ishikawa', 'Paula Duarte'], mood: 'celebrating', both: false }, 'read: "Image- A & B (mood)"');
  eq(photoOf('Brennan vs Castillo, Round 3\n(both players, facing off)'), { people: [], mood: 'facing off', both: true }, 'read: a bracketed "(both players, mood)" with no photo word');
  eq(photoOf('Varga and Lindqvist chase the record\nboth players'), { people: [], mood: '', both: true }, 'read: a bare "both players" line (no mood "players")');
  eq(photoOf('Varga and Lindqvist chase the record\nphoto of both QBs (smiling)'), { people: [], mood: 'smiling', both: true }, 'read: "photo of both QBs (smiling)"');
  eq(photoOf('Coach Pereira and Diallo Disagree\nthe two of them (arguing)'), { people: [], mood: 'arguing', both: true }, 'read: "the two of them (arguing)" (no mood "of them")');
  ok(!S.readSkeleton('Who wins the race?\nBoth.').slides[0].dir.photo, 'read: a lone "Both." stays copy (an answer)');
  ok(copyOf('Who wins the race?\nBoth.').includes('Both.'), 'read: ... and is printed');
  ok(copyOf('Both players scored 30 tonight.').includes('Both players scored 30 tonight.'), 'read: a sentence starting "Both players" stays copy');
  eq(photoOf('Hana Sato returns\nphoto: Hana Sato smiling').people, ['Hana Sato'], 'read: one named person stays one person');
  ok(!copyOf('Ruiz and Okafor Are Done Talking\nIMAGE OF BOTH').some(t => /image of/i.test(t)), 'read: the photo note is never copy');
}

// ─── 2. The plan picks the two-photo Cover ──────────────────────────────────
const photo = (who, extra = {}) => ({ url: `/api/es-image-search?image=${encodeURIComponent(`https://image-cdn.essentiallysports.com/${who}.jpg`)}`, sourceUrl: `https://image-cdn.essentiallysports.com/${encodeURIComponent(who)}.jpg`, title: who, verified: true, person: who, ...extra });
const cover = (pills = ['Ruiz And Okafor', 'Are Done Talking']) => ({ template: 'cover', fields: { pills }, lines: pills, why: 'Headline' });
const bullets = { template: 'asap-template-1', fields: { title: 'X', rows: ['a'] }, lines: [], why: 'Facts' };
{
  const people = ['Dario Ruiz', 'Kofi Okafor'];
  const base = { people, main: photo('Dario Ruiz'), mainWho: 'Dario Ruiz', side: { who: 'Kofi Okafor', photos: [photo('Kofi Okafor')] }, sideWho: 'Kofi Okafor', mood: '', headline: 'Ruiz and Okafor Are Done Talking' };
  const opts = [bullets, cover()];
  const r = PLAN.twoPhotoCover(opts, base);
  eq([r.applied, r.split, r.options[0].template, r.options[0].twoPhoto], [true, 'side', 'cover', { split: 'side', left: 'Dario Ruiz', right: 'Kofi Okafor' }], 'plan: the Cover leads with both people, side by side');
  eq(r.options[0].fields.pills, ['Ruiz And Okafor', 'Are Done Talking'], 'plan: the headline is untouched');
  eq(r.options.length, 2, 'plan: no option added or lost');
  ok(!opts[1].twoPhoto, 'plan: the input options are not changed in place');
  eq(PLAN.twoPhotoCover(opts, { ...base, mood: 'facing off' }).split, 'diagonal', 'plan: a face-off mood splits on a diagonal');
  eq(PLAN.twoPhotoCover(opts, { ...base, headline: 'Brennan vs Castillo, Round 3' }).split, 'diagonal', 'plan: a "vs" headline splits on a diagonal');
  ok(RULES.TWO_PHOTO.splits.includes(r.split), 'plan: the split is one of the rulebook\'s');
  // The main search found the second-named person: each still keeps their own photo.
  const swapped = PLAN.twoPhotoCover(opts, { ...base, main: photo('Kofi Okafor'), mainWho: 'Kofi Okafor', side: { who: 'Dario Ruiz', photos: [photo('Dario Ruiz')] }, sideWho: 'Dario Ruiz' });
  eq([swapped.applied, swapped.left, swapped.right], [true, 'Dario Ruiz', 'Kofi Okafor'], 'plan: left / right follow the note\'s order whoever the main photo shows');
  // A lead that already shows both people stays first; the Cover comes next.
  const quote = { template: 'quote-card', fields: { quote: 'q', speaker: 'Dario Ruiz', people }, lines: [] };
  const kept = PLAN.twoPhotoCover([quote, bullets, cover()], base);
  eq(kept.options.map(o => o.template), ['quote-card', 'cover', 'asap-template-1'], 'plan: a two-person quote card keeps the lead');
  // Surname-only notes match the plan's full names (accents folded).
  eq(PLAN.twoPhotoCover(opts, { ...base, people: ['Dario Ruíz', 'Okafor'] }).applied, true, 'plan: surnames / accents match');
  // Fallbacks: the options come back exactly as they were.
  const same = (res, reason, msg) => { eq([res.applied, res.reason], [false, reason], msg); ok(res.options === opts && !res.options.some(o => o.twoPhoto), `${msg} (options unchanged)`); };
  same(PLAN.twoPhotoCover(opts, { ...base, side: null, sideWho: '' }), 'no-second-photo', 'fallback: no second photo');
  eq(PLAN.twoPhotoCover(opts, { ...base, side: null, sideWho: '' }).missing, 'Kofi Okafor', 'fallback: names who is missing (for the note)');
  same(PLAN.twoPhotoCover(opts, { ...base, side: { who: 'Kofi Okafor', photos: [photo('Kofi Okafor', { verified: false })] } }), 'no-second-photo', 'fallback: an unverified second photo');
  same(PLAN.twoPhotoCover(opts, { ...base, side: { who: 'Kofi Okafor', photos: [{ ...photo('Kofi Okafor'), url: 'https://example.com/k.jpg', sourceUrl: 'https://example.com/k.jpg' }] } }), 'no-second-photo', 'fallback: a photo not from an ES host');
  same(PLAN.twoPhotoCover(opts, { ...base, side: { who: 'Sam Teller', photos: [photo('Sam Teller')] }, sideWho: 'Sam Teller' }), 'no-second-photo', 'fallback: the second photo is someone else');
  same(PLAN.twoPhotoCover(opts, { ...base, side: { who: 'Kofi Okafor', photos: [photo('Kofi Okafor', { topic: true })] } }), 'no-second-photo', 'fallback: a stand-in topic photo');
  same(PLAN.twoPhotoCover(opts, { ...base, side: { who: 'Kofi Okafor', photos: [photo('Dario Ruiz')] } }), 'same-photo', 'fallback: the same photo twice');
  same(PLAN.twoPhotoCover(opts, { ...base, main: { ...photo('Dario Ruiz'), topic: true } }), 'no-main-photo', 'fallback: the main photo is a stand-in');
  same(PLAN.twoPhotoCover(opts, { ...base, mainWho: 'Sam Teller' }), 'no-main-photo', 'fallback: the main photo is neither person');
  same(PLAN.twoPhotoCover(opts, { ...base, people: ['Dario Ruiz'] }), 'one-person', 'fallback: one person');
  same(PLAN.twoPhotoCover(opts, { ...base, people: ['Dario Ruiz', 'D. Ruiz'] }), 'one-person', 'fallback: the same person twice');
  const noCover = [bullets];
  eq(PLAN.twoPhotoCover(noCover, base).reason, 'no-cover', 'fallback: no Cover in the options: nothing is invented');
  // The ES bucket itself counts as an ES host; a look-alike does not.
  ok(PLAN.esPhoto({ verified: true, url: 'https://essentiallysports-images-v2prod.s3.us-east-1.amazonaws.com/a.jpg', sourceUrl: 'https://essentiallysports-images-v2prod.s3.us-east-1.amazonaws.com/a.jpg' }), 'hosts: the ES bucket');
  ok(!PLAN.esPhoto({ verified: true, url: '/api/es-image-search?image=x', sourceUrl: 'https://image-cdn.essentiallysports.com.evil.io/a.jpg' }), 'hosts: a look-alike host is refused');
}

// ─── 3. End to end (mocked brief-design) ────────────────────────────────────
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
let missing = new Set();
T.deps.aiPlan = async () => {
  const next = planQueue.shift();
  if (!next) throw new Error('no plan reply left');
  return { text: JSON.stringify(next), cost: 0.03, model: 'anthropic/claude-opus-5.5' };
};
T.deps.aiText = async () => { throw new Error('no writer in these tests'); };
T.deps.aiLight = async () => ({ text: '{"ok": true, "problem": "", "name": ""}', cost: 0.00003 });
T.deps.aiWebResearch = async () => { throw new Error('no web in tests'); };
T.deps.aiLayout = async () => { throw new Error('designer down'); };
T.deps.esCoverage = async () => ({ articles: [] });
T.deps.esTags = async () => [];
T.deps.findHeadshot = async () => ({ ok: false, reason: 'not-found' });
T.deps.findPhotos = async args => {
  const who = args.person || '';
  if (!who || missing.has(who)) return { ok: true, cost: 0, photos: [], cutouts: [] };
  return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${encodeURIComponent(who)}`, sourceUrl: `https://image-cdn.essentiallysports.com/${encodeURIComponent(who)}.jpg`, title: who, verified: true, kind: 'portrait', source: 'es-agency', focal: { x: 0.48, y: 0.22 }, faceBox: { x: 0.4, y: 0.14, w: 0.16, h: 0.16 } }], cutouts: [] };
};
T.deps.fetchTweet = async () => null;
const reset = () => { planQueue = []; missing = new Set(); T.STATS.at = 0; T.STATS.ttl = 0; };
const twoPlan = (headline, pills, people) => ({
  structure: 'carousel',
  copy: [{ id: 'c1', slide: 1, role: 'headline', text: headline }, { id: 'c2', slide: 2, role: 'headline', text: 'THE NUMBERS' }, { id: 'c3', slide: 2, role: 'bullet', text: 'They have 14 titles between them.' }],
  instructions: [], photos: people.map(who => ({ slide: 1, slot: 'main', who })), research: [],
  slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills } }] }, { n: 2, designs: [{ template: 'asap-template-1', uses: ['c2', 'c3'], why: 'Facts', fields: { title: 'THE NUMBERS', rows: ['They have 14 titles between them.'] } }] }],
  notes: [],
});
{
  reset();
  const doc = 'Cover Slide\nRuiz and Okafor Are Done Talking\nIMAGE OF BOTH\nslide 2 - THE NUMBERS\nThey have 14 titles between them.';
  planQueue.push(twoPlan('Ruiz and Okafor Are Done Talking', ['Ruiz and Okafor', 'Are Done Talking'], ['Dario Ruiz', 'Kofi Okafor']));
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'e2e: 200');
  eq(body.directions?.photo?.people, ['Dario Ruiz', 'Kofi Okafor'], 'e2e: "IMAGE OF BOTH" resolves to the two people');
  eq([body.options[0].template, body.options[0].twoPhoto], ['cover', { split: 'side', left: 'Dario Ruiz', right: 'Kofi Okafor' }], 'e2e: the two-photo Cover leads');
  eq(body.options[0].fields.pills, ['Ruiz and Okafor', 'Are Done Talking'], 'e2e: the headline word for word');
  eq([body.subject, body.sidePhotos?.[0]?.who], ['Dario Ruiz', 'Kofi Okafor'], 'e2e: a verified photo of each person in the reply');
  ok(body.photos[0].faceBox && body.sidePhotos[0].photos[0].faceBox, 'e2e: each photo keeps its face box (the page crops around it)');
  eq(body.intent?.twoPhoto, { split: 'side' }, 'e2e: the reply says the two-photo Cover was used');
  ok(!JSON.stringify(body.options.map(o => o.fields)).match(/image of/i), 'e2e: the photo note is never printed');
}
// Round 2 (2026-12-08): a group photo note with words after it, "IMAGE OF
// BOTH staring each other down", still gives the two-photo Cover (it was read
// as copy, so the second photo was never searched and the Cover had one).
for (const note of ['IMAGE OF BOTH staring each other down', 'image of both, shaking hands pregame', 'IMAGE OF BOTH at the net after the final']) {
  reset();
  const doc = `Cover Slide\nRuiz and Okafor Are Done Talking\n${note}\nslide 2 - THE NUMBERS\nThey have 14 titles between them.`;
  planQueue.push(twoPlan('Ruiz and Okafor Are Done Talking', ['Ruiz and Okafor', 'Are Done Talking'], ['Dario Ruiz', 'Kofi Okafor']));
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, `e2e "${note}": 200`);
  eq(body.directions?.photo?.people, ['Dario Ruiz', 'Kofi Okafor'], `e2e "${note}": both people`);
  ok(body.options[0].twoPhoto && body.intent?.twoPhoto?.split, `e2e "${note}": the two-photo Cover leads`);
  ok(!/image of|staring|shaking hands|at the net/i.test(JSON.stringify(body.options.map(o => o.fields))), `e2e "${note}": the note is never printed`);
}
{
  reset();
  const doc = 'Brennan vs Castillo, Round 3\n(both players, facing off)';
  planQueue.push({ ...twoPlan('Brennan vs Castillo, Round 3', ['Brennan vs Castillo,', 'Round 3'], ['Joe Brennan', 'Luis Castillo']), structure: 'single', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Brennan vs Castillo, Round 3' }], slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['Brennan vs Castillo,', 'Round 3'] } }] }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'e2e diagonal: 200');
  const two = body.options.find(o => o.twoPhoto);
  eq(two?.twoPhoto?.split, 'diagonal', 'e2e diagonal: a face-off is split on a diagonal');
}
{
  reset();
  missing = new Set(['Kofi Okafor']);
  const doc = 'Cover Slide\nRuiz and Okafor Are Done Talking\nIMAGE OF BOTH\nslide 2 - THE NUMBERS\nThey have 14 titles between them.';
  planQueue.push(twoPlan('Ruiz and Okafor Are Done Talking', ['Ruiz and Okafor', 'Are Done Talking'], ['Dario Ruiz', 'Kofi Okafor']));
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'e2e fallback: 200');
  eq(body.options[0].template, 'cover', 'e2e fallback: still the Cover');
  ok(!body.options.some(o => o.twoPhoto), 'e2e fallback: no two-photo Cover without the second photo');
  ok(!body.sidePhotos, 'e2e fallback: no second photo is sent');
  eq(body.photos[0]?.person, 'Dario Ruiz', 'e2e fallback: the one photo is still the named person');
  ok(body.notes.some(n => /No ES photo of Kofi Okafor/.test(n) && /one photo/.test(n)), `e2e fallback: one plain note says why (${body.notes.join(' / ')})`);
  eq(body.intent?.twoPhoto, { skipped: 'no-second-photo' }, 'e2e fallback: the reply says why');
}
{
  reset();
  const doc = 'Hana Sato returns\nphoto: Hana Sato smiling';
  planQueue.push({ structure: 'single', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Hana Sato returns' }], instructions: [], photos: [{ slide: 1, slot: 'main', who: 'Hana Sato' }], research: [], slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['Hana Sato', 'returns'] } }] }], notes: [] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  ok(!body.options.some(o => o.twoPhoto) && !body.intent?.twoPhoto, 'e2e one person: the usual Cover, untouched');
}

// ─── 4. The page: frameup-brief-apply.js in a vm ───────────────────────────
{
  const makeEditor = () => {
    const ctx = {
      console, setTimeout, clearTimeout, Promise, URL,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      FrameUpSpec: { SUPPORTED: ['cover', 'quote'], apply: async spec => { ctx.state.photo = spec.photo?.url ? { src: `https://frameup.test${spec.photo.url}`, width: 800, height: 1000 } : null; }, ready: async () => {}, brand: () => {} },
      loadImageFromUrl: async url => ({ src: `https://frameup.test${url}`, width: 900, height: 1200 }),
      activeWorkspace: 'instagram',
      state: { postType: 'cover', coverTwo: { stale: true } },
      document: { readyState: 'complete', fonts: { ready: Promise.resolve() }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
      addEventListener: () => {},
      render: () => {},
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('frameup-brief-apply.js'), ctx, { filename: 'frameup-brief-apply.js' });
    return ctx;
  };
  const option = { template: 'cover', fields: { pills: ['Ruiz and Okafor', 'Are Done Talking'] }, lines: ['Ruiz and Okafor', 'Are Done Talking'], layout: 'stagger', twoPhoto: { split: 'diagonal', left: 'Dario Ruiz', right: 'Kofi Okafor' } };
  const base = { workspace: 'instagram', brief: 'x', subject: 'Kofi Okafor', photoWho: 'Kofi Okafor', photo: { url: '/api/es-image-search?image=k' }, photoFace: { x: 0.5, y: 0.25, h: 0.12 }, sidePhoto: { url: '/api/es-image-search?image=d', who: 'Dario Ruiz', title: 'Dario Ruiz', verified: true, face: { x: 0.45, y: 0.2, h: 0.1 } } };
  {
    const ctx = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, base);
    const two = ctx.state.coverTwo;
    eq([two?.split, two?.mainSide, two?.who, two?.baseSrc], ['diagonal', 'right', 'Dario Ruiz', 'https://frameup.test/api/es-image-search?image=k'], 'page: the second photo is set, the main photo on the side that names its person');
    eq(JSON.parse(JSON.stringify([two.face, two.mainFace])), [{ x: 0.45, y: 0.2, h: 0.1 }, { x: 0.5, y: 0.25, h: 0.12 }], 'page: both faces go to the canvas');
  }
  {
    const ctx = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, { ...base, sidePhoto: null });
    eq(ctx.state.coverTwo, null, 'page fallback: no second photo -> the single-photo Cover (an old one is cleared)');
  }
  {
    const ctx = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, { ...base, sidePhoto: { ...base.sidePhoto, who: 'Sam Teller' } });
    eq(ctx.state.coverTwo, null, 'page fallback: a second photo of someone else is never placed');
  }
  {
    const ctx = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, { ...base, photoTopic: true });
    eq(ctx.state.coverTwo, null, 'page fallback: a stand-in main photo -> no two-photo Cover');
  }
  {
    const ctx = makeEditor();
    ctx.loadImageFromUrl = async () => { throw new Error('404'); };
    await ctx.FrameUpBriefApply.applyNow(option, base);
    eq(ctx.state.coverTwo, null, 'page fallback: the second photo does not load -> one photo');
  }
  {
    const ctx = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ ...option, twoPhoto: undefined }, base);
    eq(ctx.state.coverTwo, null, 'page: a Cover without twoPhoto (or any other design) clears it');
  }
}

// ─── 5. The canvas and the rules ────────────────────────────────────────────
{
  const html = read('index.html');
  ok(/if \(coverTwoActive\(\)\) \{\s*drawCoverTwoPhotos\(ctx, W, H, scale\);\s*\} else if \(state\.photo\) \{\s*drawCoverImage/.test(html), 'canvas: the Cover draws two photos only when active, else its one photo');
  ok(/String\(state\.photo\.src \|\| ''\) === two\.baseSrc/.test(html), 'canvas: a swapped or removed main photo is the single-photo Cover again');
  ok(/activeWorkspace === 'instagram'[\s\S]{0,80}\(state\.postType \|\| 'cover'\) === 'cover'/.test(html.slice(html.indexOf('function coverTwoActive'))), 'canvas: Social Cover only');
  const R = RULES.TWO_PHOTO;
  // The headline pills sit in the lower part: the default 3-row block's top
  // (1350 - safe area - 3 rows of the pill step) stays below the face limit.
  const step = RULES.pillMetrics(RULES.PILL.size, 0).step;
  const pillsTop = RULES.CANVAS.height - RULES.SAFE_AREA - 3 * step;
  ok(R.faceY < R.faceMax && R.faceMax * RULES.CANVAS.height < pillsTop, `rules: faces (<= ${R.faceMax * RULES.CANVAS.height}px) stay above a 3-row headline (top ~${Math.round(pillsTop)}px)`);
  // The draw code, run on a stub canvas: a face low in a photo is lifted above faceMax.
  const start = html.indexOf('function coverTwoActive');
  const end = html.indexOf('function drawNewsletterFeatureImage');
  const draws = [];
  const g = { state: {}, activeWorkspace: 'instagram', window: { FrameUpRules: RULES }, Math, Number, String };
  vm.createContext(g);
  vm.runInContext(html.slice(start, end), g);
  const c2d = { save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {}, stroke() {}, drawImage: (img, dx, dy, dw, dh) => draws.push({ img, dx, dy, dw, dh }) };
  const main = { src: 'm', width: 1600, height: 1000 };
  const other = { src: 'o', width: 1000, height: 1400 };
  g.state = { postType: 'cover', photo: main, coverTwo: { photo: other, baseSrc: 'm', split: 'side', mainSide: 'left', mainFace: { x: 0.5, y: 0.55, h: 0.15 }, face: { x: 0.3, y: 0.2, h: 0.1 } } };
  ok(g.coverTwoActive(), 'canvas: active with its own main photo');
  g.drawCoverTwoPhotos(c2d, 1080, 1350, 1);
  eq(draws.length, 2, 'canvas: two photos drawn');
  const faceBottom = d => d.dy + (d.img === main ? 0.55 + 0.075 : 0.2 + 0.05) * d.dh;
  ok(draws.every(d => faceBottom(d) <= R.faceMax * 1350 + 0.5), `canvas: both faces end above the face limit (${draws.map(d => Math.round(faceBottom(d))).join(', ')}px)`);
  ok(draws.every(d => d.dx <= 0 + 540 && d.dx + d.dw >= (d.img === main ? 540 : 1080) && d.dy <= 0 && d.dy + d.dh >= 1350), 'canvas: each photo covers its whole half (no empty strip)');
  const faceX = d => d.dx + (d.img === main ? 0.5 : 0.3) * d.dw;
  ok(Math.abs(faceX(draws[0]) - 270) < 2 && Math.abs(faceX(draws[1]) - 810) < 2, 'canvas: each face is centred in its half');
  // A face very low in its photo: zoomed in as far as the rule allows (best effort), never past it.
  draws.length = 0;
  g.state.coverTwo.mainFace = { x: 0.5, y: 0.75, h: 0.15 };
  g.drawCoverTwoPhotos(c2d, 1080, 1350, 1);
  const low = draws.find(d => d.img === main);
  const unzoomed = 1350 / 1000;
  ok(Math.abs(low.dh / (1000 * unzoomed) - R.maxZoom) < 0.06 && low.dy + 0.825 * low.dh < 0.825 * 1350, 'canvas: a low face is lifted as far as maxZoom allows');
  // A face high in a tall photo (by the ES mark): zoomed so its centre sits at faceMin or lower.
  draws.length = 0;
  g.state.coverTwo.mainFace = { x: 0.5, y: 0.25, h: 0.1 };
  g.state.coverTwo.face = { x: 0.5, y: 0.08, h: 0.06 };
  g.drawCoverTwoPhotos(c2d, 1080, 1350, 1);
  const high = draws.find(d => d.img === other);
  ok(high.dy + 0.08 * high.dh >= R.faceMin * 1350 - 0.5 || Math.abs(high.dh / (1400 * Math.max(540 / 1000, 1350 / 1400)) - R.maxZoom) < 0.06, `canvas: a face by the top edge is brought down (centre ${Math.round(high.dy + 0.08 * high.dh)}px)`);
  ok(high.dy + (0.08 + 0.03) * high.dh <= R.faceMax * 1350, 'canvas: ... and still above the headline');
  g.state.photo = { src: 'swapped', width: 10, height: 10 };
  ok(!g.coverTwoActive(), 'canvas: a swapped main photo turns the two-photo Cover off');
}

console.log(`test-brief-two-photo: ${passed} checks passed`);
