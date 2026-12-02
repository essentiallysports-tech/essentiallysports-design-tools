// gen-final (2026-12-02): built from the live run (production, Creative look,
// Hype, Die-hard, 4 designs). Brief: "Serena Williams' infamous NSFW outburst
// at US Open umpire is 'nothing' compared to what Aryna Sabalenka said after
// her semifinal loss". Live result: 2 of 4 passed the bar (cover-boxes
// "SABALENKA'S RANT MAKES SERENA'S LOOK TAME" on Sabalenka 4.0; duotone-hero
// "SERENA'S OUTBURST PALES NEXT TO THIS" on Serena 4.0); tucked away:
// pill-stack "SABALENKA SAID WHAT?" on a SERENA photo (3.2) and a second
// cover-boxes "SABALENKA'S SEMIFINAL RANT SHOCKS TENNIS" on a SERENA photo (3.5).
//   1. photoMatchesHeadline: the headline's lead person / possessive owner is
//      the photo's verified person (versus looks with both pictured pass).
//   2. matchPhotos: swap to the headline person's photo, else the photo
//      person's angle (director spare), else drop; locked copy never rewritten.
//   3. No repeated look in a set (topUp's repeat pass only when the catalogue
//      that fits is smaller than the count).
//   4. plan() with the live director mocked: every design matches, no look
//      twice, a reserve of new looks for the refill round.
//   5. The judge: the subject-match rule in the prompt, and in code (a
//      mismatch is held below the bar whatever the model scored).
//   6. The gate with the refill round (generate-gate.js withRefill).
//   7. The page (headless Chrome, skipped without it): 2 of 4 pass -> ONE
//      refill judge call on new looks -> 4 designs, nothing tucked; a refill
//      that also fails -> the passing ones plus an honest note.
//   8. Wiring, time budget and cost bound.
// No network, no AI key (the Gateway is mocked).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fnDir = path.join(ROOT, 'netlify/functions');
const C = require(path.join(fnDir, '_composer.js'));
const COMPOSE = require(path.join(ROOT, 'frameup-compose.js'));
const GATE = require(path.join(ROOT, 'generate-gate.js'));

const BRIEF = "Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared to what Aryna Sabalenka said after her semifinal loss\nSport: Tennis";
const SERENA = 'Serena Williams';
const SABALENKA = 'Aryna Sabalenka';
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Photos as the vision check returns them (framed, face box), served by the QA figure route.
const FR = { focus: { x: 0.2111, y: 0.0817, w: 0.5778, h: 0.9183 }, focal: { x: 0.5, y: 0.1583 }, faceBox: { x: 0.43, y: 0.1, w: 0.14, h: 0.12 } };
let withoutSabalenka = false;
const service = {
  async findPhotos({ person = '', team = '' } = {}) {
    if (team || !person || (withoutSabalenka && person === SABALENKA)) return { photos: [], cutouts: [], headshots: [], logos: [] };
    const who = slug(person);
    const photos = [1, 2, 3].map(n => ({ url: `/__qa/photo/${who}-${n}.svg`, person, kind: n === 2 ? 'portrait' : 'action', score: 0.9 - n * 0.1, width: 900, height: 1200, source: 'es', rights: 'es-licensed', verified: true, ...FR }));
    const cutouts = [1, 2].map(n => ({ url: `/__qa/cutout/${who}-${n}.svg`, fromPhoto: photos[n - 1].url, person, width: 900, height: 1200 }));
    return { photos, cutouts, headshots: [], logos: [] };
  },
};
C.setAssetService(service);
const REAL_FETCH = globalThis.fetch;
const noNet = () => { globalThis.fetch = async () => { throw new Error('no network in this test'); }; };
noNet();

async function assetsFor(read) {
  const photos = {};
  const cutouts = {};
  for (const person of read.people) {
    const res = await service.findPhotos({ person });
    photos[person] = res.photos.map((p, i) => ({ src: p.url, ...p, team: false, id: `p${read.people.indexOf(person) + 1}${String.fromCharCode(97 + i)}` }));
    res.cutouts.forEach(c => { cutouts[c.fromPhoto] = c.url; });
  }
  return { photos, cutouts, art: {}, headshots: [], logos: [] };
}
const read = C.readCreative(BRIEF, {});
const assets = await assetsFor(read);
const photoOf = (person, i = 0) => ({ ...assets.photos[person][i] });
const design = (archetype, headline, person, i = 0, extra = {}) => ({ id: 'd1', story: 's1', archetype, headline, person, photo: photoOf(person, i), photos: [], cutout: null, tone: C.tonesOf(archetype)[0], factIds: [], kicker: '', highlight: [], ...extra });

// ── 1. photoMatchesHeadline on the live headlines and photos ──
{
  assert.deepEqual(read.people, [SERENA, SABALENKA], 'the brief names both players');
  const lead = h => C.headlineLead(h, read.people);
  assert.deepEqual(lead("SABALENKA'S RANT MAKES SERENA'S LOOK TAME"), { lead: SABALENKA, owner: SABALENKA, named: [SABALENKA, SERENA] });
  assert.deepEqual(lead("SERENA'S OUTBURST PALES NEXT TO THIS"), { lead: SERENA, owner: SERENA, named: [SERENA] });
  assert.deepEqual(lead('SABALENKA SAID WHAT?'), { lead: SABALENKA, owner: '', named: [SABALENKA] });
  assert.deepEqual(lead("WILLIAMS' OUTBURST"), { lead: SERENA, owner: SERENA, named: [SERENA] }, 'surname possessive with a bare apostrophe');
  assert.equal(lead('THE RANT THAT SHOCKED TENNIS').lead, '', 'no person named: nothing to match');
  assert.equal(lead('SERENADE THE CROWD').lead, '', 'a name inside another word is not a match');
  const ok = d => C.photoMatchesHeadline(d, read, assets);
  // Passed live, and still pass.
  assert.equal(ok(design('cover-boxes', "SABALENKA'S RANT MAKES SERENA'S LOOK TAME", SABALENKA)).ok, true);
  assert.equal(ok(design('duotone-hero', "SERENA'S OUTBURST PALES NEXT TO THIS", SERENA)).ok, true);
  // The two live mismatches.
  const pill = ok(design('pill-stack', 'SABALENKA SAID WHAT?', SERENA, 1));
  assert.equal(pill.ok, false, 'SABALENKA SAID WHAT? on a Serena photo is a mismatch');
  assert.match(pill.why, /about Aryna Sabalenka but the photo shows Serena Williams/);
  assert.equal(ok(design('cover-boxes', "SABALENKA'S SEMIFINAL RANT SHOCKS TENNIS", SERENA, 2)).ok, false, 'the second live cover was a mismatch too');
  // gen-angles (owner, 2026-12-02): strict: the FIRST-named person is the photo.
  // "WHAT SABALENKA SAID MAKES SERENA'S ..." is Sabalenka's (a later possessive does not count).
  assert.equal(ok(design('cover-boxes', "WHAT SABALENKA SAID MAKES SERENA'S RANT TAME", SERENA)).ok, false, 'a later possessive owner is not the lead');
  assert.equal(ok(design('cover-boxes', "WHAT SABALENKA SAID MAKES SERENA'S RANT TAME", SABALENKA)).ok, true);
  // Two-person versus looks are exempt when both people are pictured.
  const duo = design('versus-duo', 'SABALENKA VS SERENA: WHO SAID WORSE', SERENA, 0, { photos: [{ ...photoOf(SABALENKA), label: SABALENKA }] });
  assert.equal(ok(duo).ok, true, 'versus-duo pictures both');
  assert.equal(ok({ ...duo, photos: [] }).ok, false, 'a versus look showing only the other person does not');
  // An unverified photo never counts as the person; a type-only design has nothing to match.
  assert.equal(ok(design('pill-stack', 'SABALENKA SAID WHAT?', SABALENKA, 0, { photo: { ...photoOf(SABALENKA), verified: false } })).ok, true, 'unverified photo: no person to contradict (no person pictured)');
  assert.equal(ok({ ...design('typographic', 'SABALENKA SAID WHAT?', SABALENKA), photo: null }).ok, true);
  // A team photo stands in only when the person has no photo of their own.
  const teamPhoto = { src: '/__qa/photo/usta-1.svg', person: 'USTA', team: true };
  assert.equal(ok(design('cover-boxes', 'SABALENKA SAID WHAT?', SABALENKA, 0, { photo: teamPhoto })).ok, false, 'team photo while Sabalenka has her own photos');
  assert.equal(C.photoMatchesHeadline(design('cover-boxes', 'SABALENKA SAID WHAT?', SABALENKA, 0, { photo: teamPhoto }), read, { photos: {} }).ok, true, 'team photo for a person with none (the ladder\'s team rung)');
  // Shared first names are ambiguous: only the surname matches.
  assert.equal(C.headlineLead('SERENA SAID IT', ['Serena Williams', 'Serena Jones']).lead, '', 'a shared first name names nobody');
}

// ── 2. matchPhotos: swap, else the photo person's angle, else drop ──
{
  // Swap: the pill gets a Sabalenka photo no other design uses.
  const set = [design('cover-boxes', "SABALENKA'S RANT MAKES SERENA'S LOOK TAME", SABALENKA, 0), design('duotone-hero', "SERENA'S OUTBURST PALES NEXT TO THIS", SERENA, 0), design('pill-stack', 'SABALENKA SAID WHAT?', SERENA, 1)];
  set.forEach((d, i) => { d.id = `d${i + 1}`; });
  const review = { fixed: [], dropped: [] };
  C.matchPhotos(set, { read, assets, review });
  assert.equal(set.length, 3);
  assert.equal(set[2].photo.person, SABALENKA, 'the pill now shows Sabalenka');
  assert.notEqual(set[2].photo.src, set[0].photo.src, 'with a photo no other design uses');
  assert.equal(set[2].headline, 'SABALENKA SAID WHAT?', 'the headline is untouched when a photo fixes it');
  assert.ok(set.every(d => C.photoMatchesHeadline(d, read, assets).ok));
  assert.match(review.fixed[0].what, /now a photo of Aryna Sabalenka/);

  // No Sabalenka photo: the Serena photo keeps its place and the headline
  // takes Serena's angle from the director's spare lines.
  const bare = { ...assets, photos: { [SERENA]: assets.photos[SERENA], [SABALENKA]: [] } };
  const one = [design('pill-stack', 'SABALENKA SAID WHAT?', SERENA, 1)];
  const spares = [{ story: 's1', text: "Sabalenka's semifinal rant shocks tennis" }, { story: 's1', text: 'Serena was tame by comparison' }];
  const r2 = { fixed: [], dropped: [] };
  const left = C.matchPhotos(one, { read, assets: bare, review: r2, spares });
  assert.equal(one[0].headline, 'Serena was tame by comparison', 'the photo person\'s angle (a director spare led by Serena)');
  assert.equal(one[0].photo.person, SERENA);
  assert.deepEqual(left.spares.map(s => s.text), ["Sabalenka's semifinal rant shocks tennis"], 'the used spare is spent');

  // Locked copy (the person's own words): never rewritten; no photo of the person -> the design goes.
  const locked = { ...read, locked: { headline: 'SABALENKA SAID WHAT?' } };
  const three = [design('pill-stack', 'SABALENKA SAID WHAT?', SERENA, 1)];
  const r3 = { fixed: [], dropped: [] };
  C.matchPhotos(three, { read: locked, assets: bare, review: r3, spares });
  assert.equal(three.length, 0, 'never a mismatch: dropped rather than rewritten');
  assert.match(r3.dropped[0].what, /no photo or headline fixes it/);

  // A photo another design uses beats a mismatch (when no fresh one exists).
  const only = { ...assets, photos: { [SERENA]: assets.photos[SERENA], [SABALENKA]: assets.photos[SABALENKA].slice(0, 1) } };
  const four = [design('cover-boxes', "SABALENKA'S RANT MAKES SERENA'S LOOK TAME", SABALENKA, 0), design('pill-stack', 'SABALENKA SAID WHAT?', SERENA, 1)];
  C.matchPhotos(four, { read: locked, assets: only, review: { fixed: [], dropped: [] } });
  assert.equal(four[1].photo.person, SABALENKA, 'reuses the one Sabalenka photo rather than mismatch');
}

// ── 3. No repeated look in one set ──
{
  const fit = C.distinctFitCount(read, assets);
  assert.ok(fit >= 8, `the live brief fits many looks (${fit}), so a set of 4 never needs a repeat`);
  const set = [design('cover-boxes', "SABALENKA'S RANT MAKES SERENA'S LOOK TAME", SABALENKA, 0), design('duotone-hero', "SERENA'S OUTBURST PALES NEXT TO THIS", SERENA, 0), design('pill-stack', 'SABALENKA SAID WHAT?', SABALENKA, 1), design('cover-boxes', "SABALENKA'S SEMIFINAL RANT SHOCKS TENNIS", SABALENKA, 2)];
  set.forEach((d, i) => { d.id = `d${i + 1}`; });
  assert.deepEqual(C.repeatedLooks(set), ['cover-boxes']);
  const review = { dropped: [] };
  C.dropRepeatedLooks(set, read, assets, review);
  assert.deepEqual(set.map(d => d.archetype), ['cover-boxes', 'duotone-hero', 'pill-stack'], 'the second cover-boxes leaves');
  assert.match(review.dropped[0].what, /same look as another design/);
  // The catalogue really is smaller than the set: the repeat may stay.
  const tiny = { ...read, people: [], stories: [{ ...read.stories[0], people: [] }] };
  const small = [design('typographic', 'A', SERENA), design('typographic', 'B', SERENA)].map(d => ({ ...d, photo: null }));
  const before = C.distinctFitCount(tiny, { photos: {} });
  if (before < 2) { C.dropRepeatedLooks(small, tiny, { photos: {} }); assert.equal(small.length, 2, 'a catalogue of one look keeps its repeat'); }
  // topUp: the "same look again" pass is off when enough looks fit.
  const src = fs.readFileSync(path.join(fnDir, '_composer.js'), 'utf8');
  assert.match(src, /const mayRepeat = repeat && directions\.length < want && distinctFitCount\(read, assets\) < want;/);
  // The page's repairs never rebuild into a look the set already uses.
  assert.match(fs.readFileSync(path.join(ROOT, 'frameup-compose.js'), 'utf8'), /PERSON_LOOKS\.filter\(id => id !== current\.archetype && !avoid\.has\(id\)\)/);
}

// ── 4. plan() with the live director mocked ──
const LIVE_DIRECTOR = {
  directions: [
    { story: 's1', archetype: 'cover-boxes', name: 'Rant cover', headline: "Sabalenka's words make Serena's outburst look tame", tone: 'dark', photo: 'p2a' },
    { story: 's1', archetype: 'duotone-hero', name: 'Duotone', headline: "Serena's outburst pales next to this", tone: 'dark', photo: 'p1a' },
    // Live: the pill sat on a Serena photo.
    { story: 's1', archetype: 'pill-stack', name: 'Pill', headline: 'Sabalenka said what?', tone: 'light', photo: 'p1b' },
  ],
  headlines: [{ story: 's1', text: "Sabalenka's semifinal rant shocks tennis" }, { story: 's1', text: 'Serena was tame by comparison' }, { story: 's1', text: 'The outburst that topped Serena' }],
};
const gatewayReply = body => {
  const payload = { content: [{ type: 'text', text: JSON.stringify(body) }], usage: { input_tokens: 6000, output_tokens: 900 } };
  return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
};
async function livePlan(seed = 'live-1', extra = {}) {
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  process.env.GENERATE_ART_DIRECTOR_MODEL = 'sonnet';
  process.env.GENERATE_DIRECTOR_REFS = '0';
  process.env.GENERATE_DIRECTOR_REPAIR = '0';
  globalThis.fetch = async url => {
    if (!String(url).startsWith('https://ai-gateway.vercel.sh/v1/messages')) throw new Error(`unexpected fetch ${url}`);
    return gatewayReply(LIVE_DIRECTOR);
  };
  try {
    C.PLAN_CACHE.clear();
    return await C.plan({ brief: BRIEF, found: {}, want: 4, fresh: true, seed, lessons: [], ...extra });
  } finally {
    noNet();
    ['AI_GATEWAY_API_KEY', 'GENERATE_ART_DIRECTOR_MODEL', 'GENERATE_DIRECTOR_REFS', 'GENERATE_DIRECTOR_REPAIR'].forEach(k => delete process.env[k]);
  }
}
const PLAN = await livePlan();
{
  const looks = PLAN.directions.map(d => d.archetype);
  assert.equal(PLAN.directions.length, 4, `4 designs (${looks})`);
  assert.equal(new Set(looks).size, looks.length, `no look twice (${looks})`);
  assert.ok(PLAN.review.checks.distinctLooks.ok && PLAN.review.checks.photoMatch.ok, JSON.stringify([PLAN.review.checks.distinctLooks, PLAN.review.checks.photoMatch]));
  const pc = C.readCreative(BRIEF, {});
  PLAN.directions.forEach(d => {
    const m = C.photoMatchesHeadline({ ...d, photo: d.photo }, pc, { photos: {} });
    assert.ok(m.ok, `${d.id} ${d.archetype} "${d.headline}" on ${d.photo?.person}: ${m.why}`);
  });
  // Live design 4: the director's spare "SABALENKA'S SEMIFINAL RANT SHOCKS TENNIS"
  // landed on a code look built on Serena's photo. Now it shows Sabalenka.
  // (The pill's own swap is section 2; in this mock it is a 3rd cover-family
  // pick the family cap leaves out.)
  const rant = PLAN.directions.find(d => /semifinal rant/i.test(d.headline));
  assert.ok(rant, `the spare line is used (${PLAN.directions.map(d => `${d.archetype}: ${d.headline}`)})`);
  assert.equal(rant.photo.person, SABALENKA, `"${rant.headline}" now on a Sabalenka photo`);
  assert.ok(PLAN.review.fixed.some(f => f.check === 'photo-match'), 'the swap is logged');
  // The reserve: new looks only, photo matching headline, candidates ready.
  assert.ok(PLAN.reserve.length >= 2, `a reserve for the refill round (${PLAN.reserve.length})`);
  PLAN.reserve.forEach(r => {
    assert.ok(!looks.includes(r.archetype), `reserve ${r.archetype} is a new look`);
    assert.match(r.id, /^r\d$/);
    assert.ok(r.candidates.length && r.candidates.every(sc => sc.id.startsWith(`${r.id}c`)), 'candidates ready, ids r1c1..');
    assert.ok(C.photoMatchesHeadline(r, pc, { photos: {} }).ok, `reserve ${r.archetype} "${r.headline}" on ${r.photo?.person}`);
    assert.ok(r.input, 'the composer input travels too (resizes, Edit)');
  });
  assert.equal(new Set(PLAN.reserve.map(r => r.archetype)).size, PLAN.reserve.length, 'no look twice in the reserve');
  assert.ok(!PLAN.review.fixed.some(f => /^r\d|: r\d/.test(f.what)), 'the reserve\'s own notes stay out of the set review');
  // Sabalenka with no ES photo: the set still never mismatches.
  withoutSabalenka = true;
  const noPhoto = await livePlan('live-2');
  withoutSabalenka = false;
  const pc2 = C.readCreative(BRIEF, {});
  [...noPhoto.directions, ...noPhoto.reserve].forEach(d => assert.ok(C.photoMatchesHeadline(d, pc2, { photos: {} }).ok, `no Sabalenka photo: ${d.archetype} "${d.headline}" on ${d.photo?.person}`));
  assert.ok(noPhoto.directions.length >= 3, `still a full-ish set (${noPhoto.directions.length})`);
  // Locked copy led by Sabalenka: every design shows Sabalenka (the words are never changed).
  const lockedPlan = await livePlan('live-3', { copy: { headline: 'SABALENKA SAID WHAT?' } });
  assert.ok(lockedPlan.directions.length >= 1);
  [...lockedPlan.directions, ...lockedPlan.reserve].forEach(d => {
    assert.equal(d.headline, 'SABALENKA SAID WHAT?', 'locked copy word for word');
    if (d.photo && !C.VERSUS_LOOKS.has(d.archetype)) assert.equal(d.photo.person, SABALENKA, `${d.archetype} shows Sabalenka`);
  });
}

// ── 5. The judge: subject match in the prompt and in code ──
{
  const prompt = C.judgePrompt([{ direction: 'd3', archetype: 'pill-stack', tone: 'light', headline: 'SABALENKA SAID WHAT?', pictured: [SERENA], items: [{ id: 'd3c1' }] }], BRIEF);
  assert.match(prompt, /SUBJECT MATCH: when a headline is led by a person/);
  assert.match(prompt, /d3 \(pill-stack, light tone, headline "SABALENKA SAID WHAT\?", photo shows Serena Williams\)/);
  const img = 'data:image/jpeg;base64,' + Buffer.from('x'.repeat(64)).toString('base64');
  const sets = [
    { direction: 'd1', archetype: 'cover-boxes', headline: "SABALENKA'S RANT MAKES SERENA'S LOOK TAME", pictured: [SABALENKA], items: [{ id: 'd1c1', image: img }] },
    { direction: 'd2', archetype: 'duotone-hero', headline: "SERENA'S OUTBURST PALES NEXT TO THIS", pictured: [SERENA], items: [{ id: 'd2c1', image: img + 'A' }] },
    { direction: 'd3', archetype: 'pill-stack', headline: 'SABALENKA SAID WHAT?', pictured: [SERENA], items: [{ id: 'd3c1', image: img + 'B' }] },
    { direction: 'd4', archetype: 'versus-duo', headline: 'SABALENKA VS SERENA', pictured: [SERENA, SABALENKA], items: [{ id: 'd4c1', image: img + 'C' }] },
  ];
  const all4 = { hierarchy: 4, focal: 4, readability: 4, brand: 4, originality: 4, image: 4, labels: 4, stats: 4, board: 4 };
  const features = [];
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  globalThis.fetch = async (url, options = {}) => {
    const body = JSON.parse(options.body);
    features.push(String(options.headers?.['x-feature'] || body.metadata?.feature || ''));
    // The model misses the mismatch and scores every design 4.
    return gatewayReply({ set: { toneVariety: 4 }, directions: sets.map(s => ({ id: s.direction, best: s.items[0].id, scores: { [s.items[0].id]: all4 }, repairs: [] })) });
  };
  C.JUDGE_CACHE.clear();
  const out = await C.judge({ brief: BRIEF, sets, people: [SERENA, SABALENKA] });
  noNet();
  delete process.env.AI_GATEWAY_API_KEY;
  assert.equal(out.source, 'vision');
  const by = id => out.directions.find(d => d.id === id);
  assert.equal(by('d1').quality.weak, false, 'the Sabalenka cover on a Sabalenka photo passes');
  assert.equal(by('d2').quality.weak, false, 'the Serena duotone on a Serena photo passes');
  assert.equal(by('d3').quality.weak, true, 'SABALENKA SAID WHAT? on Serena is held below the bar in code');
  assert.ok(by('d3').scores.d3c1.total <= 2.5 && by('d3').scores.d3c1.image === 1);
  assert.match(by('d3').issues[0], /Headline is about Aryna Sabalenka, photo shows Serena Williams/);
  assert.equal(by('d4').quality.weak, false, 'a versus design picturing both passes');
  // The refill round is its own Gateway feature with a route.
  const gw = require(path.join(fnDir, '_ai-gateway.js'));
  assert.ok(gw.FEATURE_ROUTES.some(r => r.feature === 'generate-creative-refill'), 'refill judge has a route');
  assert.match(fs.readFileSync(path.join(fnDir, '_composer.js'), 'utf8'), /refill \? 'generate-creative-refill'/);
}

// ── 6. The gate with the refill round ──
const Q = total => ({ quality: GATE.qualityOf({ total, board: 4 }, 'vision') });
{
  // Live scores: 4.0, 4.0 pass; 3.2 and 3.45 (shown as 3.5) are below.
  const live = [Q(4.0), Q(4.0), Q(3.2), Q(3.45)];
  assert.equal(GATE.refillNeed(live, 4), 2, 'two more passing designs needed');
  assert.equal(GATE.refillNeed([Q(4), Q(4), Q(4), Q(4)], 4), 0, 'no refill when 4 pass');
  assert.equal(GATE.refillNeed([Q(4), Q(4), Q(4)], 4), 1, 'a short plan refills too');
  // Refill reaches the count: 4 shown, nothing below the bar shown at all.
  const extra = [Q(3.9), Q(4.2), Q(3.6)];
  let g = GATE.withRefill(live, extra, { want: 4, ran: true });
  assert.equal(g.shown.length, 4);
  assert.equal(g.below.length, 0, 'below-the-bar designs are not shown when the refill reaches the count');
  assert.ok(g.shown.every(p => !p.quality.weak));
  assert.deepEqual(g.shown.slice(0, 2), live.slice(0, 2), 'first-round passes lead');
  assert.match(g.note, /2 designs below the art director's bar were replaced by new looks/);
  // Refill still short: the passing ones, the weak tucked away, an honest note.
  g = GATE.withRefill(live, [Q(3.1), Q(3.9)], { want: 4, ran: true });
  assert.equal(g.shown.length, 3);
  assert.equal(g.below.length, 3);
  assert.match(g.note, /^3 of 4 passed the art director's bar after one refill round with new looks \(1 added\); 3 below it are tucked away\.$/);
  // No refill ran (out of time / no other look): says why.
  g = GATE.withRefill(live, [], { want: 4, ran: false, reason: 'out of time' });
  assert.match(g.note, /^2 of 4 passed the art director's bar \(no refill: out of time\); 2 below it are tucked away\.$/);
  // Nothing passes even after the refill: the best few, labelled.
  g = GATE.withRefill([Q(3), Q(2)], [Q(3.1)], { want: 4, ran: true });
  assert.ok(g.allWeak && g.shown.length === 2 && /None of these reached the art director's bar \(3\.5 of 5\) after one refill round/.test(g.note));
  // Every design passes in the first round: the gate is unchanged.
  g = GATE.withRefill([Q(4), Q(4), Q(4), Q(4)], [], { want: 4 });
  assert.equal(g.shown.length, 4);
  assert.equal(g.note, '');
}

// ── 7. The page: the refill round end to end (headless Chrome) ──
const { findChrome, startServer, startChrome, sleep } = await import('./_qa-chrome.mjs');
const { qaFile } = await import('./_qa-generate-fixtures.mjs');
const CHROME = findChrome();
if (!CHROME || typeof WebSocket !== 'function') {
  console.log('generate final: page refill round skipped (no Chrome / WebSocket)');
} else {
  globalThis.fetch = REAL_FETCH; // Chrome's DevTools endpoint
  const PLAN_JSON = { ...PLAN, runId: 'qa-final', research: { articles: [] }, notes: [] };
  const PAGE = `<!doctype html><meta charset="utf-8"><title>final</title>
<form id="gen-form"><div id="gen-steer"></div><span id="gen-expect"></span><button id="gen-submit" type="submit">Generate</button></form>
<section id="gen-empty"></section><div id="gen-setbar" hidden></div><div id="gen-grid"></div><details id="gen-research" hidden></details>
<script>
  window.__log = { notices: [], reports: [], summary: '' };
  window.FrameUpErrors = { report: (error, ctx) => window.__log.reports.push((ctx && ctx.where) + ': ' + (error && error.message)) };
  window.FrameUpAssets = { prepareCutouts: async () => ({ cutouts: [], cost: 0, made: 0, failed: 0 }) };
  window.FrameUpGenerate = {
    els: { empty: document.getElementById('gen-empty'), research: document.getElementById('gen-research'), grid: document.getElementById('gen-grid'), submit: document.getElementById('gen-submit') },
    ICON: {}, esc: s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    callApi: async (path, body) => {
      if (body.mode === 'creative') return JSON.parse(JSON.stringify(window.__plan));
      if (body.mode === 'creative-judge') { window.__judgeBodies.push(JSON.parse(JSON.stringify({ ...body, sets: body.sets.map(s => ({ ...s, items: s.items.map(i => ({ id: i.id })) })) }))); return window.__judge(body); }
      return {};
    },
    setBusy: v => { window.__busy = v; }, isBusy: () => Boolean(window.__busy),
    setNotice: (title, body) => { if (title) window.__log.notices.push(title + (body || '')); },
    setSummary: html => { window.__log.summary = html; },
    startProgress: () => ({ stop: () => 1, designing: () => {} }),
    restoreFocus: () => {}, showResearch: () => {}, rememberBrief: () => {},
    track: () => {}, steer: () => ({}), renderer: () => Promise.resolve(), rendererFrame: () => null,
  };
</script>
<script src="/frameup-compose.js"></script>
<script src="/generate-gate.js"></script>
<script src="/generate-focus.js"></script>
<script src="/generate-creative.js"></script>
<script>window.__ready = true;</script>`;
  const { server, base: origin } = await startServer({ extra: url => (url.pathname === '/__qa-final.html' ? { type: 'text/html', body: PAGE } : qaFile(url)) });
  const chrome = await startChrome(CHROME);
  const { send, evaluate } = chrome;
  try {
    await send('Page.enable');
    const runCase = async refillScore => {
      await send('Page.navigate', { url: `${origin}/__qa-final.html` });
      for (let i = 0; i < 100 && !(await evaluate('window.__ready === true && Boolean(window.FrameUpCreative)').catch(() => false)); i++) await sleep(100);
      return evaluate(`(async () => {
        window.__plan = ${JSON.stringify(PLAN_JSON)};
        window.__judgeBodies = [];
        const Q = (total) => window.FrameUpGenerateGate.qualityOf({ total, board: total >= 3.5 ? 4 : 3 }, 'vision');
        // Live: designs 3 and 4 of the first round score 3.2 and 3.45.
        const first = { d1: 4.0, d2: 4.0, d3: 3.2, d4: 3.45 };
        const verdict = (s, total) => ({ id: s.direction, best: s.items[0].id, scores: { [s.items[0].id]: { total } }, quality: Q(total), repairs: [], critique: { strengths: [], improvements: [], nextTime: '' }, review: { autoFixed: [], suggestions: [] } });
        window.__judge = body => ({ source: 'vision', cost: body.refill ? 0.025 : body.recheck ? 0.01 : 0.03, directions: body.sets.map(s => verdict(s, body.refill ? ${refillScore} : first[s.direction] || 4)) });
        await window.FrameUpCreative.run(${JSON.stringify(BRIEF)});
        const cards = [...document.querySelectorAll('#gen-grid > .gen-cc:not(.is-skeleton)')];
        const below = [...document.querySelectorAll('#gen-grid .gen-cc__below .gen-cc')];
        return {
          bodies: window.__judgeBodies.map(b => ({ refill: Boolean(b.refill), recheck: Boolean(b.recheck), people: b.people, sets: b.sets.map(s => ({ direction: s.direction, archetype: s.archetype, pictured: s.pictured, items: s.items.length })) })),
          shown: cards.map(c => c._scene && c._scene.archetype), below: below.map(c => c._scene && c._scene.archetype),
          summary: window.__log.summary, reports: window.__log.reports,
          planIds: window.__plan ? null : null,
        };
      })()`);
    };
    // Refill reaches the count.
    let r = await runCase(4.1);
    const firstLooks = PLAN.directions.map(d => d.archetype);
    const refills = r.bodies.filter(b => b.refill);
    assert.equal(refills.length, 1, `exactly one refill judge call (${JSON.stringify(r.bodies.map(b => [b.refill, b.recheck]))})`);
    assert.ok(refills[0].sets.length >= 2 && refills[0].sets.length <= 3, `need 2 -> up to 3 reserve designs judged (${refills[0].sets.length})`);
    assert.ok(refills[0].sets.every(s => s.items <= 2), '2 candidates a design at most');
    assert.ok(refills[0].sets.every(s => !firstLooks.includes(s.archetype)), 'the refill uses new looks only');
    assert.ok(refills[0].sets.every(s => s.pictured.length >= 1), 'each refill set says who the photo shows');
    assert.deepEqual(r.bodies[0].people, [SERENA, SABALENKA], 'the judge gets the brief\'s people');
    assert.ok(r.bodies[0].sets.every(s => Array.isArray(s.pictured)), 'first-round sets carry pictured');
    assert.equal(r.shown.length, 4, `4 designs shown (${r.shown})`);
    assert.equal(new Set(r.shown).size, 4, `4 distinct looks (${r.shown})`);
    assert.equal(r.below.length, 0, 'nothing tucked away');
    assert.match(r.summary, /<strong>4 designs<\/strong>/);
    assert.match(r.summary, /replaced by new looks/);
    assert.deepEqual(r.reports, [], `no errors: ${r.reports.join(' | ')}`);
    // Refill also below the bar: 2 shown, the rest tucked with an honest note; still no look twice.
    r = await runCase(3.0);
    assert.equal(r.bodies.filter(b => b.refill).length, 1, 'still one refill round, never two');
    assert.equal(r.shown.length, 2);
    assert.ok(r.below.length >= 3, `the below-the-bar designs are tucked (${r.below})`);
    const everyLook = [...r.shown, ...r.below];
    assert.equal(new Set(everyLook).size, everyLook.length, `no look twice across shown and tucked (${everyLook})`);
    assert.match(r.summary, /2 of 4 passed the art director(?:'|&#39;)s bar after one refill round with new looks; \d below it are tucked away\./);
    console.log('generate final: page refill round (1 judge call, new looks, 4 shown / honest short note)');
  } finally {
    chrome.close();
    server.close();
  }
}

// ── 8. Wiring, time budget, cost ──
{
  const page = fs.readFileSync(path.join(ROOT, 'generate-creative.js'), 'utf8');
  const budget = Number(page.match(/const REFILL_BY_MS = (\d+);/)?.[1]);
  assert.ok(budget > 0 && budget <= 125000, `the refill starts only while ~25 s of the ~150 s page budget are left (${budget})`);
  assert.match(page, /const REFILL_PER_DESIGN = 2;/);
  assert.match(page, /const REFILL_MAX = 4;/);
  assert.match(page, /mode: 'creative-judge', refill: true/);
  const gen = fs.readFileSync(path.join(fnDir, 'es-generate.js'), 'utf8');
  assert.match(gen, /timeoutMs: body\.recheck === true \|\| body\.refill === true \? 15000 : 20000/, 'the refill judge is capped at 15 s');
  // Cost: 3 designs x 2 candidates on the Sonnet judge, ~3 cents, and the tier steps down under the run cap.
  const est = C.judgeEstimate('best', 6, 3, 3);
  assert.ok(est > 0.01 && est < 0.035, `refill judge estimate $${est.toFixed(4)}`);
  assert.equal(C.judgeTierFor(C.RUN_CAP_USD - 0.01, 6, 3, 3), 'main', 'near the run cap the refill judge steps down to the cheap tier');
  // Cache keys moved for the changed browser files.
  const html = fs.readFileSync(path.join(ROOT, 'generate.html'), 'utf8');
  ['frameup-compose.js'].forEach(f => assert.match(html, new RegExp(`${f.replace('.', '\\.')}\\?v=20261201-genfinal1`), `${f} cache key`));
  // gen-angles: the page files changed again.
  ['generate-gate.js', 'generate-creative.js'].forEach(f => assert.match(html, new RegExp(`${f.replace('.', '\\.')}\\?v=20261202-angles1`), `${f} cache key`));
  console.log(`generate final: refill judge ~$${est.toFixed(3)} (3 designs x 2 candidates, Sonnet)`);
}

// ── 9. gen-angles (2026-12-02): the second live run on b68f84e ──
// Same brief, 4 designs, all passed the bar: (1) reaction card "NOTHING" +
// "SABALENKA'S RANT MAKES SERENA LOOK TAME" on Sabalenka 4.2; (2) cover-boxes
// "SABALENKA'S RANT MAKES SERENA'S LOOK TAME" on a SERENA photo 4.0; (3)
// magazine-split "SABALENKA'S POST-LOSS RANT GOES NUCLEAR" on Sabalenka 3.9;
// (4) magazine-cover, name label SERENA WILLIAMS, "SABALENKA'S RANT MAKES
// SERENA'S LOOK MILD" on a SERENA photo 3.6. Owner: the first-named person is
// pictured; a name label names the pictured person; every design its own angle.
{
  const TAME1 = "SABALENKA'S RANT MAKES SERENA LOOK TAME";
  const TAME2 = "SABALENKA'S RANT MAKES SERENA'S LOOK TAME";
  const MILD = "SABALENKA'S RANT MAKES SERENA'S LOOK MILD";
  const NUKE = "SABALENKA'S POST-LOSS RANT GOES NUCLEAR";
  // a. The near-duplicates are one angle; real angles are not.
  assert.ok(C.sameAngle(TAME2, MILD), 'TAME vs MILD is the same angle');
  assert.ok(C.sameAngle(TAME1, MILD) && C.sameAngle(TAME1, TAME2));
  assert.ok(C.samePredicate("SABALENKA'S RANT MAKES SERENA LOOK TAME", "SABALENKA'S RANT MAKES SERENA SEEM SO TAME"), 'same predicate, words swapped');
  assert.ok(C.sameAngle(TAME1, "SABALENKA'S RANT LEAVES SERENA LOOKING TAME"), 'two words swapped, same line');
  assert.ok(!C.sameAngle(TAME1, NUKE), 'the rant itself is its own angle');
  assert.ok(!C.sameAngle("SERENA'S OUTBURST PALES NEXT TO THIS", "SERENA'S OUTBURST WAS THE BENCHMARK"), 'same subject, other angle');
  assert.ok(!C.sameAngle(TAME1, "SERENA'S OUTBURST WAS THE BENCHMARK"));
  assert.ok(!C.sameAngle('THE UMPIRE WHO HEARD IT ALL', 'TENNIS REACTS TO THE RANT'));
  assert.ok(C.sameAngle({ headline: 'A', angle: 'The comparison' }, { text: 'B', angle: 'the comparison' }), 'the director\'s labels match');
  assert.ok(GATE.sameLine(TAME2, MILD) && !GATE.sameLine(TAME1, NUKE), 'the page check agrees');

  // b. The live designs 2 and 4 now fail the photo check, and get fixed.
  const live = [
    design('reaction-card', TAME1, SABALENKA, 0),
    design('cover-boxes', TAME2, SERENA, 0),
    design('magazine-split', NUKE, SABALENKA, 1),
    design('magazine-cover', MILD, SERENA, 1),
  ];
  live.forEach((d, i) => { d.id = `d${i + 1}`; });
  const ok = d => C.photoMatchesHeadline(d, read, assets);
  assert.equal(ok(live[1]).ok, false, 'live design 2: Sabalenka-led headline on Serena');
  assert.equal(ok(live[3]).ok, false, 'live design 4: Sabalenka-led headline on Serena');
  assert.match(ok(live[3]).why, /about Aryna Sabalenka but the photo shows Serena Williams/);
  // Live design 4's name label said SERENA WILLIAMS (the design's person); now the label is the pictured person.
  const labelOf = d => C.inputsFor(d, read, assets).name;
  assert.equal(labelOf({ ...live[2], person: SERENA }), SABALENKA, 'the label names the pictured person, not the design\'s stale person');
  assert.equal(labelOf({ ...live[3], photo: null, person: SERENA }), SABALENKA, 'no photo: the headline\'s lead');
  const review = { fixed: [], dropped: [] };
  C.matchPhotos(live, { read, assets, review });
  assert.equal(live.length, 4, 'nothing dropped: Sabalenka has photos');
  [live[1], live[3]].forEach(d => {
    const lead = C.headlineLead(d.headline, read.people).lead;
    assert.ok(d.photo.person === SABALENKA || lead === SERENA, `${d.archetype}: "${d.headline}" on ${d.photo.person}`);
    assert.ok(ok(d).ok);
    assert.equal(labelOf(d), d.photo.person, `${d.archetype} name label = pictured person`);
  });
  assert.equal(new Set(live.map(d => d.photo.src)).size, 4, 'four different photos');
  // Every name layer on the composed scenes names the pictured person only.
  const surname = p => p.split(' ').pop().toUpperCase();
  for (const d of live) {
    const scenes = C.scenesFor(d, read, assets, 2);
    for (const sc of scenes) {
      const names = (sc.layers || []).filter(l => ['name', 'label'].includes(l.role) && typeof l.text === 'string').map(l => l.text.toUpperCase());
      names.forEach(t => {
        [SERENA, SABALENKA].filter(p => p !== d.photo.person).forEach(p => assert.ok(!t.includes(surname(p)), `${d.archetype}: label "${t}" names ${p} on a ${d.photo.person} photo`));
      });
    }
  }
  // A kicker naming the other player is cleared.
  const kick = [design('cover-boxes', NUKE, SABALENKA, 0, { kicker: 'SERENA WHO?' })];
  const kr = { fixed: [], dropped: [] };
  C.fixNameLabels(kick, { read, review: kr });
  assert.equal(kick[0].kicker, '', 'kicker named Serena on a Sabalenka photo');
  assert.match(kr.fixed[0].what, /named Serena Williams/);

  // c. Two-person looks: a diptych with verified photos of both may lead with either.
  const both = design('photo-diptych', TAME2, SERENA, 0, { photos: [{ ...photoOf(SABALENKA, 2) }] });
  assert.equal(ok(both).ok, true, 'diptych picturing both people');
  assert.deepEqual(C.picturedIn(both), [SERENA, SABALENKA]);
  assert.equal(ok({ ...both, photos: [{ ...photoOf(SERENA, 2) }] }).ok, false, 'a diptych of Serena only does not');
  assert.equal(ok({ ...both, photos: [{ ...photoOf(SABALENKA, 2), verified: false }] }).ok, false, 'an unverified second photo does not count');
  assert.equal(ok({ ...both, archetype: 'cover-boxes' }).ok, false, 'a one-photo look never counts the second photo');

  // d. The judge's code checks: subject match (strict) and headline repairs.
  const img = 'data:image/jpeg;base64,' + Buffer.from('y'.repeat(64)).toString('base64');
  const sets = [
    { direction: 'd1', archetype: 'reaction-card', headline: 'SABALENKA\'S RANT MAKES SERENA LOOK TAMEE', pictured: [SABALENKA], items: [{ id: 'd1c1', image: img }] },
    { direction: 'd2', archetype: 'cover-boxes', headline: 'SERENA THEN, SABALENKA NOW', pictured: [SERENA], items: [{ id: 'd2c1', image: img + 'A' }] },
    { direction: 'd3', archetype: 'magazine-split', headline: NUKE, pictured: [SABALENKA], items: [{ id: 'd3c1', image: img + 'B' }] },
    { direction: 'd4', archetype: 'magazine-cover', headline: MILD, pictured: [SERENA], items: [{ id: 'd4c1', image: img + 'C' }] },
  ];
  const all4 = { hierarchy: 4, focal: 4, readability: 4, brand: 4, originality: 4, image: 4, labels: 4, stats: 4, board: 4 };
  const repairs = {
    d1: [{ op: 'headline', issue: 'typo', text: TAME1 }],
    // The likeliest live leak: the judge "fixed" design 2's line into design 1's, on a Serena photo.
    d2: [{ op: 'headline', issue: 'weak line', text: TAME2 }],
    d3: [{ op: 'headline', issue: 'sharper', text: "SABALENKA'S RANT MAKES SERENA LOOK SO TAME" }, { op: 'brighten-photo', issue: 'dark' }],
    d4: [],
  };
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  globalThis.fetch = async () => gatewayReply({ set: { toneVariety: 4 }, directions: sets.map(s => ({ id: s.direction, best: s.items[0].id, scores: { [s.items[0].id]: all4 }, repairs: repairs[s.direction] })) });
  C.JUDGE_CACHE.clear();
  const out = await C.judge({ brief: BRIEF, sets, people: [SERENA, SABALENKA] });
  noNet();
  delete process.env.AI_GATEWAY_API_KEY;
  const by = id => out.directions.find(d => d.id === id);
  assert.deepEqual(by('d1').repairs.map(r => r.text), [TAME1], 'a typo fix on its own design stays');
  assert.deepEqual(by('d2').repairs, [], 'a repair that puts a Sabalenka-led line on a Serena photo is refused');
  assert.match(by('d2').skippedRepairs[0].why, /about Aryna Sabalenka but the photo shows Serena Williams/);
  assert.deepEqual(by('d3').repairs.map(r => r.op), ['brighten-photo'], 'a repair onto another design\'s angle is refused');
  assert.match(by('d3').skippedRepairs[0].why, /another design's angle/);
  assert.equal(by('d4').quality.weak, true, 'live design 4 (MILD on Serena) is held below the bar in code');
  assert.equal(by('d2').quality.weak, false, 'a Serena-led line on Serena passes');
  // The second look: the page sends the words the design shows now, and the set's other lines.
  const page = fs.readFileSync(path.join(ROOT, 'generate-creative.js'), 'utf8');
  assert.match(page, /headline: headOf\(p\.scene, p\.dir\)/, 'the second look judges the repaired words');
  assert.match(page, /setHeadlines: picks\.map\(p => headOf\(p\.scene, p\.dir\)\)/);
  assert.match(page, /Q\(\)\.sameLine\(a, b\)/, 'the refill skips a reserve design on a passing design\'s angle');
  assert.match(fs.readFileSync(path.join(fnDir, 'es-generate.js'), 'utf8'), /others: \(Array\.isArray\(body\.setHeadlines\)/);
  const guarded = C.guardRepairs({ directions: [{ id: 'd1', repairs: [{ op: 'headline', text: MILD }] }] }, [{ direction: 'd1', archetype: 'cover-boxes', headline: 'SOMETHING ELSE ENTIRELY HERE', pictured: [SABALENKA] }], [SERENA, SABALENKA], [TAME2]);
  assert.deepEqual(guarded.directions[0].repairs, [], 'the page\'s setHeadlines count for the angle check');

  // e. The director plans distinct angles; code holds every set to them.
  const prompt = C.DIRECTOR_SYSTEM();
  assert.match(prompt, /angles \(plan these FIRST\)/);
  assert.match(prompt, /"angles":\["2-5 word angle"\],"directions":\[\{"story":"s1","angle":"one of your angles"/);
  assert.match(prompt, /"headlines":\[\{"story":"s1","angle":"another of your angles","text":""\}\]/);
  assert.match(C.directorRequest(read, assets, { want: 4 }), /Plan 10 distinct story angles first, then return 4 directions \(each on its own angle\) and 6 spare headlines/);
  const ANGLES = {
    angles: ["Sabalenka's rant itself", "Serena's outburst as the benchmark", "the 'nothing' quote", 'the comparison', 'the umpire angle', 'the fallout', 'what it means', 'the semifinal loss', 'the crowd', 'the verdict'],
    directions: [
      { story: 's1', angle: 'the comparison', archetype: 'reaction-card', name: 'Reaction', headline: "Sabalenka's rant makes Serena look tame", tone: 'vivid', photo: 'p2a' },
      // Live 2 and 4: the same line reworded, on Serena photos (one mislabelled with its own angle).
      { story: 's1', angle: 'the comparison', archetype: 'cover-boxes', name: 'Rant cover', headline: "Sabalenka's rant makes Serena look mild", tone: 'dark', photo: 'p1a' },
      { story: 's1', angle: "Sabalenka's rant itself", archetype: 'magazine-split', name: 'Split', headline: "Sabalenka's post-loss rant goes nuclear", tone: 'editorial', photo: 'p2b' },
      { story: 's1', angle: 'the verdict', archetype: 'duotone-hero', name: 'Duotone', headline: "Sabalenka's rant leaves Serena looking tame", tone: 'dark', photo: 'p1b' },
    ],
    headlines: [
      { story: 's1', angle: "Serena's outburst as the benchmark", text: "Serena's US Open outburst was the benchmark" },
      { story: 's1', angle: 'the umpire angle', text: 'The umpire heard nothing like this' },
      { story: 's1', angle: 'the fallout', text: 'Tennis reacts to the semifinal rant' },
      { story: 's1', angle: "the 'nothing' quote", text: "Serena's outburst? Nothing by comparison" },
      { story: 's1', angle: 'the comparison', text: "Sabalenka's rant makes Serena look meek" },
      { story: 's1', angle: 'what it means', text: 'Sabalenka crossed a line Serena never did' },
    ],
  };
  const planWith = async (body, seed, extra = {}) => {
    process.env.AI_GATEWAY_API_KEY = 'gw-test';
    process.env.GENERATE_ART_DIRECTOR_MODEL = 'sonnet';
    process.env.GENERATE_DIRECTOR_REFS = '0';
    process.env.GENERATE_DIRECTOR_REPAIR = '0';
    globalThis.fetch = async url => {
      if (!String(url).startsWith('https://ai-gateway.vercel.sh/v1/messages')) throw new Error(`unexpected fetch ${url}`);
      return gatewayReply(body);
    };
    try { C.PLAN_CACHE.clear(); return await C.plan({ brief: BRIEF, found: {}, want: 4, fresh: true, seed, lessons: [], ...extra }); } finally {
      noNet();
      ['AI_GATEWAY_API_KEY', 'GENERATE_ART_DIRECTOR_MODEL', 'GENERATE_DIRECTOR_REFS', 'GENERATE_DIRECTOR_REPAIR'].forEach(k => delete process.env[k]);
    }
  };
  const P = await planWith(ANGLES, 'angles-1');
  const heads = P.directions.map(d => d.headline);
  assert.equal(P.directions.length, 4, `4 designs (${heads.join(' | ')})`);
  P.directions.forEach((d, i) => P.directions.slice(0, i).forEach(o => assert.ok(!C.sameAngle(o, d), `"${o.headline}" and "${d.headline}" tell one angle`)));
  const labels = P.directions.map(d => d.angle).filter(Boolean);
  assert.equal(new Set(labels.map(l => l.toLowerCase())).size, labels.length, `distinct angle labels (${labels.join(', ')})`);
  assert.ok(heads.filter(h => /RANT MAKES SERENA/i.test(h)).length <= 1, `at most one "...RANT MAKES SERENA LOOK..." line (${heads.join(' | ')})`);
  assert.ok(P.review.fixed.filter(f => f.check === 'angle').length >= 2, `both repeats were replaced (logged): ${JSON.stringify(P.review.fixed)}`);
  const pc = C.readCreative(BRIEF, {});
  P.directions.forEach(d => assert.ok(C.photoMatchesHeadline(d, pc, { photos: {} }).ok, `${d.archetype} "${d.headline}" on ${d.photo?.person}`));
  P.directions.forEach(d => { if (d.photo && !C.TWO_PERSON_LOOKS.has(d.archetype)) assert.equal(d.input.name, d.photo.person, `${d.archetype} name label`); });
  // Facts still checked: no headline holds a number the brief does not have.
  P.directions.forEach(d => assert.ok(!/\d/.test(d.headline), `no invented number in "${d.headline}"`));
  // The reserve takes new angles too.
  P.reserve.forEach(r => P.directions.forEach(d => assert.ok(!C.sameAngle(d, r), `reserve "${r.headline}" repeats "${d.headline}"`)));
  console.log(`generate final: angles ${P.directions.map(d => `${d.archetype}: ${d.headline}${d.angle ? ` [${d.angle}]` : ''}`).join(' | ')}`);

  // f. Out of fresh spare angles: the set check asks the cheap repair turn.
  const dupSet = [{ ...live[0], angle: 'the comparison' }, { ...live[2], angle: 'the rant' }, { ...live[1], headline: TAME2, angle: 'the comparison' }];
  assert.deepEqual(C.angleRepeats(dupSet).map(d => d.headline), [TAME2]);
  assert.ok(C.setProblems(dupSet, read, assets, 3, []).some(p => /same story angle/.test(p)), 'no spare left: a repair turn');
  assert.ok(!C.setProblems(dupSet, read, assets, 3, [{ story: 's1', text: 'The umpire heard nothing like this', angle: 'the umpire angle' }]).some(p => /same story angle/.test(p)), 'a fresh spare fixes it for free');
  let asked = '';
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  globalThis.fetch = async (url, options = {}) => {
    asked = String(options.body);
    return gatewayReply({ directions: [{ story: 's1', angle: 'the umpire angle', archetype: 'duotone-hero', name: 'Umpire', headline: 'The umpire heard nothing like this', tone: 'dark', photo: 'p2c' }] });
  };
  const rep = await C.directorRepair({ read, assets, directions: dupSet.map(d => ({ ...d })), want: 3, spares: [] }).then(r => r);
  noNet();
  delete process.env.AI_GATEWAY_API_KEY;
  assert.ok(rep.ran && rep.replaced === 1, JSON.stringify(rep));
  assert.match(String(asked), /a story angle the set does not tell yet/);

  // g. Locked copy is exempt: the same words on every design, never "fixed" for its angle.
  const LOCK = "SABALENKA'S RANT MAKES SERENA LOOK TAME";
  const L = await planWith(ANGLES, 'angles-2', { copy: { headline: LOCK } });
  assert.ok(L.directions.length >= 2, `locked set (${L.directions.length})`);
  [...L.directions, ...L.reserve].forEach(d => {
    assert.equal(d.headline, LOCK, 'locked copy word for word on every design');
    if (d.photo && !C.TWO_PERSON_LOOKS.has(d.archetype)) assert.equal(d.photo.person, SABALENKA, `${d.archetype} shows the locked line's lead`);
  });
}

console.log('generate final: all passed (photo matches headline, no look twice, refill round to the count, distinct angles)');
