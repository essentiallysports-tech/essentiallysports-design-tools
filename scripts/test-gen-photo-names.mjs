#!/usr/bin/env node
// gen-photo lane: Creative's photos for people known by a short name, a
// nickname or a team possessive ("Warriors' Steph Curry provides rehab update,
// return timetable for oblique injury" came back as 4 text-only posters while
// the ES pool had many "Stephen Curry" photos). Covers: name forms and the
// alias table, possessives, Title Case phrases that are not people, divisions,
// wrong-person safety, the photo ladder (caption -> vision -> pick -> team),
// ctx for spend tracking, the photo cost in the plan, and server cut-outs.
// Nothing leaves the machine: fetch is mocked, every source is injected, and
// the pool items are shaped like real ES Image Pool rows (agency captions,
// "Credits: IMAGO", ES article lead images).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.GEN_ASSETS_STORAGE = 'off';
delete process.env.AI_GATEWAY_API_KEY;
globalThis.fetch = async url => { throw new Error(`unexpected network call: ${url}`); };

const V = require('../netlify/functions/_photo-verify.js');
const I = require('../netlify/functions/_imagery.js');
const A = require('../netlify/functions/_asset-service.js');
const C = require('../netlify/functions/_composer.js');
const INTENT = require('../netlify/functions/_brief-intent.js');
const G = require('../netlify/functions/es-generate.js')._test;
const CORE = require('../frameup-brief-core.js');

const BASE = 'https://image-cdn.essentiallysports.com/wp-content/uploads';
let passed = 0;
const check = (name, fn) => Promise.resolve().then(fn).then(() => { passed += 1; }, error => { console.error(`FAIL ${name}\n  ${error.message}`); process.exitCode = 1; });

// ─── Pools shaped like the ES Image Pool ────────────────────────────────
const CURRY_POOL = [
  { id: 'c1', sourceUrl: `${BASE}/2025/11/imago1070000001.jpg`, title: '', caption: 'Golden State Warriors guard Stephen Curry (30) dribbles the ball against the Los Angeles Lakers during the first quarter at Chase Center.', credit: 'Imagn', width: 2400, height: 1600 },
  { id: 'c2', sourceUrl: `${BASE}/2025/11/imago1070000002.jpg`, title: '', caption: 'November 12, 2025: Stephen Curry 30 of the Golden State Warriors reacts during the second half against the Houston Rockets.', credit: 'Imago', width: 2400, height: 1600 },
  { id: 'c3', sourceUrl: `${BASE}/2025/11/imago1070000003.jpg`, title: '', caption: 'SAN FRANCISCO, CA - OCTOBER 30: Stephen Curry #30 of the Golden State Warriors shoots a three pointer.', credit: 'Getty', width: 2400, height: 1600 },
  { id: 'c4', sourceUrl: `${BASE}/2025/11/imago1070000004.jpg`, title: '', caption: 'Golden State Warriors forward Draymond Green (23) looks on during the fourth quarter against the Sacramento Kings.', credit: 'Imagn', width: 2400, height: 1600 },
];
const CURRY_ARTICLES = [
  { url: 'https://www.essentiallysports.com/nba-news-curry-rehab/', image: `${BASE}/2025/11/steph-curry-warriors-rehab.jpg`, title: "Warriors' Steph Curry Gives Encouraging Rehab Update on Oblique Injury", date: '2025-11-20' },
];
const ANON_POOL = [
  { id: 'w1', sourceUrl: `${BASE}/2025/11/imago1080000001.jpg`, title: '', caption: 'Credits: IMAGO', width: 2400, height: 1600 },
  { id: 'w2', sourceUrl: `${BASE}/2025/11/imago1080000002.jpg`, title: '', caption: 'Credits: IMAGO', credit: 'x', width: 2400, height: 1600 },
];
const WARRIORS_POOL = [
  { id: 't1', sourceUrl: `${BASE}/2025/11/imago1090000001.jpg`, title: '', caption: 'Golden State Warriors guard Brandin Podziemski (2) drives to the basket against the Phoenix Suns.', width: 2400, height: 1600 },
  { id: 't2', sourceUrl: `${BASE}/2025/11/imago1090000002.jpg`, title: '', caption: 'Golden State Warriors center Trayce Jackson-Davis (32) dunks during the second half against the Utah Jazz.', width: 2400, height: 1600 },
];
const CHIEFS_POOL = [
  { id: 'k1', sourceUrl: `${BASE}/2025/12/imago1100000001.jpg`, title: '', caption: 'Kansas City Chiefs quarterback Patrick Mahomes (15) throws a pass against the Denver Broncos at Arrowhead Stadium.', width: 2400, height: 1600 },
  { id: 'k2', sourceUrl: `${BASE}/2025/12/imago1100000002.jpg`, title: '', caption: 'Kansas City Chiefs tight end Travis Kelce (87) celebrates a touchdown against the Las Vegas Raiders.', width: 2400, height: 1600 },
];
const LEBRON_POOL = [
  { id: 'l1', sourceUrl: `${BASE}/2025/12/imago1110000001.jpg`, title: '', caption: 'Los Angeles Lakers forward LeBron James (23) drives against the Phoenix Suns during the second quarter at Crypto.com Arena.', width: 2400, height: 1600 },
];
const SGA_POOL = [
  { id: 's1', sourceUrl: `${BASE}/2025/12/imago1120000001.jpg`, title: '', caption: 'Oklahoma City Thunder guard Shai Gilgeous-Alexander (2) shoots against the Denver Nuggets during the first half at Paycom Center.', width: 2400, height: 1600 },
];

const yes = { match: 'yes', evidence: 'uniform and number', people: 1, main: true, role: 'player', kind: 'action', focus: { x: 0.3, y: 0.1, w: 0.4, h: 0.8 }, head: { x: 0.5, y: 0.2 }, cutout: true, quality: 4, graphic: false };
const no = { ...yes, match: 'no', evidence: 'another player' };
function makeDeps({ pools = {}, articles = {}, verdict = () => yes, log = {} } = {}) {
  log.vision = log.vision || [];
  log.gate = log.gate || [];
  log.queries = log.queries || [];
  return {
    allowed: () => true, probe: async () => null, probeDeadlineMs: 5,
    tags: async q => (/^(?:curry|steph curry)$/i.test(q) ? [{ name: 'Stephen Curry', count: 4000 }, { name: 'Seth Curry', count: 300 }] : []),
    agency: async q => { log.queries.push(q); return pools[q] || []; },
    media: async () => [],
    articles: async q => articles[q] || [],
    gate: async ctx => { log.gate.push(ctx); return null; },
    verify: async (subject, photos, opts) => {
      log.vision.push({ subject: subject.name, n: photos.length, track: opts.track });
      const v = new Map();
      photos.forEach(p => v.set(opts.stemOf(p), verdict(p, subject)));
      return { verdicts: v, cost: 0.02, called: true };
    },
    storageHas: null,
  };
}
const fresh = () => { A._test.PHOTO_CACHE.clear(); I._test.TAG_CACHE.clear(); V.VERDICTS.clear(); };

// ─── 1. Names: Steph ~ Stephen, nicknames, aliases ──────────────────────
await check('Steph -> Stephen agency captions are the person', () => {
  assert.equal(V.isPerson('Stephen Curry', 'Steph Curry'), true);
  assert.equal(V.isPerson('Steph Curry', 'Stephen Curry'), true);
  assert.equal(V.isPerson('Seth Curry', 'Steph Curry'), false, 'a brother is not a nickname');
  assert.equal(V.isPerson('Josh Hines-Allen', 'Josh Allen'), false, 'namesake guard still holds');
  assert.equal(V.isPerson('LeBron James', 'Bron'), true);
  assert.equal(V.isPerson('Shai Gilgeous-Alexander', 'SGA'), true);
  assert.equal(V.isPerson('Victor Wembanyama', 'Wemby'), true);
  const ev = V.evidence(CURRY_POOL[0], { name: 'Steph Curry', kind: 'person' });
  assert.equal(ev.lead, 'subject', `caption lead: ${ev.lead} (${ev.leadName})`);
});

await check('resolveName: aliases at once, multi-word names through ES tags', async () => {
  fresh();
  assert.equal(await I.resolveName('Bron', { tags: async () => [] }), 'LeBron James');
  assert.equal(await I.resolveName('SGA', { tags: async () => [] }), 'Shai Gilgeous-Alexander');
  assert.equal(await I.resolveName('Wemby', { tags: async () => [] }), 'Victor Wembanyama');
  assert.equal(await I.resolveName('KD', { tags: async () => [] }), 'Kevin Durant');
  const calls = [];
  const tags = async q => { calls.push(q); return /stafford/i.test(q) ? [{ name: 'Matthew Stafford', count: 900 }, { name: 'Stafford Park', count: 20 }] : []; };
  assert.equal(await I.resolveName('Matt Stafford', { tags }), 'Matthew Stafford', 'a two-word nickname form resolves to the ES tag');
  assert.ok(calls.length >= 1);
  const who = await INTENT.resolveSubject({ subject: 'Steph Curry' }, {});
  assert.equal(who.name, 'Stephen Curry');
  assert.equal((await INTENT.resolveSubject({ subject: 'Bron' }, {})).name, 'LeBron James');
  assert.equal((await INTENT.resolveSubject({ subject: 'Matt Stafford' }, { tags })).name, 'Matthew Stafford', 'multi-word names are no longer returned early');
});

// ─── 2. Possessives ─────────────────────────────────────────────────────
await check("Warriors' Steph Curry: person Stephen Curry, team Warriors", async () => {
  assert.deepEqual(I._test.splitPossessive("Warriors' Steph Curry"), { name: 'Steph Curry', team: 'Warriors' });
  assert.deepEqual(I._test.splitPossessive("Golden State Warriors' Steph Curry"), { name: 'Steph Curry', team: 'Golden State Warriors' });
  assert.equal(I._test.cleanName("Warriors' Steph Curry"), 'Steph Curry');
  assert.equal(I._test.cleanName("Steph Curry's"), 'Steph Curry');
  assert.deepEqual(CORE.namesIn("Warriors' Steph Curry provides rehab update").slice(0, 2), ['Warriors', 'Steph Curry']);
  assert.deepEqual(G.nameCandidates("Warriors' Steph Curry provides rehab update, return timetable for oblique injury").slice(0, 2), ['Steph Curry', 'Warriors']);
  const read = C.readCreative("Warriors' Steph Curry provides rehab update, return timetable for oblique injury", {}, { nameCandidates: G.nameCandidates });
  assert.deepEqual(read.people, ['Steph Curry'], `people: ${JSON.stringify(read.people)}`);
  assert.ok(read.teams.some(t => t.full === 'Golden State Warriors'), 'the team before the possessive is the team');
  assert.equal(read.fullNames['Steph Curry'], 'Stephen Curry');
  fresh();
  const log = {};
  const res = await I.findSubjectPhotos({ person: "Warriors' Steph Curry", count: 6 }, { gated: true }, makeDeps({ pools: { 'Stephen Curry': CURRY_POOL }, log }));
  assert.equal(res.subject.name, 'Stephen Curry');
  assert.equal(res.subject.team, 'Golden State Warriors', `team: ${res.subject.team}`);
});

// ─── 3. Title Case phrases and divisions are not people ─────────────────
await check('"Encouraging Rehab" is not a person; the article lead image is kept', () => {
  assert.notEqual(I._test.classifyName('Encouraging Rehab'), 'person');
  assert.notEqual(I._test.classifyName('Return Timetable'), 'person');
  assert.equal(I._test.classifyName('Sterling Shepard'), 'person');
  const photo = { source: 'es-article', title: CURRY_ARTICLES[0].title, caption: '', sourceUrl: CURRY_ARTICLES[0].image };
  const ev = V.evidence(photo, { name: 'Stephen Curry', kind: 'person' });
  assert.equal(ev.lead, 'subject', `lead ${ev.lead} ${ev.leadName}`);
  assert.deepEqual(ev.others, [], `others: ${JSON.stringify(ev.others)}`);
  const d = V.decide(photo, { name: 'Stephen Curry', kind: 'person' }, ev, null, {});
  assert.equal(d.drop, '');
  assert.equal(d.verified, true);
  // A real second person is still caught.
  const two = V.evidence({ source: 'es-article', title: 'Stephen Curry Sends Message to Draymond Green After Ejection', caption: '', sourceUrl: `${BASE}/x.jpg` }, { name: 'Stephen Curry', kind: 'person' });
  assert.deepEqual(two.others, ['Draymond Green']);
});

await check('divisions are not people; nicknames and pro teams are read right', () => {
  const chiefs = C.readCreative('The Chiefs clinch the AFC West for the ninth straight year', {}, { nameCandidates: G.nameCandidates });
  assert.deepEqual(chiefs.people, [], `people: ${JSON.stringify(chiefs.people)}`);
  assert.ok(chiefs.teams.some(t => t.full === 'Kansas City Chiefs'));
  for (const div of ['AFC West', 'NFC North', 'AL East', 'West']) assert.notEqual(I._test.classifyName(div), 'person', div);
  const bron = C.readCreative('Bron drops 40 as the Lakers beat the Suns', {}, { nameCandidates: G.nameCandidates });
  assert.deepEqual(bron.people, ['Bron']);
  assert.equal(bron.fullNames.Bron, 'LeBron James');
  assert.ok(bron.teams.some(t => t.full === 'Los Angeles Lakers'), 'Lakers is a team, not a person');
  assert.ok(!bron.teams.some(t => /Broncs/.test(t.full)), 'Bron is not the Rider Broncs');
  const sga = C.readCreative('SGA scores 38 as the Thunder beat the Nuggets', {}, { nameCandidates: G.nameCandidates });
  assert.deepEqual(sga.people, ['SGA']);
  assert.equal(sga.fullNames.SGA, 'Shai Gilgeous-Alexander');
});

// ─── 4. Wrong-person safety stays ───────────────────────────────────────
await check('a real other-person caption, and a vision "no", still drop', async () => {
  fresh();
  const log = {};
  const deps = makeDeps({ pools: { 'Stephen Curry': CURRY_POOL }, articles: { 'Stephen Curry': CURRY_ARTICLES }, log, verdict: p => (/0000003/.test(p.sourceUrl) ? no : yes) });
  const res = await I.findSubjectPhotos({ person: 'Steph Curry', count: 6 }, { gated: true }, deps);
  const ids = res.photos.map(p => p.sourceUrl);
  assert.ok(ids.some(u => /0000001/.test(u)) && ids.some(u => /0000002/.test(u)), `Stephen Curry captions kept: ${ids.join(', ')}`);
  assert.ok(!ids.some(u => /0000004/.test(u)), 'the Draymond Green caption is dropped');
  assert.ok(!ids.some(u => /0000003/.test(u)), 'a vision "no" is dropped');
  assert.ok(ids.some(u => /rehab/.test(u)), 'the ES article lead image is kept');
  assert.ok(log.vision.length >= 1, "the vision check ran");
});

// ─── 5. The ladder in resolvePhotos ─────────────────────────────────────
function wrapService(deps, log) {
  log.ctx = [];
  log.args = [];
  log.cutout = [];
  return {
    ...A,
    findPhotos: (args, ctx) => { log.ctx.push(ctx); log.args.push(args); return A.findPhotos(args, { ...ctx, deps }); },
    cutout: async (args, ctx) => { log.cutout.push({ args, ctx }); return A.cutout(args, ctx); },
  };
}
const TRACK = { email: 'editor@example.com', token: 'tok-123', runId: 'run-9' };
const pathFor = async (brief, { pools = {}, articles = {}, verdict, localFind = null, pickPhoto = null } = {}) => {
  fresh();
  const log = {};
  C.setAssetService(wrapService(makeDeps({ pools, articles, verdict, log }), log));
  const read = C.readCreative(brief, {}, { nameCandidates: G.nameCandidates });
  const extras = { cutouts: {}, headshots: [], logos: [], cutoutPlan: [], photoPath: {}, cost: 0 };
  const photos = await C.resolvePhotos(read, { track: TRACK, extras, localFind, pickPhoto });
  return { read, extras, photos, log };
};

await check('rung 1 (caption): the Curry brief gets Curry photos', async () => {
  const { photos, extras, log } = await pathFor("Warriors' Steph Curry provides rehab update, return timetable for oblique injury", { pools: { 'Stephen Curry': CURRY_POOL }, articles: { 'Stephen Curry': CURRY_ARTICLES } });
  assert.ok(photos['Steph Curry'].length >= 2, `photos: ${photos['Steph Curry'].length}`);
  assert.equal(extras.photoPath['Steph Curry'], 'caption');
  assert.equal(log.args[0].person, 'Stephen Curry', 'searched by the full name');
  assert.equal(log.args[0].track, undefined, 'track is not smuggled in args');
});

await check('ctx is passed to findPhotos (and on to the gate and the vision track)', async () => {
  const { log } = await pathFor("Warriors' Steph Curry provides rehab update, return timetable for oblique injury", { pools: { 'Stephen Curry': CURRY_POOL } });
  assert.deepEqual(log.ctx[0], { token: 'tok-123', email: 'editor@example.com', runId: 'run-9' });
});

await check('rung 2 (vision): no caption names them, the top pool candidates go to the vision check', async () => {
  const { photos, extras } = await pathFor('Wemby drops 40 in the Spurs win', { pools: { 'Victor Wembanyama': ANON_POOL } });
  assert.ok(photos.Wemby.length >= 1, 'vision-confirmed photos kept');
  assert.equal(extras.photoPath.Wemby, 'vision');
  assert.ok(photos.Wemby.every(p => p.verifiedBy === 'vision'));
  // A vision "no" leaves the rung empty (never a guess).
  const none = await pathFor('Wemby drops 40 in the Spurs win', { pools: { 'Victor Wembanyama': ANON_POOL }, verdict: () => no });
  assert.equal(none.photos.Wemby.length, 0);
});

await check('rung 3 (pick): the templates path candidates and its vision pick', async () => {
  const cands = [{ url: `/api/es-image-search?image=${encodeURIComponent(`${BASE}/a.jpg`)}`, title: 'Bulls vs Knicks' }, { url: `/api/es-image-search?image=${encodeURIComponent(`${BASE}/b.jpg`)}`, title: 'Game night' }];
  let asked = null;
  const { photos, extras } = await pathFor('Wemby drops 40 in the Spurs win', {
    localFind: async who => { asked = who; return cands; },
    pickPhoto: async (who, list) => ({ index: 1, picked: true, rejected: false, cost: 0.004 }),
  });
  assert.equal(asked, 'Victor Wembanyama');
  assert.equal(extras.photoPath.Wemby, 'pick');
  assert.equal(photos.Wemby[0].sourceUrl, `${BASE}/b.jpg`);
  assert.ok(extras.cost >= 0.004);
  // The pick said none shows them: nothing (wrong-person safety).
  const rejected = await pathFor('Wemby drops 40 in the Spurs win', { localFind: async () => cands, pickPhoto: async () => ({ index: 0, picked: false, rejected: true, cost: 0 }) });
  assert.equal(rejected.photos.Wemby.length, 0);
});

await check('rung 4 (team): nothing of the person, the team photos', async () => {
  const { photos, extras } = await pathFor("Warriors' Steph Curry provides rehab update, return timetable for oblique injury", { pools: { 'Golden State Warriors': WARRIORS_POOL } });
  assert.equal(photos['Steph Curry'].length, 0, 'never a teammate labelled as Curry');
  assert.equal(extras.photoPath['Steph Curry'], 'team');
  assert.ok(photos.Warriors.length >= 1, `team photos: ${JSON.stringify(Object.keys(photos))}`);
  assert.ok(photos.Warriors.every(p => p.team === true));
});

await check('a team-only story gets team photos (Chiefs, AFC West)', async () => {
  const { photos, extras } = await pathFor('The Chiefs clinch the AFC West for the ninth straight year', { pools: { 'Kansas City Chiefs': CHIEFS_POOL } });
  assert.ok(photos.Chiefs.length >= 1, `chiefs photos: ${photos.Chiefs?.length}`);
  assert.equal(extras.photoPath.Chiefs, 'team');
  assert.ok(!('West' in photos));
});

await check('Bron -> LeBron James and SGA -> Shai Gilgeous-Alexander get their photos', async () => {
  const bron = await pathFor('Bron drops 40 as the Lakers beat the Suns', { pools: { 'LeBron James': LEBRON_POOL } });
  assert.equal(bron.log.args.find(a => a.person)?.person, 'LeBron James');
  assert.ok(bron.photos.Bron.length >= 1);
  const sga = await pathFor('SGA scores 38 as the Thunder beat the Nuggets', { pools: { 'Shai Gilgeous-Alexander': SGA_POOL } });
  assert.equal(sga.log.args.find(a => a.person)?.person, 'Shai Gilgeous-Alexander');
  assert.ok(sga.photos.SGA.length >= 1);
  assert.equal(sga.extras.photoPath.SGA, 'caption');
});

// ─── 6. Cost and cut-outs in the plan ───────────────────────────────────
await check('the photo cost is counted and the cut-out plan is kept', async () => {
  fresh();
  const log = {};
  C.setAssetService(wrapService(makeDeps({ pools: { 'Stephen Curry': CURRY_POOL }, articles: { 'Stephen Curry': CURRY_ARTICLES }, log }), log));
  const plan = await C.plan({ brief: "Warriors' Steph Curry provides rehab update, return timetable for oblique injury", want: 2, track: TRACK, director: false, nameCandidates: G.nameCandidates, fresh: true });
  assert.ok(plan.cost.photos >= 0.02, `photo cost ${plan.cost.photos}`);
  assert.ok(plan.cost.total >= plan.cost.photos);
  assert.equal(plan.assets.photoPath['Steph Curry'], 'caption');
  assert.ok(plan.assets.photos >= 2);
  // Server cut-outs: the real ES source URL (never the proxy link), and the
  // browser's plan when the server cannot make it (no decoder: reason 'client').
  assert.ok(log.cutout.length >= 1, 'resolveCutouts asked the service');
  log.cutout.forEach(c => assert.match(c.args.imageUrl, /^https:\/\/image-cdn\.essentiallysports\.com\//));
  assert.ok(plan.imagery.cutoutPlan.length >= 1, 'cutoutPlan kept for the browser');
  plan.imagery.cutoutPlan.forEach(c => { assert.match(c.sourceUrl, /^https:\/\//); assert.ok(c.fromPhoto); });
  C.setAssetService(A);
});

console.log(process.exitCode ? `test-gen-photo-names: failures (${passed} passed)` : `test-gen-photo-names: ${passed} checks passed`);
