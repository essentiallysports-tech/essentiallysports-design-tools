// gen-variety (2026-12-01, owner: "i dont wanna see same 4 templates everytime
// let AI intelligence kick in for this for new results everytime and which
// follows guardrails"). No network, no AI key: the Gateway is mocked where a
// test needs the director.
//   1. Guard: every brief shape (a person with no stats, a quote, stats, two
//      people, a list) has at least 3 valid sets of 4 that share at most one
//      look with each other (strong looks that fit, different layout
//      structures, photo-led, a light-capable design).
//   2. Seeded runs: 3 runs of one brief share at most 1 layout pairwise, and a
//      look that repeats changes its photo or its crop (lead variant).
//   3. ensureLight is not always editorial-feature.
//   4. The new looks: Acumin Black only, gate-clean, pills never their
//      container's colour, no text over the upper part of a photo slot.
//   5. The director repair turn: one cheap call when the set check fails.
//   6. History per person and story: memory round trip, rich looks kept.
//   7. Wildcard: off by default; on, a validated Layout AI scene replaces a code design.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fnDir = path.join(ROOT, 'netlify/functions');
const C = require(path.join(fnDir, '_composer.js'));
const D = require(path.join(fnDir, '_direction-memory.js'));
const COMPOSE = require(path.join(ROOT, 'frameup-compose.js'));

// Framing as the vision check returns it (Lane 2: a head point and a face box), see scripts/_qa-photo-fixtures.mjs.
const FR = { focus: { x: 0.3, y: 0.08, w: 0.4, h: 0.85 }, focal: { x: 0.5, y: 0.22 }, faceBox: { x: 0.42, y: 0.14, w: 0.16, h: 0.14 } };
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const service = {
  async findPhotos({ person = '', team = '' } = {}) {
    if (team || !person) return { photos: [], cutouts: [], headshots: [], logos: [] };
    const who = slug(person);
    const photos = [1, 2, 3].map(n => ({ url: `/p/${who}-${n}.jpg`, person, kind: n === 2 ? 'portrait' : 'action', score: 0.9 - n * 0.1, width: 900, height: 1200, source: 'es', rights: 'es-licensed', focus: { x: 0.25, y: 0.08, w: 0.5, h: 0.85 }, focal: { x: 0.5, y: 0.2 } }));
    const cutouts = [1, 2].map(n => ({ url: `/c/${who}-${n}.png`, fromPhoto: photos[n - 1].url, person, width: 900, height: 1200 }));
    return { photos, cutouts, headshots: [{ url: `/p/${who}-2.jpg`, person }], logos: [] };
  },
};
C.setAssetService(service);
const noNet = () => { globalThis.fetch = async () => { throw new Error('no network in this test'); }; };
noNet();

const BRIEFS = {
  person: 'Arch Manning faces his biggest test yet as Texas host Georgia on Saturday night.\nSport: CFB',
  quote: 'Steve Kerr on the Warriors\' slow start: "We have to be better, and it starts with me."\nSport: NBA',
  stats: 'Shai Gilgeous-Alexander scores 41 points with 8 assists and 6 rebounds as the Thunder beat the Nuggets 121-109.\nSport: NBA',
  two: "Serena Williams' infamous NSFW outburst at US Open umpire is 'nothing' compared to what Aryna Sabalenka said after her semifinal loss.\nSport: Tennis",
  list: 'Top 5 MVP candidates right now: 1. Nikola Jokic 2. Shai Gilgeous-Alexander 3. Giannis Antetokounmpo 4. Luka Doncic 5. Jayson Tatum\nSport: NBA',
};

// The assets plan() would resolve, built the same way (no network).
async function assetsFor(read) {
  const photos = {};
  const cutouts = {};
  const headshots = [];
  for (const person of read.people) {
    const res = await service.findPhotos({ person });
    photos[person] = res.photos.map((p, i) => ({ src: p.url, ...p, id: `p${read.people.indexOf(person) + 1}${String.fromCharCode(97 + i)}` }));
    res.cutouts.forEach(c => { cutouts[c.fromPhoto] = c.url; });
    headshots.push(...res.headshots);
  }
  return { photos, cutouts, art: {}, headshots, logos: [] };
}

// ── 1. Guard: 3+ valid, mostly different sets of 4 for every brief shape ──
{
  for (const [shape, brief] of Object.entries(BRIEFS)) {
    const read = C.readCreative(brief, {});
    const assets = await assetsFor(read);
    const fitSet = C.fittingLooks(read, assets);
    const fit = Object.assign([...fitSet], { typeOnly: fitSet.typeOnly });
    const light = id => C.tonesOf(id).some(t => C.LIGHT_TONES.has(t));
    const valid = set => new Set(set.map(C.structureOf)).size === set.length
      && new Set(set.map(C.familyOf)).size >= 2
      && set.some(light)
      && set.filter(id => fit.typeOnly.has(id)).length <= 1;
    // Greedy: sets of 4 from the fitting looks that share at most one look with every set found so far.
    const found = [];
    const combos = function* (list, k, start = 0, acc = []) {
      if (acc.length === k) { yield acc; return; }
      for (let i = start; i < list.length; i += 1) yield* combos(list, k, i + 1, [...acc, list[i]]);
    };
    for (const set of combos(fit, 4)) {
      if (found.length >= 3) break;
      if (!valid(set)) continue;
      if (found.every(f => f.filter(id => set.includes(id)).length <= 1)) found.push(set);
    }
    assert.ok(found.length >= 3, `${shape}: at least 3 valid sets of 4 that share at most one look (fit: ${fit.join(', ')}; found ${found.map(f => f.join('+')).join(' | ')})`);
  }
}

// ── 2. Seeded runs: 3 runs of one brief, at most 1 layout shared, photo / crop vary ──
async function threeRuns(brief, { director = false } = {}) {
  const runs = [];
  const plans = [];
  for (let r = 0; r < 3; r += 1) {
    C.PLAN_CACHE.clear();
    const plan = await C.plan({ brief, found: {}, want: 4, director, fresh: true, seed: `seeded-${r}`, recent: runs.flat(), history: { runs, story: runs }, lessons: [] });
    plans.push(plan);
    runs.unshift(plan.looks);
  }
  return plans;
}
for (const key of ['two', 'stats', 'person']) {
  const plans = await threeRuns(BRIEFS[key]);
  // The code-only plan can come up short on headlines (Lane 1: no bare names, no cut clauses; the director writes them live): 3+.
  plans.forEach((p, i) => assert.ok(p.directions.length >= 3, `${key} run ${i}: ${p.directions.length} designs ${p.directions.map(d => d.archetype)} ${JSON.stringify(p.review.dropped)} ${p.note} ex=${p.variety.excluded}`));
  const looks = plans.map(p => p.directions.map(d => d.archetype));
  for (let a = 0; a < 3; a += 1) {
    for (let b = a + 1; b < 3; b += 1) {
      const shared = looks[a].filter(id => looks[b].includes(id));
      assert.ok(shared.length <= 1, `${key}: runs ${a + 1} and ${b + 1} share ${shared.length} layouts (${shared.join(', ')})`);
    }
  }
  // Last run's looks were excluded (hard), and the plan says so.
  assert.deepEqual([...plans[1].variety.excluded].sort(), plans[0].directions.map(d => d.archetype).sort(), `${key}: run 2 excluded last run's looks (${plans[1].variety.excluded})`);
  plans[1].directions.forEach(d => assert.ok(!plans[0].directions.some(o => o.archetype === d.archetype), `${key}: run 2 never repeats run 1's ${d.archetype}`));
  // Photo / crop: a look that comes back shows another photo or another lead variant; the lead photo moves.
  plans.forEach((p, i) => plans.slice(i + 1).forEach(q => q.directions.forEach(d => {
    const was = p.directions.find(o => o.archetype === d.archetype);
    if (!was) return;
    const sameShot = C.photoKey(was.photo?.src || '') === C.photoKey(d.photo?.src || '') && was.candidates[0].variant === d.candidates[0].variant;
    assert.ok(!sameShot, `${key}: ${d.archetype} came back with the same photo and crop`);
  })));
  const leads = plans.map(p => p.looks[0]?.photo);
  assert.ok(new Set(leads).size >= 2, `${key}: the lead photo changes across runs (${leads})`);
  // Rich history: photo, variant, palette, box on every look.
  plans[0].looks.forEach(l => ['archetype', 'tone', 'photo', 'variant', 'palette', 'box'].forEach(k => assert.ok(k in l, `look has ${k}`)));
  assert.ok(plans[0].story && plans[0].story === plans[2].story, 'the story key is stable across runs');
  // Every design still passes the gate and the set's structure check.
  plans.forEach((p, i) => {
    p.directions.forEach(d => assert.ok(COMPOSE.checkScene(JSON.parse(JSON.stringify(d.candidates[0])), { facts: d.candidates[0].facts }).ok, `${key} run ${i}: ${d.archetype} passes checkScene`));
    assert.ok(p.review.checks.structures.ok, `${key} run ${i}: structures ${p.review.checks.structures.list}`);
  });
}
// The versus look opens for a two-person "compared to" brief.
{
  const read = C.readCreative(BRIEFS.two, {});
  assert.ok(C.fittingLooks(read, await assetsFor(read)).has('versus-duo'), 'two people compared: versus-duo fits');
  const one = C.readCreative(BRIEFS.person, {});
  assert.ok(!C.fittingLooks(one, await assetsFor(one)).has('versus-duo'), 'one person: no versus');
}

// ── 3. ensureLight is seeded: not always editorial-feature ────────────────
{
  const read = C.readCreative(BRIEFS.two, {});
  const assets = await assetsFor(read);
  const picks = new Set();
  for (let s = 0; s < 10; s += 1) {
    read.variety = C.varietyFor({ seed: `light-${s}` });
    const story = read.stories[0];
    const dark = ['cover-boxes', 'team-post', 'name-stack'].map((id, i) => ({
      id: `d${i + 1}`, story: story.id, archetype: id, tone: 'dark', headline: 'Serena outburst is nothing to this', kicker: '', highlight: [], person: 'Serena Williams',
      photo: assets.photos['Serena Williams'][i], photos: [], cutout: id === 'name-stack' ? { src: assets.cutouts[assets.photos['Serena Williams'][0].src] } : null, factIds: [], cutoutLed: id === 'name-stack',
    }));
    const finish = d => { d.candidates = C.scenesFor(d, read, assets, 2); return d; };
    dark.forEach(finish);
    const review = { fixed: [] };
    C.ensureLight(dark, { read, assets, review, finish });
    const light = dark.find(d => C.LIGHT_TONES.has(d.tone));
    assert.ok(light, `seed ${s}: the set gets a light design`);
    picks.add(light.archetype);
  }
  assert.ok(picks.size >= 2, `ensureLight varies with the seed (${[...picks]})`);
  assert.ok([...picks].some(id => id !== 'editorial-feature'), 'ensureLight is not always editorial-feature');
}

// ── 4. The new looks: Acumin Black only, gate-clean, pills off their container, faces clear ──
{
  const NEW = ['magazine-split', 'photo-collage', 'photo-diptych', 'reaction-card', 'versus-duo'];
  const pal = COMPOSE.makePalette(['#552583', '#FDB927']);
  const input = {
    headline: "Serena's outburst is 'nothing' compared to what Sabalenka said", name: 'Serena Williams', palette: pal, teamColors: ['#552583', '#FDB927'],
    photo: { src: 'a.jpg', ...FR }, photos: [{ src: 'b.jpg', person: 'Aryna Sabalenka', ...FR }, { src: 'c.jpg', person: 'Serena Williams', ...FR }], facts: [],
  };
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  NEW.forEach(id => {
    assert.ok(COMPOSE.BY_ID[id], `${id} is registered`);
    assert.equal(C.tierOf(id), 2, `${id} is a strong look`);
    ['portrait', 'story', 'square'].forEach(size => COMPOSE.BY_ID[id].tones.forEach(tone => [0, 1, 2].forEach(v => {
      const tag = `${id} ${size} ${tone} v${v}`;
      const scene = COMPOSE.build(id, { ...input, size, tone }, v);
      const checked = COMPOSE.checkScene(JSON.parse(JSON.stringify(scene)), { facts: [] });
      assert.ok(checked.ok, `${tag}: ${JSON.stringify(checked.errors)}`);
      assert.deepEqual(checked.fixes, [], `${tag}: built inside the ES rules (${checked.fixes.map(f => f.what).join('; ')})`);
      if (size === 'portrait') assert.deepEqual([scene.size.w, scene.size.h], [1080, 1350]);
      const texts = scene.layers.filter(l => (l.type === 'text' || l.type === 'pill' || l.type === 'number'));
      texts.forEach(l => assert.equal(l.font, 'pill', `${tag}: ${l.role} in Acumin Black (pill face)`));
      // Safe area and the ES mark's corner (top-right, 50px in, its clear space).
      texts.forEach(l => {
        assert.ok(l.x >= 49 && l.y >= 49 && l.x + (l.w || l.maxW || 0) <= scene.size.w - 49 && l.y + (l.h || 0) <= scene.size.h - 49, `${tag}: ${l.role} inside the 50px safe area`);
        assert.equal(overlap({ x: l.x, y: l.y, w: l.w || l.maxW || 0, h: l.h || 0 }, { x: scene.size.w - 50 - 122 - 50, y: 0, w: 222, h: 204 }), 0, `${tag}: ${l.role} clear of the ES mark`);
      });
      // A box / pill never the colour of what it sits on: the background, or the photo-free band.
      const bg = scene.layers.find(l => l.type === 'background')?.fill?.colors?.[0];
      texts.forEach(l => {
        const box = l.box?.color || l.bg;
        if (box && bg) assert.notEqual(String(box).toUpperCase(), String(bg).toUpperCase(), `${tag}: ${l.role} box is not its container's colour`);
      });
      // Faces: no text over the upper 85% of any photo slot.
      scene.layers.filter(l => l.type === 'photo').forEach(p => {
        const upper = { x: p.x, y: p.y, w: p.w, h: p.h * 0.85 };
        texts.forEach(l => assert.equal(overlap(upper, { x: l.x, y: l.y, w: l.w || l.maxW || 0, h: l.h || 0 }), 0, `${tag}: ${l.role} stays off the upper part of a photo slot`));
      });
    })));
  });
  // Needs: versus only with a second named person; reaction only with a quoted word.
  assert.ok(!COMPOSE.fits('versus-duo', { ...input, photos: [{ src: 'c.jpg', person: 'Serena Williams', ...FR }] }), 'versus needs another person');
  assert.ok(!COMPOSE.fits('reaction-card', { ...input, headline: 'Serena outburst rocks the US Open' }), 'reaction needs a quoted word');
  // Lane 2: unframed photos never fill a partial slot: without framing the grid looks do not fit.
  const bare = { ...input, photo: { src: 'a.jpg' }, photos: [{ src: 'b.jpg', person: 'Aryna Sabalenka' }, { src: 'c.jpg', person: 'Serena Williams' }] };
  NEW.forEach(id => assert.ok(!COMPOSE.fits(id, bare), `${id}: no framed photos, no fit`));
  assert.ok(!COMPOSE.fits('photo-collage', { ...input, photos: [input.photos[0], { src: 'c.jpg' }] }), 'collage: two framed photos are not enough');
  assert.ok(COMPOSE.fits('photo-diptych', { ...input, photos: [input.photos[0], { src: 'c.jpg' }] }), 'diptych: two framed photos are enough');
  // Structures: the new looks add layouts the catalogue lacked.
  const before = new Set(C.STRONG_LOOKS().filter(id => !NEW.includes(id)).map(C.structureOf));
  assert.ok(NEW.filter(id => !before.has(C.structureOf(id))).length >= 3, 'at least 3 of the new looks bring a new layout structure');
}

// ── 4b. Owner review (serena-3-runs.png): pills read and stand off; new looks clear the ES mark ──
{
  const contrast = (a, b) => {
    const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  // pill-stack, dark, navy team colours (the run-3 card): the pills are never the mist's dark tone.
  for (const cols of [['#002244', '#0C2340'], ['#033162', '#0A2240'], ['#552583', '#FDB927'], ['#000000', '#FFB612']]) {
    for (const tone of ['dark', 'duotone', 'vivid']) {
      for (const v of [0, 1, 2]) {
        const pal = COMPOSE.makePalette(cols);
        const scene = COMPOSE.build('pill-stack', { headline: "Serena Williams' infamous NSFW outburst", photo: { src: 'a.jpg' }, palette: pal, teamColors: cols, tone, facts: [] }, v);
        const checked = COMPOSE.checkScene(JSON.parse(JSON.stringify(scene)), { facts: [] });
        assert.ok(checked.ok, `pill-stack ${cols} ${tone} v${v}: ${JSON.stringify(checked.errors)}`);
        assert.ok(!checked.fixes.some(f => f.rule === 'pill-contrast'), `pill-stack ${cols} ${tone} v${v}: built with a pill pair that reads (no gate recolour)`);
        const head = scene.layers.find(l => l.role === 'headline');
        const mist = scene.layers.find(l => l.mist);
        assert.ok(contrast(head.color, head.box.color) >= 4.5, `pill-stack ${cols} ${tone} v${v}: text ${head.color} on ${head.box.color} >= 4.5:1`);
        assert.ok(contrast(head.box.color, mist.color) >= 1.5, `pill-stack ${cols} ${tone} v${v}: pill ${head.box.color} stands off the mist ${mist.color}`);
      }
    }
  }
  // The gate: a navy pill on a navy mist is recoloured; text under 4.5:1 is recoloured.
  const pal = COMPOSE.makePalette(['#002244', '#0C2340']);
  const bad = { v: 1, kind: 'composed', archetype: 'cover-boxes', size: { w: 1080, h: 1350 }, palette: pal, facts: [], layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['#002244'] } },
    { type: 'shape', shape: 'gradient', mist: true, x: 0, y: 700, w: 1080, h: 650, color: '#002244', stops: [[0, 0], [1, 0.9]] },
    { type: 'text', role: 'headline', text: 'A NAVY PILL', x: 50, y: 900, w: 900, h: 300, font: 'pill', size: 120, color: '#1A3355', box: { color: '#002244' } },
  ] };
  const fixed = COMPOSE.checkScene(bad, { facts: [] });
  assert.ok(fixed.ok, JSON.stringify(fixed.errors));
  const head = fixed.scene.layers[2];
  assert.ok(fixed.fixes.some(f => f.rule === 'pill-contrast'), 'the gate recolours the pill');
  assert.ok(contrast(head.color, head.box.color) >= 4.5 && contrast(head.box.color, '#002244') >= 1.5, `recoloured to ${head.color} on ${head.box.color}`);
  // Classic ES pairs are kept (coordinator review): the ES blue / white cover box and a team's own box / type pair.
  for (const cols of [['#033162', '#0A7DFA'], ['#552583', '#FDB927'], ['#0C2340', '#C8102E']]) {
    for (const tone of ['dark', 'vivid', 'duotone']) {
      for (const v of [0, 1, 2]) {
        const scene = COMPOSE.build('cover-boxes', { headline: 'Caitlin Clark scores big against the Sky', photo: { src: 'a.jpg' }, palette: COMPOSE.makePalette(cols), teamColors: cols, tone, facts: [] }, v);
        const r = COMPOSE.checkScene(JSON.parse(JSON.stringify(scene)), { facts: [] });
        assert.ok(!r.fixes.some(f => f.rule === 'pill-contrast'), `cover-boxes ${cols} ${tone} v${v}: the classic box / type pair is kept (${r.fixes.map(f => f.what).join('; ')})`);
      }
    }
  }
  const esBox = { ...JSON.parse(JSON.stringify(bad)), layers: [bad.layers[0], { type: 'text', role: 'headline', text: 'ES BLUE BOX', x: 50, y: 900, w: 900, h: 300, font: 'pill', size: 120, color: '#FFFFFF', box: { color: '#0A7DFA' } }] };
  const kept = COMPOSE.checkScene(esBox, { facts: [] });
  assert.ok(kept.ok && !kept.fixes.some(f => f.rule === 'pill-contrast') && kept.scene.layers[1].box.color === '#0A7DFA', 'white on ES blue is never recoloured');
  // The new looks: a top headline that runs into the ES mark's clear space is an error.
  const tight = { ...JSON.parse(JSON.stringify(bad)), archetype: 'photo-diptych', layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['#FFFFFF'] } },
    { type: 'text', role: 'headline', text: 'TOO CLOSE', x: 50, y: 60, w: 808, h: 200, font: 'pill', size: 116, color: '#FFFFFF', box: { color: '#002244' } },
  ] };
  assert.ok(COMPOSE.checkScene(tight, { facts: [] }).errors.some(e => e.rule === 'logo-clear-space'), 'new looks: a headline into the logo clear space fails the gate');
  // Every new look's top pills end clear of the mark's 50px clear space (box padding counted), every variant and size.
  ['photo-diptych', 'versus-duo', 'magazine-split', 'photo-collage', 'reaction-card'].forEach(id => ['portrait', 'story', 'square'].forEach(size => [0, 1, 2].forEach(v => {
    const input = { headline: "Serena Williams' infamous NSFW outburst at the US Open", name: 'Serena Williams', palette: COMPOSE.makePalette(['#552583', '#FDB927']), teamColors: ['#552583', '#FDB927'], size,
      photo: { src: 'a.jpg', ...FR }, photos: [{ src: 'b.jpg', person: 'Aryna Sabalenka', ...FR }, { src: 'c.jpg', ...FR }], reaction: 'Nothing', facts: [] };
    const r = COMPOSE.checkScene(COMPOSE.build(id, input, v), { facts: [] });
    assert.ok(!r.errors.some(e => e.rule === 'logo-clear-space' || e.rule === 'pill-contrast'), `${id} ${size} v${v}: ${JSON.stringify(r.errors)}`);
  })));
}

// ── 5. The director repair turn: one cheap call when the set check fails ──
{
  const calls = [];
  const reply = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    if (!href.startsWith('https://ai-gateway.vercel.sh/v1/messages')) throw new Error(`unexpected fetch ${href}`);
    const body = JSON.parse(options.body);
    const system = Array.isArray(body.system) ? body.system.map(b => b.text).join('\n') : String(body.system || '');
    const repair = /You repair one EssentiallySports/.test(system);
    calls.push({ model: body.model, repair, maxTokens: body.max_tokens });
    if (Array.isArray(body.messages[0].content) && !repair) return reply({ content: [{ type: 'text', text: '{"directions":[]}' }], usage: { input_tokens: 100, output_tokens: 10 } });
    const directions = repair
      ? [{ story: 's1', archetype: 'magazine-split', name: 'Magazine page', headline: 'Sabalenka said worse than Serena', tone: 'paper', photo: 'p1b' }, { story: 's1', archetype: 'versus-duo', name: 'Face off', headline: 'Serena versus Sabalenka: who said worse', tone: 'dark', photo: 'p1c' }]
      // A thin director plan: two designs, one of them on a look that does not exist.
      : [{ story: 's1', archetype: 'cover-boxes', name: 'Outburst cover', headline: 'Serena outburst is nothing to this', tone: 'dark', photo: 'p1a' }, { story: 's1', archetype: 'not-a-look', headline: 'Nope', photo: 'p1b' }];
    return reply({ content: [{ type: 'text', text: JSON.stringify({ directions }) }], usage: { input_tokens: repair ? 1800 : 6000, output_tokens: repair ? 350 : 900 } });
  };
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  process.env.GENERATE_ART_DIRECTOR_MODEL = 'sonnet';
  process.env.GENERATE_DIRECTOR_REFS = '0';
  C.PLAN_CACHE.clear();
  const plan = await C.plan({ brief: BRIEFS.two, found: {}, want: 4, fresh: true, seed: 'repair-1', lessons: [] });
  const repairs = calls.filter(c => c.repair);
  assert.equal(repairs.length, 1, 'exactly one repair turn');
  assert.match(repairs[0].model, /haiku/, 'the repair turn runs on the cheap tier');
  assert.ok(repairs[0].maxTokens <= 800, 'a short reply');
  assert.ok(plan.variety.repair?.ran && plan.variety.repair.added >= 1, `the repair added designs (${JSON.stringify(plan.variety.repair)})`);
  assert.match(plan.variety.repair.problems.join(' '), /only 1 of 4 designs/);
  assert.ok(['magazine-split', 'versus-duo'].every(id => plan.directions.some(d => d.archetype === id && d.source === 'director')), `the repaired designs are the director's, not code swaps (${plan.directions.map(d => `${d.archetype}:${d.source}`)})`);
  assert.ok(plan.variety.repair.cost > 0 && plan.variety.repair.cost < 0.01, `repair cost ${plan.variety.repair.cost}`);
  // Off switch.
  calls.length = 0;
  process.env.GENERATE_DIRECTOR_REPAIR = '0';
  C.PLAN_CACHE.clear();
  await C.plan({ brief: BRIEFS.two, found: {}, want: 4, fresh: true, seed: 'repair-2', lessons: [] });
  assert.equal(calls.filter(c => c.repair).length, 0, 'GENERATE_DIRECTOR_REPAIR=0: no repair turn');
  delete process.env.GENERATE_DIRECTOR_REPAIR;
  // A run without a seed (internal re-calls) keeps the old path: no repair turn.
  calls.length = 0;
  C.PLAN_CACHE.clear();
  await C.plan({ brief: BRIEFS.two, found: {}, want: 4, lessons: [], cacheKey: 'no-seed' });
  assert.equal(calls.filter(c => c.repair).length, 0, 'no seed: no repair turn');
  delete process.env.GENERATE_ART_DIRECTOR_MODEL;
  delete process.env.GENERATE_DIRECTOR_REFS;
  noNet();
}

// ── 6. History per person and story (memory store; the events table and the shared cache are mocked away) ──
{
  D._test.reset();
  const looks = [{ archetype: 'cover-boxes', tone: 'dark', photo: '/p/a.jpg', variant: 1, palette: 'dark:Lakers', box: 'left/bottom/cascade' }, { archetype: 'nope!', tone: 'x' }];
  assert.equal(await D.rememberRun({ email: 'a@essentiallysports.com', story: 'sabc123', looks }), true);
  await D.rememberRun({ email: 'a@essentiallysports.com', story: 'sother1', looks: [{ archetype: 'team-post', tone: 'vivid' }] });
  const h = await D.historyFor({ email: 'a@essentiallysports.com', story: 'sabc123' });
  assert.deepEqual(h.story[0], [{ archetype: 'cover-boxes', tone: 'dark', photo: '/p/a.jpg', variant: 1, palette: 'dark:Lakers', box: 'left/bottom/cascade' }], 'the story\'s run, rich, invalid looks dropped');
  assert.equal(h.runs[0][0].archetype, 'team-post', 'person-wide: the newest run first');
  assert.equal(h.runs.length, 2);
  assert.deepEqual((await D.historyFor({ email: 'b@essentiallysports.com', story: 'sabc123' })).runs, [], 'another person sees nothing');
  assert.ok(![...D._test.memoryHistory.keys()].some(k => k.includes('@')), 'no raw email in a history key');
  // Events rows carry the story and the rich looks (deriveRecent keeps them).
  const rows = [
    { type: 'directions_shown', payload: { look: 'creative', story: 'sabc123', looks: [{ archetype: 'stat-stack', tone: 'vivid', photo: '/p/x.jpg', variant: 2 }] } },
    { type: 'directions_shown', payload: { look: 'creative', story: 'szzz', looks: [{ archetype: 'quote-card', tone: 'dark' }] } },
  ];
  const r = D.deriveRecent(rows, { story: 'sabc123' });
  assert.equal(r.storyRuns.length, 1);
  assert.equal(r.storyRuns[0][0].variant, 2);
  assert.equal(r.creativeRuns.length, 2);
  // varietyFor reads runs + story history.
  const v = C.varietyFor({ seed: 's', runs: [[{ archetype: 'cover-boxes', tone: 'dark' }]], story: [[{ archetype: 'cover-boxes', photo: '/p/a.jpg', variant: 1 }]] });
  assert.ok(v.usedPhotos.has('/p/a.jpg') && v.runs.length === 1);
  // The page's flat list (no run boundaries): its first 4 looks are the last run.
  const flat = C.varietyFor({ seed: 's', recent: ['cover-boxes', 'team-post', 'name-stack', 'editorial-feature', 'stat-stack'] });
  assert.equal(flat.runs[0].length, 4);
  D._test.reset();
}

// ── 7. Wildcard: off by default, validated when on ─────────────────────────
{
  assert.equal(C.wildcardOn(undefined), false, 'off by default');
  assert.equal(C.wildcardOn('1'), true);
  const read = C.readCreative(BRIEFS.two, {});
  read.variety = C.varietyFor({ seed: 'w' });
  const assets = await assetsFor(read);
  const off = await C.layoutWildcard({ read, assets, directions: [] });
  assert.equal(off.ran, false, 'flag off: no Layout AI call');
  process.env.GENERATE_WILDCARD = 'always';
  const scene = COMPOSE.build('cover-boxes', { headline: 'Serena versus Sabalenka', photo: { src: '/p/serena-williams-1.jpg' }, palette: COMPOSE.makePalette(['#552583']), facts: [] }, 0);
  scene.layers.forEach(l => { if (l.font) l.font = 'display'; });
  const fake = { FEATURE: 'brief-design-layout', design: async () => ({ costUsd: 0.065, layouts: [{ scene, structure: 'cover-pills', name: 'Cover pills', why: 'test' }], data: { headline: 'Serena versus Sabalenka' }, dataModel: null }) };
  const dirs = [{ id: 'd1', archetype: 'cover-boxes', source: 'director', tone: 'dark' }, { id: 'd2', archetype: 'team-post', source: 'code', tone: 'vivid' }];
  const on = await C.layoutWildcard({ read, assets, directions: dirs, deps: { layoutAi: fake } });
  assert.ok(on.used, `wildcard used (${on.why})`);
  assert.equal(dirs[1].source, 'wildcard', 'it replaces a code-planned design');
  assert.ok(dirs[1].candidates[0].layers.filter(l => l.font).every(l => l.font === 'pill'), 'the wildcard is set in Acumin Black');
  assert.equal(on.cost, 0.065);
  delete process.env.GENERATE_WILDCARD;
}

console.log('test-gen-variety: guard sets, seeded runs, light, new looks, repair turn, history, wildcard - ok');
